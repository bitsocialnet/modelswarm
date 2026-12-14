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
from openface import read_torrent
from cache_seeding import upload_params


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
            yield {**pirate, "files": files[:1], "variants": files[1:]}, f"https://pirateface.co/api/torrents/{pirate['infohash']}.torrent"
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


def package_alternatives(snapshot, listings, output, cache):
    additional = {}
    for repo, url in alternatives(snapshot, listings):
        v2 = repo["infohashV2"]
        if not re.fullmatch(r"[0-9a-f]{64}", v2) or not re.fullmatch(r"[0-9a-f]{40}", repo["infohash"]):
            raise ValueError("Invalid alternate torrent identity")
        try:
            archive = (Path(cache) / (v2 + ".torrent")).read_bytes() if cache else read_torrent(url)
        except OSError as error:
            # Existing offline caches may contain only the original twenty archives.
            print(f"Skipping unavailable alternate swarm {v2}: {error}", file=sys.stderr)
            continue
        _, selected = package_swarm(repo, archive, output)
        for file in selected:
            additional.setdefault(file["sha256"], []).append(v2)
    return additional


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
    sources = {"scarce": preservation_order(snapshot["entries"]),
               "additional": package_alternatives(snapshot, listings, output, cache)}
    (output.parent / "swarm-sources.json").write_text(json.dumps(sources, sort_keys=True))


if __name__ == "__main__":
    main(Path(sys.argv[1]))
