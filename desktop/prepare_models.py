"""Derive bounded per-file v2 verification metadata for the desktop's HTTPS pulls."""
import base64
import hashlib
import json
import os
from pathlib import Path
import re
import sys

import libtorrent as lt

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT / "cli/src"), str(ROOT / "catalogue"), str(ROOT / "desktop")]
from modelswarm.manifest import SCHEMA, encode_manifest, validate_manifest
from modelswarm.packing import repo_name
from openface import read_torrent
from modelswarm.swarm import upload_params


def package_swarm(repo, archive, output):
    envelope = lt.bdecode(archive)
    info = envelope[b"info"]
    if hashlib.sha256(lt.bencode(info)).hexdigest() != repo["infohashV2"]:
        raise ValueError("Archive hash differs from the catalogue")
    # Cache sharing joins the existing hybrid swarm. Strip trackers, web
    # seeds and nodes. Per-file metadata below remains HTTPS-only.
    # Some existing Pirate Face hybrids omit the optional outer piece layers.
    clean = lt.bencode({k: envelope[k] for k in (b"info", b"piece layers") if k in envelope})
    if str(lt.torrent_info(clean).info_hashes().v1) != repo["infohash"]:
        raise ValueError("Unexpected hybrid archive")
    # A Pirate Face archive can contain only a subset of the curated
    # quantizations. Its pinned v2 tree binds each additional file independently.
    selected = list(repo["files"])
    for variant in repo.get("variants", []):
        expected = {b"": {b"length": variant["bytes"], b"pieces root": bytes.fromhex(variant["piecesRoot"])}}
        if info[b"file tree"].get(variant["path"].encode()) == expected:
            selected.append(variant)
    upload_params(clean, selected, output, repo["infohashV2"])
    (output / (repo["infohashV2"] + ".torrent")).write_bytes(clean)
    return envelope, selected


def prepare(repo, archive, output):
    envelope, _ = package_swarm(repo, archive, output)
    info = envelope[b"info"]
    for item in repo["files"]:
        if not re.fullmatch(r"[A-Za-z0-9_.-]+\.gguf", item["path"]):
            raise ValueError("Expected a single GGUF filename")
        path = item["path"].encode()
        root = bytes.fromhex(item["piecesRoot"])
        tree = {path: info[b"file tree"][path]}
        local_info = {b"meta version": 2, b"name": path, b"piece length": info[b"piece length"], b"file tree": tree}
        layers = {root: envelope[b"piece layers"][root]} if item["bytes"] > info[b"piece length"] else {}
        encoded = lt.bencode({b"info": local_info, b"piece layers": layers})
        entry = {
            "path": item["path"], "format": "gguf", "size": item["bytes"], "sha256": item["sha256"],
            "pieces_root": item["piecesRoot"], "torrent": {
                "infohash_v2": hashlib.sha256(lt.bencode(local_info)).hexdigest(),
                "metadata": base64.b64encode(encoded).decode(),
            },
            "sources": [{"type": "http", "url": f"https://huggingface.co/{repo['name']}/resolve/{repo['revision']}/{item['path']}"}],
        }
        manifest = validate_manifest({"schema": SCHEMA, "name": repo["name"], "version": repo["revision"],
                                      "license": repo["license"], "files": [entry]})
        (output / (item["sha256"] + ".json")).write_bytes(encode_manifest(manifest))


def preservation_order(repos):
    candidates = [(repo["seeders"], repo["files"][0]["bytes"], repo["files"][0]["sha256"])
                  for repo in repos if type(repo["seeders"]) is int and 0 <= repo["seeders"] < 3
                  and repo["license"] in ("apache-2.0", "mit")]
    return [digest for _, _, digest in sorted(candidates)]


