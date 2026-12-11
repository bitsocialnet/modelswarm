#!/usr/bin/env python3
"""Verify public Pirate Face torrents and build a local snapshot of the weekly index."""

import argparse
import json
import math
import time
from collections import defaultdict
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import quote, urlencode

from import_pirateface import (
    BTMH, DEFAULT_TIMEOUT, PUBLIC_TRACKERS, REPO, SHA1, SHA256, format_for, get_json, has_public_torrent, index_magnets, index_origin,
    infohashes, magnet_query, tracked_magnet, write_snapshot,
)


MAX_BATCH_REPOS = 100
MAX_BATCH_URL = 7000
BATCH_ENDPOINT = "https://pirateface.co/api/torrents?repos="
CARD_ENDPOINT = "https://pirateface.co/api/models/cards?ids="
REGISTRY_KEY = ("registry",)
REPO_POLICY_KEY = ("repo-policy",)


def public_observation(listing):
    # Retain only the fields the offline validator and variant lookup need.
    if not isinstance(listing, dict):
        return {}
    observation = {key: listing[key] for key in ("repoId", "revision", "infohash", "quant", "torrent", "hf", "seeders") if key in listing}
    variants = listing.get("quants")
    observation["quants"] = [
        {"quant": variant.get("quant"), "revision": variant.get("revision")}
        for variant in variants if isinstance(variant, dict)
    ] if isinstance(variants, list) else []
    query = magnet_query(listing.get("magnet"))
    observation["hashes"] = infohashes(query)
    observation["trackers"] = [tracker for tracker in PUBLIC_TRACKERS if tracker in query.get("tr", ())]
    if has_public_torrent(observation):
        files = listing.get("files")
        observation["files"] = [
            {"path": file["path"]} for file in listing.get("files") or []
        ] if isinstance(files, list) and all(
            isinstance(file, dict) and isinstance(file.get("path"), str) for file in files
        ) else None
    return observation


def registry_observation(response):
    if not isinstance(response, dict) or not isinstance(response.get("rows"), list):
        raise ValueError("Unexpected Pirate Face license registry")
    registry = {}
    for row in response["rows"]:
        if (
            not isinstance(row, dict) or not isinstance(row.get("id"), str) or not row["id"]
            or not isinstance(row.get("class"), str) or not row["class"]
        ):
            raise ValueError("Invalid Pirate Face license registry row")
        if row["id"] in registry and registry[row["id"]] != row["class"]:
            raise ValueError("Conflicting Pirate Face license registry rows")
        registry[row["id"]] = row["class"]
    if not registry:
        raise ValueError("Empty Pirate Face license registry")
    return registry


def repo_license_observations(response):
    if not isinstance(response, dict) or not isinstance(response.get("repoLicenses"), list):
        raise ValueError("Missing Pirate Face repository license overrides")
    licenses = defaultdict(set)
    for row in response["repoLicenses"]:
        if (
            not isinstance(row, dict) or not isinstance(row.get("repoId"), str) or not REPO.fullmatch(row["repoId"])
            or not isinstance(row.get("license"), str) or not row["license"]
        ):
            raise ValueError("Invalid Pirate Face repository license override")
        licenses[row["repoId"].casefold()].add(row["license"])
    return {name: sorted(values) for name, values in licenses.items()}


def repo_policy_observations(response):
    if not isinstance(response, list):
        raise ValueError("Unexpected Pirate Face repository policy")
    policies = {}
    for row in response:
        if (
            not isinstance(row, dict) or not isinstance(row.get("repoId"), str) or not REPO.fullmatch(row["repoId"])
            or type(row.get("ineligible")) is not bool or "approvedLicense" not in row
            or (row["approvedLicense"] is not None and (not isinstance(row["approvedLicense"], str) or not row["approvedLicense"]))
        ):
            raise ValueError("Invalid Pirate Face repository policy")
        policy = policies.setdefault(row["repoId"].casefold(), {"ineligible": False, "licenses": []})
        policy["ineligible"] |= row["ineligible"]
        if row["approvedLicense"] is not None and row["approvedLicense"] not in policy["licenses"]:
            policy["licenses"].append(row["approvedLicense"])
    return policies


