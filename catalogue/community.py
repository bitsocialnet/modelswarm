"""Publish discussion posts and export a local ModelSwarm community catalogue."""

import argparse
from datetime import datetime, timezone
from http.client import HTTPException
import json
from pathlib import Path
import re
import sys
import tempfile

from modelswarm.formats import is_flagged, is_flagged_path
from modelswarm.manifest import torrent_bytes
from modelswarm.releases import bridge, keygen, manifest_from_reference, parse_uri, read_key, rpc_url


def atomic_write(path, content):
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as stream:
        temporary = Path(stream.name)
        try:
            stream.write(content)
            stream.close()
            temporary.chmod(0o644)
            temporary.replace(path)
        finally:
            temporary.unlink(missing_ok=True)


def torrent_url_prefix(torrent_dir):
    try:
        relative = torrent_dir.resolve().relative_to(Path("public").resolve())
    except ValueError as error:
        raise ValueError("Torrent directory must be inside the site's public directory") from error
    if not relative.parts or any(not re.fullmatch(r"[A-Za-z0-9_-][A-Za-z0-9_.-]*", part) for part in relative.parts):
        raise ValueError("Use a torrent subdirectory under public/ with URL-safe path components")
    return f"./{relative.as_posix()}"


def export_entry(post, manifest, torrent_dir, url_prefix):
    files = []
    for file in manifest["files"]:
        torrent = None
        flagged = is_flagged(file["format"]) or is_flagged_path(file["path"])
        if file["torrent"] and not flagged:
            filename = f"{file['torrent']['infohash_v2']}.torrent"
            atomic_write(torrent_dir / filename, torrent_bytes(file))
            torrent = f"{url_prefix}/{filename}"
        files.append({
            "path": file["path"],
            "bytes": file["size"],
            "sha256": file["sha256"],
            "torrent": torrent,
            "https": None if flagged else next((item["url"] for item in file["sources"] if item["url"].startswith("https://")), None),
            "flagged": flagged,
        })
    formats = {file["format"] for file in manifest["files"]}
    weights = sorted(formats & {"gguf", "safetensors"})
    return {
        "name": manifest["name"],
        "format": weights[0] if len(weights) == 1 else "other",
        "bytes": sum(file["bytes"] for file in files),
        "seeders": None,
        "license": manifest["license"],
        "publisher": post["publisher"],
        "releaseCid": post["releaseCid"],
        "version": manifest["version"],
        "postCid": post["postCid"],
        "files": files,
        "replies": post["replies"],
    }


def load_previous_entries(output, community):
    try:
        snapshot = json.loads(output.read_bytes())
    except FileNotFoundError:
        return {}
    if not isinstance(snapshot, dict) or snapshot.get("version") != 1 or snapshot.get("community") != community:
        return {}
    return {(item["postCid"], item["releaseCid"]): item for item in snapshot["entries"]}


SITE_DATA = Path(__file__).resolve().parents[1] / "src" / "data"


def verified_crosspost(args, rpc):
    request = {"op": "community-list", "rpc": rpc, "community": args.community}
    if args.max_posts is not None:
        request["maxPosts"] = args.max_posts
    feed = bridge(request, args.rpc_timeout)
    post = next((entry for entry in feed["entries"] if entry["postCid"] == args.post_cid), None)
    if post is None:
        if feed["truncated"]:
            raise ValueError("Crosspost not found within the scan limit. Increase --max-posts.")
        raise ValueError("Crosspost not found on this hub's new page. Check the CID and allow time for publication.")
    # The bridge verified the original release, the hub crosspost and each included reply.
    if feed["community"] != args.community:
        raise ValueError("The returned discussion belongs to another community.")
    if args.public and feed.get("truncated") is not False:
        raise ValueError("Cannot publish an incomplete hub scan. Increase --max-posts.")
    snapshot = {key: post[key] for key in ("publisher", "releaseCid", "postCid")}
    snapshot["replies"] = [{key: reply[key] for key in ("author", "cid", "text", "timestamp")} for reply in post["replies"]]
    snapshot.update(community=feed["community"], observedAt=datetime.now(timezone.utc).isoformat(timespec="seconds"))
    return snapshot, post


