"""Test cache discovery and partial archive uploads with temporary caches on loopback."""
from concurrent.futures import ThreadPoolExecutor
import hashlib
import json
from pathlib import Path
import sys
import tempfile
import threading
import time
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
NATIVE = ROOT / "desktop/build/ModelSwarm-darwin-arm64/ModelSwarm.app/Contents/Resources/native"
sys.path[:0] = [str(NATIVE)] if Path(sys.executable).is_relative_to(NATIVE) else [str(ROOT / "desktop"), str(ROOT / "cli/src")]
import libtorrent as lt
import cache_seeding as cache
from modelswarm.engine import MIB, describe_file, session_settings


def record(data, path="model.gguf"):
    return {"path": path, "sha256": hashlib.sha256(data).hexdigest(), "bytes": len(data), "license": "mit"}


def archive_fixture(folder):
    weights = folder / "weights"
    weights.mkdir()
    files = lt.file_storage()
    source = folder / "archive"
    source.mkdir()
    for name, data in [
        ("a.md", b"Not shared"),
        ("model.gguf", b"GGUF" + bytes(range(256)) * 5200),
        ("unselected.gguf", b"Another file" * 50000),
    ]:
        (source / name).write_bytes(data)
        files.add_file("archive/" + name, len(data))
    torrent = lt.create_torrent(files, 65536)
    lt.set_piece_hashes(torrent, str(folder))
    raw = lt.bencode(torrent.generate())
    info = lt.torrent_info(raw)
    assert info.info_hashes().has_v1() and info.info_hashes().has_v2()
    archive = str(info.info_hashes().v2)
    (weights / (archive + ".torrent")).write_bytes(raw)
    index, = [i for i in range(info.num_files()) if info.layout().file_name(i) == "model.gguf"]
    payload = (source / "model.gguf").read_bytes()
    selected = dict(record(payload), piecesRoot=str(info.layout().root(index)))
    other = source / "unselected.gguf"
    demo = describe_file(other, other.name, "gguf", [])
    (folder / "openface.json").write_text(json.dumps({
        "entries": [{"infohashV2": archive, "license": "mit", "files": [selected]}],
        "demo": dict(record(other.read_bytes(), other.name), piecesRoot=demo["pieces_root"]),
    }))
    return demo, raw, selected, payload, index