def swarm_observations(name, response):
    if not isinstance(response, list):
        raise ValueError("Unexpected Pirate Face swarms response")
    swarms = []
    for swarm in response:
        if not isinstance(swarm, dict):
            raise ValueError("Invalid Pirate Face swarm")
        revision, digest, v2, license_id = (swarm.get(key) for key in ("revision", "infohash", "infohashV2", "license"))
        hashes = infohashes(magnet_query(swarm.get("magnet")))
        expected = {"urn:btih": digest}
        if v2 is not None:
            expected["urn:btmh"] = "1220" + v2 if isinstance(v2, str) else None
        if (
            not isinstance(revision, str) or not SHA1.fullmatch(revision)
            or not isinstance(digest, str) or not SHA1.fullmatch(digest)
            or (v2 is not None and (not isinstance(v2, str) or not SHA256.fullmatch(v2)))
            or not isinstance(license_id, str) or not license_id
            or ("repoId" in swarm and swarm["repoId"] != name) or hashes != expected
        ):
            # Anonymous responses may redact an identity; that proves no gate or hash.
            swarms.append({})
            continue
        swarms.append({"revision": revision, "hashes": hashes, "license": license_id})
    return swarms


def observation_time(row):
    if not isinstance(row, dict) or not isinstance(row.get("observedAt"), str):
        return None
    try:
        observed_at = datetime.fromisoformat(row["observedAt"].replace("Z", "+00:00"))
    except ValueError:
        return None
    return observed_at.astimezone(timezone.utc) if observed_at.tzinfo is not None else None


def observation_rank(row):
    listing = row.get("listing")
    nonpublic = isinstance(listing, dict) and not has_public_torrent(listing)
    return observation_time(row), nonpublic


def read_evidence(path, build, *, resume=False):
    if not path.exists():
        return {}
    evidence = {}
    with path.open("rb+" if resume else "rb") as stream:
        for line in stream:
            if not line.endswith(b"\n"):
                if resume:
                    stream.truncate(stream.tell() - len(line))
                break
            row = json.loads(line)
            if not isinstance(row, dict) or observation_time(row) is None:
                raise ValueError("Invalid observation in evidence checkpoint")
            if row.get("indexBuild") == build:
                if row.get("kind") == "registry":
                    if not isinstance(row.get("registry"), dict) or not all(
                        isinstance(key, str) and isinstance(value, str) for key, value in row["registry"].items()
                    ):
                        raise ValueError("Invalid license registry checkpoint")
                    key = REGISTRY_KEY
                elif row.get("kind") == "repo-policy":
                    if not isinstance(row.get("policies"), dict):
                        raise ValueError("Invalid repository policy checkpoint")
                    key = REPO_POLICY_KEY
                elif row.get("kind") == "card":
                    name = row.get("name")
                    if not isinstance(name, str) or not REPO.fullmatch(name) or not isinstance(row.get("card"), dict):
                        raise ValueError("Invalid model card checkpoint")
                    key = "card", name
                elif row.get("kind") == "swarms":
                    name = row.get("name")
                    if not isinstance(name, str) or not REPO.fullmatch(name) or not isinstance(row.get("swarms"), list):
                        raise ValueError("Invalid swarms checkpoint")
                    key = "swarms", name
                elif row.get("kind") == "identity":
                    digest = row.get("infohash")
                    if not isinstance(digest, str) or not SHA1.fullmatch(digest) or not isinstance(row.get("identity"), dict):
                        raise ValueError("Invalid by-hash identity checkpoint")
                    key = "identity", digest
                else:
                    name, quant = row.get("name"), row.get("quant")
                    if (
                        row.get("kind") is not None or not isinstance(name, str) or not REPO.fullmatch(name)
                        or (quant is not None and (not isinstance(quant, str) or not 0 < len(quant) <= 200))
                        or not isinstance(row.get("listing"), dict)
                    ):
                        raise ValueError("Invalid observation identity in evidence checkpoint")
                    key = name, quant
                previous = evidence.get(key)
                if previous is None or observation_rank(row) >= observation_rank(previous):
                    evidence[key] = row
    return evidence


def primary_batches(names, endpoint=BATCH_ENDPOINT):
    batch, encoded = [], []
    for name in names:
        value = quote(name, safe="")
        if batch and (len(batch) == MAX_BATCH_REPOS or len(endpoint) + len(",".join([*encoded, value])) > MAX_BATCH_URL):
            yield batch, endpoint + ",".join(encoded)
            batch, encoded = [], []
        batch.append(name)
        encoded.append(value)
    if batch:
        yield batch, endpoint + ",".join(encoded)