def wire_qwen(args, rpc):
    release = json.loads((SITE_DATA / "demo-release.json").read_bytes())
    snapshot, post = verified_crosspost(args, rpc)
    if post["releaseCid"] != release["release_cid"] or post["publisher"] != release["publisher"]:
        raise ValueError("The crosspost does not point to the signed Qwen demo release.")
    path = SITE_DATA / ("qwen-thread.json" if args.public else "qwen-thread.local.json")
    atomic_write(path, (json.dumps(snapshot, indent=2, ensure_ascii=False) + "\n").encode("utf-8"))
    return {"output": str(path), "community": args.community, "postCid": post["postCid"]}


def verified_manifest(release, args, rpc):
    manifest, _ = manifest_from_reference(
        release["manifest"], rpc=rpc, timeout=min(20, args.rpc_timeout), allow_local=False,
    )
    if (manifest["name"], manifest["version"]) != (release["name"], release["version"]):
        raise ValueError("manifest name/version differs from its signed announcement")
    return manifest


def wire_curated(args, rpc):
    snapshot, post = verified_crosspost(args, rpc)
    manifest = verified_manifest(post["release"], args, rpc)
    catalogue = json.loads((SITE_DATA / "openface.json").read_bytes())
    signed = {(f["path"], f["size"], f["sha256"], f["pieces_root"]) for f in manifest["files"] if f["format"] == "gguf"}
    # The feed shows a saved thread before any peer answers, so it needs who posted it and when.
    snapshot.update(author=post["author"], timestamp=post["timestamp"],
                    release={"name": manifest["name"], "version": manifest["version"], "timestamp": post["releasedAt"]})
    matches = [
        {**snapshot, "file": {"path": f["path"], "sha256": f["sha256"],
                              "pieces_root": f["piecesRoot"], "quantization": f["quantization"]}}
        for entry in catalogue["entries"] for f in entry["files"]
        if (f["path"], f["bytes"], f["sha256"], f["piecesRoot"]) in signed
    ]
    if not matches:
        raise ValueError("No curated GGUF matches the signed manifest by path, size, SHA-256 and pieces root.")
    path = SITE_DATA / ("curated-threads.json" if args.public else "curated-threads.local.json")
    try:
        previous = json.loads(path.read_bytes())
    except FileNotFoundError:
        previous = {"version": 1, "entries": []}
    if not isinstance(previous, dict) or previous.get("version") != 1 or not isinstance(previous.get("entries"), list):
        raise ValueError("Unsupported curated discussion snapshot. The file was not replaced.")
    # Refresh only this crosspost. Other communities may discuss the same file.
    keep = [entry for entry in previous["entries"]
            if (entry["community"], entry["postCid"]) != (args.community, args.post_cid)]
    result = {"version": 1, "entries": keep + matches}
    atomic_write(path, (json.dumps(result, indent=2, ensure_ascii=False) + "\n").encode("utf-8"))
    return {"output": str(path), "community": args.community, "postCid": args.post_cid, "files": len(matches)}


def sync(args, rpc):
    request = {"op": "community-list", "rpc": rpc, "community": args.community}
    if args.max_posts is not None:
        request["maxPosts"] = args.max_posts
    feed = bridge(request, args.rpc_timeout)
    if feed.get("truncated") is not False:
        raise ValueError("Community scan is incomplete. The catalogue snapshot was not replaced. Raise --max-posts to scan a larger hub.")
    url_prefix = torrent_url_prefix(args.torrent_dir)
    entries = []
    cached = None
    for post in feed["entries"]:
        release = post["release"]
        try:
            manifest = verified_manifest(release, args, rpc)
        except (ValueError, OSError, HTTPException) as error:
            if cached is None:
                cached = load_previous_entries(args.output, feed["community"])
            previous = cached.get((post["postCid"], post["releaseCid"]))
            if previous is not None:
                entries.append({**previous, "replies": post["replies"]})
                print(f"Kept previously verified {release['name']} ({post['releaseCid']}): {error}", file=sys.stderr)
            else:
                print(f"Skipped {release['name']} ({post['releaseCid']}): {error}", file=sys.stderr)
            continue
        entries.append(export_entry(post, manifest, args.torrent_dir, url_prefix))
    result = {"version": 1, "community": feed["community"], "entries": entries}
    atomic_write(args.output, (json.dumps(result, ensure_ascii=False) + "\n").encode("utf-8"))
    return {"output": str(args.output), "community": args.community, "releases": len(entries)}


