"""Refresh the curated GGUF snapshot from public metadata only. Run with the CLI venv."""

from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
import json
from pathlib import Path
import re
from urllib.parse import urlencode
from urllib.request import Request

import libtorrent as lt
from modelswarm.manifest import validate_relative_path

from import_pirateface import (
    DEFAULT_TIMEOUT, MAX_JSON, METADATA_OPENER, SHA1, SHA256,
    catalogue_entry, get_json, infohashes, magnet_query, write_snapshot,
)

ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / "src/data/openface.json"
DEMO = "Qwen/Qwen2.5-0.5B-Instruct-GGUF"
# Curation is explicit. Do not copy arbitrary upstream descriptions, source URLs or tracking parameters.
PICKS = {
    "unsloth/gemma-4-E2B-it-GGUF": "A small instruction-tuned Gemma 4 model for everyday chat.",
    "unsloth/Qwen3.5-4B-GGUF": "A four-billion-parameter Qwen for general chat and text tasks.",
    "Nanbeige/Nanbeige4.3-3B-GGUF": "A compact text model from Nanbeige for local generation.",
    "unsloth/SmolLM2-360M-Instruct-GGUF": "A small chat model for trying local inference with a short download.",
    "openbmb/MiniCPM5-15B-A2.5B-GGUF": "A mixture-of-experts model with 2.5 billion active parameters.",
    "unsloth/Qwen3.8-27B-GGUF": "A larger Qwen 3.8 model for text generation.",
    "unsloth/gemma-4-E4B-it-GGUF": "The larger of the two compact Gemma 4 instruction models.",
    "unsloth/Qwen3.5-9B-GGUF": "A larger Qwen 3.5 option for chat and instruction following.",
    "ornith-ai/Ornith-1.5-9B-GGUF": "A nine-billion-parameter text model from Ornith AI.",
    "unsloth/Qwen3.6-35B-A3B-GGUF": "A mixture-of-experts Qwen with three billion active parameters.",
    "unsloth/gemma-4-26B-A4B-it-GGUF": "Instruction-tuned Gemma 4 with four billion active parameters.",
    "Qwen/Qwen3-14B-GGUF": "A mid-sized Qwen 3 text model in the original publisher’s GGUF repository.",
    "Qwen/Qwen3-30B-A3B-GGUF": "A mixture-of-experts alternative to the dense Qwen 3 models.",
    "Qwen/Qwen3-32B-GGUF": "A dense 32-billion-parameter option for machines with more memory.",
    "Qwen/Qwen3-VL-2B-Instruct-GGUF": "Compact vision and text model for following instructions.",
    "Qwen/Qwen3-VL-4B-Instruct-GGUF": "A four-billion-parameter Qwen for image and text prompts.",
    "Qwen/Qwen3-VL-8B-Instruct-GGUF": "Qwen’s eight-billion-parameter vision and text instruction model.",
    "Qwen/Qwen3-VL-30B-A3B-Instruct-GGUF": "A larger vision and text model with three billion active parameters.",
    "Qwen/Qwen3-VL-2B-Thinking-GGUF": "A compact reasoning model for image and text prompts.",
    "Qwen/Qwen3-VL-8B-Thinking-GGUF": "A larger reasoning model in the Qwen 3 vision family.",
}


def read_torrent(url):
    request = Request(url, headers={"User-Agent": "ModelSwarm catalogue import"})
    with METADATA_OPENER.open(request, timeout=DEFAULT_TIMEOUT) as response:
        raw = response.read(MAX_JSON + 1)
    if len(raw) > MAX_JSON:
        raise ValueError("Oversized torrent metadata")
    return raw