def sync_evidence(path, build, inventory, evidence, priority, budget, *, timeout=DEFAULT_TIMEOUT):
    revisions = defaultdict(set)
    for origin, _ in inventory.values():
        if origin:
            name, revision = origin
            revisions[name].add(revision)

    next_request = 0
    with path.open("a", encoding="utf-8") as stream:
        def request(url, *, missing_statuses=(), allow_list=False):
            nonlocal budget, next_request
            time.sleep(max(0, next_request - time.monotonic()))
            result = get_json(url, missing_statuses=missing_statuses, timeout=timeout, allow_list=allow_list)
            budget -= 1
            next_request = time.monotonic() + 1
            return result

        def checkpoint(key, fields):
            row = {
                "indexBuild": build,
                "observedAt": datetime.now(timezone.utc).isoformat(timespec="seconds"),
                **fields,
            }
            stream.write(json.dumps(row, separators=(",", ":")) + "\n")
            stream.flush()
            evidence[key] = row

        def record(name, quant, listing):
            checkpoint((name, quant), {"name": name, "quant": quant, "listing": public_observation(listing)})

        def lookup(name, quant):
            if (name, quant) not in evidence:
                if not budget:
                    return None
                if quant is None:
                    batch, url = next(batches)
                    result = request(url)
                    torrents, missing = result.get("torrents"), result.get("missing", [])
                    if not isinstance(torrents, dict) or not isinstance(missing, list) or any(
                        not isinstance(item, str) for item in missing
                    ):
                        raise ValueError("Unexpected Pirate Face batch response")
                    # Validate the complete response before checkpointing any member.
                    for candidate in batch:
                        listing = torrents.get(candidate)
                        if candidate in missing and candidate not in torrents:
                            continue
                        if not isinstance(listing, dict) or listing.get("repoId") != candidate or candidate in missing:
                            raise ValueError("Incomplete or mismatched Pirate Face batch response")
                    for candidate in batch:
                        record(candidate, None, torrents.get(candidate, {}))
                else:
                    listing = request(
                        "https://pirateface.co/api/torrents?" + urlencode({"repo": name, "quant": quant}),
                        missing_statuses=(404, 410),
                    )
                    if listing and (listing.get("repoId") != name or listing.get("quant") != quant):
                        raise ValueError("Mismatched Pirate Face variant response")
                    record(name, quant, listing)
            return evidence[name, quant]["listing"]

        if REGISTRY_KEY not in evidence or not isinstance(evidence[REGISTRY_KEY].get("repoLicenses"), dict):
            if not budget:
                return
            response = request("https://pirateface.co/api/licenses/registry")
            registry, overrides = registry_observation(response), repo_license_observations(response)
            checkpoint(REGISTRY_KEY, {"kind": "registry", "registry": registry, "repoLicenses": overrides})
        if REPO_POLICY_KEY not in evidence:
            if not budget:
                return
            policies = repo_policy_observations(request("https://pirateface.co/api/repo-policy", allow_list=True))
            checkpoint(REPO_POLICY_KEY, {"kind": "repo-policy", "policies": policies})
        for priority_pass in (True, False):
            if not priority_pass:
                for digest, (source, _) in inventory.items():
                    if source is not None or ("identity", digest) in evidence:
                        continue
                    if not budget:
                        return
                    identity = request(f"https://pirateface.co/api/torrents/{digest}", missing_statuses=(404, 410))
                    if identity and identity.get("infohash") != digest:
                        raise ValueError("Mismatched Pirate Face by-hash identity")
                    checkpoint(("identity", digest), {
                        "kind": "identity", "infohash": digest,
                        "identity": {key: identity[key] for key in ("infohash", "repo", "status", "supersededBy") if key in identity},
                    })
            resolved = identity_names(build, evidence)
            unbound_names = {
                resolved[digest] for digest, (source, _) in inventory.items() if source is None and digest in resolved
            }
            # Revisit priority repos after resolution: a by-hash identity may reveal another revision.
            names = list(dict.fromkeys(priority if priority_pass else [*priority, *sorted({*revisions, *unbound_names}, key=str.casefold)]))
            batches = iter(primary_batches(name for name in names if (name, None) not in evidence))
            card_batches = iter(primary_batches((name for name in names if ("card", name) not in evidence), CARD_ENDPOINT))
            for name in names:
                listing = lookup(name, None)
                if listing is None:
                    return
                if ("card", name) not in evidence:
                    if not budget:
                        return
                    batch, url = next(card_batches)
                    response = request(url, allow_list=True)
                    if not isinstance(response, list):
                        raise ValueError("Unexpected Pirate Face model cards response")
                    cards = {}
                    for card in response:
                        if not isinstance(card, dict) or card.get("id") not in batch or card["id"] in cards:
                            raise ValueError("Mismatched Pirate Face model card response")
                        cards[card["id"]] = {key: card[key] for key in ("id", "license", "revision", "gated", "disabled") if key in card}
                    for candidate in batch:
                        checkpoint(("card", candidate), {"kind": "card", "name": candidate, "card": cards.get(candidate, {})})
                if ("swarms", name) not in evidence:
                    if not budget:
                        return
                    response = request(
                        f"https://pirateface.co/api/models/{name}/swarms", missing_statuses=(404, 410), allow_list=True,
                    )
                    swarms = swarm_observations(name, response)
                    checkpoint(("swarms", name), {"kind": "swarms", "name": name, "swarms": swarms})
                if listing.get("repoId") != name:
                    continue
                for variant in listing.get("quants", ()):
                    quant = variant.get("quant")
                    if (
                        isinstance(quant, str) and 0 < len(quant) <= 200 and quant != listing.get("quant")
                        and (name not in revisions or name in unbound_names or variant.get("revision") in revisions[name])
                        and lookup(name, quant) is None
                    ):
                        return


