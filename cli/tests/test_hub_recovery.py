"""Recover public, immutable Hub snapshots without contacting a public service."""

from contextlib import redirect_stderr, redirect_stdout
import io
import json
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from modelswarm.cli import main
from modelswarm.upstream import PublicHub
from test_hub import GGUF, Q4, SUM
from test_upstream import public_hub_fixture


class HubRecoveryTests(unittest.TestCase):
    def setUp(self):
        root = Path(self.enterContext(tempfile.TemporaryDirectory())).resolve()
        self.cache, home = root / "cache", root / "home"
        self.enterContext(patch("modelswarm.hub.Path.home", return_value=home))
        self.enterContext(patch.dict(os.environ, {"HF_HUB_CACHE": str(home / "hf"),
                                                "OLLAMA_MODELS": str(home / "ollama")}))
        self.url, self.state = self.enterContext(public_hub_fixture({Q4: GGUF, "config.json": b"{}"}, {Q4}))
        self.enterContext(patch("modelswarm.hub.PublicHub", lambda cache, **kw: PublicHub(cache, self.url, **kw)))
        self.pin = f"https://huggingface.co/{self.state.repo}/resolve/{self.state.commit}/{Q4}"
        self.openface = home / ".openface/models/fixture--public" / Q4

    def command(self, *args, expected=0):
        out, err = io.StringIO(), io.StringIO()
        with redirect_stdout(out), redirect_stderr(err):
            result = main([*args, "--cache-dir", str(self.cache)])
        self.assertEqual(result, expected, out.getvalue() + err.getvalue())
        return err.getvalue() if args[0] == "run" else json.loads(out.getvalue())

    def test_exact_commit_recovers_after_origin_loss_and_rechecks_bytes_and_pin(self):
        first = self.command("pull", self.state.repo)
        self.state.metadata_status = 404
        self.state.requests.clear()
        with (patch("modelswarm.runtime.executable", return_value="llama-completion"),
              patch("modelswarm.runtime.launch") as launch):
            self.command("run", self.pin, "--sha256", SUM)
            self.assertEqual(launch.call_args.args[2]["snapshot"], first["snapshot"])
            self.assertEqual(launch.call_args.args[2]["verified"], first["verified"])
            self.command("run", self.pin, "--sha256", "0" * 64, expected=1)
            (Path(first["snapshot"]) / Q4).write_bytes(b"x" * len(GGUF))
            self.command("run", self.pin, "--sha256", SUM, expected=1)
            launch.assert_called_once()
        self.assertFalse(self.state.requests)

    def test_offline_restart_checks_just_completed_partial_without_refetching(self):
        self.command("pull", self.state.repo, "--list")
        client = PublicHub(self.cache, self.url)
        file = client.metadata(self.state.repo, self.state.commit, offline=True).files[Q4]
        partial = client.partial_path(file)
        partial.parent.mkdir(parents=True)
        self.state.requests.clear()
        partial.write_bytes(GGUF[:-1])
        self.command("pull", self.pin, "--offline", expected=1)
        self.assertEqual(partial.read_bytes(), GGUF[:-1])
        partial.write_bytes(b"x" * len(GGUF))
        self.command("pull", self.pin, "--offline", expected=1)
        self.assertFalse(client.blob_path(file).exists())
        partial.write_bytes(GGUF)
        result = self.command("pull", self.pin, "--offline")
        self.assertEqual((Path(result["snapshot"]) / Q4).read_bytes(), GGUF)
        self.assertFalse(partial.exists())
        self.assertFalse(self.state.requests)

    def test_only_explicit_offline_can_reuse_a_mutable_ref(self):
        first = self.command("pull", self.state.repo)
        self.state.metadata_status = 404
        self.command("pull", self.state.repo, expected=1)
        self.command("pull", self.state.repo, "--revision", "main", "--sha256", SUM, expected=1)
        self.state.requests.clear()
        self.assertEqual(self.command("pull", self.state.repo, "--offline"), first)
        self.command("pull", self.state.repo, "--offline", "--revision", "v2", expected=1)
        self.assertFalse(self.state.requests)

    def test_openface_exact_file_can_recover_from_a_saved_listing_without_network(self):
        self.command("pull", self.state.repo, "--list")
        self.openface.parent.mkdir(parents=True)
        self.openface.write_bytes(GGUF)
        with patch.object(PublicHub, "_connect", side_effect=AssertionError("network access")):
            result = self.command("pull", self.pin, "--sha256", SUM)
            copied = Path(result["snapshot"]) / Q4
            self.assertFalse(copied.samefile(self.openface))
            self.assertEqual(copied.read_bytes(), GGUF)
            self.assertEqual(self.command("pull", self.pin, "--offline"), result)

    def test_openface_bytes_and_a_digest_alone_do_not_establish_public_access(self):
        self.openface.parent.mkdir(parents=True)
        self.openface.write_bytes(GGUF)
        self.command("pull", self.pin, "--sha256", SUM, "--offline", expected=1)
        self.assertFalse(self.state.requests)
        self.state.metadata_status = 403
        self.state.metadata_error_code = "GatedRepo"
        self.command("pull", self.pin, "--sha256", SUM, expected=1)
        self.assertEqual(len(self.state.requests), 1)
        self.assertTrue(self.state.requests[0]["path"].startswith("/api/"))

    def test_cache_miss_checks_visibility_again_before_any_remote_payload(self):
        self.command("pull", self.state.repo, "--list")
        self.openface.parent.mkdir(parents=True)
        self.openface.write_bytes(b"x" * len(GGUF))
        self.state.requests.clear()
        self.command("pull", self.pin, "--offline", expected=1)
        self.assertFalse(self.state.requests)
        for flags in ({"private": True}, {"gated": "manual"}):
            self.state.metadata_override = self.state.metadata() | flags
            self.command("pull", self.pin, expected=1)
        self.assertEqual(len(self.state.requests), 2)
        self.assertTrue(all(r["path"].startswith("/api/") for r in self.state.requests))
        self.state.metadata_override = None
        self.state.requests.clear()
        self.command("pull", self.state.repo, "--revision", self.state.commit, "--file", Q4, "--file", "config.json")
        self.assertEqual(sum(r["path"].startswith("/api/") for r in self.state.requests), 1)
        self.assertEqual(sum("/resolve/" in r["path"] for r in self.state.requests), 2)
        self.assertEqual(self.openface.read_bytes(), b"x" * len(GGUF))

    def test_cached_metadata_must_still_be_valid_public_and_match_the_requested_commit(self):
        self.command("pull", self.state.repo)
        cached = PublicHub(self.cache, self.url)._metadata_path(self.state.repo, self.state.commit)
        self.state.requests.clear()
        for invalid in (b"{", {"private": True}, {"gated": True}, {"id": "other/repo"}, {"sha": "f" * 40}):
            with self.subTest(invalid=invalid):
                data = invalid if isinstance(invalid, bytes) else json.dumps(self.state.metadata() | invalid).encode()
                cached.write_bytes(data)
                self.command("pull", self.pin, expected=1)
        self.assertFalse(self.state.requests)

    def test_metadata_conflict_cannot_replace_a_prior_sha256_pin(self):
        original = self.command("pull", self.state.repo, "--list")
        self.state.files[Q4] += b"changed"
        self.state.requests.clear()
        self.command("pull", self.pin, "--sha256", SUM, expected=1)
        saved = self.command("pull", self.state.repo, "--revision", self.state.commit, "--list", "--offline")
        self.assertEqual(saved, original)
        self.assertEqual(len(self.state.requests), 1)
        self.assertTrue(self.state.requests[0]["path"].startswith("/api/"))

    def test_installed_catalogue_allows_a_first_offline_fit_but_never_synthesizes_main(self):
        repo = "unsloth/Qwen3.5-4B-GGUF"
        commit = "e87f176479d0855a907a41277aca2f8ee7a09523"
        with patch.object(PublicHub, "_connect", side_effect=AssertionError("network access")):
            result = self.command("fit", repo.lower(), "--revision", commit, "--offline", "--memory", "gpu:8")
            self.assertEqual(result["metadata"], "bundled-subset")
            self.assertEqual(result["file"]["path"], "Qwen3.5-4B-Q8_0.gguf")
            self.command("fit", repo, "--offline", "--memory", "gpu:8", expected=1)
            self.command("fit", repo, "--revision", "0" * 40, "--offline", "--memory", "gpu:8", expected=1)
            self.command("pull", repo, "--revision", commit, "--offline", expected=1)

    def test_first_use_checks_local_bytes_against_package_pins_without_faking_a_listing(self):
        self.openface.parent.mkdir(parents=True)
        self.openface.write_bytes(b"x" * len(GGUF))
        args = ("pull", self.state.repo, "--revision", self.state.commit)
        pins = {(Q4, SUM): {"bytes": len(GGUF)}}
        with (patch("modelswarm.fit.catalogue_files", return_value=pins),
              patch.object(PublicHub, "_connect", side_effect=AssertionError("network access"))):
            self.command("pull", self.pin, "--offline", expected=1)
            self.openface.write_bytes(GGUF)
            self.command("pull", self.pin, "--sha256", "0" * 64, expected=1)
            result = self.command("pull", self.pin, "--sha256", SUM)
            self.assertEqual(result["metadata"], "bundled-subset")
            self.assertEqual((Path(result["snapshot"]) / Q4).read_bytes(), GGUF)
            self.assertEqual(result, self.command(*args, "--offline", "--sha256", SUM))
            self.assertEqual(self.command(*args, "--offline", "--list")["metadata"], "bundled-subset")
            self.assertFalse((PublicHub(self.cache, self.url).cache / "models").exists())
        full = self.command(*args, "--list")
        self.assertNotIn("metadata", full)
        self.assertEqual(len(full["available"]), 2)

    def test_missing_catalogue_file_requires_fresh_access_and_matching_public_bytes(self):
        pins = {(Q4, SUM): {"bytes": len(GGUF)}}
        with patch("modelswarm.fit.catalogue_files", return_value=pins):
            self.state.metadata_override = self.state.metadata() | {"gated": True}
            self.command("pull", self.pin, expected=1)
            self.state.metadata_override = None
            self.state.files[Q4] += b"drift"
            self.command("pull", self.pin, expected=1)
            self.assertTrue(all(r["path"].startswith("/api/") for r in self.state.requests))
            self.state.files[Q4] = GGUF
            self.state.requests.clear()
            result = self.command("pull", self.pin)
            self.assertEqual(result["verified"][0]["sha256"], SUM)
            self.assertEqual(sum("/resolve/" in r["path"] for r in self.state.requests), 1)
            self.assertEqual(sum(r["path"].startswith("/api/") for r in self.state.requests), 1)
