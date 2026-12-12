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
sys.path[:0] = [str(ROOT / "cli/src"), str(ROOT / "catalogue")]
from modelswarm.manifest import SCHEMA, encode_manifest, validate_manifest
from openface import read_torrent


def prepare(repo, archive, output):
    envelope = lt.bdecode(archive)
    info = envelope[b"info"]
    if hashlib.sha256(lt.bencode(info)).hexdigest() != repo["infohashV2"]:
        raise ValueError("Archive hash differs from the catalogue")
    # Only this file's authenticated pieces are reused. Keep the archive's own
    # magnet intact on the web. These per-file torrents never join a new swarm.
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


def main(output):
    output.mkdir()
    snapshot = json.loads((ROOT / "src/data/openface.json").read_text())
    for repo in snapshot["entries"]:
        if not re.fullmatch(r"[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+", repo["name"]) or not re.fullmatch(r"[0-9a-f]{40}", repo["revision"]):
            raise ValueError("Expected a pinned repository")
        if not re.fullmatch(r"[0-9a-f]{64}", repo["infohashV2"]):
            raise ValueError("Expected a v2 archive hash")
        cache = os.environ.get("TORRENT_DIR")
        if cache:
            archive = (Path(cache) / (repo["name"].replace("/", "--") + ".torrent")).read_bytes()
        else:
            archive = read_torrent(f"https://openface.co/api/v1/torrents/{repo['infohashV2']}.torrent")
        prepare(repo, archive, output)


if __name__ == "__main__":
    main(Path(sys.argv[1]))