def alternatives(snapshot, announcements):
    """Preserve the upstream archive identities, including nonstandard older swarms."""
    seen = {r["infohashV2"] for r in snapshot["entries"]}
    for repo in [snapshot["demo"], *snapshot["entries"]]:
        files = repo["files"] if "files" in repo else [repo]
        pirate = repo.get("pirateFace")
        if pirate and pirate["infohashV2"] not in seen:
            # Only the primary file is required by the importer.
            seen.add(pirate["infohashV2"])
            yield {**pirate, "name": repo["name"], "revision": repo["revision"],
                   "files": files[:1], "variants": files[1:]}, f"https://pirateface.co/api/torrents/{pirate['infohash']}.torrent"
        for listing in announcements:
            if (listing["name"] != repo["name"] or listing["revision"] != repo["revision"]
                    or listing["infohashV2"] in seen):
                continue
            matched = [file for file in files if any(
                all(file[k] == offered[k] for k in ("sha256", "piecesRoot", "path", "bytes"))
                for offered in listing["files"])]
            if matched:
                seen.add(listing["infohashV2"])
                yield {**listing, "files": matched}, f"https://openface.co/api/v1/torrents/{listing['infohashV2']}.torrent"


def complete_selection(repo):
    """Only try reconstruction when catalogue weights can account for every byte."""
    required = repo["files"]
    remaining = repo["bytes"] - sum(item["bytes"] for item in required)
    if remaining == 0:
        return required
    # Pirate Face pins the primary plus potentially a subset of the other quants.
    variants = repo.get("variants", [])
    if remaining > 0 and sum(item["bytes"] for item in variants) == remaining:
        return required + variants
    matching = [item for item in variants if item["bytes"] == remaining]
    return required + matching if len(matching) == 1 else []


def package_sources(snapshot, listings, output, cache):
    additional = {}
    rebuild = {}

    def remember(repo, files):
        if files and sum(item["bytes"] for item in files) == repo["bytes"]:
            rebuild[repo["infohashV2"]] = {
                "infohash": repo["infohash"], "root": repo_name(repo["name"], repo["revision"]),
                "repo": repo["name"], "files": [item["sha256"] for item in files],
            }

    for repo in snapshot["entries"]:
        remember(repo, repo["files"])
    for repo, url in alternatives(snapshot, listings):
        v2 = repo["infohashV2"]
        if not re.fullmatch(r"[0-9a-f]{64}", v2) or not re.fullmatch(r"[0-9a-f]{40}", repo["infohash"]):
            raise ValueError("Invalid alternate torrent identity")
        try:
            archive = (Path(cache) / (v2 + ".torrent")).read_bytes() if cache else read_torrent(url)
        except OSError as error:
            selected = complete_selection(repo)
            action = "Rebuild from verified files for" if selected else "Skipping unavailable"
            print(f"{action} alternate swarm {v2}: {error}", file=sys.stderr)
        else:
            _, selected = package_swarm(repo, archive, output)
        remember(repo, selected)
        for file in selected:
            additional.setdefault(file["sha256"], []).append(v2)
    return {"scarce": preservation_order(snapshot["entries"]), "additional": additional, "rebuild": rebuild}


def main(output):
    output.mkdir()
    snapshot = json.loads((ROOT / "src/data/openface.json").read_text())
    cache = os.environ.get("TORRENT_DIR")
    for repo in snapshot["entries"]:
        if not re.fullmatch(r"[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+", repo["name"]) or not re.fullmatch(r"[0-9a-f]{40}", repo["revision"]):
            raise ValueError("Expected a pinned repository")
        if not re.fullmatch(r"[0-9a-f]{64}", repo["infohashV2"]):
            raise ValueError("Expected a v2 archive hash")
        if cache:
            archive = (Path(cache) / (repo["name"].replace("/", "--") + ".torrent")).read_bytes()
        else:
            archive = read_torrent(f"https://openface.co/api/v1/torrents/{repo['infohashV2']}.torrent")
        prepare(repo, archive, output)
    listings = json.loads((ROOT / "src/data/nostrface.json").read_text())["entries"]
    sources = package_sources(snapshot, listings, output, cache)
    (output.parent / "swarm-sources.json").write_text(json.dumps(sources, sort_keys=True))


if __name__ == "__main__":
    main(Path(sys.argv[1]))
