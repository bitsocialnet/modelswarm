import hashlib
import io
import json
import tempfile
import unittest
from email.message import Message
from pathlib import Path
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.request import BaseHandler, build_opener
from urllib.response import addinfourl

from import_pirateface import MetadataRedirectHandler, REPO, catalogue_entry, get_json, index_origin, index_records, magnet_query


NAME = "owner/model"
REVISION = "7" * 40
V1, V2, DIGEST = "a" * 40, "1220" + "b" * 64, "c" * 64
MAGNET = f"magnet:?xt=urn:btih:{V1}&xt=urn:btmh:{V2}"
INDEX_MAGNET = MAGNET + f"&ws=https://pirateface.co/api/ws/{NAME}/{REVISION}/"
LISTING = {
    "repoId": NAME, "revision": REVISION, "infohash": V1, "magnet": INDEX_MAGNET, "seeders": 3, "hf": True,
    "torrent": f"/api/torrents/{V1}.torrent",
    "files": [{"path": "weights.gguf", "sha256": DIGEST}],
}
SOURCE = {
    "id": NAME, "sha": REVISION, "gated": False, "private": False, "cardData": {"license": "mit"},
    "siblings": [{"rfilename": "weights.gguf", "size": 128, "lfs": {"sha256": DIGEST}}],
}


class RedirectTransport(BaseHandler):
    handler_order = 100

    def __init__(self, destination):
        self.destination = destination
        self.requested = []
        self.responses = []

    def open(self, request):
        self.requested.append(request.full_url)
        headers = Message()
        if len(self.requested) == 1:
            headers["Location"] = self.destination
            response = addinfourl(io.BytesIO(), headers, request.full_url, 302)
            response.msg = "Found"
        else:
            response = addinfourl(io.BytesIO(b'{"ok":true}'), headers, request.full_url, 200)
            response.msg = "OK"
        self.responses.append(response)
        return response

    http_open = open
    https_open = open


