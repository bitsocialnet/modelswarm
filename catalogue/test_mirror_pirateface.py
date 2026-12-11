import io
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.parse import parse_qs, urlsplit

from import_pirateface import index_magnets, index_origin, infohashes, magnet_query
from mirror_pirateface import MAX_BATCH_REPOS, MAX_BATCH_URL, REGISTRY_KEY, REPO_POLICY_KEY, build_snapshot, primary_batches, public_observation, read_evidence, registry_observation, repo_license_observations, repo_policy_observations, swarm_observations, sync_evidence
import test_import_pirateface
from test_import_pirateface import INDEX_MAGNET, LISTING, MAGNET, NAME, REVISION, V1


BUILD = "2026-11-23"
DATE = "2026-11-26T17:00:00+00:00"
REGISTRY = {"rows": [{"id": "mit", "class": "open"}, {"id": "gated", "class": "accept_first"}, {"id": "blocked", "class": "blocked"}], "repoLicenses": []}
OTHER_V1 = "f" * 40
OTHER_MAGNET = MAGNET.replace(V1, OTHER_V1, 1)
OTHER_INDEX_MAGNET = INDEX_MAGNET.replace(V1, OTHER_V1, 1)


def inventory_for(*magnets):
    inventory = {}
    for magnet in magnets:
        query = magnet_query(magnet)
        hashes = infohashes(query)
        inventory[hashes["urn:btih"]] = index_origin(query), hashes
    return inventory


def observed(listing, quant=None, date="2026-11-26T17:00:00+00:00"):
    return {
        "indexBuild": BUILD, "name": NAME, "quant": quant, "observedAt": date,
        "listing": listing,
    }


def swarm_response(inventory, name=NAME, license_id="mit"):
    return [
        {"revision": source[1], "infohash": digest, "infohashV2": hashes.get("urn:btmh", "1220")[4:] or None,
         "license": license_id, "magnet": "magnet:?" + "&".join(f"xt={kind}:{value}" for kind, value in sorted(hashes.items()))}
        for digest, (source, hashes) in inventory.items() if source and source[0] == name
    ]


def policy_evidence(inventory, license_id="mit"):
    evidence = {
        REGISTRY_KEY: {"kind": "registry", "indexBuild": BUILD, "observedAt": DATE, "registry": registry_observation(REGISTRY), "repoLicenses": {}},
        REPO_POLICY_KEY: {"kind": "repo-policy", "indexBuild": BUILD, "observedAt": DATE, "policies": {}},
    }
    for name in {source[0] for source, _ in inventory.values() if source}:
        evidence["swarms", name] = {
            "kind": "swarms", "name": name, "indexBuild": BUILD, "observedAt": DATE,
            "swarms": swarm_observations(name, swarm_response(inventory, name, license_id)),
        }
        evidence["card", name] = {"kind": "card", "name": name, "indexBuild": BUILD, "observedAt": DATE, "card": card_response(name, license_id)[0]}
    return evidence


def card_response(name=NAME, license_id="mit"):
    return [{"id": name, "license": license_id, "revision": REVISION}]


def audited_snapshot(inventory, evidence, metadata=None):
    return build_snapshot(BUILD, inventory, {**policy_evidence(inventory), **evidence}, metadata or {})


