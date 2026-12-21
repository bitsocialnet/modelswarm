"""Portable publisher records. No public network, real tokens or private user keys."""

import base64
from contextlib import chdir, redirect_stderr, redirect_stdout
import hashlib
import io
import json
import os
from pathlib import Path
import shutil
import sys
import tempfile
import unittest
from unittest.mock import MagicMock, patch

from modelswarm.cli import main
from modelswarm.manifest import load_manifest
from modelswarm.portable import MAX_BUNDLE_BYTES, _file_info, read_bundle
from modelswarm.releases import BRIDGE, bridge, read_key
from modelswarm.upstream import PublicHub, UpstreamFile, UpstreamModel
from test_cli import gguf, peers
from test_upstream import public_hub_fixture


def command(*args, expected=0):
    stdout = io.StringIO()
    with redirect_stdout(stdout), redirect_stderr(io.StringIO()):
        code = main([str(item) for item in args])
    result = json.loads(stdout.getvalue())
    if code != expected:
        raise AssertionError(result)
    return result


class BundleInputTests(unittest.TestCase):
    def test_publisher_badge_distinguishes_aliases_and_preserves_the_shared_thread(self):
        name, revision = "fixture/demo", "a" * 40
        cid, post, community = "Qm" + "a" * 44, "Qm" + "b" * 44, "12D3KooW" + "c" * 44
        links = set()
        for path in ("copy.gguf", "folder/copy.gguf"):
            entry = {"path": path, "size": 25, "sha256": "1" * 64, "pieces_root": "2" * 64, "format": "gguf",
                     "sources": [{"url": f"https://huggingface.co/{name}/resolve/{revision}/{path}"}]}
            data = _file_info(name, entry, cid, community=community, post=post)
            self.assertIn("&path=" + path.replace("/", "%2F"), data["model_link"])
            self.assertIn(f"&release={cid}&community={community}&post={post}#run-reports", data["badge_markdown"])
            self.assertNotIn("rpc", data["badge_markdown"])
            links.add(data["model_link"])
        self.assertEqual(len(links), 2)

    def test_windows_rejects_long_signed_paths_before_transfer(self):
        registry = MagicMock()
        registry.QueryValueEx.return_value = (0, 4)
        with (tempfile.TemporaryDirectory() as temp, patch.object(sys, "platform", "win32"),
              patch.dict(sys.modules, {"winreg": registry}), patch("modelswarm.hub.PublicHub"),
              patch("modelswarm.hub.cached_release_file", return_value=None),
              patch("modelswarm.portable.read_bundle") as bundle,
              patch("modelswarm.cli.download_file", side_effect=AssertionError("payload transfer"))):
            for path in ("nested/" * 26 + "tiny.gguf", "x" * 100 + ".gguf"):
                entry = {"path": path, "format": "gguf", "size": 123, "sha256": "a" * 64}
                manifest = {"name": "owner/repo", "version": "v1", "files": [entry]}
                bundle.return_value = manifest, "b" * 64, {"signed": True}
                error = command("pull", "release.modelswarm", "--publisher", "fixture",
                                "--cache-dir", temp, "--no-discovery", expected=1)
                self.assertIn("--cache-dir", error["error"])

    def test_windows_rejects_long_hub_signing_alias_before_download(self):
        registry = MagicMock()
        registry.QueryValueEx.return_value = (0, 4)
        with (tempfile.TemporaryDirectory() as temp, patch.object(sys, "platform", "win32"),
              patch.dict(sys.modules, {"winreg": registry}), patch("modelswarm.portable.read_key"),
              patch("modelswarm.portable.PublicHub") as factory):
            root, commit = Path(temp).resolve(), "a" * 40
            file = UpstreamFile("x" * 180 + ".gguf", 123, "0" * 64, "sha256")
            client = factory.return_value
            client.cache = root / ("cache" * 16)
            client.metadata.return_value = UpstreamModel("owner/repo", commit, {file.path: file})
            client.obtain.side_effect = AssertionError("payload transfer")
            error = command("sign", "--hub", "owner/repo", "--revision", commit, "--file", file.path,
                            "--key", "test.key", "--license", "MIT", "-o", root / "out", expected=1)
            self.assertIn("--cache-dir", error["error"])

    def test_literal_tilde_keeps_owner_keys_in_the_user_home(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp).resolve()
            home = root / "home"
            owner = "~/.config/modelswarm/test.key"
            private = "a" * 43
            with (chdir(root), patch.dict(os.environ, HOME=str(home), USERPROFILE=str(home)),
                  patch("modelswarm.releases.bridge", return_value={"privateKey": private, "publisher": "local"})):
                result = command("keygen", "-o", owner)
                self.assertEqual(Path(result["key_file"]), home / ".config/modelswarm/test.key")
                self.assertEqual(read_key(Path(owner)), private)

    def test_malformed_bundle_stops_before_bridge_or_cache(self):
        publisher = "12D3KooW" + "a" * 44
        with tempfile.TemporaryDirectory() as directory, patch("modelswarm.portable.bridge") as bridge:
            root = Path(directory)
            path = root / "release.modelswarm"
            for raw in (b"{}", b"[1, 2]", b"\xff", b"[[[" * 1024, b'{"cid":"x","cid":"y"}'):
                path.write_bytes(raw)
                error = command("pull", path, "--publisher", publisher, "--cache-dir", root / "cache", expected=1)
                self.assertIn("bundle", error["error"])
                self.assertFalse((root / "cache").exists())
            with path.open("wb") as stream:
                stream.truncate(MAX_BUNDLE_BYTES + 1)
            with self.assertRaisesRegex(ValueError, "exceeds"):
                read_bundle(path, publisher)
            bridge.assert_not_called()

    def test_setup_action_runs_immutable_install_in_packaged_bridge(self):
        with patch("modelswarm.portable.shutil.which", return_value="/test/corepack"), \
             patch("modelswarm.portable.subprocess.run") as install:
            install.return_value.returncode = 0
            command("setup-bridge")
            self.assertEqual(install.call_args.args[0], ["/test/corepack", "yarn", "install", "--immutable"])
            self.assertEqual(install.call_args.kwargs["cwd"], BRIDGE.parent)
            install.return_value.returncode = 1
            self.assertIn("could not install", command("setup-bridge", expected=1)["error"])

    def test_sign_requires_pinned_gguf_and_public_source_policy(self):
        with tempfile.TemporaryDirectory() as directory, patch("modelswarm.portable.read_key"), \
             patch("modelswarm.portable.PublicHub") as hub, patch("modelswarm.portable.bridge") as bridge:
            root = Path(directory)
            options = ["--key", root / "test.key", "-o", root / "bundle", "--license", "MIT"]
            rev = "a" * 40
            for url, args in [
                ("owner/repo", ["--file", "weights.gguf"]),
                ("owner/repo", ["--file", "weights.py", "--revision", rev]),
                ("owner/repo", ["--file", "x.gguf", "--file", "x.gguf", "--revision", rev]),
                (f"https://huggingface.co/owner/repo/blob/{rev}/weights.gguf", ["--file", "different.gguf"]),
                (f"https://huggingface.co/owner/repo/blob/{rev}/weights.gguf", ["--revision", "b" * 40]),
            ]:
                command("sign", "--hub", url, *options, *args, expected=1)
            source = root / "source"
            source.mkdir()
            gguf(source / "weights.gguf", 1024)
            manifest = root / "manifest.json"
            command("make", source, "-o", manifest, "--name", "test/tiny", "--license", "MIT", "--http-base", "http://127.0.0.1:9000")
            error = command("sign", manifest, "--key", root / "test.key", "-o", root / "out", expected=1)
            self.assertIn("HTTPS", error["error"])
            hub.assert_not_called()
            bridge.assert_not_called()


