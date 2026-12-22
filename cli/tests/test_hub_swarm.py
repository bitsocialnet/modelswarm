"""One public GGUF from a pinned hybrid. Peers and the HTTP fixture stay on loopback."""
from contextlib import redirect_stderr, redirect_stdout
import hashlib
import io
import json
import os
from pathlib import Path
import tempfile
import threading
import time
import unittest
from unittest.mock import patch

import libtorrent as lt

from modelswarm import fit, packing, swarm
from modelswarm.cli import main
from modelswarm.engine import InterruptedDownload, session_settings
from modelswarm.upstream import OriginUnavailable, PublicHub, UpstreamError, UpstreamFile
from test_hub import GGUF
from test_upstream import public_hub_fixture


class HubSwarmTests(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory())).resolve()
        self.cache = self.root / "cache"
        home = self.root / "empty"
        self.enterContext(patch("modelswarm.hub.Path.home", return_value=home))
        self.enterContext(patch.dict(os.environ, {"HF_HUB_CACHE": str(home / "hf"),
                                                 "OLLAMA_MODELS": str(home / "ollama")}))
        self.name = "tiny-Q4_K_M.gguf"
        self.payload = GGUF + bytes(range(255)) * 2307
        self.url, self.state = self.enterContext(public_hub_fixture(
            {self.name: self.payload, "other.json": b"{}"}, {self.name}))
        self.hub = PublicHub(self.cache, self.url)
        self.enterContext(patch("modelswarm.hub.PublicHub", lambda cache, **kw: PublicHub(cache, self.url, **kw)))
        self.target = f"https://huggingface.co/{self.state.repo}/resolve/{self.state.commit}/{self.name}"
        self.digest = hashlib.sha256(self.payload).hexdigest()
        self.file = UpstreamFile(self.name, len(self.payload), self.digest, "sha256")
        files = {}
        archive = self.root / "archive"
        archive.mkdir()
        for name, content in [("other.json", b"{}"), (self.name, self.payload)]:
            file = archive / name
            file.write_bytes(content)
            files[name] = file
        self.raw, info = packing.build("archive", files, "indexed")
        ids = packing.identity(info)
        self.pin = {"source": "openface", "v1": ids["infohash_v1"], "v2": ids["infohash_v2"]}
        self.record = {"sha256": self.digest, "bytes": len(self.payload),
                       "piecesRoot": info[b"file tree"][self.name.encode()][b""][b"pieces root"].hex(),
                       "swarms": [self.pin]}
        self.enterContext(patch.object(fit, "catalogue_files", return_value={(self.name, self.digest): self.record}))
        self.torrent = self.hub.cache / "torrents" / (self.pin["v2"] + ".torrent")
        self.torrent.parent.mkdir(parents=True)
        self.torrent.write_bytes(self.raw)
        self.peer = ("127.0.0.1", 1)
        self.attempts = []
        receive = swarm.receive
        metadata = swarm.fetch_metadata

        def metadata_only(*args):
            return metadata(*args, peer=self.peer)

        self.metadata = self.enterContext(patch.object(swarm, "fetch_metadata", side_effect=metadata_only))

        def loopback(entry, path, archive, raw, cancel, emit, **options):
            self.attempts.append(archive)
            options.update(peer=self.peer, stall=4)
            return receive(entry, path, archive, raw, cancel, emit, **options)

        self.receiver = self.enterContext(patch.object(swarm, "receive", side_effect=loopback))
        response = PublicHub._response
        self.lookups = []

        def local_only(client, url, *args, **kwargs):
            if url.startswith("https://openface.co/api/v1/torrents/"):
                self.lookups.append(url)
                raise OriginUnavailable(503, "no matching archive available", "UpstreamUnavailable")
            if not url.startswith(self.url + "/"):
                raise AssertionError("Unexpected remote connection")
            return response(client, url, *args, **kwargs)

        self.enterContext(patch.object(PublicHub, "_response", local_only))

    def command(self, *args, expected=0):
        output, messages = io.StringIO(), io.StringIO()
        with redirect_stdout(output), redirect_stderr(messages):
            result = main([*args, "--cache-dir", str(self.cache)])
        self.assertEqual(result, expected, output.getvalue() + messages.getvalue())
        self.messages = messages.getvalue()
        return json.loads(output.getvalue()) if args[0] == "pull" else output.getvalue()

    def assert_download(self, result):
        snapshot = Path(result["snapshot"])
        self.assertEqual([f.name for f in snapshot.iterdir()], [self.name])
        self.assertEqual((snapshot / self.name).read_bytes(), self.payload)
        self.assertFalse(self.hub.partial_path(self.file).exists())
        self.assertFalse(list(self.cache.rglob("*.unused")))

    def test_offline_checks_and_unavailable_origin_preserve_valid_interior_pieces(self):
        part = self.hub.partial_path(self.file)
        part.parent.mkdir(parents=True)
        width = lt.torrent_info(self.raw).piece_length()
        interrupted = bytes(width) + self.payload[width:]
        part.write_bytes(interrupted)
        self.command("pull", self.target, "--offline", expected=1)
        self.assertEqual(self.state.requests, [])
        self.assertEqual(hashlib.sha256(part.read_bytes()).digest(), hashlib.sha256(interrupted).digest())
        self.state.metadata_status = 404
        self.command("pull", self.target, expected=1)
        self.assertEqual(hashlib.sha256(part.read_bytes()).digest(), hashlib.sha256(interrupted).digest())
        self.receiver.assert_not_called()
        self.state.metadata_status = 200
        self.assert_download(self.command("pull", self.target, "--swarm"))
        self.assertEqual([r["headers"]["Range"] for r in self.state.requests if "/resolve/" in r["path"]],
                         [f"bytes=0-{width - 1}"])

    def test_explicit_https_pull_can_replace_a_sparse_peer_file_without_discovery(self):
        part = self.hub.partial_path(self.file)
        part.parent.mkdir(parents=True)
        part.write_bytes(bytes(256) + self.payload[256:])
        self.assert_download(self.command("pull", self.target))
        self.assertNotIn("Range", self.state.requests[-1]["headers"])
        self.receiver.assert_not_called()

    def test_stalled_peer_file_survives_an_unavailable_https_response(self):
        part = self.hub.partial_path(self.file)
        width = lt.torrent_info(self.raw).piece_length()
        interrupted = self.payload[:width] + bytes(width) + self.payload[2 * width:]

        def stall(entry, path, *args, **kwargs):
            path.write_bytes(interrupted)
            raise swarm.Stalled(width)

        self.receiver.side_effect = stall
        self.state.redirects[self.name] = self.url + "/unavailable"
        self.command("pull", self.target, "--swarm", expected=1)
        self.assertEqual(hashlib.sha256(part.read_bytes()).digest(), hashlib.sha256(interrupted).digest())
        self.assertFalse(self.hub.blob_path(self.file).exists())

    def test_combined_pull_repairs_sparse_data_and_only_requests_missing_pieces(self):
        part = self.hub.partial_path(self.file)
        part.parent.mkdir(parents=True)
        sparse = bytearray(self.payload)
        sparse[1] ^= 3
        sparse[-1] ^= 5
        part.write_bytes(sparse)
        self.assert_download(self.command("pull", self.target, "--swarm"))
        self.assertEqual(self.attempts, [self.pin["v2"]])
        spans = [req["headers"]["Range"] for req in self.state.requests if "/resolve/" in req["path"]]
        width = lt.torrent_info(self.raw).piece_length()
        self.assertEqual(spans, [f"bytes=0-{width - 1}", f"bytes={len(sparse) // width * width}-"])
        self.state.requests.clear()
        self.assert_download(self.command("pull", self.target, "--swarm"))
        self.assertEqual(self.state.requests, [])
        self.receiver.assert_called_once()

    def start_peer(self):
        session = lt.session(session_settings(False, 0))
        self.addCleanup(session.pause)
        params = lt.add_torrent_params()
        params.ti = lt.torrent_info(self.raw)
        params.save_path = str(self.root)
        seed = session.add_torrent(params)
        end = time.monotonic() + 5
        while not seed.status().is_seeding and time.monotonic() < end:
            time.sleep(0.05)
        self.assertTrue(seed.status().is_seeding)
        self.peer = ("127.0.0.1", session.listen_port())
        return seed

    def test_fresh_profile_uses_a_pinned_peer_if_origin_disappears(self):
        self.state.metadata_status = 404
        self.start_peer()
        self.assert_download(self.command("pull", self.target, "--swarm"))
        self.assertEqual(self.attempts, [self.pin["v2"]])
        self.assertFalse(any("/resolve/" in req["path"] for req in self.state.requests))
        self.assertIn("BitTorrent", self.messages)

    def test_peer_alone_supplies_checked_metadata_and_file_after_both_sites_disappear(self):
        self.state.metadata_status = 404
        self.torrent.unlink()
        seed = self.start_peer()
        self.assert_download(self.command("pull", self.target, "--swarm"))
        self.assertEqual(len(self.lookups), 1)
        self.assertEqual(lt.bdecode(self.torrent.read_bytes()), {b"info": lt.bdecode(self.raw)[b"info"]})
        self.assertEqual(self.attempts, [self.pin["v2"]])
        self.metadata.assert_called_once()
        self.assertGreater(seed.status().total_payload_upload, 0)
        self.assertFalse(any("/resolve/" in req["path"] for req in self.state.requests))
        self.assertIn("metadata from peers", self.messages)

    def test_peer_metadata_never_selects_payloads_and_checks_both_identities(self):
        self.state.metadata_status = 503
        self.torrent.unlink()
        seed = self.start_peer()
        original = self.metadata.side_effect
        valid = self.pin.copy()
        self.pin["v1"] = "0" * 40

        # Simulate metadata for the wrong pin independently of the library's magnet check.
        def verify(_, stage, cancel, deadline):
            data = original(valid, stage, cancel, deadline)
            self.assertEqual(seed.status().total_payload_upload, 0)
            self.assertEqual(list(Path(stage).iterdir()), [])
            return data

        self.metadata.side_effect = verify
        self.command("pull", self.target, "--swarm", expected=1)
        self.metadata.assert_called_once()
        self.receiver.assert_not_called()
        self.assertFalse(self.torrent.exists())

    def test_healthy_origin_does_not_wait_for_magnet_lookup(self):
        self.torrent.unlink()
        self.assert_download(self.command("pull", self.target, "--swarm"))
        self.assertIn("HTTPS fallback", self.messages)
        self.metadata.assert_not_called()

    def test_cached_peer_metadata_works_with_https_when_the_origin_returns(self):
        self.torrent.write_bytes(lt.bencode({b"info": lt.bdecode(self.raw)[b"info"]}))
        self.assert_download(self.command("pull", self.target, "--swarm"))
        self.assertEqual(self.lookups, [])
        self.assertNotIn("HTTPS fallback", self.messages)
        self.metadata.assert_not_called()

    def test_available_second_archive_precedes_peer_metadata_requests(self):
        self.record["swarms"].insert(0, {**self.pin, "v2": "c" * 64})
        self.state.metadata_status = 404
        self.start_peer()
        self.assert_download(self.command("pull", self.target, "--swarm"))
        self.assertEqual(self.attempts, [self.pin["v2"]])
        self.metadata.assert_not_called()

    def test_no_magnet_on_access_denial_or_invalid_archive_response(self):
        self.torrent.unlink()
        self.state.metadata_status = 404
        for error in (UpstreamError(403, "forbidden"), UpstreamError(429, "slow down"), ValueError("invalid")):
            with self.subTest(error=error), patch("modelswarm.peer_delivery._archive", side_effect=error):
                self.command("pull", self.target, "--swarm", expected=1)
        self.metadata.assert_not_called()
        self.receiver.assert_not_called()

    def test_metadata_cancel_and_deadline_leave_no_files_or_payload_session(self):
        original = self.metadata.side_effect
        cancel = threading.Event()

        def interrupt(pin, stage, event, deadline):
            self.assertLessEqual(deadline, time.monotonic() + 15)
            return original(pin, stage, event, min(deadline, time.monotonic() + 0.1))

        start = time.monotonic()
        self.metadata.side_effect = interrupt
        self.torrent.unlink()
        self.state.metadata_status = 404
        self.command("pull", self.target, "--swarm", expected=1)
        cancel.set()
        with self.assertRaises(InterruptedDownload):
            original(self.pin, self.torrent.parent, cancel, time.monotonic() + 3)
        self.assertLess(time.monotonic() - start, 4)
        self.metadata.assert_called_once()
        self.receiver.assert_not_called()
        self.assertFalse(list(self.torrent.parent.iterdir()))

    def test_service_outage_uses_only_peers_for_the_pinned_file(self):
        self.state.metadata_status = 503

        def peer(entry, path, *args, **kwargs):
            self.assertEqual(entry["sources"], [])
            path.write_bytes(self.payload)

        self.receiver.side_effect = peer
        self.assert_download(self.command("pull", self.target, "--swarm"))
        self.assertIn("BitTorrent only", self.messages)
        self.receiver.assert_called_once()

    def test_default_never_starts_peer_discovery_or_reads_torrent_metadata(self):
        self.torrent.write_bytes(b"invalid")
        self.assert_download(self.command("pull", self.target))
        self.receiver.assert_not_called()
        self.assertEqual(self.lookups, [])
        self.metadata.assert_not_called()

    def test_access_denied_and_changed_digests_fail_before_starting_any_swarm(self):
        self.state.metadata_status = 403
        self.command("pull", self.target, "--swarm", expected=1)
        self.state.metadata_status = 200
        self.state.files[self.name] += b"changed"
        self.command("pull", self.target, "--swarm", expected=1)
        self.receiver.assert_not_called()
        self.assertFalse(self.hub.blob_path(self.file).exists())

    def test_non_public_or_malformed_http_200_never_allows_peer_recovery(self):
        for flags in [{"private": True}, {"gated": "auto"}, {"gated": True}, {"sha": "a" * 40}]:
            with self.subTest(flags=flags):
                self.receiver.reset_mock()
                self.state.metadata_override = {**self.state.metadata(), **flags}
                self.command("pull", self.target, "--swarm", expected=1)
                self.receiver.assert_not_called()
        self.assertFalse(self.hub.blob_path(self.file).exists())

    def test_rate_limit_or_other_client_error_does_not_allow_peer_recovery(self):
        for status in (401, 403, 429, 451):
            with self.subTest(status=status):
                self.receiver.reset_mock()
                self.state.metadata_status = status
                self.state.metadata_error_code = ""
                self.command("pull", self.target, "--swarm", expected=1)
                self.receiver.assert_not_called()

    def test_swarm_is_incompatible_with_offline_listing_or_suppressed_discovery(self):
        for flag in ["--list", "--offline", "--no-discovery"]:
            result = self.command("pull", self.target, "--swarm", flag, expected=1)
            self.assertIn("--swarm", result["error"])
        self.assertEqual(self.state.requests, [])
        self.receiver.assert_not_called()

    def test_bad_cached_metadata_gets_one_refresh_without_following_links(self):
        from modelswarm.peer_delivery import _archive
        self.torrent.write_bytes(b"invalid")
        response = io.BytesIO(self.raw)
        response.getheader = lambda name: str(len(self.raw))
        with patch.object(self.hub, "_response", return_value=response) as fetch:
            self.assertEqual(_archive(self.hub, self.pin, time.monotonic() + 15), self.raw)
            self.assertEqual(self.torrent.read_bytes(), self.raw)
            fetch.assert_called_once()
            os.link(self.torrent, self.root / "other")
            with self.assertRaises(ValueError):
                _archive(self.hub, self.pin, time.monotonic() + 15)
            fetch.assert_called_once()

    def test_archive_lookup_saves_only_checked_file_metadata_and_reuses_it(self):
        from modelswarm.peer_delivery import _archive
        for source, host, key in [("openface", "openface.co/api/v1", "v2"),
                                  ("pirateface", "pirateface.co/api", "v1")]:
            with self.subTest(source=source):
                self.torrent.unlink()
                raw = lt.bencode({**lt.bdecode(self.raw), b"announce": b"https://example.invalid"})
                response = io.BytesIO(raw)
                response.getheader = lambda name: str(len(raw))
                pin = {**self.pin, "source": source}
                with patch.object(self.hub, "_response", return_value=response) as fetch:
                    for _ in range(2):
                        self.assertEqual(_archive(self.hub, pin, time.monotonic() + 15), self.raw)
                    fetch.assert_called_once()
                    self.assertEqual(fetch.call_args.args[0], f"https://{host}/torrents/{pin[key]}.torrent")
                    self.assertEqual(self.torrent.read_bytes(), self.raw)

    def test_stalled_sparse_payload_falls_back_at_last_contiguous_piece(self):
        width = lt.torrent_info(self.raw).piece_length()

        def stall(_entry, path, *args, **kwargs):
            path.write_bytes(self.payload[:width] + b"\0" * (len(self.payload) - width))
            raise swarm.Stalled(width)

        self.receiver.side_effect = stall
        self.assert_download(self.command("pull", self.target, "--swarm"))
        self.assertIn("HTTPS fallback", self.messages)
        self.assertEqual(self.state.requests[-1]["headers"]["Range"], f"bytes={width}-")

    def test_unusable_archive_and_an_interrupted_sparse_file_recover_over_http(self):
        self.torrent.write_bytes(b"broken")
        part = self.hub.partial_path(self.file)
        part.parent.mkdir(parents=True)
        part.write_bytes(self.payload[:-5] + bytes(5))
        self.assert_download(self.command("pull", self.target, "--swarm"))
        self.assertIn("HTTPS fallback", self.messages)
        self.receiver.assert_not_called()

    def test_interrupted_data_can_be_promoted_without_any_network(self):
        part = self.hub.partial_path(self.file)
        part.parent.mkdir(parents=True)
        part.write_bytes(self.payload)
        self.assert_download(self.command("pull", self.target, "--swarm"))
        self.assertEqual(self.state.requests, [])
        self.receiver.assert_not_called()

    def test_metadata_must_bind_both_hashes_and_excludes_transport_hints(self):
        from modelswarm.peer_delivery import checked_metadata
        extra = {b"announce": b"http://localhost/ignore", b"url-list": b"https://example.invalid",
                 b"nodes": [[b"127.0.0.1", 1]], b"httpseeds": [b"http://localhost/"]}
        self.assertEqual(checked_metadata(lt.bencode({**lt.bdecode(self.raw), **extra}), self.pin), self.raw)
        for key in ("v1", "v2"):
            with self.assertRaises(ValueError):
                checked_metadata(self.raw, {**self.pin, key: "0" * len(self.pin[key])})

    def test_origin_loss_and_untrusted_archive_fail_without_joining(self):
        self.state.metadata_status = 404
        self.pin["v1"] = "0" * 40
        result = self.command("pull", self.target, "--swarm", expected=1)
        self.assertIn("Origin unavailable", result["error"])
        self.assertFalse(self.hub.blob_path(self.file).exists())
        self.receiver.assert_not_called()
        self.metadata.assert_not_called()

    def test_skip_one_stale_archive_when_a_second_matches(self):
        stale = {**self.pin, "v2": "c" * 64}
        self.record["swarms"].insert(0, stale)
        (self.torrent.parent / (stale["v2"] + ".torrent")).write_bytes(self.raw)
        self.assert_download(self.command("pull", self.target, "--swarm"))
        self.assertEqual(self.attempts, [self.pin["v2"]])

    def test_run_after_fit_invokes_runtime_only_with_the_verified_snapshot(self):
        with patch("modelswarm.runtime.executable", return_value="test"), patch("modelswarm.runtime.launch") as launch:
            self.command("run", self.state.repo, "--revision", self.state.commit, "--swarm", "--fit", "cpu:8")
            self.assert_download(launch.call_args.args[2])
            self.assertIn("BitTorrent + HTTPS", self.messages)
            self.assertEqual(self.attempts, [self.pin["v2"]])

    def test_automatic_swarm_fit_filters_to_matching_archives_but_keeps_explicit_pins(self):
        larger = "tiny-Q8_0.gguf"
        self.state.files[larger] = self.payload + b"x"
        self.state.lfs_paths.add(larger)
        args = ["run", self.state.repo, "--swarm", "--fit", "cpu:8"]
        with patch("modelswarm.runtime.executable", return_value="test"), patch("modelswarm.runtime.launch") as launch:
            self.command(*args)
            self.assert_download(launch.call_args.args[2])
            self.command(*args, "--file", larger, expected=1)
            self.assertIn("No pinned swarm", self.messages)
            launch.assert_called_once()

    def test_current_head_has_to_match_a_covered_file(self):
        self.state.files[self.name] += b"other"
        result = self.command("pull", self.state.repo, "--swarm", expected=1)
        self.assertIn("No pinned swarm", result["error"])
        self.receiver.assert_not_called()
        self.assertFalse(any("/resolve/" in req["path"] for req in self.state.requests))
