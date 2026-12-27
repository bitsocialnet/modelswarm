"""Hash the curated files of one repository and write the manifest of a copy to sign."""

import argparse
import json
from pathlib import Path
import shutil
import sys
from urllib.parse import quote

from modelswarm.cli import write_new
from modelswarm.engine import MIB, describe_file
from modelswarm.formats import validate_file_format
from modelswarm.manifest import SCHEMA, encode_manifest, validate_manifest
from modelswarm.portable import _hub_payload
from modelswarm.releases import MAX_IPFS_MANIFEST_BYTES
from modelswarm.upstream import PublicHub, UpstreamError


CATALOGUE = Path(__file__).resolve().parents[1] / "src" / "data" / "openface.json"


def piece_size(total):
    """The smallest piece that keeps the manifest under the size a PKC node fetches over IPFS."""
    size = MIB
    # Every piece adds a 32-byte hash, written as base64. A tenth is left for the other fields.
    while total / size * 32 * 4 / 3 > MAX_IPFS_MANIFEST_BYTES * 0.9:
        size *= 2
    return size


def curated_manifest(entry, version, work):
    """Checks one file at a time in the folder `work`. After an interruption, the same folder continues the work."""
    name, revision = entry["name"], entry["revision"]
    pieces = piece_size(sum(file["bytes"] for file in entry["files"]))
    work.mkdir(mode=0o700, exist_ok=True)
    cache, checked = work / "hub", work / "checked.json"
    done = json.loads(checked.read_bytes()) if checked.exists() else {}
    files = []
    for file in sorted(entry["files"], key=lambda item: item["path"]):
        path = file["path"]
        key = f"{revision}/{pieces}/{path}"
        found = done.get(key)
        fetched = found is None
        if fetched:
            print(f"Checking {name}@{revision}/{path} ({file['bytes']} bytes)", file=sys.stderr, flush=True)
            with _hub_payload(PublicHub(cache, timeout=PublicHub.MAX_TIMEOUT), name, revision, path, None) as payload:
                validate_file_format(payload, "gguf")
                url = f"https://huggingface.co/{name}/resolve/{revision}/{quote(path, safe='/')}"
                found = describe_file(payload, path, "gguf", [{"type": "http", "url": url}], pieces)
        if (found["size"], found["sha256"], found["pieces_root"]) != (file["bytes"], file["sha256"], file["piecesRoot"]):
            raise ValueError(f"{path} differs from the curated catalogue")
        files.append(found)
        if fetched:
            done[key] = found
            partial = work / "checked.json.new"
            partial.write_text(json.dumps(done), encoding="utf-8")
            partial.replace(checked)
            # One file is on disk at a time, because a whole repository can take 90 GB.
            shutil.rmtree(cache, ignore_errors=True)
    encoded = encode_manifest(validate_manifest({
        "schema": SCHEMA, "name": name, "version": version, "license": entry["license"], "files": files}))
    if len(encoded) > MAX_IPFS_MANIFEST_BYTES:
        raise ValueError("the manifest is too large for an ipfs:// address")
    return encoded


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("repo", help="a repository in src/data/openface.json, such as Qwen/Qwen3-14B-GGUF")
    parser.add_argument("-o", "--output", type=Path, required=True, help="new manifest file")
    parser.add_argument("--version", default="curated-v1", help="release version (default: curated-v1)")
    parser.add_argument("--work-dir", type=Path, help="directory with room for the largest file (default: next to the manifest)")
    args = parser.parse_args()
    try:
        if args.output.exists() or not args.output.parent.is_dir():
            raise ValueError("choose a new manifest path in an existing directory")
        entry = next((item for item in json.loads(CATALOGUE.read_bytes())["entries"] if item["name"] == args.repo), None)
        if entry is None:
            raise ValueError("this repository is not in the curated catalogue")
        work = (args.work_dir or args.output.parent) / f"{args.output.name}.work"
        encoded = curated_manifest(entry, args.version, work)
        write_new(args.output, encoded)
        (work / "checked.json").unlink()
        work.rmdir()
    except UpstreamError as error:
        parser.exit(1, f"{error}\nRun the same command again to continue.\n")
    except (OSError, ValueError) as error:
        parser.exit(1, f"{error}\n")
    print(json.dumps({"manifest": str(args.output), "files": len(entry["files"]), "bytes": len(encoded)}))


if __name__ == "__main__":
    main()
