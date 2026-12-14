"""Match signed NostrFace announcements to curated GGUFs. No weights or relay connections."""

from datetime import datetime, timezone
import json
import re
import subprocess
from urllib.request import Request

from import_pirateface import DEFAULT_TIMEOUT, METADATA_OPENER, write_snapshot
from openface import ROOT, check_torrent, checked_files, pinned_source, read_torrent

CATALOGUE = "https://nostrface.co/api/catalog.json"
# NIP-05 indexer@nostrface.co. A key rotation requires explicit review.
INDEXER = "abab7fb1838a7aa61cedb1398107651aba219b79c5835eb0c70b58a676d46742"
OUTPUT = ROOT / "src/data/nostrface.json"
MAX_CATALOGUE = 64 * 1024 * 1024


def announcements(catalogue, targets):
    matches = []
    for event in catalogue["models"]:
        if not isinstance(event, dict) or event.get("kind") != 2003 or event.get("pubkey") != INDEXER:
            continue
        tags = event.get("tags")
        if isinstance(tags, list) and any(["d", name] in tags and ["revision", rev] in tags for name, rev in targets):
            matches.append(event)
    if not matches or len(matches) > 256:
        raise ValueError("Missing or unexpectedly large set of matching announcements")
    # Use the site's pinned Schnorr implementation. All candidates must verify before any lookups.
    try:
        subprocess.run(["node", ROOT / "scripts/verify-nostr.ts"], input=json.dumps(matches).encode(),
                       check=True, timeout=30, stderr=subprocess.PIPE)
    except subprocess.CalledProcessError as error:
        raise ValueError(f"Nostr verification failed: {error.stderr.decode(errors='replace')}") from error
    return sorted(matches, key=lambda e: (e["created_at"], e["id"]), reverse=True)


def parse_event(event, targets):
    tags = event["tags"]

    def field(key):
        (_, value), = [tag for tag in tags if tag[0] == key]
        return value

    name, rev = field("d"), field("revision")
    target = targets[name, rev]
    v1, v2 = field("x"), field("i")
    if not re.fullmatch("[0-9a-f]{40}", v1) or not re.fullmatch("btmh:1220[0-9a-f]{64}", v2):
        raise ValueError("Expected a hybrid torrent")
    if (field("type") != "model" or field("upstream") != f"https://huggingface.co/{name}"
            or field("license") != target["license"]):
        raise ValueError(f"Unexpected NostrFace source for {name}")
    digests = {}
    for _, path, digest in (tag for tag in tags if tag[0] == "sha256"):
        if path in digests or not re.fullmatch("[0-9a-f]{64}", digest):
            raise ValueError("Duplicate or malformed file digest")
        digests[path] = digest
    files = {}
    for _, path, size, root in (tag for tag in tags if tag[0] == "file"):
        if (path in files or path not in digests or not re.fullmatch("[1-9][0-9]{0,15}", size)
                or not re.fullmatch("[0-9a-f]{64}", root)):
            raise ValueError("Duplicate or malformed archive file")
        files[path] = {"path": path, "size_bytes": int(size), "pieces_root": root, "sha256": digests[path]}
    total = sum(item["size_bytes"] for item in files.values())
    if files.keys() != digests.keys() or total > 2**53 - 1 or field("size") != str(total):
        raise ValueError("Inconsistent archive metadata")
    entry = {"name": name, "revision": rev, "infohash": v1, "infohashV2": v2.removeprefix("btmh:1220"),
             "bytes": total, "eventId": event["id"], "signature": event["sig"]}
    return entry, files, target


def match_files(entry, files, target):
    v1, v2 = entry["infohash"], entry["infohashV2"]
    choices = target["files"]
    for known in (target, target.get("pirateFace")):
        if not known or (v1 != known.get("infohash") and v2 != known.get("infohashV2")):
            continue
        if (v1, v2, entry["bytes"]) != (known["infohash"], known["infohashV2"], known["bytes"]):
            raise ValueError("Conflicting archive identity")
        # Pirate Face's alternative was independently checked for the primary file only.
        if known is not target:
            choices = choices[:1]
        break
    else:
        # An independent archive can offer fewer quantizations than the full revision.
        choices = [wanted for wanted in choices if wanted["path"] in files]
        if not choices:
            return []
        # A signature alone can't prove that a different torrent actually contains this file.
        # Only follow our own fixed metadata endpoints, never a URL from a Nostr event.
        source = pinned_source(entry["name"], entry["revision"])
        if source["cardData"]["license"] != target["license"]:
            raise ValueError("Different license for the same revision")
        manifest = {"files": list(files.values()), "total_size_bytes": entry["bytes"]}
        archive = checked_files(manifest, source, allow_subset=True)
        raw = read_torrent(f"https://openface.co/api/v1/torrents/{v2}.torrent")
        check_torrent(raw, v1, v2, archive)

    matched = []
    for wanted in choices:
        item = files.get(wanted["path"])
        if (not item or item["size_bytes"] != wanted["bytes"] or item["sha256"] != wanted["sha256"]
                or item["pieces_root"] != wanted["piecesRoot"]):
            raise ValueError(f"File mismatch for {wanted['path']}")
        matched.append({key: wanted[key] for key in ("path", "bytes", "sha256", "piecesRoot")})
    return matched


def collect(catalogue, curated):
    demo = curated["demo"]
    targets = {(e["name"], e["revision"]): e for e in curated["entries"]}
    targets[demo["name"], demo["revision"]] = {
        "files": [demo], "license": "apache-2.0", "pirateFace": demo["pirateFace"],
    }
    entries = {}
    for event in announcements(catalogue, targets):
        entry, files, target = parse_event(event, targets)
        key = (entry["infohash"], entry["infohashV2"])
        if key in entries and entries[key]["eventId"] == entry["eventId"]:
            continue
        entry["files"] = match_files(entry, files, target)
        if not entry["files"]:
            continue
        # Keep the newest signature for repeated announcements of the same swarm.
        entries.setdefault(key, entry)
    return sorted(entries.values(), key=lambda row: (row["name"], row["infohash"]))


def main():
    print(f"Checking {CATALOGUE}", flush=True)
    request = Request(CATALOGUE, headers={"User-Agent": "ModelSwarm catalogue import"})
    with METADATA_OPENER.open(request, timeout=DEFAULT_TIMEOUT) as response:
        raw = response.read(MAX_CATALOGUE + 1)
    if len(raw) > MAX_CATALOGUE:
        raise ValueError("NostrFace catalogue exceeds the size limit")
    curated = json.loads((ROOT / "src/data/openface.json").read_text())
    entries = collect(json.loads(raw), curated)
    date = datetime.now(timezone.utc).date().isoformat()
    write_snapshot(OUTPUT, {"version": 1, "observedAt": date, "indexer": INDEXER, "entries": entries})
    print(f"Wrote {len(entries)} verified archive listings to {OUTPUT}")


if __name__ == "__main__":
    main()
