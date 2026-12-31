"""Loopback-only tests of public Hub downloads and installed-runtime contracts."""

from contextlib import redirect_stderr, redirect_stdout
import hashlib
import io
import json
import os
from pathlib import Path
import struct
import subprocess
import tempfile
import threading
import time
from types import SimpleNamespace
import unittest
from unittest.mock import patch

from modelswarm.cache import release_lock
from modelswarm.cli import main
from modelswarm.engine import describe_file
from modelswarm.manifest import SCHEMA, encode_manifest
from modelswarm.upstream import PublicHub, UpstreamError, parse_model_ref
from test_upstream import public_hub_fixture


Q4 = "weights/demo-Q4_K_M.gguf"
Q8 = "weights/demo-Q8_0.gguf"
GGUF = b"GGUF" + struct.pack("<IQQ", 3, 0, 0)
SUM = hashlib.sha256(GGUF).hexdigest()
MIB = 1024 * 1024


class ModelRefTests(unittest.TestCase):
    def test_public_urls_and_ids_are_parsed_without_contacting_the_hub(self):
        for value, revision, path in (
            ("org/name", "main", None),
            ("https://huggingface.co/org/name/", "main", None),
            ("https://huggingface.co/org/name#how-to-run", "main", None),
            ("https://huggingface.co/org/name/tree/release", "release", None),
            ("https://hf.co/org/name/resolve/refs%2Fpr%2F7/dir/A%20B.gguf?download=true", "refs/pr/7", "dir/A B.gguf"),
            ("https://huggingface.co/org/name/blob/v1/f.gguf", "v1", "f.gguf"),
        ):
            with self.subTest(value=value):
                self.assertEqual(parse_model_ref(value), ("org/name", revision, path))
        self.assertEqual(parse_model_ref("org/name", "v2"), ("org/name", "v2", None))
        with self.assertRaisesRegex(ValueError, "conflicts"):
            parse_model_ref("https://huggingface.co/org/name/blob/v1/model.gguf", "v2")

    def test_reject_other_origins_non_models_traversal_and_ambiguous_file_urls(self):
        values = (
            "org/../name", "https://huggingface.co.different.org/org/name",
            "https://token@huggingface.co/org/name", "http://huggingface.co/org/name",
            "https://huggingface.co:123/org/name", "https://huggingface.co/spaces/org/name",
            "https://huggingface.co/datasets/org/name", "https://huggingface.co/org/name/tree/main/dir",
            "https://huggingface.co/org/name/blob/main", "https://huggingface.co/org/name/resolve/%2e%2e/w.gguf",
            "https://huggingface.co/org/name/resolve/main/%2e%2e%2Fw.gguf",
            "https://huggingface.co/org/name/blob/main/weights%5cf.gguf",
        )
        for value in values:
            with self.subTest(value=value), self.assertRaises((ValueError, UpstreamError)):
                parse_model_ref(value)


class SingleTurnTests(unittest.TestCase):
    def test_only_the_final_answer_counts_even_if_the_output_was_truncated(self):
        from modelswarm.completion import final_answer
        self.assertEqual(final_answer("<think>Jupiter"), "")
        self.assertEqual(final_answer("<think>Jupiter</think>\nSaturn. [end of text]"), "Saturn.")
        self.assertEqual(final_answer("Paris [end of text]"), "Paris")
        self.assertEqual(final_answer("<|channel>thought\nJupiter"), "")
        self.assertEqual(final_answer("<|channel>thought\nJupiter<channel|>Saturn. [end of text]"), "Saturn.")

    def test_use_text_template_only_for_matching_architecture(self):
        from modelswarm.completion import completion_options
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp) / "model.gguf"
            for arch in (b"llama", b"qwen2", b"qwen35", b"qwen35moe", b"gemma4", b"gemma3"):
                path.write_bytes(b"GGUF" + struct.pack("<IQQQ", 3, 1, 1, 20) + b"general.architecture"
                                 + struct.pack("<IQ", 8, len(arch)) + arch)
                options = completion_options(path)
                if arch in (b"qwen35", b"qwen35moe"):
                    self.assertIn("<think>\\n\\n</think>", options[-1])
                elif arch == b"gemma4":
                    self.assertEqual(options[:2], ["--jinja", "--chat-template"])
                    self.assertIn("<|turn>model\\n", options[-1])
                    self.assertNotIn("<|think|>", options[-1])
                else:
                    self.assertEqual(options, [])