def check_torrent(raw, v1, v2, files):
    """A hybrid torrent must bind the exact file tree, even when packing differs across mirrors."""
    parsed = lt.torrent_info(raw)
    hashes = parsed.info_hashes()
    if not hashes.has_v1() or not hashes.has_v2() or str(hashes.v1) != v1 or str(hashes.v2) != v2:
        raise ValueError("Torrent identity differs from the listing")
    tree = {}
    for item in files:
        branch = tree
        for part in item["path"].split("/"):
            branch = branch.setdefault(part.encode(), {})
        branch[b""] = {b"length": item["size_bytes"], b"pieces root": bytes.fromhex(item["pieces_root"])}
    envelope = lt.bdecode(raw)
    if lt.bencode(envelope) != raw:
        raise ValueError("Expected canonical torrent metadata")
    info = envelope[b"info"]
    if info.get(b"file tree") != tree:
        raise ValueError("File tree, length or pieces root mismatch")
    validate_relative_path(info[b"name"].decode())
    if not re.fullmatch(rb"[A-Za-z0-9][A-Za-z0-9_.@-]*", info[b"name"]):
        raise ValueError("Unsafe torrent root directory")
    # A v1-only client must also see exactly the approved files, plus inert alignment padding.
    ordinary = []
    for item in info[b"files"]:
        if item.get(b"attr") == b"p":
            if set(item) != {b"path", b"length", b"attr"} or not re.fullmatch(rb"\.pad/(?:[0-9]+-)?[0-9]+", b"/".join(item[b"path"])):
                raise ValueError("Unexpected padding file")
        else:
            ordinary.append(item)
    expected = [{b"path": f["path"].encode().split(b"/"), b"length": f["size_bytes"]} for f in files]
    if sorted(ordinary, key=lambda f: f[b"path"]) != sorted(expected, key=lambda f: f[b"path"]):
        raise ValueError("Unexpected v1 torrent file or attribute")


def checked_files(manifest, source, *, allow_subset=False):
    """Cross-check the whole archive before linking it. Only offer individual weight files over HTTPS."""
    siblings = {file["rfilename"]: file for file in source["siblings"]}
    files = manifest["files"]
    if (not allow_subset and len(files) != len(siblings)) or len(siblings) != len(source["siblings"]):
        raise ValueError("Incomplete or duplicate archive paths")
    seen = set()
    for item in files:
        path = validate_relative_path(item["path"])
        if (path not in siblings or path.casefold() in seen
                or not all(re.fullmatch(r"[A-Za-z0-9_.-]+", part) and not part.endswith(".") for part in path.split("/"))
                or not (path.endswith((".gguf", ".md", ".json", ".png"))
                        or path in {".gitattributes", "params", "LICENSE", "imatrix_unsloth.gguf_file"})):
            raise ValueError(f"Unexpected file in GGUF repository: {path}")
        seen.add(path.casefold())
        ref = siblings[path]
        size = item["size_bytes"]
        if (type(size) is not int or size <= 0 or size != ref["size"]
                or not SHA256.fullmatch(item["sha256"]) or not SHA256.fullmatch(item["pieces_root"])):
            raise ValueError(f"Invalid file metadata: {path}")
        if "lfs" in ref or path.endswith(".gguf"):
            if ref.get("lfs", {}).get("sha256") != item["sha256"] or ref["lfs"]["size"] != size:
                raise ValueError(f"Digest or size differs from Hugging Face: {path}")
    if sum(item["size_bytes"] for item in files) != manifest["total_size_bytes"]:
        raise ValueError("Archive size mismatch")
    return files


def pirate_face(name, source, files, chosen):
    """An optional second swarm must also match the pinned revision and primary GGUF."""
    listing = get_json("https://pirateface.co/api/torrents?" + urlencode({"repo": name}))
    entry = catalogue_entry(listing, source)
    if not entry or listing.get("status") != "approved":
        return None
    hashes = infohashes(magnet_query(entry["magnet"]))
    indexed = {file["path"]: file for file in files}
    paths = [item["path"] for item in listing["files"]]
    if "urn:btmh" not in hashes or chosen not in paths or not all(path in indexed for path in paths):
        return None
    v1, v2 = hashes["urn:btih"], hashes["urn:btmh"][4:]
    check_torrent(read_torrent(f"https://pirateface.co/api/torrents/{v1}.torrent"), v1, v2, [indexed[path] for path in paths])
    return {"infohash": v1, "infohashV2": v2, "bytes": entry["bytes"], "seeders": entry["seeders"]}


def pinned_source(name, revision):
    if not SHA1.fullmatch(revision):
        raise ValueError("Expected a full pinned revision")
    source = get_json(f"https://huggingface.co/api/models/{name}/revision/{revision}?blobs=true")
    if (source.get("id") != name or source.get("sha") != revision
            or source.get("private") is not False or source.get("gated") is not False or source.get("disabled")
            or source.get("cardData", {}).get("license") not in ("apache-2.0", "mit")):
        raise ValueError(f"Cannot confirm an ungated, public, permissively licensed revision for {name}")
    return source


