"""Sync a community and reply using a separate node in a private Kubo swarm."""

from http.client import IncompleteRead
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import time
from types import SimpleNamespace
import unittest
from unittest.mock import patch

import libtorrent as lt

from catalogue import community as exporter
from modelswarm.manifest import torrent_bytes
from pkc_fixture import FixtureNode
from test_persistence import PersistentNode


ROOT = Path(__file__).resolve().parents[2]


class CommunityExportTests(unittest.TestCase):
    def test_default_torrent_directory_is_relative_to_public(self):
        self.assertEqual(exporter.torrent_url_prefix(Path("public/community-torrents")), "./community-torrents")
        with tempfile.TemporaryDirectory() as directory:
            with self.assertRaisesRegex(ValueError, "inside the site's public directory"):
                exporter.torrent_url_prefix(Path(directory))

    def test_wire_qwen_pins_only_the_requested_verified_release(self):
        with tempfile.TemporaryDirectory() as directory:
            data = Path(directory)
            (data / "demo-release.json").write_text(json.dumps({"release_cid": "release", "publisher": "publisher"}))
            args = SimpleNamespace(community="hub", post_cid="post", max_posts=None, rpc_timeout=30, public=False)
            entry = {"postCid": "post", "releaseCid": "release", "publisher": "publisher", "replies": []}
            feed = {"entries": [entry], "community": "hub", "truncated": False}
            with patch.object(exporter, "SITE_DATA", data), patch.object(exporter, "bridge", return_value=feed):
                result = exporter.wire_qwen(args, "ws://localhost/private")
                output = Path(result["output"])
                original = output.read_bytes()
                pinned = json.loads(original)
                self.assertEqual(set(pinned), {"publisher", "releaseCid", "community", "postCid", "observedAt", "replies"})
                self.assertEqual(pinned["postCid"], "post")
                self.assertEqual(output.name, "qwen-thread.local.json")
                self.assertFalse((data / "qwen-thread.json").exists())
                for change in ({"publisher": "other"}, {"releaseCid": "other"}, {"postCid": "other"}):
                    feed["entries"] = [{**entry, **change}]
                    with self.subTest(change=change), self.assertRaises(ValueError):
                        exporter.wire_qwen(args, "ws://localhost/private")
                    self.assertEqual(output.read_bytes(), original)

    def test_public_export_is_explicit_complete_and_has_no_rpc_or_native_metadata(self):
        with tempfile.TemporaryDirectory() as directory:
            data = Path(directory)
            (data / "demo-release.json").write_text(json.dumps({"release_cid": "release", "publisher": "publisher"}))
            args = SimpleNamespace(community="hub", post_cid="post", max_posts=None, rpc_timeout=30, public=True)
            reply = {"cid": "reply", "author": "author", "text": "works", "timestamp": 1}
            post = {"postCid": "post", "releaseCid": "release", "publisher": "publisher",
                    "replies": [{**reply, "unknown": "sensitive"}], "metadata": "sensitive"}
            feed = {"entries": [post], "community": "hub", "truncated": False}
            with patch.object(exporter, "SITE_DATA", data), patch.object(exporter, "bridge", return_value=feed):
                output = Path(exporter.wire_qwen(args, "ws://localhost/sensitive")["output"])
                self.assertEqual(output.name, "qwen-thread.json")
                self.assertFalse((data / "qwen-thread.local.json").exists())
                original = output.read_text()
                self.assertNotIn("sensitive", original)
                self.assertEqual(json.loads(original)["replies"], [reply])
                for update in ({"community": "other"}, {"community": "hub", "truncated": True}):
                    feed.update(update)
                    with self.assertRaises(ValueError):
                        exporter.wire_qwen(args, "ws://localhost/sensitive")
                    self.assertEqual(output.read_text(), original)

    def test_curated_threads_require_matching_signed_files_and_refresh_one_crosspost(self):
        with tempfile.TemporaryDirectory() as directory:
            data = Path(directory)
            catalogue = json.loads((ROOT / "src/data/openface.json").read_bytes())
            (data / "openface.json").write_text(json.dumps(catalogue))
            files = [f for repo in catalogue["entries"] for f in repo["files"]]
            args = SimpleNamespace(community="hub", post_cid="post", max_posts=None, rpc_timeout=30, public=False)
            release = {"name": "mirror/release", "version": "1", "manifest": {"sha256": "signed"}}
            manifest = {**release, "files": [{"format": "gguf", "path": f["path"], "size": f["bytes"],
                                              "sha256": f["sha256"], "pieces_root": f["piecesRoot"]} for f in files]}
            reply = {"cid": "reply", "author": "author", "text": "works", "timestamp": 1, "extra": "sensitive"}
            post = {"postCid": "post", "releaseCid": "release", "publisher": "mirror", "replies": [reply], "release": release,
                    "author": "maintainer", "timestamp": 20, "releasedAt": 10}
            feed = {"entries": [post], "community": "hub", "truncated": False}
            rpc = "ws://localhost/sensitive"
            with patch.object(exporter, "SITE_DATA", data), patch.object(exporter, "bridge", return_value=feed), \
                    patch.object(exporter, "manifest_from_reference", return_value=(manifest, "digest")) as fetch:
                result = exporter.wire_curated(args, rpc)
                fetch.assert_called_once_with(release["manifest"], rpc=rpc, timeout=20, allow_local=False)
                output = Path(result["output"])
                self.assertEqual(output.name, "curated-threads.local.json")
                self.assertEqual(result["files"], len(files))
                self.assertNotIn("sensitive", output.read_text())
                saved = json.loads(output.read_bytes())["entries"][0]
                self.assertEqual((saved["author"], saved["timestamp"], saved["release"]),
                                 ("maintainer", 20, {"name": "mirror/release", "version": "1", "timestamp": 10}))
                self.assertEqual([e["file"]["quantization"] for e in json.loads(output.read_bytes())["entries"]],
                                 [f["quantization"] for f in files])
                manifest["files"] = [manifest["files"][0]]
                post["postCid"] = args.post_cid = "second"
                exporter.wire_curated(args, rpc)
                exporter.wire_curated(args, rpc)
                original = output.read_bytes()
                self.assertEqual(len(json.loads(original)["entries"]), len(files) + 1)
                for field in ("size", "sha256", "path", "pieces_root", "format"):
                    with self.subTest(field=field), patch.dict(manifest["files"][0], {field: "changed"}):
                        with self.assertRaisesRegex(ValueError, "No curated"):
                            exporter.wire_curated(args, rpc)
                with patch.dict(manifest, {"name": "different"}), self.assertRaisesRegex(ValueError, "announcement"):
                    exporter.wire_curated(args, rpc)
                self.assertEqual(output.read_bytes(), original)
                args.public = True
                with patch.dict(feed, {"truncated": True}), self.assertRaisesRegex(ValueError, "incomplete"):
                    exporter.wire_curated(args, rpc)
                self.assertFalse((data / "curated-threads.json").exists())
                public = Path(exporter.wire_curated(args, rpc)["output"])
                self.assertEqual(public.name, "curated-threads.json")
                self.assertEqual(len(json.loads(public.read_bytes())["entries"]), 1)

    def test_incomplete_scan_preserves_existing_snapshot(self):
        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory) / "community-index.json"
            old = b'{"version":1,"entries":[{"name":"existing/model"}]}\n'
            output.write_bytes(old)
            args = SimpleNamespace(community="hub", rpc_timeout=30, output=output,
                                   torrent_dir=Path("public/hub-torrents"), max_posts=None)
            with patch.object(exporter, "bridge", return_value={"truncated": True, "entries": []}):
                with self.assertRaisesRegex(ValueError, "scan is incomplete"):
                    exporter.sync(args, "ws://127.0.0.1")
            self.assertEqual(output.read_bytes(), old)


    def test_failing_manifest_refresh_keeps_only_matching_verified_release(self):
        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory) / "community-index.json"
            prior = {"name": "fixture/model", "postCid": "post", "releaseCid": "verified",
                     "files": [{"path": "weights.gguf"}], "replies": []}
            stale = {"name": "fixture/stale", "postCid": "stale", "releaseCid": "old"}
            output.write_text(json.dumps({"version": 1, "community": "hub", "entries": [prior, stale]}))
            args = SimpleNamespace(community="hub", rpc_timeout=30, output=output,
                                   torrent_dir=Path("public/hub-torrents"), max_posts=200)
            release = {"name": "fixture/model", "version": "v1", "manifest": {"url": "https://example.com/manifest.json"}}
            replies = [{"text": "A verified reply"}]
            posts = [
                {"postCid": "post", "releaseCid": "verified", "release": release, "replies": replies},
                {"postCid": "stale", "releaseCid": "new", "release": release, "replies": []},
            ]
            with patch.object(exporter, "bridge", return_value={"community": "hub", "truncated": False, "entries": posts}) as bridge:
                with patch.object(exporter, "manifest_from_reference", side_effect=IncompleteRead(b"")):
                    exporter.sync(args, "ws://127.0.0.1")
            bridge.assert_called_once_with({"op": "community-list", "rpc": "ws://127.0.0.1",
                                           "community": "hub", "maxPosts": 200}, 30)
            self.assertEqual(json.loads(output.read_bytes())["entries"], [{**prior, "replies": replies}])


