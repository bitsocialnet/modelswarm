"""Check which archived torrents a cached file is permitted to join."""
from contextlib import redirect_stderr
import io
from pathlib import Path
import sys
import tempfile
import unittest

import libtorrent as lt

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import prepare_models as prepare
from cache_seeding_test import archive_fixture, record


class SwarmPackaging(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        _, raw, self.file, _, _ = archive_fixture(self.root)
        torrent = lt.torrent_info(raw)
        self.v2 = str(torrent.info_hashes().v2)
        self.identity = {"infohash": str(torrent.info_hashes().v1), "infohashV2": self.v2,
                         "bytes": sum(e[b"length"] for e in lt.bdecode(raw)[b"info"][b"files"] if b"attr" not in e)}
        self.cache = self.root / "weights"
        self.output = self.root / "clean"
        self.output.mkdir()
        self.name = self.v2 + ".torrent"
        tree = lt.bdecode(raw)[b"info"][b"file tree"]
        variant = "unselected.gguf"
        self.variant = dict(record((self.root / "archive" / variant).read_bytes(), variant),
                            piecesRoot=tree[variant.encode()][b""][b"pieces root"].hex())
        self.repo = {"name": "studio/test", "revision": "d" * 40, "infohashV2": "a" * 64,
                     "bytes": self.identity["bytes"], "seeders": 5, "license": "mit",
                     "files": [self.file, self.variant], "pirateFace": self.identity}
        self.snapshot = {"demo": {"name": "demo"}, "entries": [self.repo]}

    def test_distinct_verified_variants_and_duplicate_listing(self):
        envelope = lt.bdecode((self.cache / self.name).read_bytes())
        envelope.update({b"announce": b"https://example.invalid", b"url-list": [b"https://example.invalid/file"]})
        (self.cache / self.name).write_bytes(lt.bencode(envelope))
        matching = {**self.repo, **self.identity}
        result = prepare.package_sources(self.snapshot, [matching], self.output, self.cache)["additional"]
        self.assertEqual(result, {item["sha256"]: [self.v2] for item in self.repo["files"]})
        clean = lt.bdecode((self.output / self.name).read_bytes())
        self.assertEqual(set(clean), {b"info", b"piece layers"})
        self.variant["piecesRoot"] = "f" * 64
        self.assertEqual(prepare.package_sources(self.snapshot, [], self.output, self.cache)["additional"],
                         {self.file["sha256"]: [self.v2]})

    def test_a_changed_or_missing_extra_archive_is_left_out(self):
        self.identity["infohash"] = "0" * 40
        with redirect_stderr(io.StringIO()) as errors:
            result = prepare.package_sources(self.snapshot, [], self.output, self.cache)
        self.assertEqual(result["additional"], {})
        self.assertIn("Unexpected hybrid", errors.getvalue())
        self.identity["infohashV2"] = "1" * 64
        with redirect_stderr(io.StringIO()) as errors:
            result = prepare.package_sources(self.snapshot, [], self.output, self.cache)
            self.assertEqual(result["additional"], {})
            self.assertEqual(result["rebuild"], {})
        self.assertIn("Skipping unavailable", errors.getvalue())
        (self.cache / ("1" * 64 + ".torrent")).write_bytes((self.cache / self.name).read_bytes())
        with redirect_stderr(io.StringIO()) as errors:
            result = prepare.package_sources(self.snapshot, [], self.output, self.cache)
        self.assertEqual(result["additional"], {})
        self.assertIn("Archive hash differs", errors.getvalue())
        self.assertFalse(list(self.output.iterdir()))

    def test_nostrface_requires_same_revision_and_file(self):
        del self.repo["pirateFace"]
        listing = {**self.repo, **self.identity, "files": [self.file]}
        wrong = [dict(listing, revision="b" * 40), dict(listing, files=[dict(self.file, sha256="c" * 64)])]
        self.assertEqual(list(prepare.alternatives(self.snapshot, wrong)), [])
        result = prepare.package_sources(self.snapshot, [listing, listing], self.output, self.cache)["additional"]
        self.assertEqual(result, {self.file["sha256"]: [self.v2]})

    def test_missing_torrent_keeps_only_complete_candidates(self):
        primary, variant = self.file["sha256"], self.variant["sha256"]
        for members in ([primary], [primary, variant]):
            self.identity["bytes"] = sum(item["bytes"] for item in self.repo["files"] if item["sha256"] in members)
            with redirect_stderr(io.StringIO()):
                result = prepare.package_sources(self.snapshot, [], self.output, self.root)
            self.assertEqual(result["additional"], {digest: [self.v2] for digest in members})
            self.assertEqual(result["rebuild"][self.v2]["files"], members)
            self.assertEqual(result["rebuild"][self.v2]["infohash"], self.identity["infohash"])
        del self.repo["pirateFace"]
        listing = {**self.repo, **self.identity}
        with redirect_stderr(io.StringIO()):
            result = prepare.package_sources(self.snapshot, [listing], self.output, self.root)
        self.assertEqual(result["rebuild"][self.v2]["files"], [primary, variant])
        self.assertFalse(list(self.output.iterdir()))


if __name__ == "__main__":
    unittest.main()