class CacheSeeding(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name).resolve()
        self.home = self.root / "home"
        self.working = self.root / "private"
        self.hf, self.lm, _, self.ollama = [path for _, path in cache.roots(self.home)]
        for path in (self.hf, self.lm, self.ollama):
            path.mkdir(parents=True)
        self.hf = self.hf / "models--studio--test/blobs"
        self.hf.mkdir(parents=True)
        self.enterContext(patch.object(Path, "home", return_value=self.home))

    def test_scan(self):
        records = {}
        for folder, name, data in [(self.hf, "blob", b"first"), (self.lm, "model.gguf", b"other"),
                                   (self.ollama, "sha256-hash", b"third")]:
            (folder / name).write_bytes(data)
            entry = record(data)
            records[entry["sha256"]] = entry
        (self.lm / "duplicate").write_bytes(b"first")
        extra = record(b"extra")
        records[extra["sha256"]] = extra
        (self.root / "outside").write_bytes(b"extra")
        (self.lm / "unrelated.gguf").write_bytes(b"wrong")
        (self.lm / "link").symlink_to(self.root / "outside")
        (self.ollama / "escape").symlink_to(self.root)
        with patch.object(lt, "session") as network:
            matches = cache.scan(self.home, records)
            network.assert_not_called()
        self.assertEqual([m["source"] for m in matches], ["Hugging Face", "LM Studio", "Ollama"])
        self.assertNotIn(str(self.home), json.dumps(matches))
        staging = self.root / "snapshots"
        staging.mkdir()
        cache.scan(self.home, records, staging)
        (self.hf / "blob").write_bytes(b"after")
        self.assertEqual((staging / record(b"first")["sha256"]).read_bytes(), b"first")

    def test_recheck_before_network(self):
        demo, _, selected, payload, _ = archive_fixture(self.root)
        blob = self.ollama / "sha256-hash"
        blob.write_bytes(payload)
        events = []

        def observe(event, **data):
            events.append((event, data))

        request = {"ids": [selected["sha256"]], "uploadMiB": 1, "storageGiB": 1}
        with patch.object(lt, "session") as network:
            cache.share(self.root, self.working, demo, None, observe)
            self.assertEqual(events[0][1]["matches"][0]["id"], selected["sha256"])
            blob.write_bytes(b"!" * len(payload))
            for args in [request, dict(request, uploadMiB=0), dict(request, ids=[]), dict(request, ids=request["ids"] * 2)]:
                with self.assertRaises(ValueError):
                    cache.share(self.root, self.working, demo, args, observe)
            network.assert_not_called()
        self.assertEqual(list(self.working.iterdir()), [])

    def test_budgets_before_scan(self):
        request = {"ids": ["a", "b"], "uploadMiB": 2, "storageGiB": 1}
        records = {key: {"bytes": 600 * MIB} for key in request["ids"]}
        with patch.object(cache, "catalogue", return_value=records), patch.object(cache, "scan") as scan:
            with self.assertRaisesRegex(ValueError, "exceeds"):
                cache.share(self.root, self.working, {}, request, None)
            scan.assert_not_called()

    def test_hybrid(self):
        demo, raw, selected, payload, index = archive_fixture(self.root)
        blob = self.ollama / "cached-weight"
        blob.write_bytes(payload)
        settings = session_settings(False, 0)
        assert settings["listen_interfaces"] == "127.0.0.1:0" and not settings["enable_dht"]
        server = lt.session(settings)
        client = lt.session(settings)
        ready = threading.Event()
        stop = threading.Event()
        delivered = threading.Event()
        request = {"ids": [selected["sha256"]], "uploadMiB": 1, "storageGiB": 1}

        def observe(event, uploaded):
            self.assertEqual(event, "shared")
            ready.set()
            if uploaded:
                delivered.set()

        def wait(_):
            if stop.wait(0.1):
                raise InterruptedError()

        with patch.object(lt, "session", return_value=server) as sessions, \
                patch.object(cache, "public_source_filter", return_value=lt.ip_filter()), \
                patch.object(cache, "time") as clock, ThreadPoolExecutor(1) as pool:
            clock.sleep.side_effect = wait
            future = pool.submit(cache.share, self.root, self.working, demo, request, observe)
            try:
                if not ready.wait(10):
                    future.result(timeout=0)
                    self.fail("Sharing ended before the selection was verified")
                self.assertEqual(sessions.call_args.args[0]["upload_rate_limit"], MIB)
                handle, = server.get_torrents()
                self.assertEqual(handle.status().total_wanted, len(payload))
                self.assertTrue(handle.status().upload_mode)
                self.assertFalse(handle.status().is_seeding)
                self.assertEqual(handle.trackers(), [])
                params = lt.add_torrent_params()
                params.ti = lt.torrent_info(raw)
                params.save_path = str(self.root / "reader")
                params.file_priorities = [int(i == index) for i in range(params.ti.num_files())]
                params.flags &= ~(lt.torrent_flags.paused | lt.torrent_flags.auto_managed)
                reader = client.add_torrent(params)
                deadline = time.monotonic() + 15
                while not reader.status().is_finished and time.monotonic() < deadline:
                    if future.done():
                        future.result()
                    reader.connect_peer(("127.0.0.1", server.listen_port()))
                    time.sleep(0.2)
                self.assertTrue(reader.status().is_finished)
                self.assertTrue(delivered.wait(3))
                self.assertEqual(handle.status().total_payload_download, 0)
                self.assertEqual((self.root / "reader/archive/model.gguf").read_bytes(), payload)
                self.assertFalse((self.root / "reader/archive/unselected.gguf").exists())
                self.assertEqual(blob.read_bytes(), payload)
            finally:
                stop.set()
                with self.assertRaises(InterruptedError):
                    future.result(timeout=5)
        self.assertEqual(list(self.working.iterdir()), [])
        self.assertEqual(server.get_torrents(), [])


if __name__ == "__main__":
    unittest.main()