def match_listing(row, inventory):
    if not isinstance(row, dict):
        return None
    name, quant, listing = row.get("name"), row.get("quant"), row.get("listing")
    if not isinstance(listing, dict) or not isinstance(name, str):
        return None
    revision, digest = listing.get("revision"), listing.get("infohash")
    if (
        listing.get("repoId") != name or not REPO.fullmatch(name)
        or not isinstance(revision, str) or not SHA1.fullmatch(revision)
        or not isinstance(digest, str) or digest not in inventory
        or (quant is not None and listing.get("quant") != quant)
    ):
        return None
    origin, hashes = inventory[digest]
    if origin is not None and origin != (name, revision):
        return None
    query = magnet_query(listing.get("magnet"))
    listed_hashes = infohashes(query) if "magnet" in listing else listing.get("hashes")
    if not has_public_torrent(listing) or listed_hashes != hashes:
        return digest, None, False

    files = listing.get("files")
    if not isinstance(files, list) or not files or any(
        not isinstance(file, dict) or not isinstance(file.get("path"), str) or not file["path"] for file in files
    ):
        return digest, None, False
    paths = [file["path"] for file in files]
    if len(paths) != len(set(paths)):
        return digest, None, False
    ggufs = [Path(path).name for path in paths if Path(path).suffix.lower() == ".gguf"]
    seeders = listing.get("seeders")
    magnet = "magnet:?" + "&".join(f"xt={kind}:{value}" for kind, value in sorted(hashes.items()))
    entry = {
        "name": name,
        "infohash": digest,
        "format": format_for(paths),
        "bytes": None,
        "seeders": seeders if type(seeders) is int and seeders >= 0 else None,
        "license": "Unknown",
        "magnet": magnet,
        "revision": revision,
    }
    if ggufs:
        entry["variant"] = ggufs[0] if len(ggufs) == 1 else f"{ggufs[0]} and {len(ggufs) - 1} more GGUF files"
    if listing.get("hf") is True:
        entry["upstream"] = f"https://huggingface.co/{name}/tree/{revision}"
    if "magnet" not in listing:
        query = {"tr": listing.get("trackers", [])}
    if tracked := tracked_magnet(magnet, query):
        entry["trackedMagnet"] = tracked
    return digest, entry, True


def identity_names(build, evidence):
    names = {}
    for row in evidence.values():
        if (
            not isinstance(row, dict) or row.get("indexBuild") != build or row.get("kind") != "identity"
            or observation_time(row) is None or not isinstance(row.get("identity"), dict)
        ):
            continue
        identity, digest = row["identity"], row.get("infohash")
        name = identity.get("repo")
        if (
            isinstance(digest, str) and SHA1.fullmatch(digest) and identity.get("infohash") == digest
            and identity.get("status") == "approved" and "supersededBy" in identity and identity["supersededBy"] is None
            and isinstance(name, str) and REPO.fullmatch(name)
        ):
            names[digest] = name
    return names


def latest_observation(build, evidence, kind):
    rows = [
        row for row in evidence.values() if isinstance(row, dict) and row.get("indexBuild") == build
        and row.get("kind") == kind and observation_time(row) is not None
    ]
    return max(rows, key=observation_time) if rows else None