def run(args):
    if args.command == "init" and args.forge:
        if args.rpc or not args.anchor_key:
            raise ValueError("Use --forge with --anchor-key for hosting. Use --rpc for an ordinary PKC node.")
        account_key = read_key(args.key)
        rpc = rpc_url(args.forge)
        if not args.anchor_key.exists() and not args.anchor_key.is_symlink():
            keygen(argparse.Namespace(output=args.anchor_key, rpc_timeout=args.rpc_timeout))
        result = bridge({"op": "community-forge-init", "rpc": rpc, "privateKey": account_key,
                         "keyFile": str(args.key.resolve()), "anchorKey": read_key(args.anchor_key),
                         "title": args.title}, args.rpc_timeout)
        return {key: result[key] for key in ("community", "minter", "started")}
    if args.command == "init" and args.anchor_key:
        raise ValueError("--anchor-key requires --forge")
    rpc = rpc_url(args.rpc)
    if args.command == "wire-qwen":
        return wire_qwen(args, rpc)
    if args.command == "wire-curated":
        return wire_curated(args, rpc)
    if args.command == "sync":
        return sync(args, rpc)
    request = {"op": f"community-{args.command}", "rpc": rpc, "privateKey": read_key(args.key)}
    if args.command == "init":
        request["title"] = args.title
    elif args.command == "share":
        selector = parse_uri(args.release_uri)
        if not selector["cid"]:
            raise ValueError("share requires a release URI pinned to an immutable #CID")
        request.update(community=args.community, **selector)
    else:
        request.update(community=args.community, cid=args.post_cid, text=args.text)
    result = bridge(request, args.rpc_timeout)
    if args.command == "share":
        return {"postCid": result["postCid"], "releaseCid": result["releaseCid"], "publisher": result["publisher"]}
    return {key: value for key, value in result.items() if key != "ok"}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    init = commands.add_parser("init", help="host a discussion community on your PKC node")
    init.add_argument("--forge", metavar="WS_ORIGIN", help="host the hub on this Forge service using your account key")
    init.add_argument("--anchor-key", type=Path, help="local hub control key for Forge; generated if this file is absent")
    init.add_argument("--title", default="ModelSwarm discussion")
    share = commands.add_parser("share", help="crosspost a signed release pinned by CID")
    share.add_argument("community")
    share.add_argument("release_uri")
    reply = commands.add_parser("reply", help="publish a plain-text reply to a release crosspost")
    reply.add_argument("community")
    reply.add_argument("post_cid")
    reply.add_argument("--text", required=True)
    wire = commands.add_parser("wire-qwen", help="verify and set the default hub thread for the Qwen release page")
    curated = commands.add_parser("wire-curated", help="verify a signed release and link its thread to matching curated GGUFs")
    for command in (wire, curated):
        command.add_argument("community")
        command.add_argument("post_cid")
        command.add_argument("--public", action="store_true",
                             help="export an already public hub and replies for optional public peer access")
        command.add_argument("--max-posts", type=int, help="raise the scan limits for a larger hub")
    export = commands.add_parser("sync", help="export signed community releases and their latest replies")
    export.add_argument("community")
    export.add_argument("--output", type=Path, default=Path("src/data/community-index.json"))
    export.add_argument("--max-posts", type=int, help="raise the scan limits for larger communities")
    export.add_argument("--torrent-dir", type=Path, default=Path("public/community-torrents"),
                        help="torrent subdirectory under the site's public/ (default: public/community-torrents)")
    for command in (init, share, reply):
        command.add_argument("--key", type=Path, required=True)
    for command in (init, share, reply, export, wire, curated):
        command.add_argument("--rpc", help="use your PKC node (defaults to MODELSWARM_RPC)")
        command.add_argument("--rpc-timeout", type=float, default=120)
    try:
        result = run(parser.parse_args())
    except (OSError, ValueError) as error:
        parser.exit(1, f"{error}\n")
    print(json.dumps(result, ensure_ascii=False))


if __name__ == "__main__":
    main()