class MirrorTests(unittest.TestCase):
    def setUp(self):
        self.sleep = patch("mirror_pirateface.time.sleep")
        self.sleep.start()
        self.addCleanup(self.sleep.stop)

    def test_keeps_variants_and_applies_removals_to_exact_hash(self):
        with tempfile.TemporaryDirectory() as directory:
            cache = test_import_pirateface.ImportTests().cache(directory, {
                "2026-11-16.txt": INDEX_MAGNET + "\n" + OTHER_INDEX_MAGNET + "\n",
                "removed-2026-11-23.txt": OTHER_V1 + "\n",
            })
            self.assertEqual(index_magnets(cache), (BUILD, {V1: INDEX_MAGNET}))

        variant = {
            **LISTING, "magnet": OTHER_INDEX_MAGNET, "infohash": OTHER_V1, "quant": "q4",
            "torrent": f"/api/torrents/{OTHER_V1}.torrent",
        }
        evidence = {None: observed(LISTING), "q4": observed(variant, "q4")}
        snapshot = audited_snapshot(inventory_for(INDEX_MAGNET, OTHER_INDEX_MAGNET), evidence)
        self.assertEqual({row["magnet"] for row in snapshot["entries"]}, {MAGNET, OTHER_MAGNET})
        self.assertTrue(all("ws=" not in row["magnet"] for row in snapshot["entries"]))

    def test_nonpublic_torrent_and_mismatch_remain_unresolved(self):
        inventory = inventory_for(INDEX_MAGNET, OTHER_INDEX_MAGNET)
        gated = public_observation({**LISTING, "torrent": None})
        self.assertTrue("magnet" not in gated and "files" not in gated)
        mismatch = {
            **LISTING, "magnet": OTHER_INDEX_MAGNET.split("&xt=")[0], "infohash": OTHER_V1,
            "torrent": f"/api/torrents/{OTHER_V1}.torrent",
        }
        snapshot = audited_snapshot(inventory, {None: observed(gated), "other": observed(mismatch)})
        self.assertEqual(snapshot["entries"], [])
        self.assertEqual(snapshot["coverage"], {"inventory": 2, "checked": 0, "unresolved": 2})

    def test_rejects_revision_or_quant_mismatch_and_newer_unknown_wins(self):
        inventory = inventory_for(INDEX_MAGNET)
        for wrong in (
            observed({**LISTING, "revision": "0" * 40}),
            observed({**LISTING, "quant": "q8"}, "q4"),
            observed({**LISTING, "torrent": "https://pirateface.co/api/torrents/other.torrent"}),
        ):
            with self.subTest(wrong=wrong):
                snapshot = audited_snapshot(inventory, {None: wrong})
                self.assertEqual(snapshot["coverage"]["checked"], 0)
        gated = observed({**LISTING, "torrent": None, "quant": "q4"}, "q4", "2026-11-26T17:01:00+00:00")
        snapshot = audited_snapshot(inventory, {None: observed(LISTING), "q4": gated})
        self.assertEqual(snapshot["entries"], [])
        self.assertEqual(snapshot["coverage"]["checked"], 0)

    def test_resumes_a_bounded_scan_at_a_variant(self):
        inventory = inventory_for(INDEX_MAGNET, OTHER_INDEX_MAGNET)
        first = {**LISTING, "quant": "q8", "quants": [{"quant": "q4", "revision": REVISION}]}
        with tempfile.TemporaryDirectory() as directory:
            evidence_path = Path(directory) / "evidence.jsonl"
            with patch("mirror_pirateface.get_json", side_effect=[REGISTRY, [], {"torrents": {NAME: first}, "missing": []}, card_response(), swarm_response(inventory)]) as lookup:
                sync_evidence(evidence_path, BUILD, inventory, {}, [], 5)
                self.assertEqual(lookup.call_count, 5)
            with evidence_path.open("ab") as stream:
                stream.write(b'{"indexBuild":')
            evidence = read_evidence(evidence_path, BUILD, resume=True)
            with patch("mirror_pirateface.get_json", return_value={}) as lookup:
                sync_evidence(evidence_path, BUILD, inventory, evidence, [], 1)
                self.assertEqual(lookup.call_count, 1)
                self.assertTrue(lookup.call_args.args[0].endswith("&quant=q4"))
            self.assertEqual(set(read_evidence(evidence_path, BUILD)), {REGISTRY_KEY, REPO_POLICY_KEY, ("card", NAME), ("swarms", NAME), (NAME, None), (NAME, "q4")})
            self.assertNotIn("magnet:", evidence_path.read_text())

    def test_priority_repository_runs_before_unrelated_by_hash_backlog(self):
        inventory = inventory_for(OTHER_MAGNET, INDEX_MAGNET)
        evidence = policy_evidence(inventory)
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "evidence.jsonl"
            def response(url, **kwargs):
                return {"torrents": {NAME: LISTING}} if "?repos=" in url else {}
            with patch("mirror_pirateface.get_json", side_effect=response) as request:
                sync_evidence(path, BUILD, inventory, evidence, [NAME], 1)
                self.assertEqual(request.call_count, 1)
                self.assertIn("?repos=owner%2Fmodel", request.call_args.args[0])
            self.assertIn((NAME, None), evidence)
            self.assertNotIn(("identity", OTHER_V1), evidence)

    def test_by_hash_revision_is_not_filtered_by_another_known_revision_of_the_repo(self):
        revision_b = "8" * 40
        inventory = inventory_for(INDEX_MAGNET, OTHER_MAGNET)
        corroborated = inventory_for(INDEX_MAGNET, OTHER_INDEX_MAGNET.replace(REVISION, revision_b))
        evidence = policy_evidence(corroborated)
        evidence["identity", OTHER_V1] = {
            "kind": "identity", "indexBuild": BUILD, "observedAt": DATE, "infohash": OTHER_V1,
            "identity": {"infohash": OTHER_V1, "repo": NAME, "status": "approved", "supersededBy": None},
        }
        evidence[NAME, None] = observed({
            **LISTING, "quant": "q8", "quants": [{"quant": "q4", "revision": revision_b}],
        })
        variant = {
            **LISTING, "quant": "q4", "revision": revision_b, "infohash": OTHER_V1,
            "magnet": OTHER_MAGNET, "torrent": f"/api/torrents/{OTHER_V1}.torrent",
        }
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "evidence.jsonl"
            path.write_text("".join(json.dumps(row) + "\n" for row in evidence.values()))
            with patch("mirror_pirateface.get_json", return_value=variant) as request:
                sync_evidence(path, BUILD, inventory, evidence, [], 1)
                self.assertEqual(request.call_count, 1)
                self.assertTrue(request.call_args.args[0].endswith("&quant=q4"))
            evidence = read_evidence(path, BUILD)
            snapshot = build_snapshot(BUILD, inventory, evidence, {})
            self.assertEqual({entry["infohash"] for entry in snapshot["entries"]}, {V1, OTHER_V1})
            self.assertEqual(snapshot["coverage"]["unresolved"], 0)
            with patch("mirror_pirateface.get_json") as request:
                sync_evidence(path, BUILD, inventory, evidence, [], 1)
                request.assert_not_called()

    def test_missing_swarm_statuses_resume_without_authorizing_public_torrents(self):
        inventory = inventory_for(INDEX_MAGNET)
        for status in (404, 410):
            for existing_listing in (False, True):
                with self.subTest(status=status, existing_listing=existing_listing), tempfile.TemporaryDirectory() as directory:
                    evidence = policy_evidence(inventory)
                    del evidence["swarms", NAME]
                    evidence[NAME, None] = observed(LISTING if existing_listing else {})
                    if not existing_listing:
                        evidence[REPO_POLICY_KEY]["policies"] = {NAME.casefold(): {"ineligible": True, "licenses": []}}
                    path = Path(directory) / "evidence.jsonl"
                    path.write_text("".join(json.dumps(row) + "\n" for row in evidence.values()))
                    body = io.BytesIO(b'{"error":"not found"}')
                    error = HTTPError(f"https://pirateface.co/api/models/{NAME}/swarms", status, "Missing", {}, body)
                    with patch("import_pirateface.METADATA_OPENER.open", side_effect=error) as request:
                        sync_evidence(path, BUILD, inventory, evidence, [], 1)
                        self.assertEqual(request.call_count, 1)
                    self.assertTrue(body.closed)
                    evidence = read_evidence(path, BUILD)
                    self.assertEqual(evidence["swarms", NAME]["swarms"], [])
                    snapshot = build_snapshot(BUILD, inventory, evidence, {})
                    self.assertEqual(snapshot["entries"], [])
                    self.assertEqual(snapshot["coverage"]["checked"], 0 if existing_listing else 1)
                    with patch("import_pirateface.METADATA_OPENER.open") as request:
                        sync_evidence(path, BUILD, inventory, evidence, [], 1)
                        request.assert_not_called()

    def test_other_swarm_http_errors_and_schema_failures_remain_errors(self):
        inventory = inventory_for(INDEX_MAGNET)
        for failure in (403, 429, 500, {}, [None]):
            with self.subTest(failure=failure), tempfile.TemporaryDirectory() as directory:
                evidence = policy_evidence(inventory)
                del evidence["swarms", NAME]
                evidence[NAME, None] = observed(LISTING)
                path = Path(directory) / "evidence.jsonl"
                if isinstance(failure, int):
                    error = HTTPError(f"https://pirateface.co/api/models/{NAME}/swarms", failure, "Failure", {}, io.BytesIO())
                    mocked = patch("import_pirateface.METADATA_OPENER.open", side_effect=error)
                    expected = HTTPError
                else:
                    mocked = patch("mirror_pirateface.get_json", return_value=failure)
                    expected = ValueError
                with mocked, self.assertRaises(expected):
                    sync_evidence(path, BUILD, inventory, evidence, [], 1)
                self.assertNotIn(("swarms", NAME), evidence)
                self.assertEqual(path.read_text(), "")

    def test_missing_fields_bad_timestamps_and_other_builds_fail_closed(self):
        inventory = inventory_for(INDEX_MAGNET)
        missing = {key: value for key, value in LISTING.items() if key != "torrent"}
        self.assertNotIn("torrent", public_observation(missing))
        rows = [
            observed(missing), observed({**LISTING, "files": [None]}),
            observed({**LISTING, "files": None}), observed(LISTING, date="not-a-date"),
            observed(LISTING, date="2026-11-26T17:00:00"), {**observed(LISTING), "indexBuild": "other"},
        ]
        for row in rows:
            with self.subTest(row=row):
                snapshot = audited_snapshot(inventory, {None: row})
                self.assertEqual(snapshot["entries"], [])
                self.assertEqual(snapshot["coverage"]["unresolved"], 1)

    def test_observation_order_uses_utc_time_and_unknown_wins_ties(self):
        inventory = inventory_for(INDEX_MAGNET)
        public = observed(LISTING, date="2026-11-26T17:00:00+02:00")
        unknown = observed({**LISTING, "quant": "q4", "torrent": None}, "q4", "2026-11-26T16:00:00Z")
        for date in ("2026-11-26T16:00:00Z", "2026-11-26T15:00:00Z"):
            with self.subTest(date=date):
                unknown["observedAt"] = date
                snapshot = audited_snapshot(inventory, {None: public, "q4": unknown})
                self.assertEqual(snapshot["entries"], [])
                self.assertEqual(snapshot["coverage"]["checked"], 0)

    def test_batches_obey_repo_and_encoded_url_limits(self):
        names = [f"owner/model-{number}" for number in range(MAX_BATCH_REPOS + 1)]
        batches = list(primary_batches(names))
        self.assertEqual([len(batch) for batch, _ in batches], [MAX_BATCH_REPOS, 1])
        names = [f"{'a' * 96}/{'b' * 90}{number}" for number in range(100)]
        batches = list(primary_batches(names))
        self.assertGreater(len(batches), 1)
        self.assertEqual([name for batch, _ in batches for name in batch], names)
        for batch, url in batches:
            self.assertLessEqual(len(url), MAX_BATCH_URL)
            self.assertEqual(parse_qs(urlsplit(url).query)["repos"], [",".join(batch)])

    def test_primary_batch_is_one_request_and_resumes_without_repeating_it(self):
        other_name = "owner/other"
        other_listing = {**LISTING, "repoId": other_name, "infohash": OTHER_V1, "magnet": OTHER_INDEX_MAGNET.replace(NAME, other_name), "torrent": f"/api/torrents/{OTHER_V1}.torrent"}
        inventory = inventory_for(INDEX_MAGNET, OTHER_INDEX_MAGNET.replace(NAME, other_name))
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "evidence.jsonl"
            result = {"torrents": {NAME: LISTING, other_name: other_listing}, "missing": []}
            with patch("mirror_pirateface.get_json", return_value=result) as request:
                sync_evidence(path, BUILD, inventory, policy_evidence(inventory), [], 1, timeout=3)
                self.assertEqual(request.call_count, 1)
                self.assertEqual(request.call_args.kwargs["timeout"], 3)
                self.assertIn("?repos=", request.call_args.args[0])
            evidence = {**policy_evidence(inventory), **read_evidence(path, BUILD)}
            self.assertEqual({key for key in evidence if key[0] in (NAME, other_name)}, {(NAME, None), (other_name, None)})
            with patch("mirror_pirateface.get_json") as request:
                sync_evidence(path, BUILD, inventory, evidence, [], 1)
                request.assert_not_called()
            snapshot = build_snapshot(BUILD, inventory, evidence, {})
            self.assertEqual(snapshot["coverage"], {"inventory": 2, "checked": 2, "unresolved": 0})

    def test_incomplete_or_mismatched_batches_leave_no_checkpoint(self):
        for result in ({}, {"torrents": {}}, {"torrents": {NAME: {**LISTING, "repoId": "other/model"}}}):
            with self.subTest(result=result), tempfile.TemporaryDirectory() as directory:
                path = Path(directory) / "evidence.jsonl"
                with patch("mirror_pirateface.get_json", return_value=result), self.assertRaises(ValueError):
                    sync_evidence(path, BUILD, inventory_for(INDEX_MAGNET), policy_evidence(inventory_for(INDEX_MAGNET)), [], 1)
                self.assertEqual(path.read_text(), "")

    def test_explicit_missing_batch_members_remain_unresolved(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "evidence.jsonl"
            with patch("mirror_pirateface.get_json", return_value={"torrents": {}, "missing": [NAME]}):
                sync_evidence(path, BUILD, inventory_for(INDEX_MAGNET), policy_evidence(inventory_for(INDEX_MAGNET)), [], 1)
            snapshot = build_snapshot(BUILD, inventory_for(INDEX_MAGNET), read_evidence(path, BUILD), {})
            self.assertEqual(snapshot["coverage"]["unresolved"], 1)

    def test_checkpoint_keeps_newest_observation_and_rejects_corrupt_complete_lines(self):
        newest = observed(LISTING, date="2026-11-26T17:00:00Z")
        oldest = observed(LISTING, date="2026-11-26T16:00:00Z")
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "evidence.jsonl"
            path.write_text(json.dumps(newest) + "\n" + json.dumps(oldest) + "\n")
            self.assertEqual(read_evidence(path, BUILD)[NAME, None], newest)
            nonpublic = {**newest, "listing": {**LISTING, "torrent": None}}
            path.write_text(json.dumps(nonpublic) + "\n" + json.dumps(newest) + "\n")
            self.assertEqual(read_evidence(path, BUILD)[NAME, None], nonpublic)
            path.write_text('{"indexBuild":\n')
            with self.assertRaises(json.JSONDecodeError):
                read_evidence(path, BUILD, resume=True)

    def test_historical_or_wrong_build_policy_cannot_authorize_a_public_entry(self):
        inventory = inventory_for(INDEX_MAGNET)
        unaudited = {None: observed(LISTING)}
        variants = [unaudited]
        policy = policy_evidence(inventory)
        variants.append({**unaudited, **{key: {**row, "indexBuild": "older"} for key, row in policy.items()}})
        variants.append({**unaudited, **{key: row for key, row in policy.items() if key != REGISTRY_KEY}})
        variants.append({**unaudited, **policy, REGISTRY_KEY: {**policy[REGISTRY_KEY], "registry": {"mit": "unknown"}}})
        for evidence in variants:
            with self.subTest(evidence=evidence):
                snapshot = build_snapshot(BUILD, inventory, evidence, {})
                self.assertEqual(snapshot["entries"], [])
                self.assertEqual(snapshot["coverage"], {"inventory": 1, "checked": 0, "unresolved": 1})

    def test_policy_must_bind_every_hash_the_revision_and_the_repo(self):
        inventory = inventory_for(INDEX_MAGNET)
        for change in (
            {"revision": "0" * 40},
            {"hashes": {"urn:btih": V1}},
            {"hashes": {**inventory[V1][1], "urn:btmh": "1220" + "e" * 64}},
        ):
            evidence = policy_evidence(inventory)
            row = evidence["swarms", NAME]
            row["swarms"] = [{**row["swarms"][0], **change}]
            evidence[None] = observed(LISTING)
            with self.subTest(change=change):
                self.assertEqual(build_snapshot(BUILD, inventory, evidence, {})["coverage"]["unresolved"], 1)
        evidence = policy_evidence(inventory)
        evidence["swarms", NAME]["name"] = "other/model"
        evidence[None] = observed(LISTING)
        self.assertEqual(build_snapshot(BUILD, inventory, evidence, {})["coverage"]["unresolved"], 1)

    def test_exact_restricted_policy_classifies_without_exposing_a_link(self):
        inventory = inventory_for(INDEX_MAGNET)
        for license_id in ("gated", "blocked"):
            evidence = {**policy_evidence(inventory, license_id), None: observed(LISTING)}
            with self.subTest(license_id=license_id):
                snapshot = build_snapshot(BUILD, inventory, evidence, {})
                self.assertEqual(snapshot["entries"], [])
                self.assertEqual(snapshot["coverage"], {"inventory": 1, "checked": 1, "unresolved": 0})

    def test_exact_swarm_license_wins_over_stale_snapshot_metadata(self):
        inventory = inventory_for(INDEX_MAGNET)
        metadata = {(NAME, REVISION, MAGNET): {"bytes": 123, "format": "GGUF", "license": "stale-license"}}
        snapshot = audited_snapshot(inventory, {None: observed(LISTING)}, metadata)
        self.assertEqual(snapshot["entries"][0]["license"], "mit")
        self.assertEqual(snapshot["entries"][0]["bytes"], 123)

    def test_live_collection_replays_all_public_policy_evidence_offline(self):
        inventory = inventory_for(INDEX_MAGNET)
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "evidence.jsonl"
            with patch("mirror_pirateface.get_json", side_effect=[REGISTRY, [], {"torrents": {NAME: LISTING}}, card_response(), swarm_response(inventory)]) as lookup:
                sync_evidence(path, BUILD, inventory, {}, [], 5)
                self.assertEqual(lookup.call_count, 5)
            evidence = read_evidence(path, BUILD)
            with patch("mirror_pirateface.get_json") as lookup:
                snapshot = build_snapshot(BUILD, inventory, evidence, {})
                lookup.assert_not_called()
            self.assertEqual(snapshot["entries"][0]["magnet"], MAGNET)
            self.assertEqual(snapshot["coverage"]["unresolved"], 0)
            self.assertNotIn("magnet:", path.read_text())

    def test_unknown_origin_requires_exact_approved_by_hash_authority(self):
        name = "-1/_model"
        inventory = inventory_for(MAGNET)
        raw_swarm = {**swarm_response(inventory_for(INDEX_MAGNET))[0]}
        listing = {**LISTING, "repoId": name}
        identity = {"infohash": V1, "repo": name, "status": "approved", "supersededBy": None}
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "evidence.jsonl"
            with patch("mirror_pirateface.get_json", side_effect=[REGISTRY, [], identity, {"torrents": {name: listing}}, card_response(name), [raw_swarm]]) as lookup:
                sync_evidence(path, BUILD, inventory, {}, [], 6)
                self.assertTrue(lookup.call_args_list[2].args[0].endswith(f"/api/torrents/{V1}"))
            evidence = read_evidence(path, BUILD)
            snapshot = build_snapshot(BUILD, inventory, evidence, {})
            self.assertEqual(snapshot["entries"][0]["name"], name)
            for change in ({"repo": "other/model"}, {"status": "unknown"}, {"infohash": OTHER_V1}, {"supersededBy": OTHER_V1}):
                altered = dict(evidence)
                row = altered["identity", V1]
                altered["identity", V1] = {**row, "identity": {**row["identity"], **change}}
                with self.subTest(change=change):
                    self.assertEqual(build_snapshot(BUILD, inventory, altered, {})["coverage"]["unresolved"], 1)

    def test_policy_schema_errors_and_network_errors_preserve_completed_checkpoints(self):
        with self.assertRaisesRegex(ValueError, "Conflicting"):
            registry_observation({"rows": [{"id": "mit", "class": "open"}, {"id": "mit", "class": "blocked"}]})
        inventory = inventory_for(INDEX_MAGNET)
        self.assertEqual(swarm_observations(NAME, [{**swarm_response(inventory)[0], "infohashV2": "e" * 64}]), [{}])
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "evidence.jsonl"
            with patch("mirror_pirateface.get_json", side_effect=[REGISTRY, TimeoutError("timed out")]), self.assertRaises(TimeoutError):
                sync_evidence(path, BUILD, inventory, {}, [], 3)
            self.assertEqual(set(read_evidence(path, BUILD)), {REGISTRY_KEY})
            with patch("mirror_pirateface.get_json", side_effect=[[], {"torrents": {NAME: LISTING}}, card_response(), swarm_response(inventory)]) as lookup:
                sync_evidence(path, BUILD, inventory, read_evidence(path, BUILD), [], 4)
                self.assertEqual(lookup.call_count, 4)
            self.assertEqual(build_snapshot(BUILD, inventory, read_evidence(path, BUILD), {})["coverage"]["unresolved"], 0)

    def test_repository_card_terms_veto_permissive_swarm_at_another_revision(self):
        name = "iman1377/Optimized-Persian-LLM"
        inventory = inventory_for(INDEX_MAGNET.replace(NAME, name))
        evidence = policy_evidence(inventory, "apache-2.0")
        evidence[REGISTRY_KEY]["registry"].update({"apache-2.0": "open", "gemma": "accept_first"})
        evidence[None] = {**observed({**LISTING, "repoId": name}), "name": name}
        evidence["card", name]["card"] = {
            "id": name, "license": "gemma", "revision": "ee98bc2eff29ad54547c941adb45804af91457d1",
        }
        snapshot = build_snapshot(BUILD, inventory, evidence, {})
        self.assertEqual(snapshot["entries"], [])
        self.assertEqual(snapshot["coverage"]["unresolved"], 1)
        evidence["card", name]["card"]["license"] = "unknown"
        self.assertEqual(build_snapshot(BUILD, inventory, evidence, {})["coverage"]["unresolved"], 1)
        evidence["card", name]["card"]["license"] = "apache-2.0"
        self.assertEqual(len(build_snapshot(BUILD, inventory, evidence, {})["entries"]), 1)

    def test_repository_overrides_approvals_and_disable_flags_are_not_bypassed(self):
        inventory = inventory_for(INDEX_MAGNET)
        for license_id in ("gated", "blocked", "unknown"):
            for source in ("registry", "repo-policy"):
                evidence = {**policy_evidence(inventory), None: observed(LISTING)}
                if source == "registry":
                    evidence[REGISTRY_KEY]["repoLicenses"] = repo_license_observations({"repoLicenses": [{"repoId": NAME.upper(), "license": license_id}]})
                else:
                    evidence[REPO_POLICY_KEY]["policies"] = repo_policy_observations([{"repoId": NAME.upper(), "ineligible": False, "approvedLicense": license_id}])
                with self.subTest(license_id=license_id, source=source):
                    snapshot = build_snapshot(BUILD, inventory, evidence, {})
                    self.assertEqual(snapshot["entries"], [])
                    self.assertEqual(snapshot["coverage"]["unresolved"], 1)
        evidence = {**policy_evidence(inventory), None: observed(LISTING)}
        evidence[REGISTRY_KEY]["repoLicenses"] = {NAME.casefold(): ["mit"]}
        evidence[REPO_POLICY_KEY]["policies"] = {NAME.casefold(): {"ineligible": False, "licenses": ["mit"]}}
        self.assertEqual(len(build_snapshot(BUILD, inventory, evidence, {})["entries"]), 1)
        for flag in ("disabled", "gated"):
            with self.subTest(flag=flag):
                evidence["card", NAME]["card"][flag] = True
                snapshot = build_snapshot(BUILD, inventory, evidence, {})
                self.assertEqual(snapshot["entries"], [])
                self.assertEqual(snapshot["coverage"]["checked"], 1)
                del evidence["card", NAME]["card"][flag]

    def test_missing_repository_policy_sources_cannot_reuse_old_authorization(self):
        inventory = inventory_for(INDEX_MAGNET)
        for missing in ("repo-policy", "overrides", "card"):
            evidence = {**policy_evidence(inventory), None: observed(LISTING)}
            if missing == "repo-policy":
                del evidence[REPO_POLICY_KEY]
            elif missing == "overrides":
                del evidence[REGISTRY_KEY]["repoLicenses"]
            else:
                del evidence["card", NAME]
            with self.subTest(missing=missing):
                self.assertEqual(build_snapshot(BUILD, inventory, evidence, {})["coverage"]["unresolved"], 1)

    def test_redacted_swarm_does_not_abort_or_classify_unidentified_hashes(self):
        inventory = inventory_for(INDEX_MAGNET, OTHER_INDEX_MAGNET)
        response = [
            {"revision": REVISION, "license": "gated", "infohash": None, "infohashV2": None, "magnet": None},
            swarm_response(inventory_for(INDEX_MAGNET))[0],
        ]
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "evidence.jsonl"
            with patch("mirror_pirateface.get_json", side_effect=[REGISTRY, [], {"torrents": {NAME: LISTING}}, card_response(), response]):
                sync_evidence(path, BUILD, inventory, {}, [], 5)
            evidence = read_evidence(path, BUILD)
            self.assertEqual(evidence["swarms", NAME]["swarms"][0], {})
            snapshot = build_snapshot(BUILD, inventory, evidence, {})
            self.assertEqual(snapshot["coverage"], {"inventory": 2, "checked": 1, "unresolved": 1})
            self.assertEqual(len(snapshot["entries"]), 1)
            self.assertNotIn("magnet:", path.read_text())

    def test_explicit_ineligible_origin_is_excluded_without_a_swarm_harvest(self):
        withdrawn, eligible = "madebyollin/taesd3", "owner/eligible"
        inventory = inventory_for(INDEX_MAGNET.replace(NAME, withdrawn), OTHER_INDEX_MAGNET.replace(NAME, eligible))
        evidence = {
            REPO_POLICY_KEY: {
                "kind": "repo-policy", "indexBuild": BUILD, "observedAt": DATE,
                "policies": repo_policy_observations([{"repoId": withdrawn.upper(), "ineligible": True, "approvedLicense": None}]),
            },
            ("swarms", withdrawn): {"kind": "swarms", "name": withdrawn, "indexBuild": BUILD, "observedAt": DATE, "swarms": []},
        }
        snapshot = build_snapshot(BUILD, inventory, evidence, {})
        self.assertEqual(snapshot["entries"], [])
        self.assertEqual(snapshot["coverage"], {"inventory": 2, "checked": 1, "unresolved": 1})

    def test_resuming_an_old_checkpoint_fetches_repository_policy_before_export(self):
        inventory = inventory_for(INDEX_MAGNET)
        evidence = {**policy_evidence(inventory), (NAME, None): observed(LISTING)}
        del evidence[REGISTRY_KEY]["repoLicenses"]
        del evidence[REPO_POLICY_KEY]
        del evidence["card", NAME]
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "evidence.jsonl"
            path.write_text("".join(json.dumps(row) + "\n" for row in evidence.values()))
            with patch("mirror_pirateface.get_json", side_effect=[REGISTRY, [], card_response()]) as request:
                sync_evidence(path, BUILD, inventory, read_evidence(path, BUILD), [], 3)
                self.assertEqual(request.call_count, 3)
                self.assertTrue(request.call_args_list[0].args[0].endswith("/api/licenses/registry"))
                self.assertTrue(request.call_args_list[1].args[0].endswith("/api/repo-policy"))
                self.assertIn("/api/models/cards?ids=", request.call_args_list[2].args[0])
            self.assertEqual(len(build_snapshot(BUILD, inventory, read_evidence(path, BUILD), {})["entries"]), 1)


if __name__ == "__main__":
    unittest.main()