def repository_disposition(name, license_id, registry, overrides, policies, card):
    if not isinstance(card, dict) or card.get("id") != name:
        return None
    policy = policies.get(name.casefold(), {"ineligible": False, "licenses": []})
    if not isinstance(policy, dict) or type(policy.get("ineligible")) is not bool:
        return None
    if policy["ineligible"] or card.get("disabled") is True or card.get("gated") is True:
        return "excluded"
    if any(key in card and type(card[key]) is not bool for key in ("disabled", "gated")):
        return None
    approved = overrides.get(name.casefold(), [])
    policy_licenses = policy.get("licenses")
    if not isinstance(approved, list) or not isinstance(policy_licenses, list):
        return None
    licenses = [license_id, card.get("license"), *approved, *policy_licenses]
    if any(not isinstance(value, str) or value not in registry for value in licenses) or len(set(licenses)) != 1:
        return None
    return registry.get(license_id)


def swarm_policies(build, inventory, evidence):
    registry_row = latest_observation(build, evidence, "registry")
    repo_policy_row = latest_observation(build, evidence, "repo-policy")
    if (
        not registry_row or not repo_policy_row or not isinstance(registry_row.get("registry"), dict)
        or not isinstance(registry_row.get("repoLicenses"), dict) or not isinstance(repo_policy_row.get("policies"), dict)
    ):
        return {}
    registry = registry_row["registry"]
    resolved_names = identity_names(build, evidence)
    latest, cards = {}, {}
    for row in evidence.values():
        if not isinstance(row, dict) or row.get("indexBuild") != build or row.get("kind") not in ("swarms", "card"):
            continue
        name, observed_at = row.get("name"), observation_time(row)
        if not isinstance(name, str) or not REPO.fullmatch(name) or observed_at is None:
            continue
        target = latest if row["kind"] == "swarms" else cards
        if name not in target or observed_at >= observation_time(target[name]):
            target[name] = row
    policies = {}
    for name, row in latest.items():
        if not isinstance(row.get("swarms"), list):
            continue
        card_row = cards.get(name)
        card = card_row.get("card") if card_row else None
        for swarm in row["swarms"]:
            if not isinstance(swarm, dict):
                continue
            revision, hashes, license_id = (swarm.get(key) for key in ("revision", "hashes", "license"))
            if (
                not isinstance(revision, str) or not SHA1.fullmatch(revision) or not isinstance(hashes, dict)
                or not isinstance(hashes.get("urn:btih"), str) or not SHA1.fullmatch(hashes["urn:btih"])
                or set(hashes) - {"urn:btih", "urn:btmh"}
                or ("urn:btmh" in hashes and (not isinstance(hashes["urn:btmh"], str) or not BTMH.fullmatch(hashes["urn:btmh"])))
                or not isinstance(license_id, str)
            ):
                continue
            digest = hashes["urn:btih"]
            if digest not in inventory:
                continue
            origin, indexed_hashes = inventory[digest]
            if (
                hashes != indexed_hashes or (origin is not None and origin != (name, revision))
                or (origin is None and resolved_names.get(digest) != name)
            ):
                continue
            policy = {
                "name": name, "revision": revision, "license": license_id,
                "class": repository_disposition(name, license_id, registry, registry_row["repoLicenses"], repo_policy_row["policies"], card),
                "observedAt": min(observation_time(source) for source in (row, registry_row, repo_policy_row, card_row) if source),
            }
            if digest not in policies:
                policies[digest] = policy
            elif policies[digest] != policy:
                # Conflicting authoritative claims never create a public link.
                policies[digest] = None
    return policies