class CommunityCatalogueTests(PersistentNode, unittest.TestCase):
    def setUp(self):
        self.enterContext(patch.dict(os.environ, {"MODELSWARM_TEST_PUBSUB": "1"}))
        super().setUp()

    def run_community(self, node, *args, cwd=ROOT):
        command = [sys.executable, str(ROOT / "catalogue/community.py"), *map(str, args),
                   "--rpc", node["rpc_url"], "--rpc-timeout", "30"]
        env = {**self.environment, "PYTHONPATH": str(ROOT / "cli/src")}
        result = subprocess.run(command, cwd=cwd, env=env, capture_output=True, text=True, timeout=50)
        self.assert_no_secrets(result.stdout + result.stderr)
        self.assertNotIn(node["rpc_url"], result.stdout + result.stderr)
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        return json.loads(result.stdout)

    def snapshot_when(self, node, community, directory, predicate):
        directory.mkdir(exist_ok=True)
        output = directory / "community-index.json"
        for _ in range(10):
            self.run_community(node, "sync", community, "--output", output,
                               "--torrent-dir", "public/hub-torrents", "--max-posts", "64", cwd=directory)
            snapshot = json.loads(output.read_text())
            self.assertEqual(snapshot["community"], community)
            if predicate(snapshot["entries"]):
                return snapshot["entries"]
            time.sleep(1)
        self.fail(f"Community snapshot did not receive expected updates: {snapshot}")

    def test_portable_publisher_without_a_profile_can_receive_replies(self):
        community = self.run_community(self.fixture, "init", "--key", self.key)["community"]
        # A different key signs a local bundle. It never creates, starts or
        # registers a publisher profile with either private fixture node.
        key = self.root / "new-publisher.json"
        publisher = self.command("keygen", "-o", key)["publisher"]
        self.secrets.append(json.loads(key.read_text())["privateKey"])
        manifest, bundle = self.root / "tiny.json", self.root / "tiny.modelswarm"
        self.command("make", self.source, "-o", manifest, "--name", "fixture/tiny", "--license", "MIT")
        signed = self.command("sign", manifest, "--key", key, "-o", bundle)
        self.assert_no_secrets(bundle.read_text())
        self.assertEqual(signed["manifest_url"], self.ipfs_add(manifest))
        submit = ["share", bundle, "--community", community, *self.rpc_options()]
        wrong_key = self.command(*submit, "--key", self.key, ok=False)
        self.assertIn("expected publisher", wrong_key["error"])
        shared = self.command(*submit, "--key", key)
        self.assertEqual(shared["publisher"], publisher)
        self.assertEqual(shared["release_cid"], signed["record_cid"])

        node = FixtureNode(self.root / "reader", self.root / "reader.log", kubo_bin=self.node.kubo_bin,
                           node_bin=self.node.node_bin, swarm_key=self.node.data / "kubo" / "swarm.key",
                           peers=self.fixture["swarm"])
        self.addCleanup(node.kill)
        reader = node.start()
        [entry] = self.snapshot_when(reader, community, self.root / "reader-site", bool)
        self.assertEqual(entry["publisher"], publisher)
        self.assertEqual(entry["releaseCid"], shared["release_cid"])
        self.assertEqual(entry["postCid"], shared["post_cid"])
        reader_key = self.root / "reader.key.json"
        author = self.command("keygen", "-o", reader_key)["publisher"]
        reply = self.run_community(reader, "reply", community, shared["post_cid"], "--key", reader_key,
                                   "--text", "The portable release worked on my machine.")
        [refreshed] = self.snapshot_when(self.fixture, community, self.root / "publisher-site",
                                         lambda entries: entries and entries[0]["replies"])
        self.assertEqual(refreshed["replies"], [reply])
        self.assertEqual(reply["author"], author)
        self.assertEqual(self.requests, [])

    def test_new_release_and_reader_reply_cross_the_private_swarm(self):
        community = self.run_community(self.fixture, "init", "--key", self.key)["community"]
        node = FixtureNode(self.root / "reader", self.root / "reader.log", kubo_bin=self.node.kubo_bin,
                           node_bin=self.node.node_bin, swarm_key=self.node.data / "kubo" / "swarm.key",
                           peers=self.fixture["swarm"])
        self.addCleanup(node.kill)
        reader = node.start()
        self.assertNotEqual(reader["rpc_url"], self.fixture["rpc_url"])
        reader_dir = self.root / "reader-site"
        self.snapshot_when(reader, community, reader_dir, lambda entries: entries == [])

        manifest = self.root / "peer-release.json"
        self.command("make", self.source, "-o", manifest, "--name", "fixture/model", "--version", "community-v1",
                     "--license", "apache-2.0")
        published = self.publish(manifest=manifest, manifest_url=self.ipfs_add(manifest), allow_local=False)
        share = self.run_community(self.fixture, "share", community, published["release_uri"], "--key", self.key)
        [entry] = self.snapshot_when(reader, community, reader_dir, bool)
        self.assertEqual(entry["name"], "fixture/model")
        self.assertEqual(entry["publisher"], self.publisher)
        self.assertEqual(entry["releaseCid"], published["release_cid"])
        self.assertEqual(entry["postCid"], share["postCid"])
        self.assertNotEqual(share["postCid"], share["releaseCid"])

        expected = next(file for file in json.loads(manifest.read_text())["files"] if file["path"] == "weights.gguf")
        script = next(file for file in entry["files"] if file["path"] == "custom.py")
        self.assertTrue(script["flagged"])
        self.assertIsNone(script["torrent"])
        self.assertIsNone(script["https"])
        weights = next(file for file in entry["files"] if file["path"] == "weights.gguf")
        self.assertEqual(weights["sha256"], expected["sha256"])
        self.assertEqual(weights["torrent"], f"./hub-torrents/{expected['torrent']['infohash_v2']}.torrent")
        metainfo = reader_dir / "public" / weights["torrent"].removeprefix("./")
        self.assertEqual(metainfo.read_bytes(), torrent_bytes(expected))
        self.assertEqual(str(lt.torrent_info(str(metainfo)).info_hashes().v2), expected["torrent"]["infohash_v2"])

        reply_key = self.root / "reader-user.key.json"
        author = self.command("keygen", "-o", reply_key)["publisher"]
        reply = self.run_community(reader, "reply", community, share["postCid"], "--key", reply_key,
                                   "--text", "I found the release from my own reader.")
        for rpc, directory in ((self.fixture, self.root / "host-site"), (reader, reader_dir)):
            [with_reply] = self.snapshot_when(rpc, community, directory, lambda entries: entries and entries[0]["replies"])
            self.assertEqual(with_reply["replies"], [reply])
            self.assertEqual(reply["author"], author)
        self.assertEqual(self.requests, [], "neither instance should consult an HTTP model source")
        node.stop()
        self.node.stop()
