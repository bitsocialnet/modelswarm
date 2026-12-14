"""Offline checks for the metadata bridge. Requires the CLI's pinned libtorrent."""

import hashlib
import unittest
from unittest.mock import patch

try:
    import libtorrent as lt
    import openface
except ImportError as error:
    if error.name in ("libtorrent", "modelswarm"):
        raise unittest.SkipTest("Use the ModelSwarm CLI environment for torrent metadata tests") from error
    raise


NAME = "owner/test-GGUF"
REVISION = "3" * 40
PATH = "test-Q4_K_M.gguf"
CONTENTS = b"GGUF"
DIGEST = hashlib.sha256(CONTENTS).hexdigest()
FILE = {"path": PATH, "size_bytes": 4, "sha256": DIGEST, "pieces_root": DIGEST}
SOURCE = {
    "id": NAME, "sha": REVISION, "private": False, "gated": False, "cardData": {"license": "apache-2.0"},
    "siblings": [{"rfilename": PATH, "size": 4, "lfs": {"size": 4, "sha256": DIGEST}}],
}


def hybrid(name):
    info = {
        b"name": name, b"meta version": 2, b"piece length": 16384,
        b"files": [{b"path": [PATH.encode()], b"length": 4}],
        b"file tree": {PATH.encode(): {b"": {b"length": 4, b"pieces root": bytes.fromhex(DIGEST)}}},
        b"pieces": hashlib.sha1(CONTENTS).digest(),
    }
    return lt.bencode({b"info": info}), hashlib.sha1(lt.bencode(info)).hexdigest(), hashlib.sha256(lt.bencode(info)).hexdigest()


class SourceTests(unittest.TestCase):
    def test_two_swarms_can_refer_to_one_gguf_but_must_not_swap_infohashes(self):
        first, h1, h2 = hybrid(b"test-a")
        second, b1, b2 = hybrid(b"test-b")
        openface.check_torrent(first, h1, h2, [FILE])
        openface.check_torrent(second, b1, b2, [FILE])
        for raw, v1, v2 in [(first, b1, h2), (first, h1, b2), (second, h1, h2)]:
            with self.assertRaisesRegex(ValueError, "identity"):
                openface.check_torrent(raw, v1, v2, [FILE])
        for change in [{"pieces_root": "7" * 64}, {"path": "other.gguf"}, {"size_bytes": 100}]:
            with self.assertRaisesRegex(ValueError, "root"):
                openface.check_torrent(first, h1, h2, [{**FILE, **change}])

    def test_only_public_pinned_sources(self):
        for change in [{"id": "elsewhere/test"}, {"sha": "b" * 40}, {"gated": "auto"}, {"private": True},
                       {"disabled": True}, {"cardData": {"license": "other"}}]:
            with patch.object(openface, "get_json", return_value={**SOURCE, **change}), self.assertRaises(ValueError):
                openface.pinned_source(NAME, REVISION)

    def test_digests_and_file_policy(self):
        manifest = {"files": [FILE], "total_size_bytes": 4}
        self.assertEqual(openface.checked_files(manifest, SOURCE), [FILE])
        for change in [{"sha256": "7" * 64}, {"size_bytes": 100}, {"pieces_root": "xyz"}]:
            with self.assertRaises(ValueError):
                openface.checked_files({**manifest, "files": [{**FILE, **change}]}, SOURCE)
        for path in ["script.py", "model.pkl", "../weights.gguf", ".git/info.json"]:
            source = {**SOURCE, "siblings": [{**SOURCE["siblings"][0], "rfilename": path}]}
            with self.assertRaises(ValueError):
                openface.checked_files({**manifest, "files": [{**FILE, "path": path}]}, source)

    def test_subsets_require_opt_in_and_verify_every_supplied_path(self):
        siblings = [*SOURCE["siblings"], {**SOURCE["siblings"][0], "rfilename": "extra.gguf"}]
        source = {**SOURCE, "siblings": siblings}
        manifest = {"files": [FILE], "total_size_bytes": 4}
        with self.assertRaisesRegex(ValueError, "Incomplete"):
            openface.checked_files(manifest, source)
        self.assertEqual(openface.checked_files(manifest, source, allow_subset=True), [FILE])
        for change in ({"path": "foreign.gguf"}, {"sha256": "7" * 64}):
            with self.subTest(change=change), self.assertRaises(ValueError):
                openface.checked_files({**manifest, "files": [{**FILE, **change}]}, source, allow_subset=True)
        with self.assertRaisesRegex(ValueError, "duplicate"):
            openface.checked_files(manifest, {**SOURCE, "siblings": SOURCE["siblings"] * 2}, allow_subset=True)

    def test_quant_selection_rejects_ambiguous_or_auxiliary_only_files(self):
        for path in ["mmproj-test-Q4_K_M.gguf", "sub/test-Q4_K_M.gguf", "test-Q4_K_M-00001-of-00002.gguf"]:
            with self.assertRaises(ValueError):
                openface.quantizations([{**FILE, "path": path}])
        with self.assertRaises(ValueError):
            openface.quantizations([FILE, {**FILE, "path": "another-Q4_K_M.gguf"}])
        self.assertEqual(openface.quantizations([{**FILE, "path": "test-UD-Q4_K_M.gguf"}])[0]["quantization"], "UD-Q4_K_M")

    def test_pirate_face_needs_matching_revision_public_torrent_and_roots(self):
        raw, h1, h2 = hybrid(b"test-a")
        listing = {
            "repoId": NAME, "revision": REVISION, "hf": True, "status": "approved",
            "infohash": h1, "magnet": f"magnet:?xt=urn:btih:{h1}&xt=urn:btmh:1220{h2}",
            "files": [FILE], "torrent": f"/api/torrents/{h1}.torrent",
        }
        with patch.object(openface, "get_json", return_value=listing), patch.object(openface, "read_torrent", return_value=raw):
            self.assertEqual(openface.pirate_face(NAME, SOURCE, [FILE], PATH)["infohashV2"], h2)
            self.assertIsNone(openface.pirate_face(NAME, SOURCE, [FILE], "different.gguf"))
            with self.assertRaises(ValueError):
                openface.pirate_face(NAME, SOURCE, [{**FILE, "pieces_root": "4" * 64}], PATH)
        for change in [{"status": "pending"}, {"torrent": None}, {"revision": "b" * 40}, {"magnet": f"magnet:?xt=urn:btih:{h1}"}]:
            with patch.object(openface, "get_json", return_value={**listing, **change}), patch.object(openface, "read_torrent") as read:
                self.assertIsNone(openface.pirate_face(NAME, SOURCE, [FILE], PATH))
                read.assert_not_called()