def build_snapshot(build, inventory, evidence, metadata):
    policies = swarm_policies(build, inventory, evidence)
    checked = {
        digest: ((policy["observedAt"], True, False), None, True)
        for digest, policy in policies.items() if policy and policy["class"] in ("accept_first", "blocked", "excluded")
    }
    repo_policy = latest_observation(build, evidence, "repo-policy")
    excluded = set()
    if repo_policy and isinstance(repo_policy.get("policies"), dict):
        for digest, (source, _) in inventory.items():
            policy = repo_policy["policies"].get(source[0].casefold()) if source else None
            if isinstance(policy, dict) and policy.get("ineligible") is True:
                excluded.add(digest)
                checked[digest] = (observation_time(repo_policy), True, False), None, True
    observed_times = {}
    for row in evidence.values():
        observed_at = observation_time(row)
        if observed_at is None or row.get("indexBuild") != build:
            continue
        match = match_listing(row, inventory)
        if match is None:
            continue
        digest, entry, classified = match
        if digest in excluded:
            continue
        effective_observed_at = observed_at
        policy = policies.get(digest)
        if policy and policy["class"] in ("accept_first", "blocked", "excluded"):
            continue
        if not policy or policy["class"] != "open" or policy["name"] != row["name"] or policy["revision"] != row["listing"].get("revision"):
            entry, classified = None, False
        elif entry:
            entry["license"] = policy["license"]
            effective_observed_at = min(observed_at, policy["observedAt"])
        # Unknown or restricted access wins a timestamp tie over public access.
        rank = (observed_at, entry is None, not classified)
        previous = checked.get(digest)
        if previous and previous[0] >= rank:
            continue
        if entry:
            prior = metadata.get((entry["name"], entry["revision"], entry["magnet"]))
            if prior:
                entry.update({key: prior[key] for key in ("bytes", "format") if key in prior})
        checked[digest] = rank, entry, classified
        observed_times[digest] = effective_observed_at

    entries = sorted(
        (entry for _, entry, _ in checked.values() if entry is not None),
        key=lambda entry: (entry["name"].casefold(), entry.get("variant", ""), entry["infohash"]),
    )
    classified = sum(classified for _, _, classified in checked.values())
    snapshot = {
        "version": 1,
        "indexBuild": build,
        "coverage": {"inventory": len(inventory), "checked": classified, "unresolved": len(inventory) - classified},
        "entries": entries,
    }
    if entries:
        snapshot["observedAt"] = min(observed_times[digest] for digest, (_, entry, _) in checked.items() if entry is not None).isoformat(timespec="seconds")
    return snapshot


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--index-cache", required=True, type=Path, help="completed pf index cache with state.json")
    parser.add_argument("--evidence", required=True, type=Path, help="local JSONL checkpoint for anonymous API responses")
    parser.add_argument("--metadata", type=Path, help="copy size and format from an earlier snapshot for identical torrents")
    parser.add_argument("--sync", action="store_true", help="collect anonymous evidence online; otherwise read local files only")
    parser.add_argument("--priority-repos", type=Path, help="newline-separated repositories to verify first")
    parser.add_argument("--max-requests", type=int, default=250, help="requests per sync, with at least one second between requests")
    parser.add_argument("--timeout", type=float, default=DEFAULT_TIMEOUT, help="timeout in seconds for each metadata connection/read")
    parser.add_argument("--allow-partial", action="store_true", help="write a partial snapshot and include its coverage")
    parser.add_argument("--output", type=Path, help="static snapshot JSON to replace atomically")
    args = parser.parse_args()
    if args.max_requests < 1 or not (args.sync or args.output):
        parser.error("Specify --sync or --output and a positive request limit")
    if not math.isfinite(args.timeout) or args.timeout <= 0:
        parser.error("--timeout must be a positive finite number")
    build, magnets = index_magnets(args.index_cache)
    inventory = {}
    for digest, magnet in magnets.items():
        query = magnet_query(magnet)
        inventory[digest] = index_origin(query), infohashes(query)
    evidence = read_evidence(args.evidence, build, resume=args.sync)
    if args.sync:
        priority = args.priority_repos.read_text(encoding="utf-8").split() if args.priority_repos else []
        if any(not REPO.fullmatch(name) for name in priority):
            parser.error("--priority-repos must contain valid owner/model names")
        sync_evidence(args.evidence, build, inventory, evidence, priority, args.max_requests, timeout=args.timeout)
    metadata = {}
    if args.metadata:
        previous = json.loads(args.metadata.read_text(encoding="utf-8"))
        metadata = {(entry["name"], entry.get("revision"), entry["magnet"]): entry for entry in previous["entries"]}
    snapshot = build_snapshot(build, inventory, evidence, metadata)
    entries = len(snapshot["entries"])
    coverage = snapshot["coverage"]
    print(f"{build}: {entries:,} public torrents, {coverage['checked']:,}/{coverage['inventory']:,} classified.")
    if args.output:
        if not entries:
            parser.error("No public torrents verified; previous snapshot left alone")
        if coverage["unresolved"] and not args.allow_partial:
            parser.error("Unresolved torrents remain; use --allow-partial to write a partial snapshot")
        write_snapshot(args.output, snapshot)


if __name__ == "__main__":
    main()