@unittest.skipUnless((BRIDGE.parent / "node_modules/@pkcprotocol/pkc-js").is_dir() and
                     (os.environ.get("MODELSWARM_NODE") or shutil.which("node")), "run modelswarm setup-bridge for PKC tests")
class PortableReleaseTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        temporary = tempfile.TemporaryDirectory()
        cls.addClassCleanup(temporary.cleanup)
        cls.root = Path(temporary.name).resolve()
        cls.key = cls.root / "test.key"
        cls.publisher = command("keygen", "-o", cls.key)["publisher"]
        cls.source = cls.root / "weights"
        cls.source.mkdir()
        cls.payload = cls.source / "tiny.gguf"
        gguf(cls.payload, 96 * 1024 + 123)
        cls.manifest = cls.root / "release.json"
        command("make", cls.source, "--name", "fixture/test", "--license", "MIT", "-o", cls.manifest)
        cls.bundle = cls.root / "release.modelswarm"
        with patch.dict(os.environ, MODELSWARM_RPC="invalid RPC, must never be accessed"):
            cls.release = command("sign", cls.manifest, "--key", cls.key, "-o", cls.bundle)

    def test_signed_transfer_takes_exact_bytes_only_from_opted_in_peer(self):
        self.assertFalse(self.release["published"])
        self.assertNotIn(read_key(self.key), self.bundle.read_text())
        self.assertEqual(self.release["publisher"], self.publisher)
        expected, digest = load_manifest(self.manifest)
        result = command("inspect", self.bundle, "--publisher", self.publisher, "--manifest-sha256", digest,
                         "--manifest-out", self.root / "export.json")
        self.assertEqual(result["record_cid"], self.release["record_cid"])
        self.assertEqual((self.root / "export.json").read_bytes(), self.manifest.read_bytes())
        command("sign", self.manifest, "--key", self.key, "-o", self.bundle, expected=1)
        with peers(expected, self.source) as (peer, handles):
            args = ["pull", self.bundle, "--publisher", self.publisher, "--cache-dir", self.root / "cache",
                    "--peer", peer, "--no-discovery", "--timeout", "10"]
            denied = command(*args, expected=1)
            self.assertIn("--allow-local-sources", denied["error"])
            self.assertEqual(sum(handle.status().total_payload_upload for handle in handles), 0)
            delivered = command(*args, "--allow-local-sources")
        self.assertTrue(delivered["signed"])
        self.assertEqual(delivered["publisher"], self.publisher)
        self.assertEqual((Path(delivered["snapshot"]) / "tiny.gguf").read_bytes(), self.payload.read_bytes())

    def test_sign_and_inspect_preserve_non_ascii_model_cards(self):
        card = self.root / "card-utf8.md"
        card.write_text("Résumé · こんにちは", encoding="utf-8")
        bundle = self.root / "utf8.modelswarm"
        result = command("sign", self.manifest, "--key", self.key, "--card", card, "-o", bundle)
        checked = command("inspect", bundle, "--publisher", self.publisher)
        self.assertEqual(result["record_cid"], checked["record_cid"])

    def test_wrong_signer_changed_manifest_and_unsigned_record_are_rejected(self):
        other = command("keygen", "-o", self.root / "other.key")["publisher"]
        with self.assertRaisesRegex(ValueError, "expected publisher"):
            read_bundle(self.bundle, other)
        with self.assertRaisesRegex(ValueError, "SHA-256"):
            read_bundle(self.bundle, self.publisher, "f" * 64)
        value = json.loads(self.bundle.read_text())
        replacement = base64.b64encode(self.manifest.read_bytes().replace(b"MIT", b"Apache")).decode()
        for change, publisher in (({"manifest": replacement}, self.publisher),
                                  ({"record": value["record"].replace("fixture/test", "wrong/test")}, self.publisher),
                                  ({"publisher": other}, other)):
            tampered = self.root / "tampered.modelswarm"
            tampered.write_text(json.dumps({**value, **change}, separators=(",", ":")) + "\n")
            with self.assertRaises(ValueError):
                read_bundle(tampered, publisher)

    def test_key_is_never_a_model_card(self):
        card = self.root / "card.md"
        card.write_text("A copied key\n" + self.key.read_text())
        for path in (self.key, card):
            error = command("sign", self.manifest, "--key", self.key, "--card", path, "-o", self.root / "out", expected=1)
            self.assertIn("signing key", error["error"])
        self.assertFalse((self.root / "out").exists())

    def test_optional_https_host_is_checked_only_when_sharing_and_before_posting(self):
        bundle = self.root / "hosted.modelswarm"
        sign = ["sign", self.manifest, "--key", self.key, "-o", bundle, "--manifest-url"]
        url = "https://example.org/release.json"
        for invalid in ["http://example.org/release.json", url + "?token=abc", url + "#notes", "https://localhost/release.json"]:
            command(*sign, invalid, expected=1)
        with patch("modelswarm.portable.manifest_from_reference", side_effect=ValueError("wrong hosted bytes")) as fetch, \
             patch("modelswarm.portable.bridge", wraps=bridge) as calls:
            signed = command(*sign, url)
            self.assertEqual(signed["manifest_url"], url)
            inspected = command("inspect", bundle, "--publisher", self.publisher)
            self.assertEqual(inspected["manifest_url"], url)
            self.assertEqual(inspected["manifest_sha256"], self.release["manifest_sha256"])
            fetch.assert_not_called()
            rpc = "ws://127.0.0.1:9876"
            error = command("share", bundle, "--key", self.key, "--community", self.publisher, "--rpc", rpc, expected=1)
            self.assertIn("wrong hosted bytes", error["error"])
            fetch.assert_called_once_with({"url": url, "sha256": inspected["manifest_sha256"]}, rpc=rpc, timeout=120, allow_local=False)
            self.assertNotIn("community-share", [call.args[0]["op"] for call in calls.call_args_list])

    def test_hub_revision_download_and_local_file_sign_the_same_manifest(self):
        payload = self.payload.read_bytes()
        files = {"folder/tiny.gguf": payload, "ignored.gguf": payload}
        digest = hashlib.sha256(payload).hexdigest()
        with public_hub_fixture(files, lfs_paths=files) as (origin, state):
            hub = PublicHub(self.root / "upstream", base_url=origin)
            url = f"https://huggingface.co/{state.repo}/blob/{state.commit}/folder/tiny.gguf"
            options = ["sign", "--hub", url, "--license", "MIT", "--key", self.key]
            with patch("modelswarm.portable.PublicHub", return_value=hub):
                command(*options, "-o", self.root / "bad", "--sha256", "0" * 64, expected=1)
                local = command(*options, "-o", self.root / "from-disk", "--local-file", self.payload)
                self.assertTrue(all(request["path"].startswith("/api/models/") for request in state.requests))
                remote = command(*options, "-o", self.root / "from-hub", "--sha256", digest)
                self.assertEqual(len([request for request in state.requests if "/resolve/" in request["path"]]), 1)
                self.assertEqual(remote["manifest_sha256"], local["manifest_sha256"])
                self.assertEqual(remote["files"][0]["model_link"], local["files"][0]["model_link"])
                self.assertIn("&path=folder%2Ftiny.gguf", remote["files"][0]["model_link"])
                self.assertIn(f"&release={remote['record_cid']}#run-reports", remote["files"][0]["badge_markdown"])
                self.assertIn(f"revision={state.commit}&file={digest}", remote["files"][0]["model_link"])
        manifest, _, _ = read_bundle(self.root / "from-hub", self.publisher)
        self.assertEqual([file["path"] for file in manifest["files"]], ["folder/tiny.gguf"])
        self.assertEqual(manifest["files"][0]["sources"][0]["url"], url.replace("/blob/", "/resolve/"))
        self.assertEqual(manifest["version"], state.commit)


if __name__ == "__main__":
    unittest.main()
