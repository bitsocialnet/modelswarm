"""Local hybrid exchange, transport isolation and untrusted metadata checks."""

from contextlib import redirect_stdout
import hashlib
import io
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import threading
import unittest
from unittest.mock import patch

import libtorrent as lt

from modelswarm import hybrid, packing
from modelswarm.cli import main


class HybridTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name).resolve()
        self.source = self.root / "source"
        self.source.mkdir()
        self.torrent = self.root / "model.torrent"
        self.dest = self.root / "download"
        self.weights = self.source / "weights.gguf"
        self.payload = b"GGUF\x03\0\0\0" + bytes(16) + hashlib.shake_256(b"fixture").digest(590000)
        self.weights.write_bytes(self.payload)

    def build(self, padding="indexed"):
        raw, _ = packing.build("model", packing.sources(self.source), padding)
        self.torrent.write_bytes(raw)
        return lt.bdecode(raw)

    def rejected(self, *args):
        with redirect_stdout(io.StringIO()) as out, patch("modelswarm.hybrid.lt.session") as session:
            status = main(list(map(str, args)))
            session.assert_not_called()
        self.assertEqual(status, 1, out.getvalue())
        return json.loads(out.getvalue())["error"]

    def test_strips_nonlocal_transport_hints_before_native_parsing(self):
        data = self.build()
        clean = self.torrent.read_bytes()
        data.update({b"announce": b"https://example.invalid/announce",
                     b"nodes": [[b"example.invalid", 6881]], b"url-list": b"https://example.invalid/model",
                     b"announce-list": [[b"udp://example.invalid:8080"]], b"httpseeds": [b"http://example.invalid/"]})
        self.torrent.write_bytes(lt.bencode(data))
        with patch("modelswarm.hybrid.lt.torrent_info", wraps=lt.torrent_info) as parse:
            hybrid.read_torrent(self.torrent)
            parse.assert_called_once_with(clean)

    def test_malformed_metadata_refused(self):
        for change in ("path", "root", "symlink", "tree", "piece", "layer", "attr"):
            data = self.build()
            info = data[b"info"]
            if change == "path":
                info[b"files"][0][b"path"] = [b"..", b"payload"]
            elif change == "root":
                info[b"name"] = b"../other"
            elif change == "symlink":
                info[b"files"][0][b"attr"] = b"l"
            elif change == "tree":
                info[b"file tree"][b"extra"] = {b"": {b"length": 0}}
            elif change == "piece":
                info[b"pieces"] = info[b"pieces"][:-1]
            elif change == "layer":
                key, = data[b"piece layers"]
                data[b"piece layers"][key] = bytes(len(data[b"piece layers"][key]))
            else:
                info[b"files"][0][b"attr"] = b"p"
            self.torrent.write_bytes(lt.bencode(data))
            with self.subTest(change=change), self.assertRaises(ValueError):
                hybrid.read_torrent(self.torrent)

    def test_only_explicit_loopback_and_exact_pins_before_network(self):
        self.build()
        pull = ("pull-torrent", self.torrent, "-o", self.dest)
        seed = ("seed-torrent", self.torrent, self.source)
        for peer in ("localhost:6881", "127.0.0.2:1", "0.0.0.0:1", "[::1]:1", "1.2.3.4:1", "127.0.0.1:65536"):
            self.assertIn("127.0.0.1", self.rejected(*pull, "--peer", peer))
            self.assertIn("127.0.0.1", self.rejected(*seed, "--listen", peer))
        self.rejected(*pull, "--peer", "127.0.0.1:0")
        self.rejected(*pull, "--peer", "127.0.0.1:1", "--timeout", "nan")
        self.assertIn("infohash mismatch", self.rejected(*pull, "--peer", "127.0.0.1:1", "--expect-v2", "0" * 64))
        self.assertIn("infohash mismatch", self.rejected(*seed, "--expect-v1", "0" * 40))
        self.assertFalse(self.dest.exists())
        self.dest.mkdir()
        self.assertIn("new directory", self.rejected(*pull, "--peer", "127.0.0.1:1"))

    def test_seed_checks_both_hash_families_and_formats_before_network(self):
        seed = ("seed-torrent", self.torrent, self.source)
        data = self.build()
        data[b"info"][b"pieces"] = bytes(len(data[b"info"][b"pieces"]))
        self.torrent.write_bytes(lt.bencode(data))
        self.assertIn("v1 piece", self.rejected(*seed))
        self.build()
        self.weights.write_bytes(self.payload[:-1] + bytes([self.payload[-1] ^ 1]))
        self.assertIn("v2 pieces root", self.rejected(*seed))
        self.weights.write_bytes(b"#!/bin/sh\n")
        self.build()
        self.assertIn("--allow-unsafe", self.rejected(*seed))
        self.weights.rename(self.source / "script.py")
        self.build()
        self.assertIn("--allow-unsafe", self.rejected("pull-torrent", self.torrent, "-o", self.dest, "--peer", "127.0.0.1:1"))

    def test_private_stage_is_cleaned_on_timeout(self):
        self.build()
        with redirect_stdout(io.StringIO()) as out:
            code = main(["pull-torrent", str(self.torrent), "-o", str(self.dest),
                         "--peer", "127.0.0.1:1", "--timeout", "0.15"])
        self.assertEqual(code, 1, out.getvalue())
        self.assertIn("timed out", json.loads(out.getvalue())["error"])
        self.assertFalse(self.dest.exists())
        self.assertEqual(list(self.root.glob(".modelswarm-*")), [])

    def pull_with_publication_race(self, after_check):
        self.build()
        lexists = os.path.lexists

        def download(torrent, directory, *args):
            (directory / "model").mkdir()
            (directory / "model" / self.weights.name).write_bytes(self.payload)
            return {}

        def race(path):
            exists = lexists(path)
            if path == self.dest and exchange.called:
                after_check(exchange.call_args.args[-1])
            return exists

        with patch.object(hybrid, "exchange", side_effect=download) as exchange, \
                patch("os.path.lexists", side_effect=race), redirect_stdout(io.StringIO()) as out:
            code = main(["pull-torrent", str(self.torrent), "-o", str(self.dest), "--peer", "127.0.0.1:1"])
        self.assertEqual(list(self.root.glob(".modelswarm-*")), [])
        return code, json.loads(out.getvalue())

    def test_cancel_after_final_output_check_prevents_publication(self):
        code, result = self.pull_with_publication_race(lambda cancel: cancel.set())
        self.assertEqual(code, 130, result)
        self.assertFalse(self.dest.exists())

    def test_competing_empty_directory_is_preserved_after_final_output_check(self):
        def create_competitor(cancel):
            self.dest.mkdir()
            self.competitor = self.dest.stat()

        code, result = self.pull_with_publication_race(create_competitor)
        self.assertEqual(code, 1, result)
        self.assertTrue(os.path.samestat(self.competitor, self.dest.stat()))
        self.assertEqual(list(self.dest.iterdir()), [])

    def test_unavailable_no_replace_fails_closed(self):
        with patch.object(sys, "platform", "linux"), patch.object(hybrid.ctypes, "CDLL", return_value=object()), \
                self.assertRaisesRegex(OSError, "no-replace"):
            hybrid.publish_directory(self.source, self.dest, threading.Event())
        self.assertTrue(self.source.is_dir())
        self.assertFalse(self.dest.exists())

    def exchange(self):
        command = [sys.executable, "-B", "-m", "modelswarm"]
        args = [*command, "seed-torrent", self.torrent, self.source, "--timeout", "15"]
        with subprocess.Popen(args, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True) as seed:
            try:
                event = seed.stderr.readline()
                self.assertTrue(event, "seed stopped before announcing its address")
                peer = json.loads(event)["peer"]
                self.assertRegex(peer, r"^127\.0\.0\.1:[1-9]\d*$")
                # Editing the original must neither change the bytes served nor trigger repairs.
                self.weights.write_bytes(b"edited")
                pull = subprocess.run([*command, "pull-torrent", self.torrent, "-o", self.dest, "--peer", peer,
                                       "--timeout", "8"], capture_output=True, timeout=15, text=True)
                self.assertEqual(pull.returncode, 0, pull.stdout + pull.stderr)
            finally:
                seed.terminate()
                stdout, stderr = seed.communicate(timeout=20)
        self.assertEqual(seed.returncode, 0, stdout + stderr)
        self.assertGreater(json.loads(stdout)["uploaded"], 0)
        self.assertGreater(json.loads(pull.stdout)["downloaded"], 0)
        self.assertEqual((self.dest / self.weights.name).read_bytes(), self.payload)
        self.assertEqual(self.weights.read_bytes(), b"edited")

    def test_real_single_file_without_outer_layers(self):
        data = self.build()
        del data[b"piece layers"]
        self.torrent.write_bytes(lt.bencode(data))
        self.exchange()
        self.assertEqual(list(self.dest.iterdir()), [self.dest / self.weights.name])

    def test_real_omitted_tail_pad_before_trailing_empty_files(self):
        for name in ("z1.txt", "z2.txt"):
            (self.source / name).touch()
        data = self.build()
        info = data[b"info"]
        self.assertEqual(info[b"files"].pop(1)[b"attr"], b"p")
        tail = len(self.payload) % info[b"piece length"]
        info[b"pieces"] = info[b"pieces"][:-20] + hashlib.sha1(self.payload[-tail:]).digest()
        self.torrent.write_bytes(lt.bencode(data))
        self.exchange()
        for name in ("z1.txt", "z2.txt"):
            self.assertEqual((self.dest / name).read_bytes(), b"")

    def test_omitted_interior_pad_rejected_before_aligned_file_and_empty_tail(self):
        (self.source / "z1.txt").write_bytes(bytes(262144))
        (self.source / "z2.txt").touch()
        data = self.build("bare")
        info = data[b"info"]
        self.assertEqual(info[b"files"].pop(1)[b"attr"], b"p")
        with self.assertRaisesRegex(ValueError, "padding"):
            hybrid.layout(info, data[b"piece layers"])

    def test_real_bare_multifile_with_link_empty_file_and_no_final_pad(self):
        (self.source / "model").mkdir()
        (self.source / "model" / "copy.gguf").symlink_to(self.weights)
        (self.source / "empty.txt").touch()
        data = self.build("bare")
        # Compatible existing torrents can end on actual data, without a trailing pad.
        info = data[b"info"]
        self.assertEqual(info[b"files"].pop()[b"attr"], b"p")
        info[b"pieces"] = info[b"pieces"][:-20] + hashlib.sha1(self.payload[2 * info[b"piece length"]:]).digest()
        self.torrent.write_bytes(lt.bencode(data))
        self.exchange()
        self.assertEqual((self.dest / "model/copy.gguf").read_bytes(), self.payload)
        self.assertFalse((self.dest / "model/copy.gguf").is_symlink())
        self.assertEqual((self.dest / "empty.txt").read_bytes(), b"")
        self.assertFalse((self.dest / ".pad").exists())


if __name__ == "__main__":
    unittest.main()
