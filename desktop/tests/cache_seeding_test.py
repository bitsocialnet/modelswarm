"""Test cache discovery and partial archive uploads with temporary caches on loopback."""
from concurrent.futures import ThreadPoolExecutor
import hashlib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import sys
import subprocess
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
        ("model.gguf", b"GGUF\x03\0\0\0" + bytes(range(256)) * 5200),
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
    other = folder / "demo.gguf"
    other.write_bytes(b"GGUF\x03\0\0\0" + b"demo" * 20000)
    demo = describe_file(other, other.name, "gguf", [])
    (folder / "openface.json").write_text(json.dumps({
        "observedAt": "2026-12-14",
        "entries": [{"infohashV2": archive, "license": "mit", "files": [selected], "seeders": 1,
                     "name": "studio/test", "revision": "d" * 40}],
        "demo": dict(record(other.read_bytes(), other.name), piecesRoot=demo["pieces_root"]),
    }))
    (folder / "swarm-sources.json").write_text(json.dumps({"additional": {}, "scarce": [selected["sha256"]]}))
    return demo, raw, selected, payload, index


class CacheSeeding(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name).resolve()
        self.home = self.root / "home"
        self.working = self.root / "private"
        self.hf, self.lm, _, self.ollama, self.openagents = [path for _, path in cache.roots(self.home)]
        for path in (self.hf, self.lm, self.ollama, self.openagents):
            path.mkdir(parents=True)
        self.hf = self.hf / "models--studio--test/blobs"
        self.hf.mkdir(parents=True)
        self.enterContext(patch.object(Path, "home", return_value=self.home))

    def test_scan(self):
        records = {}
        for folder, name, data in [(self.hf, "blob", b"first"), (self.lm, "model.gguf", b"other"),
                                   (self.ollama, "sha256-hash", b"third"), (self.openagents, "file", b"local")]:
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
        self.assertEqual([m["source"] for m in matches], ["Hugging Face", "LM Studio", "Ollama", "OpenAgents"])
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
            for args in [request, dict(request, uploadMiB=0), dict(request, ids=[]), dict(request, ids=request["ids"] * 2),
                         dict(request, auto=True), dict(request, preserve=True), dict(request, auto="yes"),
                         dict(request, directory="/"), dict(request, url="https://example.org/")]:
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

    def fixture_hub(self, body, stall=None):
        calls = []

        class Fixture(BaseHTTPRequestHandler):
            def do_GET(self):
                calls.append(self.path)
                self.send_response(200)
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                if stall:
                    self.wfile.write(body[:MIB])
                    stall[0].set()
                    stall[1].wait(10)
                else:
                    self.wfile.write(body)

            def log_message(self, *_):
                pass

        server = ThreadingHTTPServer(("127.0.0.1", 0), Fixture)
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        url = f"http://127.0.0.1:{server.server_port}"
        transport = cache.PublicHub
        self.enterContext(patch.object(cache, "PublicHub", lambda root, **kwargs: transport(root, base_url=url, **kwargs)))
        return calls, url

    def alternate(self, raw, selected):
        # A second compatible swarm. Give the same model a different archive name.
        envelope = lt.bdecode(raw)
        envelope[b"info"][b"name"] = b"second"
        alternate = lt.bencode(envelope)
        other = str(lt.torrent_info(alternate).info_hashes().v2)
        (self.root / "weights" / (other + ".torrent")).write_bytes(alternate)
        (self.root / "swarm-sources.json").write_text(json.dumps({
            "scarce": [selected["sha256"]], "additional": {selected["sha256"]: [other, other]},
        }))
        return alternate

    def test_auto_rescan(self):
        demo, raw, selected, payload, _ = archive_fixture(self.root)
        self.alternate(raw, selected)
        # Also add an independent file in the same original torrent.
        info = lt.torrent_info(raw)
        data = (self.root / "archive" / "unselected.gguf").read_bytes()
        extra_index, = [i for i in range(info.num_files()) if info.layout().file_name(i) == "unselected.gguf"]
        extra = dict(record(data, "unselected.gguf"), piecesRoot=str(info.layout().root(extra_index)))
        listing = self.root / "openface.json"
        snapshot = json.loads(listing.read_text())
        snapshot["entries"][0]["files"].append(extra)
        listing.write_text(json.dumps(snapshot))

        server = lt.session(session_settings(False, 0))
        statuses = []
        now = [0]

        def observe(event, **status):
            if not status["scanning"]:
                statuses.append(status)

        def step(_):
            if len(statuses) == 1 and now[0] == 0:
                sessions.assert_not_called()
                (self.openagents / "added.gguf").write_bytes(payload)
                now[0] = 61
            elif len(statuses) == 2 and now[0] == 61:
                self.assertEqual(statuses[1]["swarms"], 2)
                self.assertEqual(statuses[1]["active"][0]["source"], "OpenAgents")
                self.assertEqual(len(server.get_torrents()), 2)
                (self.lm / "another.gguf").write_bytes(data)
                now[0] += 61
            elif len(statuses) == 3:
                self.assertEqual(len(statuses[2]["active"]), 2)
                self.assertEqual(statuses[2]["swarms"], 2)
                self.assertEqual(sorted(h.status().total_wanted for h in server.get_torrents()),
                                 [len(payload), len(payload) + len(data)])
                raise InterruptedError()
            self.assertLess(time.monotonic(), deadline)
            time.sleep(0.05)

        request = {"ids": [], "auto": True, "preserve": False, "storageGiB": 1, "uploadMiB": 2}
        deadline = time.monotonic() + 10
        with patch.object(lt, "session", return_value=server) as sessions, \
                patch.object(cache, "public_source_filter", return_value=lt.ip_filter()), \
                patch.object(cache, "time") as clock, self.assertRaises(InterruptedError):
            clock.monotonic.side_effect = lambda: now[0]
            clock.sleep.side_effect = step
            cache.share(self.root, self.working, demo, request, observe)
        sessions.assert_called_once()
        self.assertEqual(server.get_torrents(), [])
        self.assertEqual(list(self.working.iterdir()), [])

    def test_auto_budget_and_local_preference(self):
        demo, _, selected, payload, _ = archive_fixture(self.root)
        (self.lm / "file.gguf").write_bytes(payload)
        (self.openagents / "demo.gguf").write_bytes((self.root / "demo.gguf").read_bytes())
        records = cache.catalogue(self.root, demo)
        self.working.mkdir()
        sharing = cache.Sharing(self.root, demo, records, self.working, 1, len(payload), lambda *a, **k: None)
        server = lt.session(session_settings(False, 0))
        with patch.object(lt, "session", return_value=server), patch.object(cache, "public_source_filter", return_value=lt.ip_filter()), \
                patch.object(cache, "PublicHub") as hub:
            try:
                sharing.check_caches()
                sharing.rescue()
                hub.assert_not_called()
                self.assertEqual(sharing.room, 0)
                self.assertEqual(list(sharing.active), [selected["sha256"]])
                self.assertEqual(list(self.working.iterdir()), [self.working / selected["sha256"]])
            finally:
                sharing.close()

    def test_preserve_failure_budget(self):
        demo, _, selected, payload, _ = archive_fixture(self.root)
        calls, _ = self.fixture_hub(b"!" * len(payload))
        self.working.mkdir()
        records = cache.catalogue(self.root, demo)
        sharing = cache.Sharing(self.root, demo, records, self.working, 1, len(payload), lambda *a, **k: None)
        with patch.object(lt, "session") as sessions:
            for seeders in (None, -1, 3, True):
                records[selected["sha256"]]["seeders"] = seeders
                sharing.rescue()
            self.assertFalse(calls)
            records[selected["sha256"]]["seeders"] = 0
            sharing.rescue()
            sharing.rescue()
            sessions.assert_not_called()
        self.assertEqual(len(calls), 1)
        self.assertEqual(sharing.failed, 1)
        self.assertEqual(sharing.downloaded, len(payload))
        self.assertEqual(sharing.room, len(payload))
        self.assertEqual(sharing.allowance, 0)
        self.assertEqual(list(self.working.iterdir()), [])

    def test_stop_during_fetch(self):
        demo, _, _, payload, _ = archive_fixture(self.root)
        started, release = threading.Event(), threading.Event()
        _, url = self.fixture_hub(payload, (started, release))
        script = """
import json,signal,sys
from pathlib import Path
from unittest.mock import patch
sys.path[:0] = json.loads(sys.argv[1])
import worker, cache_seeding as cache
root, demo, url = Path(sys.argv[2]),json.loads(sys.argv[3]),sys.argv[4]
transport=cache.PublicHub
cache.PublicHub=lambda root, **options: transport(root, base_url=url, **options)
signal.signal(signal.SIGTERM,worker.terminate)
request = {"ids":[], "auto":True, "preserve":True, "storageGiB":1, "uploadMiB":1}
with patch.object(Path, "home", return_value=root/"home"), patch.object(cache.lt, "session", side_effect=AssertionError):
    cache.share(root, root/"private", demo, request, worker.emit)
"""
        paths = [str(Path(cache.__file__).parent), str(ROOT / "cli/src")]
        with subprocess.Popen([sys.executable, "-IB", "-c", script, json.dumps(paths), str(self.root),
                               json.dumps(demo), url], stdout=subprocess.PIPE, stderr=subprocess.PIPE) as child:
            try:
                self.assertTrue(started.wait(5))
                deadline = time.monotonic() + 3
                while not list(self.working.glob("share-*/*")) and time.monotonic() < deadline:
                    time.sleep(0.01)
                self.assertTrue(list(self.working.glob("share-*/*")))
                child.terminate()
                _, errors = child.communicate(timeout=3)
                self.assertEqual(child.returncode, 130, errors)
            finally:
                release.set()
                if child.poll() is None:
                    child.kill()
        self.assertEqual(list(self.working.iterdir()), [])

    def test_hybrid(self):
        self.hybrid(False)

    def test_preserve_hybrid(self):
        self.hybrid(True)

    def hybrid(self, preserve):
        demo, raw, selected, payload, index = archive_fixture(self.root)
        blob = self.ollama / "cached-weight"
        if preserve:
            raw = self.alternate(raw, selected)
            calls, _ = self.fixture_hub(payload)
        else:
            blob.write_bytes(payload)
        settings = session_settings(False, 0)
        assert settings["listen_interfaces"] == "127.0.0.1:0" and not settings["enable_dht"]
        server = lt.session(settings)
        client = lt.session(settings)
        ready = threading.Event()
        stop = threading.Event()
        delivered = threading.Event()
        request = {"ids": [selected["sha256"]], "uploadMiB": 1, "storageGiB": 1}

        if preserve:
            request.update(ids=[], auto=True, preserve=True)

        def observe(event, uploaded, **status):
            self.assertEqual(event, "shared")
            if not status["active"]:
                return
            self.assertEqual(status["active"][0]["id"], selected["sha256"])
            self.assertEqual(status["active"][0]["seeders"], 1)
            self.assertEqual(status["downloaded"], len(payload) if preserve else 0)
            self.assertEqual(status["failed"], 0)
            ready.set()
            if uploaded:
                delivered.set()

        def wait(_):
            if stop.wait(0.1):
                raise InterruptedError()

        with patch.object(lt, "session", return_value=server) as sessions, \
                patch.object(cache, "public_source_filter", return_value=lt.ip_filter()), \
                patch.object(cache, "time") as clock, ThreadPoolExecutor(1) as pool:
            clock.monotonic.side_effect = time.monotonic
            clock.sleep.side_effect = wait
            future = pool.submit(cache.share, self.root, self.working, demo, request, observe)
            try:
                if not ready.wait(10):
                    future.result(timeout=0)
                    self.fail("Sharing ended before the selection was verified")
                self.assertEqual(sessions.call_args.args[0]["upload_rate_limit"], MIB)
                handles = server.get_torrents()
                self.assertEqual(len(handles), 2 if preserve else 1)
                for handle in handles:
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
                self.assertTrue(all(h.status().total_payload_download == 0 for h in handles))
                output = self.root / "reader" / ("second" if preserve else "archive")
                self.assertEqual((output / "model.gguf").read_bytes(), payload)
                self.assertFalse((output / "unselected.gguf").exists())
                if preserve:
                    self.assertEqual(calls, ["/studio/test/resolve/" + "d" * 40 + "/model.gguf"])
                    self.assertFalse(blob.exists())
                else:
                    self.assertEqual(blob.read_bytes(), payload)
            finally:
                stop.set()
                with self.assertRaises(InterruptedError):
                    future.result(timeout=5)
        self.assertEqual(list(self.working.iterdir()), [])
        self.assertEqual(server.get_torrents(), [])


if __name__ == "__main__":
    unittest.main()