def quantizations(files):
    # Never suggest a split tensor shard, projector or auxiliary model as the main GGUF.
    choices = []
    for quant in ("Q4_K_M", "Q6_K", "Q8_0"):
        matches = [item for item in files if item["path"].endswith(f"-{quant}.gguf")
                   and "/" not in item["path"] and not item["path"].startswith(("mmproj", "mtp-", "dflash-", "dspark-"))]
        if not matches:
            continue
        if len(matches) != 1:
            raise ValueError(f"Ambiguous {quant} file")
        item = matches[0]
        choices.append({
            "path": item["path"], "bytes": item["size_bytes"], "sha256": item["sha256"],
            "piecesRoot": item["pieces_root"], "quantization": ("UD-" if "-UD-" in item["path"] else "") + quant,
        })
    if not choices or not choices[0]["quantization"].endswith("Q4_K_M"):
        raise ValueError("Expected a single-file Q4_K_M quantization")
    return choices


def collect(name):
    print(f"Checking {name}", flush=True)
    record = get_json(f"https://openface.co/api/v1/repos/model/{name}")
    manifest = record["manifest"]
    if (manifest.get("repo_id") != name or manifest.get("repo_type") != "model"
            or manifest.get("schema_version") != "openface.manifest.v1" or not record.get("has_torrent_blob")
            or manifest["security"].get("has_pickle_files") is not False or record.get("has_python_code")
            or manifest["security"].get("status") != "safe"):
        raise ValueError(f"Unexpected OpenFace record for {name}")
    source = pinned_source(name, manifest["revision"])
    if manifest["license"] != source["cardData"]["license"]:
        raise ValueError(f"License mismatch for {name}")
    files = checked_files(manifest, source)
    choices = quantizations(files)
    v1, v2 = manifest["infohash_v1"], manifest["infohash_v2"]
    if not SHA1.fullmatch(v1) or not SHA256.fullmatch(v2):
        raise ValueError(f"Invalid hybrid infohash for {name}")
    check_torrent(read_torrent(f"https://openface.co/api/v1/torrents/{v2}.torrent"), v1, v2, files)
    seeders = record.get("seeder_count")
    row = {
        "name": name, "description": PICKS[name], "license": manifest["license"], "revision": manifest["revision"],
        "infohash": v1, "infohashV2": v2, "bytes": manifest["total_size_bytes"],
        "seeders": seeders if type(seeders) is int and seeders >= 0 else None, "files": choices,
    }
    if alternative := pirate_face(name, source, files, choices[0]["path"]):
        row["pirateFace"] = alternative
    return row


def demo_alternative():
    source = pinned_source(DEMO, "9217f5db79a29953eb74d5343926648285ec7e67")
    manifest = json.loads((ROOT / "public/demo/qwen-signed-manifest.json").read_text())
    weights, = [f for f in manifest["files"] if f["path"].endswith(".gguf")]
    file = {"path": weights["path"], "size_bytes": weights["size"], "pieces_root": weights["pieces_root"]}
    ref, = [f for f in source["siblings"] if f["rfilename"] == weights["path"]]
    if weights["sha256"] != ref["lfs"]["sha256"] or weights["size"] != ref["size"]:
        raise ValueError("Qwen source differs from the signed weights")
    return {
        "name": DEMO, "revision": source["sha"], "sha256": weights["sha256"], "piecesRoot": weights["pieces_root"],
        "path": weights["path"], "bytes": weights["size"], "pirateFace": pirate_face(DEMO, source, [file], weights["path"]),
    }


def main():
    date = datetime.now(timezone.utc).date().isoformat()
    with ThreadPoolExecutor(max_workers=2) as pool:
        entries = list(pool.map(collect, PICKS))
    demo = demo_alternative()
    write_snapshot(OUTPUT, {"version": 1, "observedAt": date, "demo": demo, "entries": entries})
    print(f"Wrote {len(entries)} curated repositories to {OUTPUT}")


if __name__ == "__main__":
    main()
