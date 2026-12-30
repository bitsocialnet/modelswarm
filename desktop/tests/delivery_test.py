"""Real selective transfers with no trackers, DHT, public servers or unselected payloads."""
import hashlib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import io
import json
import os
from pathlib import Path
import signal
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from unittest.mock import patch

from cache_seeding_test import archive_fixture
import delivery
import libtorrent as lt
import worker
from modelswarm.cache import release_lock, ReleaseBusyError
from modelswarm.engine import describe_file, session_settings, InterruptedDownload
from modelswarm.upstream import OriginUnavailable, PublicHub, UpstreamError, UpstreamModel


clones = unittest.skipUnless(sys.platform == "darwin", "Reusing other apps' files needs clonefile")


class Delivery(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name).resolve()
        _, self.raw, self.file, self.data, self.index = archive_fixture(self.root)
        self.identity = str(lt.torrent_info(self.raw).info_hashes().v2)
        self.out = self.root / "out"
        (self.out / "payload").mkdir(parents=True)
        self.target = self.out / "payload" / self.file["path"]
        self.entry = describe_file(self.root / "archive" / self.file["path"], self.file["path"], "gguf", [])
        self.peer = ("127.0.0.1", 1)
        self.cancel = threading.Event()
        self.events = []
        self.requests = []
        self.spans = []

    def server(self, *, corrupt=False, fail_first=False):
        data = self.data
        requests = self.requests
        spans = self.spans

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, *_):
                pass

            def do_GET(self):
                start,end = self.headers.get("Range", "bytes=0-")[6:].split("-")
                offset = int(start)
                last = int(end) if end else len(data)-1
                requests.append((self.path, offset))
                if fail_first and len(requests) == 1:
                    self.send_response(503)
                    self.send_header("Content-Length", "0")
                    self.end_headers()
                    return
                if self.path.startswith("/api/"):
                    payload = json.dumps({"id": "a/b", "sha": "a" * 40,
                                         "siblings": [{"rfilename": "sub/model.gguf", "size": len(data),
                                           "lfs": {"size": len(data), "sha256": hashlib.sha256(data).hexdigest()}}]}).encode()
                else:
                    spans.append((offset, last))
                    payload = data[offset:last+1] if not corrupt else bytes(last + 1 - offset)
                self.send_response(206 if "Range" in self.headers else 200)
                self.send_header("Content-Length", str(len(payload)))
                if "Range" in self.headers:
                    self.send_header("Content-Range", f"bytes {offset}-{last}/{len(data)}")
                self.end_headers()
                try:
                    self.wfile.write(payload)
                except OSError:
                    pass

        http = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        threading.Thread(target=http.serve_forever, daemon=True).start()
        self.addCleanup(http.server_close)
        self.addCleanup(http.shutdown)
        url = f"http://127.0.0.1:{http.server_port}"
        self.entry["sources"] = [{"type": "http", "url": url + "/weights"}]
        return PublicHub(self.out, base_url=url)

    def fetch(self, client=None, stall=6):
        return delivery.receive_archive(self.entry, self.out, self.identity, self.raw, self.cancel,
                                        lambda *_, **k: self.events.append(k),
                                        peer=self.peer, client=client, stall=stall)

    def test_http_only_recovers_a_temporary_outage_without_peer_discovery(self):
        client = self.server(fail_first=True)
        self.entry["sources"][0]["url"] = client.base_url + "/" + self.entry["path"]
        original = worker.download_file
        self.addCleanup(signal.signal, signal.SIGTERM, signal.getsignal(signal.SIGTERM))

        def fixture(*args, **kwargs):
            self.assertFalse(kwargs["discovery"])
            self.assertFalse(kwargs["peers"])
            return original(*args, **{**kwargs, "timeout": 8, "allow_local_sources": True})

        with patch.object(worker, "emit"), patch.object(worker, "download_file", side_effect=fixture):
            path = worker.download(self.entry, self.out, False, self.cancel)
        self.assertFalse(self.cancel.is_set())
        self.assertGreaterEqual(len(self.requests), 2)
        self.assertEqual(path.read_bytes(), self.data)

    def test_pausing_during_a_source_error_suppresses_retry(self):
        def transfer(*args, emit, cancel, **kwargs):
            emit("file_started")
            emit("http_source_error")
            signal.raise_signal(signal.SIGTERM)
            self.assertTrue(cancel.is_set())
            raise InterruptedDownload("checkpoint saved")

        self.addCleanup(signal.signal, signal.SIGTERM, signal.getsignal(signal.SIGTERM))
        with patch.object(worker, "download_file", side_effect=transfer) as pull:
            with self.assertRaises(InterruptedDownload):
                worker.download(self.entry, self.out, False, self.cancel)
        self.assertTrue(self.cancel.is_set())
        pull.assert_called_once()

    def test_pause_during_retry_wait_cannot_deadlock_or_start_another_transfer(self):
        def transfer(*args, emit, **kwargs):
            emit("file_started")
            emit("http_source_error")
            raise InterruptedDownload("checkpoint saved")

        def pause(*args):
            # Event.wait holds its condition lock on entry to Condition.wait.
            # Detect a reentrant acquisition without hanging the test process.
            def enter(condition):
                self.assertTrue(condition.acquire(False), "SIGTERM blocked on the retry wait lock")

            with patch.object(threading.Condition, "__enter__", enter):
                signal.raise_signal(signal.SIGTERM)

        self.addCleanup(signal.signal, signal.SIGTERM, signal.getsignal(signal.SIGTERM))
        argv = ["worker", "pull", str(self.out), self.entry["sha256"], "--request"]
        with patch.object(sys, "argv", argv), patch.object(sys, "stdin", io.StringIO('{"prompt":"Test"}')), \
                patch.object(worker, "model", return_value=self.entry), patch.object(worker, "emit"), \
                patch.object(worker, "download_file", side_effect=transfer) as pull, \
                patch.object(threading.Condition, "wait", pause), patch.object(time, "sleep", pause):
            with self.assertRaisesRegex(InterruptedDownload, "Transfer cancelled"):
                worker.main()
        pull.assert_called_once()

    def test_http_feeds_hybrid_verifier_and_repairs_partial(self):
        self.target.write_bytes(self.data[:65536 * 4])
        self.assertEqual(self.fetch(self.server()).read_bytes(), self.data)
        self.assertEqual(self.requests, [("/weights", 65536 * 4)])
        self.assertEqual(list(self.target.parent.glob('*.unused')), [])

    def test_large_hybrid_pieces_work_with_padded_final_bytes(self):
        # One alternate Qwen archive uses 64 MiB pieces. Keep the real piece
        # length but transfer only a small payload and its virtual padding.
        alternate = self.root / "alternate"
        alternate.mkdir()
        _, self.raw, _, _, _ = archive_fixture(alternate, piece_length=64 * 2**20)
        self.identity = str(lt.torrent_info(self.raw).info_hashes().v2)
        self.assertEqual(self.fetch(self.server()).read_bytes(), self.data)
        self.assertEqual(self.spans, [(0, len(self.data) - 1)])

    def test_sparse_resume_skips_interior_pieces(self):
        data = bytearray(self.data)
        data[9] ^= 1
        data[-1] ^= 1
        self.target.write_bytes(data)
        self.assertEqual(self.fetch(self.server()).read_bytes(), self.data)
        self.assertEqual(self.spans, [(0, 65535), (len(data)//65536*65536, len(data)-1)])

    def test_peer_finishes_when_http_is_gone(self):
        session = lt.session(session_settings(False, 0))
        handle = session.add_torrent({"ti": lt.torrent_info(self.raw), "save_path": str(self.root)})
        end = time.monotonic()+5
        while not handle.status().is_seeding and time.monotonic()<end:
            time.sleep(0.04)
        self.assertTrue(handle.status().is_seeding)
        self.peer = ("127.0.0.1", session.listen_port())
        self.entry["sources"] = [{"type": "http", "url": "http://127.0.0.1:1/gone"}]
        self.assertEqual(self.fetch(PublicHub(self.out, base_url="http://127.0.0.1:1")).read_bytes(), self.data)
        self.assertEqual(list(self.target.parent.glob('*.unused')), [])
        self.assertTrue(self.events)

    def pinned_file(self):
        target = {"repo": "a/b", "revision": "a" * 40, "path": self.file["path"], "bytes": len(self.data)}
        entry = delivery.target_entry(target, self.file["sha256"])
        pin = {"source": "openface", "v1": str(lt.torrent_info(self.raw).info_hashes().v1), "v2": self.identity}
        pins = {(target["path"], entry["sha256"]): {**self.file, "swarms": [pin]}}

        def match(repo, commit):
            return pins if (repo, commit) == ("a/b", "a" * 40) else {}

        self.enterContext(patch.object(delivery.fit, "catalogue_files", side_effect=match))
        return target, entry

    def test_hub_swarm_requires_matching_revision_path_size_and_root(self):
        target, entry = self.pinned_file()
        root = self.file["piecesRoot"]
        delivery.validate_swarm(target, entry, root)
        for changed in ({"repo": "other/a"}, {"revision": "b"*40}, {"path": "other.gguf"}):
            with self.assertRaises(ValueError):
                delivery.validate_swarm({**target, **changed}, entry, root)
        for changed in ({"sha256": "a"*64}, {"size": 123}):
            with self.assertRaises(ValueError):
                delivery.validate_swarm(target, {**entry, **changed}, root)
        with self.assertRaises(ValueError):
            delivery.validate_swarm(target, entry, "b"*64)

    def test_hub_swarm_denied_or_different_listing_never_joins(self):
        target, entry = self.pinned_file()
        hub = PublicHub(self.out)
        errors = [UpstreamError(403, "access denied", "GatedRepo"),
                  UpstreamModel(target["repo"], target["revision"], {})]
        with patch.object(hub, "metadata", side_effect=errors), patch.object(lt, "session") as peers:
            for _ in errors:
                with self.assertRaises(UpstreamError):
                    delivery.fetch_hub(target, entry, self.out, self.target, self.cancel, lambda *_, **k: None,
                                       client=hub, archives=self.root / "weights")
            peers.assert_not_called()
        self.assertFalse(self.target.exists())

    def test_packaged_metadata_recovers_a_hub_file_without_the_origin(self):
        target, entry = self.pinned_file()
        hub = PublicHub(self.out, timeout=10, cancel=self.cancel)
        seed = lt.session(session_settings(False, 0))
        params = lt.add_torrent_params()
        params.ti = lt.torrent_info(self.raw)
        params.save_path = str(self.root)
        params.flags &= ~(lt.torrent_flags.paused | lt.torrent_flags.auto_managed)
        handle = seed.add_torrent(params)
        end = time.monotonic() + 5
        while not handle.status().is_seeding and time.monotonic() < end:
            time.sleep(0.04)
        self.assertTrue(handle.status().is_seeding)
        receive = delivery.receive

        def loopback(item, *args, **kwargs):
            self.assertTrue(kwargs["stop_with_parent"])
            self.assertEqual(item["sources"], [])
            return receive(item, *args, peer=("127.0.0.1", seed.listen_port()), **kwargs)

        missing = OriginUnavailable(404, "no origin", "RepoNotFound")
        with patch.object(hub, "metadata", side_effect=missing), patch.object(hub, "_response") as http, \
                patch.object(delivery.peer_delivery.swarm, "receive", side_effect=loopback):
            delivery.fetch_hub(target, entry, self.out, self.target, self.cancel,
                               lambda *_, **k: self.events.append(k), client=hub, archives=self.root / "weights")
            http.assert_not_called()
        self.assertTrue(any("BitTorrent only" in event.get("source", "") for event in self.events))
        self.assertEqual(self.target.read_bytes(), self.data)
        self.assertEqual(self.target.stat().st_nlink, 1)

    def test_corrupt_http_cannot_complete(self):
        with self.assertRaises(TimeoutError):
            self.fetch(self.server(corrupt=True), stall=1)

    def test_interruption_and_wrong_digest(self):
        self.cancel.set()
        with self.assertRaises(InterruptedDownload):
            self.fetch()
        self.cancel.clear()
        self.entry["sha256"] = "b" * 64
        with self.assertRaisesRegex(ValueError, "SHA-256"):
            self.fetch(self.server())

    @clones
    def test_cache_uses_copy_on_write_and_checks_identity(self):
        home = self.root / "home"
        src = home / ".ollama/models/blobs/fixture"
        src.parent.mkdir(parents=True)
        src.write_bytes(bytes(len(self.data)))
        self.assertIsNone(delivery.reuse(self.entry, self.target, home))
        src.write_bytes(self.data)
        self.assertEqual(delivery.reuse(self.entry, self.target, home), "Ollama")
        self.assertNotEqual(self.target.stat().st_ino, src.stat().st_ino)
        src.write_bytes(b"changed")
        self.assertEqual(self.target.read_bytes(), self.data)

    @clones
    def test_cli_and_openface_reuse_never_start_a_sharing_session(self):
        home = self.root / "home"
        digest = self.entry["sha256"]
        src = home / ".cache/modelswarm/hub/.modelswarm-upstream/fixture/blobs" / ("sha256-" + digest)
        src.parent.mkdir(parents=True)
        src.write_bytes(self.data)
        with patch.object(lt, "session") as peers, patch.object(delivery, "PublicHub") as hub:
            self.assertEqual(delivery.reuse(self.entry, self.target, home), "ModelSwarm CLI")
            self.assertFalse(src.samefile(self.target))
            other = home / ".openface/models/owner--repo" / self.entry["path"]
            other.parent.mkdir(parents=True)
            src.rename(other)
            self.assertEqual(delivery.reuse(self.entry, self.target, home), "OpenFace")
            self.assertFalse(other.samefile(self.target))
            self.assertEqual(self.target.read_bytes(), self.data)
            peers.assert_not_called()
            hub.assert_not_called()

    def test_restart_detects_saved_prefix_and_recovers_promoted_blob_without_network(self):
        target = {"repo":"a/b","revision":"a"*40,"path":"sub/model.gguf","bytes":len(self.data)}
        entry = delivery.target_entry(target, self.entry["sha256"])
        hub = PublicHub(self.out)
        file = delivery.hub_spec(target,entry)
        part = hub.partial_path(file)
        blob = hub.blob_path(file)
        part.parent.mkdir(parents=True)
        part.write_bytes(self.data[:1000])
        self.assertEqual(delivery.staged_hub(target,entry,self.out,self.target,recover=True),1000)
        self.assertFalse(self.target.exists())
        blob.parent.mkdir()
        blob.write_bytes(self.data)
        self.assertEqual(delivery.staged_hub(target,entry,self.out,self.target,recover=True),len(self.data))
        self.assertEqual(self.target.read_bytes(),self.data)
        self.assertFalse(blob.exists())
        self.assertFalse(part.exists())

    def test_recover_interrupted_blob_link_only_after_writer_releases_lock(self):
        target = {"repo": "a/b", "revision": "a" * 40, "path": "sub/model.gguf", "bytes": len(self.data)}
        hub = PublicHub(self.out)
        file = delivery.hub_spec(target, self.entry)
        part, blob = hub.partial_path(file), hub.blob_path(file)
        part.parent.mkdir(parents=True)
        part.write_bytes(self.data)
        meta = UpstreamModel(target["repo"], target["revision"], {file.path: file})
        with patch.object(hub, "metadata", return_value=meta), patch.object(Path, "unlink", side_effect=InterruptedError):
            with self.assertRaises(InterruptedError):
                hub.obtain(meta.repo, meta.commit, file.path, resume=True, offline=True)
        self.assertTrue(blob.samefile(part))

        def recover():
            return delivery.staged_hub(target, self.entry, self.out, self.target, client=hub, recover=True)

        with release_lock(part.parent, blob.name), self.assertRaises(ReleaseBusyError):
            recover()
        self.assertTrue(blob.samefile(part))
        self.assertFalse(self.target.exists())
        self.assertEqual(recover(), len(self.data))
        self.assertEqual(self.target.read_bytes(), self.data)
        self.assertEqual(self.target.stat().st_nlink, 1)
        self.assertFalse(blob.exists())
        self.assertFalse(part.exists())

    def test_blob_recovery_rejects_unrelated_links_and_corrupt_pairs(self):
        target = {"repo": "a/b", "revision": "a" * 40, "path": "sub/model.gguf", "bytes": len(self.data)}
        hub = PublicHub(self.out)
        file = delivery.hub_spec(target, self.entry)
        part, blob = hub.partial_path(file), hub.blob_path(file)
        part.parent.mkdir(parents=True)
        blob.parent.mkdir()
        blob.write_bytes(self.data)
        outside = self.root / "outside"
        outside.hardlink_to(blob)

        def reject():
            with self.assertRaises(ValueError):
                delivery.staged_hub(target, self.entry, self.out, self.target, client=hub, recover=True)
            self.assertFalse(self.target.exists())
            self.assertTrue(blob.exists())

        reject()
        part.symlink_to(blob)
        reject()
        part.unlink()
        part.write_bytes(self.data)
        reject()
        self.assertEqual(part.read_bytes(), self.data)
        part.unlink()
        part.hardlink_to(blob)
        reject()
        self.assertTrue(outside.samefile(part))
        outside.unlink()
        blob.write_bytes(bytes(len(self.data)))
        reject()
        self.assertTrue(blob.samefile(part))

    def test_complete_prefix_recovers_without_network_and_respects_lock(self):
        target = {"repo": "a/b", "revision": "a" * 40, "path": "sub/model.gguf", "bytes": len(self.data)}
        entry = delivery.target_entry(target, self.entry["sha256"])
        hub = PublicHub(self.out)
        file = delivery.hub_spec(target, entry)
        part = hub.partial_path(file)
        part.parent.mkdir(parents=True)
        part.write_bytes(self.data)
        with patch.object(hub, "metadata", side_effect=AssertionError("Unexpected network lookup")):
            with release_lock(part.parent, hub.blob_path(file).name), self.assertRaises(ReleaseBusyError):
                delivery.staged_hub(target, entry, self.out, self.target, client=hub, recover=True)
            self.assertTrue(part.exists())
            self.assertFalse(self.target.exists())
            self.assertEqual(delivery.staged_hub(target, entry, self.out, self.target, client=hub, recover=True),
                             len(self.data))
        self.assertEqual(self.target.read_bytes(), self.data)
        self.assertFalse(part.exists())

    def test_a_paused_torrent_needs_room_for_the_pieces_it_lacks(self):
        partial, size = self.out / "paused.gguf", 64 * delivery.MIB
        if os.name == "nt":
            subprocess.run(["fsutil", "file", "createnew", str(partial), str(size)], check=True, capture_output=True)
            subprocess.run(["fsutil", "sparse", "setflag", str(partial)], check=True, capture_output=True)
            subprocess.run(["fsutil", "sparse", "setrange", str(partial), "0", str(size)], check=True, capture_output=True)
        else:
            with partial.open("wb") as stream:
                stream.truncate(size)
        with partial.open("r+b") as stream:
            stream.write(os.urandom(8 * delivery.MIB))
        self.assertEqual(partial.stat().st_size, size)
        self.assertTrue(8 * delivery.MIB <= delivery.allocated(partial) < size // 2)
        for missing, enough in ((50, False), (60, True)):
            free = type("Usage", (), {"free": (256 + missing) * delivery.MIB})
            with self.subTest(missing=missing), patch.object(delivery.shutil, "disk_usage", return_value=free):
                if enough:
                    delivery.room_for(self.out, size, partial)
                else:
                    with self.assertRaises(SystemExit) as stopped:
                        delivery.room_for(self.out, size, partial)
                    self.assertEqual(stopped.exception.code, 28)

    def test_cancelled_parallel_download_reports_only_received_bytes_then_resumes(self):
        target = {"repo": "a/b", "revision": "a" * 40, "path": "sub/model.gguf", "bytes": len(self.data)}
        entry = delivery.target_entry(target, self.entry["sha256"])
        hub = self.server()
        self.enterContext(patch("modelswarm.upstream._PARALLEL_MIN", 1))
        counts = []

        def pause(count, total):
            if count:
                counts.append(count)
                hub.cancel.set()

        with self.assertRaisesRegex(UpstreamError, "cancelled"):
            hub.obtain(target["repo"], target["revision"], target["path"], resume=True, progress=pause)
        hub.cancel.clear()
        self.assertTrue(0 < counts[0] < len(self.data))
        self.spans.clear()
        # Windows can change a file's write time after it is closed, so a paused file is read again there.
        scan = {"wraps": delivery.check_file} if os.name == "nt" else {"side_effect": AssertionError("Unexpected full-file scan")}
        with patch.object(delivery, "check_file", **scan):
            self.assertEqual(delivery.staged_hub(target, entry, self.out, self.target, client=hub, recover=True), counts[0])
        self.assertFalse(self.target.exists())
        self.assertFalse(self.spans)
        delivery.fetch_hub(target, entry, self.out, self.target, self.cancel, lambda *_, **k: None, client=hub)
        self.assertEqual(sum(end + 1 - start for start, end in self.spans), len(self.data) - counts[0])
        self.assertEqual(self.target.read_bytes(), self.data)

    def test_bad_complete_prefix_requires_verified_request_to_restart(self):
        target = {"repo": "a/b", "revision": "a" * 40, "path": "sub/model.gguf", "bytes": len(self.data)}
        entry = delivery.target_entry(target, self.entry["sha256"])
        hub = PublicHub(self.out)
        file = delivery.hub_spec(target, entry)
        meta = UpstreamModel(target["repo"], target["revision"], {file.path: file})
        self.enterContext(patch.object(hub, "metadata", return_value=meta))
        part = hub.partial_path(file)
        part.parent.mkdir(parents=True)
        for invalid in (self.data + b"extra", bytes(len(self.data))):
            with self.subTest(size=len(invalid)):
                part.write_bytes(invalid)
                self.assertEqual(delivery.staged_hub(target, entry, self.out, self.target, client=hub, recover=True), 0)
                self.assertFalse(self.target.exists())
                self.assertEqual(part.read_bytes(), invalid)
                with self.assertRaises(UpstreamError):
                    delivery.fetch_hub(target, dict(entry, size=1), self.out, self.target, self.cancel,
                                       lambda *_, **k: None, client=hub)
                self.assertEqual(part.read_bytes(), invalid)
                if len(invalid) == file.size:
                    with patch.object(hub, "_response", side_effect=UpstreamError(404, "unavailable", "EntryNotFound")):
                        with self.assertRaises(UpstreamError):
                            delivery.fetch_hub(target, entry, self.out, self.target, self.cancel, lambda *_, **k: None, client=hub)
                    self.assertEqual(part.read_bytes(), invalid)
                response = io.BytesIO(self.data)
                response.status = 200
                response.getheader = lambda _: str(len(self.data))
                with patch.object(hub, "_response", return_value=response) as request:
                    delivery.fetch_hub(target, entry, self.out, self.target, self.cancel, lambda *_, **k: None, client=hub)
                self.assertEqual(request.call_args.kwargs["offset"], 0)
                self.assertEqual(self.target.read_bytes(), self.data)
                self.assertFalse(part.exists())
                self.target.unlink()
        original = self.out / "outside"
        original.write_bytes(self.data + b"extra")
        part.hardlink_to(original)
        with self.assertRaisesRegex(ValueError, "private file"):
            delivery.fetch_hub(target, entry, self.out, self.target, self.cancel, lambda *_, **k: None, client=hub)
        self.assertTrue(part.samefile(original))
        self.assertEqual(original.read_bytes(), self.data + b"extra")

    def test_late_pause_never_starts_inference(self):
        def transfer(*args, emit, **kwargs):
            emit("file_started")
            return self.target

        def pause(event, **fields):
            if event == "identity":
                signal.getsignal(signal.SIGTERM)(signal.SIGTERM, None)

        self.addCleanup(signal.signal, signal.SIGTERM, signal.getsignal(signal.SIGTERM))
        argv = ["worker", "pull", str(self.out), self.entry["sha256"], "--request"]
        with patch.object(sys, "argv", argv), patch.object(sys, "stdin", io.StringIO('{"prompt":"Test"}')), \
                patch.object(worker, "model", return_value=self.entry), patch.object(worker, "emit", side_effect=pause), \
                patch.object(worker, "download_file", side_effect=transfer), patch.object(worker, "infer") as infer:
            with self.assertRaises(SystemExit) as stopped:
                worker.main()
            self.assertEqual(stopped.exception.code, 130)
            infer.assert_not_called()

    def test_hub_reuses_catalogue_bytes_without_changing_the_selected_source(self):
        digest = self.entry["sha256"]
        path = self.out / digest / "payload" / self.entry["path"]
        path.parent.mkdir(parents=True)
        path.write_bytes(self.data)
        target = {"repo": "mirror/copy", "revision": "b" * 40, "path": "renamed.gguf", "bytes": len(self.data)}
        argv = ["worker", "status", str(self.out), digest, "--request"]
        self.addCleanup(signal.signal, signal.SIGTERM, signal.getsignal(signal.SIGTERM))
        with patch.object(worker, "model", return_value=self.entry) as model, patch.object(worker, "emit") as emit, \
                patch.object(worker, "ROOT", self.root), patch.object(sys, "argv", argv), \
                patch.object(delivery, "fetch_hub") as fetch:
            for known in ("demo", digest):
                if known == digest:
                    (self.root / "weights" / (digest + ".json")).touch()
                with patch.object(sys, "stdin", io.StringIO(json.dumps({"target": target}))):
                    worker.main()
                model.assert_called_with(known)
                emit.assert_any_call("file", digest=digest, name=path.name)
                emit.assert_any_call("status", phase="ready")
                fetch.assert_not_called()
                emit.reset_mock()
            path.unlink()
            argv[1] = "download"
            with patch.object(sys, "stdin", io.StringIO(json.dumps({"target": target}))):
                worker.main()
            self.assertEqual(fetch.call_args.args[0], target)
            self.assertEqual(fetch.call_args.args[3], path)

    def catalogue_worker(self, command, selected):
        self.addCleanup(signal.signal, signal.SIGTERM, signal.getsignal(signal.SIGTERM))
        argv = ["worker", command, str(self.out), selected, "--request"]
        request = io.StringIO('{"prompt":"Test","reuse":true}')
        with patch.object(sys, "argv", argv), patch.object(sys, "stdin", request), \
                patch.object(worker, "model", return_value=self.entry), patch.object(worker, "emit") as emit, \
                patch.object(Path, "home", return_value=self.root / "home"), patch.object(worker, "infer") as infer, \
                patch.object(PublicHub, "_response", side_effect=AssertionError("Unexpected Hub request")), \
                patch.object(worker, "download", side_effect=AssertionError("Unexpected download")):
            worker.main()
        return emit, infer

    def test_catalogue_recovers_complete_hub_bytes_before_download(self):
        digest = self.entry["sha256"]
        folder = self.out / digest
        payload = folder / "payload" / self.entry["path"]
        hub = PublicHub(folder)
        file = delivery.hub_spec({"path": "renamed.gguf"}, self.entry)
        for selected, source in (("demo", hub.partial_path(file)), (digest, hub.blob_path(file))):
            with self.subTest(selected=selected):
                source.parent.mkdir(parents=True)
                source.write_bytes(self.data)
                if selected == "demo":
                    with patch.dict(self.entry, pieces_root="f" * 64):
                        emit, _ = self.catalogue_worker("status", selected)
                    emit.assert_any_call("status", phase="idle")
                    self.assertTrue(source.exists())
                    self.assertFalse(payload.exists())
                _, infer = self.catalogue_worker("pull", selected)
                infer.assert_called_once()
                self.assertEqual(infer.call_args.args[0], payload)
                self.assertEqual(payload.read_bytes(), self.data)
                self.assertFalse(source.exists())
                payload.unlink()

    @clones
    def test_catalogue_cache_hit_releases_only_matching_inactive_hub_prefix(self):
        digest = self.entry["sha256"]
        hub = PublicHub(self.out / digest)
        file = delivery.hub_spec({"path": "renamed.gguf"}, self.entry)
        prefix = hub.partial_path(file)
        prefix.parent.mkdir(parents=True)
        prefix.write_bytes(self.data[:1000])
        other = prefix.with_name("sha256-" + "f" * 64 + ".part")
        other.write_bytes(b"keep")
        cache = self.root / "home/.ollama/models/blobs/fixture"
        cache.parent.mkdir(parents=True)
        cache.write_bytes(self.data)
        emit, infer = self.catalogue_worker("pull", digest)
        emit.assert_any_call("source", source="Ollama cache")
        infer.assert_called_once()
        self.assertFalse(prefix.exists())
        prefix.write_bytes(self.data[:500])
        with release_lock(prefix.parent, hub.blob_path(file).name):
            self.catalogue_worker("status", digest)
        self.assertEqual(prefix.read_bytes(), self.data[:500])
        self.catalogue_worker("status", digest)
        self.assertFalse(prefix.exists())
        self.assertEqual(other.read_bytes(), b"keep")
        self.assertEqual(cache.read_bytes(), self.data)

    def test_torrent_selection_and_fallback(self):
        self.assertEqual(list(delivery.swarm_archives(self.root, self.entry)), [(self.identity, self.raw)])
        with patch.object(delivery, "receive_archive", side_effect=TimeoutError):
            self.assertEqual(delivery.download_curated(self.root, self.entry, self.out, self.cancel,
                             lambda *_, **k: None, lambda:"fallback"), "fallback")

    def test_hub_commit_and_digest_required(self):
        target = {"repo":"a/b","revision":"a"*40,"path":"sub/model.gguf","bytes":len(self.data)}
        client = self.server()
        path = self.target.with_name("weights.gguf")
        wrong = delivery.target_entry(target, "a"*64)
        with self.assertRaises(UpstreamError):
            delivery.fetch_hub(target, wrong, self.out, path, self.cancel, print, client=client)
        self.assertFalse(path.exists())
        for value in ["../model.gguf", "/tmp/model.gguf", "a.exe", "mmproj-model.gguf","model-00001-of-00002.gguf"]:
            with self.assertRaises(ValueError):
                delivery.target_entry(dict(target, path=value), self.entry["sha256"])
        entry = delivery.target_entry(target, self.entry["sha256"])
        self.assertEqual(delivery.fetch_hub(target, entry, self.out, path, self.cancel,
                         lambda *_, **k: None, client=client).read_bytes(), self.data)


if __name__ == "__main__":
    unittest.main()