class ImportTests(unittest.TestCase):
    def test_follows_same_origin_redirect(self):
        source = "https://pirateface.co/api/torrents"
        destination = "https://pirateface.co:443/api/listing"
        transport = RedirectTransport(destination)
        with patch("import_pirateface.METADATA_OPENER", build_opener(MetadataRedirectHandler(), transport)):
            self.assertEqual(get_json(source), {"ok": True})
        self.assertEqual(transport.requested, [source, destination])

    def test_rejects_origin_changes_before_sending_a_second_request(self):
        source = "https://pirateface.co/api/torrents"
        for destination in (
            "https://other.example/api/listing",
            "http://pirateface.co/api/listing",
            "https://pirateface.co:8443/api/listing",
            "https://pirateface.co:0/api/listing",
        ):
            with self.subTest(destination=destination):
                transport = RedirectTransport(destination)
                opener = build_opener(MetadataRedirectHandler(), transport)
                with patch("import_pirateface.METADATA_OPENER", opener):
                    with self.assertRaisesRegex(ValueError, "redirected away from its source"):
                        get_json(source)
                self.assertEqual(transport.requested, [source])
                self.assertTrue(all(response.closed for response in transport.responses))

    def test_metadata_timeout_and_missing_http_errors_release_the_response(self):
        response = io.BytesIO()
        error = HTTPError("https://pirateface.co/api/torrents", 404, "Missing", {}, response)
        with patch("import_pirateface.METADATA_OPENER.open", side_effect=error) as request:
            self.assertEqual(get_json(error.url, timeout=4.5), {})
            self.assertEqual(request.call_args.kwargs["timeout"], 4.5)
        self.assertTrue(response.closed)
        for timeout in (0, -1, float("nan"), float("inf"), True):
            with self.subTest(timeout=timeout), self.assertRaises(ValueError):
                get_json(error.url, timeout=timeout)

    def test_keeps_swarm_identity_and_drops_network_hints(self):
        listing = {**LISTING, "magnet": INDEX_MAGNET + "&tr=http://private.invalid&x.pe=10.0.0.1:7000"}
        result = catalogue_entry(listing, SOURCE)
        self.assertEqual(result["magnet"], MAGNET)
        self.assertEqual((result["bytes"], result["format"], result["seeders"]), (128, "GGUF", 3))

    def test_tracker_assisted_link_allows_only_public_announces(self):
        listing = {**LISTING, "magnet": (
            INDEX_MAGNET + "&tr=udp://tracker.pirateface.co:6969/announce"
            + "&tr=https://tracker.pirateface.co:6969/announce?key=private"
        )}
        result = catalogue_entry(listing, SOURCE)
        self.assertEqual(result["magnet"], MAGNET)
        self.assertEqual(
            result["trackedMagnet"],
            MAGNET + "&tr=udp%3A%2F%2Ftracker.pirateface.co%3A6969%2Fannounce",
        )

    def test_identifies_openvino_from_the_torrent_file_paths(self):
        files = ["openvino_model.xml", "openvino_model.bin"]
        listing = {**LISTING, "files": [{"path": path, "sha256": DIGEST} for path in files]}
        source = {**SOURCE, "siblings": [{"rfilename": path, "size": 128} for path in files]}
        self.assertEqual(catalogue_entry(listing, source)["format"], "OpenVINO")

    def test_rejects_unproven_revisions_licenses_and_access(self):
        for change in (
            {"sha": "0" * 40},
            {"cardData": {}},
            {"cardData": {"license": "gemma"}},
            {"private": True},
            {"gated": "auto"},
            {"gated": None},
        ):
            with self.subTest(change=change):
                self.assertIsNone(catalogue_entry(LISTING, {**SOURCE, **change}))
        self.assertIsNone(catalogue_entry({**LISTING, "magnet": None}, SOURCE))
        self.assertIsNone(catalogue_entry({**LISTING, "torrent": None}, SOURCE))
        self.assertIsNone(catalogue_entry({**LISTING, "magnet": MAGNET + "&xt=urn:btih:" + "0" * 40}, SOURCE))
        self.assertIsNone(catalogue_entry(LISTING, SOURCE, {}))
        wrong_lfs = {**SOURCE["siblings"][0], "lfs": {"sha256": "0" * 64}}
        self.assertIsNone(catalogue_entry(LISTING, {**SOURCE, "siblings": [wrong_lfs]}))

    def test_malformed_file_evidence_fails_closed(self):
        for files in (None, [], [None], [{"path": [], "sha256": DIGEST}], [LISTING["files"][0]] * 2):
            with self.subTest(files=files):
                self.assertIsNone(catalogue_entry({**LISTING, "files": files}, SOURCE))
        for siblings in (None, [None], [SOURCE["siblings"][0]] * 2, [{**SOURCE["siblings"][0], "lfs": []}]):
            with self.subTest(siblings=siblings):
                self.assertIsNone(catalogue_entry(LISTING, {**SOURCE, "siblings": siblings}))
        self.assertIsNone(catalogue_entry(None, SOURCE))
        self.assertIsNone(catalogue_entry(LISTING, None))

    def test_index_origin_requires_an_unambiguous_source_route(self):
        self.assertEqual(index_origin(magnet_query(INDEX_MAGNET)), (NAME, REVISION))
        for suffix in ("?token=secret", "#other"):
            self.assertIsNone(index_origin({"ws": [f"https://pirateface.co/api/ws/{NAME}/{REVISION}/{suffix}"]}))

    def test_repository_segments_allow_real_names_without_path_traversal(self):
        for name in ("-1/SolDrift-AU-5MS-v1", "mradermacher/_Spydaz_Web_LCARS_Artificial_Human_R1_009-GGUF", "owner/.hidden"):
            with self.subTest(name=name):
                self.assertIsNotNone(REPO.fullmatch(name))
        for name in ("../model", "./model", "owner/..", "owner/.", "owner/model/extra", "owner/model?x=1", "owner/%2e%2e", "owner/model#fragment"):
            with self.subTest(name=name):
                self.assertIsNone(REPO.fullmatch(name))

    def cache(self, directory, shards):
        cache = Path(directory)
        (cache / "shards").mkdir()
        digests = {}
        for name, contents in shards.items():
            data = contents.encode()
            (cache / "shards" / name).write_bytes(data)
            digests[name] = hashlib.sha256(data).hexdigest()
        (cache / "state.json").write_text(json.dumps(
            {"build": max(name[-14:-4] for name in shards), "shards": list(shards), "digests": digests}
        ))
        return cache

    def test_dated_removals_and_relisting(self):
        with tempfile.TemporaryDirectory() as directory:
            cache = self.cache(directory, {
                "2026-11-09.txt": INDEX_MAGNET + "\n",
                "removed-2026-11-16.txt": V1 + "\n",
            })
            self.assertEqual(index_records(cache), ("2026-11-16", {}))
        with tempfile.TemporaryDirectory() as directory:
            cache = self.cache(directory, {
                "2026-11-09.txt": INDEX_MAGNET + "\n",
                "removed-2026-11-16.txt": V1 + "\n",
                "2026-11-23.txt": INDEX_MAGNET + "\n",
            })
            build, index = index_records(cache)
            self.assertEqual(build, "2026-11-23")
            self.assertEqual(catalogue_entry(LISTING, SOURCE, index)["magnet"], MAGNET)

    def test_refuses_corrupt_removals(self):
        with tempfile.TemporaryDirectory() as directory:
            cache = self.cache(directory, {"removed-2026-11-16.txt": V1 + "\n"})
            (cache / "shards" / "removed-2026-11-16.txt").write_text(V1)
            with self.assertRaisesRegex(ValueError, "digest"):
                index_records(cache)
        with tempfile.TemporaryDirectory() as directory:
            cache = self.cache(directory, {"removed-2026-11-16.txt": V1 + "1\n"})
            with self.assertRaisesRegex(ValueError, "removal"):
                index_records(cache)

    def test_refuses_conflicting_hybrid_identities_for_the_same_v1_hash(self):
        with tempfile.TemporaryDirectory() as directory:
            cache = self.cache(directory, {
                "2026-11-16.txt": INDEX_MAGNET + "\n",
                "2026-11-23.txt": INDEX_MAGNET.replace(V2, "1220" + "d" * 64) + "\n",
            })
            with self.assertRaisesRegex(ValueError, "Conflicting torrent identities"):
                index_records(cache)


if __name__ == "__main__":
    unittest.main()