class HubTests(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory())).resolve()
        self.home, self.cache = self.root / "home", self.root / "cache"
        self.enterContext(patch("modelswarm.hub.Path.home", return_value=self.home))
        self.enterContext(patch.dict(os.environ, {"HF_HUB_CACHE": str(self.home / "hf"),
                                                "OLLAMA_MODELS": str(self.home / "ollama")}))
        self.url, self.state = self.enterContext(public_hub_fixture(
            {Q4: GGUF, Q8: GGUF + b"extra", "mmproj-demo.gguf": GGUF + b"vision",
             "config.json": b"{}", "README.md": b"Documentation", "tool.py": b"exit(1)"},
            {Q4, Q8, "mmproj-demo.gguf"}))
        self.enterContext(patch("modelswarm.hub.PublicHub", lambda cache, **kwargs: PublicHub(cache, self.url, **kwargs)))

    def command(self, *args, expected=0):
        stdout, stderr = io.StringIO(), io.StringIO()
        with redirect_stdout(stdout), redirect_stderr(stderr):
            status = main([*args, "--cache-dir", str(self.cache)])
        output = stdout.getvalue()
        self.assertEqual(status, expected, output + stderr.getvalue())
        if args[0] == "run":
            self.assertEqual(output, "")
            return stderr.getvalue()
        return json.loads(output)

    def payloads(self):
        return [item for item in self.state.requests if "/resolve/" in item["path"]]

    def test_list_then_default_only_fetches_q4_pinned_to_resolved_revision(self):
        result = self.command("pull", self.state.repo, "--list")
        self.assertEqual(result["revision"], self.state.commit)
        self.assertEqual(result["available"][0], {"path": Q4, "bytes": len(GGUF), "sha256": SUM})
        self.assertNotIn("tool.py", [item["path"] for item in result["available"]])
        self.assertFalse(self.payloads())
        result = self.command("pull", self.state.repo)
        self.assertFalse(result["signed"])
        self.assertEqual(result["files"], [Q4])
        path = Path(result["snapshot"]) / Q4
        self.assertEqual(path.read_bytes(), GGUF)
        self.assertFalse(path.is_symlink())
        self.assertEqual([item["path"] for item in self.payloads()],
                         [f"/{self.state.repo}/resolve/{self.state.commit}/{Q4}"])

    def test_url_pins_path_sha_and_revision_and_rejects_conflicts_before_payload(self):
        url = f"https://huggingface.co/{self.state.repo}/blob/{self.state.commit}/{Q8}?download=true"
        for extra in (["--sha256", SUM], ["--file", Q4], ["--revision", "main"],
                      ["--list"], ["--sha256", "bad"], ["--manifest-sha256", SUM]):
            with self.subTest(extra=extra):
                self.assertFalse(self.command("pull", url, *extra, expected=1)["ok"])
        self.assertFalse(self.payloads())
        digest = hashlib.sha256(self.state.files[Q8]).hexdigest()
        result = self.command("pull", url, "--sha256", digest)
        self.assertEqual(result["files"], [Q8])
        self.assertEqual((Path(result["snapshot"]) / Q8).read_bytes(), GGUF + b"extra")

    def test_discovers_safe_non_gguf_data_and_respects_explicit_selection(self):
        self.state.files = {"config.json": b"{}", "sub/README.md": b"model", "weights.bin": b"opaque", "code.py": b"test"}
        result = self.command("pull", self.state.repo)
        self.assertEqual(result["files"], ["config.json", "sub/README.md"])
        self.assertEqual(len(self.payloads()), 2)
        for filename in ("weights.bin", "code.py", "missing", "../x"):
            self.command("pull", self.state.repo, "--file", filename, expected=1)
        self.assertEqual(len(self.payloads()), 2)
        self.state.files["config.json"] = b'not-json'
        self.command("pull", self.state.repo, "--file", "config.json", expected=1)

    def test_untrusted_formats_cannot_reach_the_runtime(self):
        with patch("modelswarm.runtime.shutil.which", return_value="llama-cli"), patch("modelswarm.runtime.launch") as launch:
            shard = "demo-00001-of-00002.gguf"
            self.state.files[shard] = GGUF
            self.state.lfs_paths.add(shard)
            for filename in ("tool.py", "mmproj-demo.gguf", "config.json", shard):
                self.command("run", self.state.repo, "--file", filename, expected=1)
            self.assertFalse(self.payloads())
            for fake in (b"#!bad" + bytes(30), b"MZ" + bytes(30), b"GGUF" + bytes(30)):
                self.state.files[Q4] = fake
                self.command("run", self.state.repo, "--file", Q4, expected=1)
            self.assertFalse(launch.called)
            self.assertFalse(list(self.cache.rglob("snapshots")))

    def test_a_split_model_is_one_choice_and_runs_from_its_first_part(self):
        parts = ["big/demo-Q5_K_M-00001-of-00002.gguf", "big/demo-Q5_K_M-00002-of-00002.gguf"]
        for number, path in enumerate(parts):
            self.state.files[path] = GGUF + bytes([number])
            self.state.lfs_paths.add(path)
        with patch("modelswarm.runtime.shutil.which", return_value="llama-cli"), patch("modelswarm.runtime.launch") as launch:
            # The address that the site puts in its command: one file at one commit.
            self.command("run", f"https://huggingface.co/{self.state.repo}/blob/{self.state.commit}/{parts[0]}", "--prompt", "hi")
            result = launch.call_args.args[2]
            self.assertEqual(result["files"], parts)
            self.assertTrue(all((Path(result["snapshot"]) / path).is_file() for path in parts))
            launch.reset_mock()
            # Rejected before a download: the wrong part, and runtimes or reports that take one file.
            self.command("run", self.state.repo, "--file", parts[1], expected=1)
            self.command("run", self.state.repo, "--file", parts[0], "--runtime", "ollama", expected=1)
            refused = self.command("run", self.state.repo, "--file", parts[0], "--report", str(self.root / "r.json"), "--sample", "planet-v1", expected=1)
            self.assertIn("--report and --share cover single-file models", refused)
            self.assertFalse(launch.called)
        with patch("modelswarm.runtime.subprocess.run", return_value=subprocess.CompletedProcess([], 0)) as process:
            with patch("modelswarm.runtime.shutil.which", return_value="/bin/llama-completion"):
                self.command("run", self.state.repo, "--file", parts[0], "--sample", "planet-v1", "--offline",
                             "--revision", self.state.commit)
            command = process.call_args.args[0]
            self.assertTrue(Path(command[command.index("-m") + 1]).as_posix().endswith(parts[0]))
        choice = self.command("fit", self.state.repo, "--memory", "gpu:16", "--file", parts[0])["file"]
        self.assertEqual((choice["bytes"], [part["path"] for part in choice["parts"]]), (2 * len(GGUF) + 2, parts))

    def test_a_hash_pins_a_split_model_only_with_its_commit(self):
        parts = ["demo-Q5_K_M-00001-of-00002.gguf", "demo-Q5_K_M-00002-of-00002.gguf"]
        for number, path in enumerate(parts):
            self.state.files[path] = GGUF + b"part" + bytes([number])
            self.state.lfs_paths.add(path)
        digest = hashlib.sha256(self.state.files[parts[0]]).hexdigest()
        with patch("modelswarm.runtime.shutil.which", return_value="llama-cli"), patch("modelswarm.runtime.launch") as launch:
            for chosen in ([], ["--file", parts[0]], ["--revision", "main"]):
                refused = self.command("run", self.state.repo, *chosen, "--sha256", digest, expected=1)
                self.assertIn(f"--revision {self.state.commit}", refused)
            self.assertFalse(launch.called)
            self.assertFalse(self.payloads())
            self.command("run", self.state.repo, "--sha256", digest, "--revision", self.state.commit)
            self.assertEqual(launch.call_args.args[2]["files"], parts)

    def test_fit_skips_split_models_when_the_run_needs_one_file(self):
        self.state.files.pop(Q8)
        parts = ["demo-Q8_0-00001-of-00002.gguf", "demo-Q8_0-00002-of-00002.gguf"]
        for number, path in enumerate(parts):
            self.state.files[path] = GGUF + bytes([number])
            self.state.lfs_paths.add(path)
        fit = ("run", self.state.repo, "--fit", "gpu:16", "--sample", "planet-v1")
        with patch("modelswarm.runtime.shutil.which", return_value="/bin/tool"), patch("modelswarm.runtime.launch") as launch:
            for args, files in (((), parts), (("--runtime", "ollama"), [Q4]), (("--runtime", "lmstudio"), [Q4]),
                                (("--report", str(self.root / "r.json")), [Q4])):
                with self.subTest(args=args):
                    self.command(*fit, *args)
                    self.assertEqual(launch.call_args.args[2]["files"], files)

    def test_split_and_mtp_files_do_not_change_an_obvious_default(self):
        split = ["big/demo-Q4_K_M-00001-of-00002.gguf", "big/demo-Q4_K_M-00002-of-00002.gguf"]
        mtp, q6 = "demo-MTP-Q4_K_M.gguf", "demo-Q6_K.gguf"
        for names, expected in (([Q4, Q8, mtp], [Q4]), ([Q4, *split], [Q4]), ([Q8, *split], [Q8]), ([Q8, mtp], [Q8]),
                                ([Q8, q6, *split], split), (["demo-Q4_K_M-mtp.gguf", "demo-Q8_0-mtp.gguf"], ["demo-Q4_K_M-mtp.gguf"]),
                                ([Q8, q6, mtp], [mtp]), (split, split), ([Q8, q6], None)):
            with self.subTest(names=names):
                self.state.files = {name: GGUF + name.encode() for name in names}
                self.state.lfs_paths = set(names)
                result = self.command("pull", self.state.repo, expected=0 if expected else 1)
                self.assertEqual(result.get("files"), expected)
        self.state.files = {name: GGUF + name.encode() for name in [Q8, *split]}
        self.state.lfs_paths = set(self.state.files)
        with patch("modelswarm.runtime.shutil.which", return_value="/bin/tool"), patch("modelswarm.runtime.launch") as launch:
            for args in (("--runtime", "ollama"), ("--runtime", "lmstudio"), ("--report", str(self.root / "r.json"))):
                self.command("run", self.state.repo, "--sample", "planet-v1", *args)
                self.assertEqual(launch.call_args.args[2]["files"], [Q8])

    def test_offline_pull_rechecks_bytes_and_does_not_resolve_aliases_online(self):
        result = self.command("pull", self.state.repo)
        count = len(self.state.requests)
        with patch.object(PublicHub, "_connect", side_effect=AssertionError("network access")):
            for args in ([], ["--revision", self.state.commit, "--sha256", SUM]):
                self.assertEqual(self.command("pull", self.state.repo, "--offline", *args), result)
            self.command("pull", self.state.repo, "--offline", "--file", Q8, expected=1)
            self.command("pull", self.state.repo, "--offline", "--revision", "v2", expected=1)
            path = Path(result["snapshot"]) / Q4
            path.write_bytes(b"x" * len(GGUF))
            self.command("pull", self.state.repo, "--offline", expected=1)
        self.assertEqual(len(self.state.requests), count)

    def test_disk_full_while_writing_does_not_trigger_network_retries(self):
        import errno
        client = PublicHub(self.cache, self.url)
        meta = client.metadata(self.state.repo)
        with self.assertRaises(OSError) as raised:
            with client._response(self.url+"/"+self.state.repo+"/resolve/"+meta.commit+"/"+Q4, time.monotonic()+20):
                raise OSError(errno.ENOSPC, "No space left on device")
        self.assertEqual(raised.exception.errno, errno.ENOSPC)

    def test_existing_hf_bytes_are_checked_before_reuse_and_left_independent(self):
        hf = self.home / "hf/models--fixture--public/blobs" / SUM
        hf.parent.mkdir(parents=True)
        hf.write_bytes(GGUF)
        client = PublicHub(self.cache, self.url)
        partial = client.partial_path(client.metadata(self.state.repo).files[Q4])
        partial.parent.mkdir(parents=True, exist_ok=True)
        partial.write_bytes(GGUF[:8])
        result = self.command("pull", self.state.repo, "--file", Q4, "--sha256", SUM)
        self.assertFalse(self.payloads())
        self.assertFalse(partial.exists())
        dest = Path(result["snapshot"]) / Q4
        self.assertFalse(dest.samefile(hf))
        self.assertEqual(dest.read_bytes(), GGUF)
        wrong = self.home / "ollama/blobs" / ("sha256-" + hashlib.sha256(GGUF + b"extra").hexdigest())
        wrong.parent.mkdir(parents=True)
        wrong.write_bytes(GGUF + b"wrong")
        self.command("pull", self.state.repo, "--file", Q8)
        self.assertEqual(len(self.payloads()), 1)
        self.assertEqual(wrong.read_bytes(), GGUF + b"wrong")

    def test_local_manifests_and_peer_or_pin_options_cannot_become_unsigned_hub_pulls(self):
        for args in (["./fixture/public"], ["fixture/file.json"], [self.state.repo, "--peer", "127.0.0.1:9999"],
                     [self.state.repo, "--publisher", "bad"], [self.state.repo, "--manifest-sha256", SUM],
                     ["pkc://invalid", "--offline"], ["file.json", "--sha256", SUM]):
            self.command("pull", *args, expected=1)
        self.assertFalse(self.state.requests)

    def test_resume_rehashes_kept_prefix_and_verifies_complete_file(self):
        payload = self.state.files[Q4] = GGUF + b"a" * (2 * MIB)
        cancel = threading.Event()
        hub = PublicHub(self.cache, self.url, cancel=cancel)
        seen = []

        def interrupt(count, total):
            seen.append((count, total))
            if count >= MIB:
                cancel.set()

        with self.assertRaisesRegex(UpstreamError, "cancelled"):
            hub.obtain(self.state.repo, self.state.commit, Q4, resume=True, progress=interrupt)
        self.assertEqual(seen[-1], (MIB, len(payload)))
        self.assertFalse(list((hub.cache / "blobs").iterdir()))
        partial, = (hub.cache / "partial").glob("*.part")
        self.assertEqual(partial.stat().st_size, MIB)
        cancel.clear()
        self.state.ranges = "mismatch"
        with self.assertRaisesRegex(UpstreamError, "byte range"):
            hub.obtain(self.state.repo, self.state.commit, Q4, resume=True)
        self.assertEqual(partial.stat().st_size, MIB)
        self.state.ranges = "accept"
        with release_lock(partial.parent, partial.stem), self.assertRaisesRegex(ValueError, "another pull"):
            hub.obtain(self.state.repo, self.state.commit, Q4, resume=True)
        blob, _ = PublicHub(self.cache, self.url).obtain(self.state.repo, self.state.commit, Q4, resume=True)
        self.assertEqual(self.payloads()[-1]["headers"]["Range"], f"bytes={MIB}-")
        self.assertEqual(blob.read_bytes(), payload)
        self.assertFalse(partial.exists())

    def test_incomplete_body_resumes_automatically(self):
        self.state.files[Q4] = GGUF + b"z" * (2 * MIB)
        self.state.truncate_once = MIB
        result = self.command("pull", self.state.repo, "--file", Q4)
        self.assertEqual([item["headers"].get("Range") for item in self.payloads()], [None, f"bytes={MIB}-"])
        self.assertEqual((Path(result["snapshot"]) / Q4).read_bytes(), self.state.files[Q4])

    def test_disk_check_counts_existing_partial_before_requesting_the_remainder(self):
        hub = PublicHub(self.cache, self.url)
        file = hub.metadata(self.state.repo).files[Q4]
        partial = hub.partial_path(file)
        with patch("modelswarm.upstream.shutil.disk_usage", return_value=SimpleNamespace(free=len(GGUF) - 5)):
            with self.assertRaisesRegex(ValueError, "disk space"):
                hub.obtain(self.state.repo, self.state.commit, Q4, resume=True)
            self.assertFalse(self.payloads())
            partial.write_bytes(GGUF[:5])
            blob, _ = hub.obtain(self.state.repo, self.state.commit, Q4, resume=True)
            self.assertEqual(blob.read_bytes(), GGUF)
            self.assertEqual(self.payloads()[-1]["headers"]["Range"], "bytes=5-")

    def test_disk_check_budgets_all_distinct_files_before_the_first_transfer(self):
        with patch("modelswarm.upstream.shutil.disk_usage", return_value=SimpleNamespace(free=len(self.state.files[Q8]))):
            result = self.command("pull", self.state.repo, "--file", Q4, "--file", Q8, expected=1)
            self.assertIn("disk space", result["error"])
            self.assertFalse(self.payloads())
            self.command("pull", self.state.repo, "--file", Q4)
            self.command("pull", self.state.repo, "--file", Q4, "--file", Q8)
            self.assertEqual(len(self.payloads()), 2)

    def test_another_pull_finishing_just_before_locking_is_rechecked_and_reused(self):
        hub = PublicHub(self.cache, self.url)
        file = hub.metadata(self.state.repo).files[Q4]

        def publish(directory, name):
            hub.blob_path(file).write_bytes(GGUF)
            return release_lock(directory, name)

        with patch("modelswarm.upstream.release_lock", side_effect=publish):
            blob, _ = hub.obtain(self.state.repo, self.state.commit, Q4, resume=True)
        self.assertEqual(blob.read_bytes(), GGUF)
        self.assertFalse(self.payloads())
        self.assertFalse(hub.partial_path(file).exists())

    def test_invalid_partial_or_ignored_range_never_publishes_bad_bytes(self):
        hub = PublicHub(self.cache, self.url)
        partial = hub.cache / "partial" / f"sha256-{SUM}.part"
        partial.parent.mkdir(parents=True)
        partial.write_bytes(b"bad")
        with self.assertRaisesRegex(UpstreamError, "digest"):
            hub.obtain(self.state.repo, self.state.commit, Q4, resume=True)
        self.assertFalse(list((hub.cache / "blobs").iterdir()))
        self.assertEqual(partial.stat().st_size, 0)
        partial.write_bytes(b"bad")
        self.state.ranges = "ignore"
        blob, _ = hub.obtain(self.state.repo, self.state.commit, Q4, resume=True)
        self.assertEqual(blob.read_bytes(), GGUF)

    def test_existing_snapshot_and_linked_partial_are_never_overwritten(self):
        hub = PublicHub(self.cache, self.url)
        partial = hub.cache / "partial" / f"sha256-{SUM}.part"
        partial.parent.mkdir(parents=True)
        target = self.root / "user"
        target.write_bytes(b"preserve")
        os.link(target, partial)
        with self.assertRaisesRegex(ValueError, "regular private file"):
            hub.obtain(self.state.repo, self.state.commit, Q4, resume=True)
        self.assertFalse(self.payloads())
        partial.unlink()
        snapshot = hub.cache / "models--fixture--public/snapshots" / self.state.commit / Q4
        snapshot.parent.mkdir(parents=True)
        os.link(target, snapshot)
        self.command("pull", self.state.repo, "--file", Q4, expected=1)
        self.assertEqual(target.read_bytes(), b"preserve")

    def test_runtime_and_options_are_checked_before_download(self):
        with patch("modelswarm.runtime.shutil.which", return_value=None):
            message = self.command("run", self.state.repo, expected=1)
            self.assertIn("PATH", message)
        for args in (["--context", "0"], ["--gpu-layers", "-1"], ["--max-tokens", "-1"], ["--max-tokens", "24"],
                     ["--runtime", "ollama", "--cache-type", "q8_0"]):
            self.command("run", self.state.repo, *args, expected=1)
        self.assertFalse(self.state.requests)

    def test_llama_cpp_runs_verified_path_with_explicit_settings_and_private_prompt(self):
        prompts = []

        def invoke(command, **kwargs):
            self.assertEqual(command[0], "llama-completion")
            self.assertIn("--offline", command)
            self.assertNotIn("secret", str(command))
            self.assertNotIn("LLAMA_ARG_HF_REPO", kwargs["env"])
            for flag, expected in (("-c", "8192"), ("-n", "16"), ("--gpu-layers", "0"), ("--temp", "0"), ("--reasoning", "off"),
                                   ("--cache-type-k", "q8_0"), ("--cache-type-v", "q8_0")):
                self.assertEqual(command[command.index(flag) + 1], expected)
            self.assertEqual(Path(command[command.index("-m") + 1]).read_bytes(), GGUF)
            prompts.append(Path(command[command.index("-f") + 1]))
            self.assertEqual(prompts[-1].read_text(), "secret")
            return subprocess.CompletedProcess(command, 0)

        with (patch("modelswarm.runtime.shutil.which", side_effect=lambda name: name),
              patch.dict(os.environ, {"LLAMA_ARG_HF_REPO": "unselected"}),
              patch("modelswarm.runtime.subprocess.run", side_effect=invoke), patch("sys.stdin", io.StringIO("secret"))):
            self.command("run", self.state.repo, "--prompt", "-", "--sha256", SUM, "--context", "8192",
                         "--gpu-layers", "0", "--cache-type", "q8_0", "--max-tokens", "16")
        self.assertFalse(prompts[0].exists())

    def test_llama_cpp_offline_chat_prefers_completion_and_falls_back_to_cli(self):
        self.command("pull", self.state.repo)
        for completion in (True, False):
            with (patch("modelswarm.runtime.shutil.which", side_effect=lambda name: name if completion or name == "llama-cli" else None),
                  patch("modelswarm.runtime.subprocess.run", return_value=subprocess.CompletedProcess([], 0)) as launch):
                self.command("run", self.state.repo, "--offline")
                command = launch.call_args.args[0]
                self.assertEqual(command[0], "llama-completion" if completion else "llama-cli")
                self.assertIn("--offline", command)
                self.assertEqual("--interactive-first" in command, completion)
                self.assertNotIn("-n", command)

    def release(self, paths=(Q4, "config.json")):
        files = []
        for path in paths:
            local = self.root / path
            local.parent.mkdir(parents=True, exist_ok=True)
            local.write_bytes(self.state.files[path])
            files.append(describe_file(local, path, "gguf" if path.endswith(".gguf") else "json", []))
        manifest = {"schema": SCHEMA, "name": self.state.repo, "version": "v1", "license": "MIT", "files": files}
        digest = hashlib.sha256(encode_manifest(manifest)).hexdigest()
        return manifest, digest, {"signed": True, "publisher": "publisher-id"}

    def test_signed_bundle_reuses_pinned_hub_bytes_offline_and_rechecks_signed_snapshot(self):
        args = ("run", "release.modelswarm", "--publisher", "publisher-id", "--offline", "--sha256", SUM)
        release = self.release()
        with (patch("modelswarm.portable.read_bundle", return_value=release) as verify,
              patch("modelswarm.runtime.shutil.which", return_value="llama-completion"),
              patch("modelswarm.runtime.subprocess.run", return_value=subprocess.CompletedProcess([], 0)) as invoke,
              patch("modelswarm.cli.download_file", side_effect=AssertionError("no signed network transfer"))):
            self.assertIn("not available offline", self.command(*args, expected=1))
            self.assertFalse(invoke.called)
            hub = self.command("pull", self.state.repo)
            self.command(*args, "--prompt", "hello")
            command = invoke.call_args.args[0]
            self.assertEqual(command[command.index("-n") + 1], "128")
            path = Path(command[command.index("-m") + 1])
            self.assertEqual(path.read_bytes(), GGUF)
            self.assertEqual(path.parents[1].name, release[1][:40])
            self.assertFalse((path.parents[1] / "config.json").exists())
            self.assertFalse(path.samefile(Path(hub["snapshot"]) / Q4))
            self.command(*args, "--file", Q4)
            path.write_bytes(b"x" * len(GGUF))
            self.assertIn("SHA-256", self.command(*args, expected=1))
            self.assertEqual(invoke.call_count, 2)
            self.assertEqual(verify.call_count, 4)
            self.assertEqual(len(self.payloads()), 1)

    def test_pkc_run_reuses_the_verified_release_resolver_and_never_enables_discovery(self):
        release = self.release()
        url = "pkc://publisher-id/fixture/public@v1#record"
        with (patch("modelswarm.releases.resolve", return_value=release) as resolve,
              patch("modelswarm.runtime.shutil.which", return_value="ollama"),
              patch("modelswarm.cli.download_file", return_value=self.root / Q4) as transfer,
              patch("modelswarm.runtime.subprocess.run", return_value=subprocess.CompletedProcess([], 0)) as invoke):
            self.command("run", url, "--offline", expected=1)
            self.command("run", url, "--publisher", "who", expected=1)
            resolve.assert_not_called()
            self.command("run", url, "--manifest-sha256", "0" * 64, expected=1)
            transfer.assert_not_called()
            self.command("run", url, "--rpc", "ws://127.0.0.1:1234", "--manifest-sha256", release[1],
                         "--sha256", SUM, "--runtime", "ollama")
            resolve.assert_called_with(url, rpc="ws://127.0.0.1:1234", timeout=120, allow_local=False)
            self.assertFalse(transfer.call_args.kwargs["discovery"])
            self.assertFalse(transfer.call_args.kwargs["allow_local_sources"])
            self.assertEqual(transfer.call_args.kwargs["peers"], [])
            self.assertEqual(invoke.call_count, 2)
            self.assertFalse(self.state.requests)

    def test_signed_runs_reject_ambiguous_or_unsigned_selections_before_downloading(self):
        release = self.release((Q4, Q8, "mmproj-demo.gguf", "config.json"))
        args = ("run", "release.modelswarm", "--publisher", "publisher-id")
        with (patch("modelswarm.portable.read_bundle", return_value=release) as verify,
              patch("modelswarm.runtime.shutil.which", return_value="llama-cli"),
              patch("modelswarm.runtime.launch") as launch, patch("modelswarm.cli.download_file") as transfer):
            for extra in ([], ["--file", Q4, "--file", Q8], ["--file", "mmproj-demo.gguf"], ["--file", "config.json"],
                          ["--file", Q4, "--sha256", "0" * 64], ["--revision", "main"]):
                self.command(*args, *extra, expected=1)
            self.command("run", "release.json", expected=1)
            self.command("run", "path/release.modelswarm", expected=1)
            verify.side_effect = ValueError("publisher mismatch")
            self.command(*args, "--file", Q4, expected=1)
            self.assertFalse(self.state.requests)
            launch.assert_not_called()
            transfer.assert_not_called()

    def test_ollama_uses_a_fixed_local_gguf_and_forces_loopback(self):
        called = []

        def invoke(command, **kwargs):
            called.append(command)
            self.assertEqual(kwargs["env"]["OLLAMA_HOST"], "127.0.0.1:11434")
            if command[1] == "create":
                spec = Path(command[-1])
                self.assertEqual(spec.read_text(), "FROM ./weights.gguf\nPARAMETER num_ctx 2048\n")
                self.assertEqual((spec.parent / "weights.gguf").read_bytes(), GGUF)
            else:
                self.assertEqual(kwargs["input"], "hello")
            return subprocess.CompletedProcess(command, 0)

        with (patch("modelswarm.runtime.shutil.which", return_value="ollama"),
              patch.dict(os.environ, {"OLLAMA_HOST": "example.test"}),
              patch("modelswarm.runtime.subprocess.run", side_effect=invoke)):
            self.command("run", self.state.repo, "--runtime", "ollama", "--context", "2048", "--prompt", "hello")
        self.assertEqual(called[-1], ["ollama", "run", called[0][2]])

    def test_lms_import_and_repeat_require_exact_file_and_private_local_load(self):
        target = self.root / "modelswarm" / SUM / Path(Q4).name
        target.parent.mkdir(parents=True)
        called = []

        def invoke(command, **kwargs):
            called.append(command)
            if command[1] == "import":
                self.assertIn("--hard-link", command)
                self.assertFalse(Path(command[2]).is_symlink())
                if target.exists():
                    return subprocess.CompletedProcess(command, 1, "", f"Target file already exists: {target}\n")
                os.link(command[2], target)
            return subprocess.CompletedProcess(command, 0, "", "")

        with (patch("modelswarm.runtime.shutil.which", return_value="lms"),
              patch("modelswarm.runtime.subprocess.run", side_effect=invoke)):
            for _ in range(2):
                self.command("run", self.state.repo, "--runtime", "lmstudio", "--prompt", "hello")
                imports, load, chat, unload = called[-4:]
                self.assertEqual(load[2], f"modelswarm/{SUM}/{Path(Q4).name}")
                self.assertIn("--exact", load)
                self.assertIn("--local", load)
                self.assertEqual(chat[2], load[load.index("--identifier") + 1])
                self.assertEqual(unload[2], chat[2])
            with patch("modelswarm.portable.read_bundle", return_value=self.release()):
                self.command("run", "release.modelswarm", "--publisher", "publisher-id", "--offline", "--runtime", "lmstudio")
            self.assertEqual(len(called), 12)
            target.unlink()
            target.write_bytes(b"foreign file")
            self.command("run", self.state.repo, "--runtime", "lmstudio", expected=1)
            self.assertEqual(len(called), 13)
