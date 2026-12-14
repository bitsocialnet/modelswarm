"""Offline NIP-01 signature, source and torrent checks with a disposable signer's announcement."""

import json
import unittest
from unittest.mock import patch

from test_openface import DIGEST, NAME, PATH, REVISION, SOURCE, hybrid
import nostrface

RAW, V1, V2 = hybrid(b"test-a")
KEY = "d38f1c3b1c210ec5dabf4a7122074f97f6deaef0d0b2070910efed786e58544b"
EVENT = {
    "id": "8f42e4927040e23b812c0e4ee9f90c374fe4011256059af0592c970ac206ff08",
    "sig": ("496dfe3840e47c6222b7d8ed3ec7ba9ea9fb142547de7f8be84da08ec7436477"
            "9969560eb7c2b3b94bcba4ddf526a6f0896ae1eb97bed916f6ee89b82142fe93"),
    "kind": 2003, "created_at": 1797200000, "pubkey": KEY, "content": "Fixture",
    "tags": [
        ["d", NAME], ["revision", REVISION], ["type", "model"], ["license", "apache-2.0"],
        ["upstream", f"https://huggingface.co/{NAME}"], ["x", V1], ["i", "btmh:1220" + V2], ["size", "4"],
        ["file", PATH, "4", DIGEST], ["sha256", PATH, DIGEST], ["webseed", "https://example.invalid"],
        ["tracker", "udp://example.invalid"],
    ],
}
WEIGHT = {"path": PATH, "bytes": 4, "sha256": DIGEST, "piecesRoot": DIGEST}
ARCHIVE = {"name": NAME, "revision": REVISION, "infohash": V1, "infohashV2": V2, "bytes": 4,
           "license": "apache-2.0", "files": [WEIGHT]}
DEMO = {"name": "demo/demo", "revision": REVISION, "pirateFace": None}
CURATED = {"demo": DEMO, "entries": [ARCHIVE]}


@patch.object(nostrface, "INDEXER", KEY)
class NostrFaceTests(unittest.TestCase):
    def test_signed_repeat_and_untrusted_signer_do_not_add_swarms_or_urls(self):
        data = {"models": [{**EVENT, "pubkey": "7" * 64}, EVENT, EVENT]}
        with patch.object(nostrface, "pinned_source") as fetch:
            row, = nostrface.collect(data, CURATED)
            fetch.assert_not_called()
        self.assertEqual(row["eventId"], EVENT["id"])
        self.assertEqual(row["files"], [WEIGHT])
        self.assertNotIn("example.invalid", json.dumps(row))

    def test_missing_key_wrong_revision_and_invalid_signatures_fail_before_download(self):
        with patch.object(nostrface, "pinned_source") as fetch:
            for change in [{"content": "tampered"}, {"id": "0" * 64}, {"sig": "0" * 128},
                           {"pubkey": "3" * 64}, {"kind": 2004}, {"tags": EVENT["tags"][1:]}]:
                with self.subTest(change=change), self.assertRaises(ValueError):
                    nostrface.collect({"models": [{**EVENT, **change}]}, CURATED)
            fetch.assert_not_called()

    def test_ambiguous_tags_and_conflicting_archive_or_file_evidence_are_rejected(self):
        targets = {(NAME, REVISION): ARCHIVE}
        for extra in [["x", V1], ["i", "btmh:1220" + V2], ["sha256", PATH, DIGEST], ["file", PATH, "4", DIGEST]]:
            with self.subTest(extra=extra), self.assertRaises(ValueError):
                nostrface.parse_event({**EVENT, "tags": [*EVENT["tags"], extra]}, targets)
        entry, files, _ = nostrface.parse_event(EVENT, targets)
        for change in [{"path": "x.gguf"}, {"bytes": 5}, {"sha256": "0" * 64}, {"piecesRoot": "1" * 64}]:
            with self.subTest(change=change), self.assertRaisesRegex(ValueError, "File mismatch"):
                nostrface.match_files(entry, files, {**ARCHIVE, "files": [{**WEIGHT, **change}]})
        with self.assertRaisesRegex(ValueError, "Conflicting"):
            nostrface.match_files(entry, files, {**ARCHIVE, "infohashV2": "1" * 64})

    def test_new_swarm_needs_an_independent_hybrid_torrent_and_upstream_match(self):
        demo = {**WEIGHT, "name": NAME, "revision": REVISION, "pirateFace": None}
        with patch.object(nostrface, "pinned_source", return_value=SOURCE) as source, \
                patch.object(nostrface, "read_torrent", return_value=RAW) as torrent:
            data = {"demo": demo, "entries": []}
            row, = nostrface.collect({"models": [EVENT]}, data)
            self.assertEqual(row["infohash"], V1)
            source.assert_called_once_with(NAME, REVISION)
            torrent.assert_called_once_with(f"https://openface.co/api/v1/torrents/{V2}.torrent")
            torrent.return_value = hybrid(b"another-swarm")[0]
            with self.assertRaisesRegex(ValueError, "identity"):
                nostrface.collect({"models": [EVENT]}, data)

    def test_distinct_swarm_can_offer_a_subset_of_the_pinned_revision(self):
        other = {**WEIGHT, "path": "test-Q6_K.gguf"}
        target = {**ARCHIVE, "infohash": "a" * 40, "infohashV2": "b" * 64, "bytes": 8,
                  "files": [WEIGHT, other]}
        siblings = [*SOURCE["siblings"], dict(SOURCE["siblings"][0], rfilename=other["path"])]
        source = {**SOURCE, "siblings": siblings}
        data = {"demo": DEMO, "entries": [target]}
        with patch.object(nostrface, "pinned_source", return_value=source), \
                patch.object(nostrface, "read_torrent", return_value=RAW) as torrent:
            row, = nostrface.collect({"models": [EVENT]}, data)
            self.assertEqual(row["files"], [WEIGHT])
            self.assertEqual((row["infohash"], row["infohashV2"]), (V1, V2))
            torrent.assert_called_once_with(f"https://openface.co/api/v1/torrents/{V2}.torrent")
            target["files"] = [{**WEIGHT, "piecesRoot": "0" * 64}, other]
            with self.assertRaisesRegex(ValueError, "File mismatch"):
                nostrface.collect({"models": [EVENT]}, data)
            target["files"] = [WEIGHT, other]
            torrent.return_value = hybrid(b"another-swarm")[0]
            with self.assertRaisesRegex(ValueError, "identity"):
                nostrface.collect({"models": [EVENT]}, data)

    def test_disjoint_swarm_is_omitted_without_metadata_lookups(self):
        target = {**ARCHIVE, "infohash": "a" * 40, "infohashV2": "b" * 64,
                  "files": [{**WEIGHT, "path": "other.gguf"}]}
        with patch.object(nostrface, "pinned_source") as fetch:
            rows = nostrface.collect({"models": [EVENT]}, {"demo": DEMO, "entries": [target]})
            self.assertEqual(rows, [])
            fetch.assert_not_called()
