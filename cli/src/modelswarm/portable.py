"""Sign and verify a portable PKC release without a profile host or an RPC."""

import base64
from contextlib import contextmanager
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
from urllib.parse import quote, urlencode

from .cache import check_windows_paths, ensure_directory
from .engine import describe_file
from .formats import standalone_path, validate_file_format
from .manifest import (HEX256, MAX_MANIFEST_BYTES, SCHEMA, encode_manifest,
                       load_manifest, validate_manifest, validate_relative_path, validate_source_url)
from .releases import (BRIDGE, MAX_IPFS_MANIFEST_BYTES, PEER_ID, bridge, check_source_policy,
                       manifest_from_reference, read_card, read_key, rpc_url)
from .upstream import PublicHub, UpstreamError


BUNDLE_SCHEMA = "modelswarm/bundle/v0"
MAX_BUNDLE_BYTES = 24 * 1024 * 1024
COMMIT = re.compile(r"[0-9a-f]{40}\Z")


def setup_bridge(args):
    environment = dict(os.environ)
    if environment.get("MODELSWARM_NODE"):
        directory = Path(environment["MODELSWARM_NODE"]).resolve(strict=True).parent
        environment["PATH"] = str(directory) + os.pathsep + environment.get("PATH", "")
    corepack = shutil.which("corepack", path=environment.get("PATH"))
    if not corepack:
        raise ValueError("install Node with Corepack to set up signed releases; see cli/RELEASES.md")
    result = subprocess.run([corepack, "yarn", "install", "--immutable"], cwd=BRIDGE.parent,
                            env=environment, stdout=sys.stderr)
    if result.returncode:
        raise ValueError("could not install the pinned PKC bridge dependencies; see cli/RELEASES.md")
    return {"command": "setup-bridge", "bridge": str(BRIDGE.parent)}


@contextmanager
def _hub_payload(hub, repo, revision, path, local_file):
    if local_file is not None:
        if local_file.name != Path(path).name or local_file.is_symlink() or not local_file.is_file():
            raise ValueError("--local-file must be a regular file with the pinned GGUF basename")
        yield local_file
        return
    # The cache names a blob by digest. The v2 torrent must name it by
    # basename, without making another full-size copy of the weights.
    with tempfile.TemporaryDirectory(dir=ensure_directory(hub.cache / "blobs"), prefix=".sign-") as scratch:
        payload = Path(scratch) / Path(path).name
        check_windows_paths([payload])
        blob, _ = hub.obtain(repo, revision, path, resume=True)
        os.link(blob, payload, follow_symlinks=False)
        yield payload


def _hub_manifest(args):
    from .upstream import parse_model_ref
    repo, revision, url_file = parse_model_ref(args.hub, args.revision)
    if not COMMIT.fullmatch(revision):
        raise ValueError("sign requires a single pinned 40-character Hub commit in the URL or --revision")
    if not args.license or "/" not in repo:
        raise ValueError("sign --hub requires an owner/model and --license")
    if url_file and args.file and args.file != [url_file]:
        raise ValueError("the file in the Hub URL must match --file")
    paths = args.file or ([url_file] if url_file else [])
    if not paths or len(set(paths)) != len(paths):
        raise ValueError("select one or more distinct GGUF files with --file or a pinned file URL")
    if args.sha256 is not None and (len(paths) != 1 or not HEX256.fullmatch(args.sha256)):
        raise ValueError("--sha256 requires a single GGUF and 64 lowercase hexadecimal characters")
    if args.local_file is not None and len(paths) != 1:
        raise ValueError("--local-file requires a single Hub GGUF")
    for path in paths:
        if not validate_relative_path(path).lower().endswith(".gguf"):
            raise ValueError("sign --hub accepts only explicit GGUF files")
    hub = PublicHub(args.cache_dir, timeout=args.timeout)
    model = hub.metadata(repo, revision)
    if model.commit != revision:
        raise ValueError("Hub returned a different revision")
    for path in paths:
        file = model.files.get(path)
        if not file or not file.size or file.algorithm != "sha256":
            raise ValueError(f"Hub revision lacks a SHA-256 for {path}")
        if args.sha256 and file.digest != args.sha256:
            raise ValueError("Hub SHA-256 does not match the requested file")
    entries = []
    for path in sorted(paths):
        file = model.files[path]
        print(f"Checking {repo}@{revision}/{path} ({file.size} bytes)", file=sys.stderr, flush=True)
        with _hub_payload(hub, repo, revision, path, args.local_file) as payload:
            validate_file_format(payload, "gguf")
            url = f"https://huggingface.co/{repo}/resolve/{revision}/{quote(path, safe='/')}"
            entry = describe_file(payload, path, "gguf", [{"type": "http", "url": url}])
            if entry["sha256"] != file.digest or entry["size"] != file.size:
                raise ValueError("GGUF differs from pinned Hub metadata")
            entries.append(entry)
    return validate_manifest({"schema": SCHEMA, "name": repo, "version": args.version or revision,
                              "license": args.license, "files": entries})


def _encode_bundle(value):
    return (json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":")) + "\n").encode("utf-8")


def _file_info(name, entry, release, *, community=None, post=None):
    result = {key: entry[key] for key in ("path", "sha256", "size", "pieces_root", "format")}
    path = entry["path"]
    # Keep this aligned with validRepo/runnablePath in src/lib/hub.ts.
    if (entry["format"] == "gguf" and entry["size"] >= 24 and standalone_path(path)
            and name.split("/")[0].lower() not in {"datasets", "spaces", "api", "models", "collections"}
            and len(path) <= 512 and all(re.fullmatch(r"[A-Za-z0-9_][A-Za-z0-9_.-]*", part) for part in path.split("/"))):
        prefix = f"https://huggingface.co/{name}/resolve/"
        for source in entry["sources"]:
            revision, _, remote_path = source["url"].removeprefix(prefix).partition("/")
            if source["url"].startswith(prefix) and COMMIT.fullmatch(revision) and remote_path == path:
                query = {"repo": name, "revision": revision, "file": entry["sha256"], "path": path}
                result["model_link"] = "https://modelswarm.org/#/hub?" + urlencode(query)
                query["release"] = release
                if community and post:
                    query.update(community=community, post=post)
                badge = "https://modelswarm.org/hardware-results.svg"
                link = "https://modelswarm.org/#/hub?" + urlencode(query) + "#run-reports"
                result["badge_markdown"] = f"[![ModelSwarm hardware results]({badge})]({link})"
                break
    return result


def sign_release(args):
    from .cli import write_new
    if args.output.exists() or args.output.is_symlink() or not args.output.parent.is_dir():
        raise ValueError("choose a new bundle path in an existing directory")
    key = read_key(args.key)
    card = read_card(args.card, key)
    if args.manifest_url is not None:
        validate_source_url(args.manifest_url)
        if not args.manifest_url.startswith("https://") or "?" in args.manifest_url or "#" in args.manifest_url:
            raise ValueError("choose a public HTTPS manifest URL without query parameters or a fragment")
    if args.hub is not None:
        try:
            manifest = _hub_manifest(args)
        except UpstreamError as error:
            raise ValueError(str(error)) from error
    else:
        if args.file or any(value is not None for value in (args.license, args.version, args.revision, args.sha256, args.cache_dir, args.local_file)):
            raise ValueError("file and Hub options require --hub")
        manifest, digest = load_manifest(args.manifest)
        if hashlib.sha256(encode_manifest(manifest)).hexdigest() != digest:
            raise ValueError("sign expects the exact canonical JSON written by modelswarm make")
    check_source_policy(manifest, False)
    encoded = base64.b64encode(encode_manifest(manifest)).decode("ascii")
    result = bridge({"op": "bundle-sign", "manifest": encoded, "privateKey": key, "manifestUrl": args.manifest_url,
                     "name": manifest["name"], "version": manifest["version"], "modelCard": card}, args.rpc_timeout)
    data = _encode_bundle({"schema": BUNDLE_SCHEMA, "publisher": result["publisher"], "cid": result["cid"],
                           "record": result["rawComment"], "manifest": encoded})
    if len(data) > MAX_BUNDLE_BYTES:
        raise ValueError("signed bundle exceeds 24 MiB")
    write_new(args.output, data)
    return {"command": "sign", "bundle": str(args.output), "signed": True, "published": False,
            "publisher": result["publisher"], "record_cid": result["cid"],
            "manifest_url": result["release"]["manifest"]["url"],
            "manifest_sha256": result["release"]["manifest"]["sha256"],
            "files": [_file_info(manifest["name"], entry, result["cid"]) for entry in manifest["files"]]}


def _verify_bundle(path, publisher, expected_sha256, timeout):
    if not re.fullmatch(PEER_ID, publisher):
        raise ValueError("provide the publisher's Ed25519 Peer ID from a trusted source")
    if expected_sha256 is not None and not HEX256.fullmatch(expected_sha256):
        raise ValueError("expected manifest SHA-256 must be 64 lowercase hexadecimal characters")
    with Path(path).open("rb") as stream:
        raw = stream.read(MAX_BUNDLE_BYTES + 1)
    if len(raw) > MAX_BUNDLE_BYTES:
        raise ValueError("signed bundle exceeds 24 MiB")
    try:
        value = json.loads(raw)
        if (not isinstance(value, dict) or set(value) != {"schema", "publisher", "cid", "record", "manifest"}
                or not all(isinstance(field, str) for field in value.values()) or value["schema"] != BUNDLE_SCHEMA
                or len(value["record"].encode("utf-8")) > 40 * 1024 or len(value["cid"]) > 128
                or _encode_bundle(value) != raw):
            raise ValueError("unexpected bundle encoding or fields")
        encoded = base64.b64decode(value["manifest"], validate=True)
    except (ValueError, RecursionError) as error:
        raise ValueError("invalid ModelSwarm release bundle") from error
    if value["publisher"] != publisher:
        raise ValueError("bundle does not match the expected publisher")
    digest = hashlib.sha256(encoded).hexdigest()
    if len(encoded) > MAX_MANIFEST_BYTES or (expected_sha256 is not None and digest != expected_sha256):
        raise ValueError("bundled manifest exceeds 16 MiB or differs from the expected SHA-256")
    verified = bridge({"op": "bundle-verify", "publisher": publisher, "cid": value["cid"],
                       "rawComment": value["record"], "manifest": value["manifest"]}, timeout)
    try:
        manifest = validate_manifest(json.loads(encoded))
    except RecursionError as error:
        raise ValueError("invalid bundled manifest") from error
    if encode_manifest(manifest) != encoded:
        raise ValueError("noncanonical bundled manifest")
    check_source_policy(manifest, False)
    release = verified["release"]
    if (digest != release["manifest"]["sha256"] or manifest["name"] != release["name"]
            or manifest["version"] != release["version"]):
        raise ValueError("manifest differs from its signed announcement")
    return manifest, digest, verified


def read_bundle(path, publisher, expected_sha256=None, timeout=120):
    manifest, digest, verified = _verify_bundle(path, publisher, expected_sha256, timeout)
    return manifest, digest, {"signed": True, "publisher": publisher, "record_cid": verified["cid"]}


def inspect_release(args):
    manifest, digest, signed = _verify_bundle(args.bundle, args.publisher, args.manifest_sha256, args.rpc_timeout)
    if args.manifest_out:
        from .cli import write_new
        write_new(args.manifest_out, encode_manifest(manifest))
    return {"command": "inspect", "signed": True, "publisher": args.publisher, "record_cid": signed["cid"],
            "manifest_url": signed["release"]["manifest"]["url"], "manifest_sha256": digest, "name": manifest["name"],
            "version": manifest["version"], "license": manifest["license"],
            "files": [_file_info(manifest["name"], entry, signed["cid"]) for entry in manifest["files"]]}


def share_release(args):
    if not re.fullmatch(PEER_ID, args.community):
        raise ValueError("--community must be a Bitsocial community Peer ID")
    rpc = rpc_url(args.rpc)
    key = read_key(args.key)
    publisher = bridge({"op": "key-info", "privateKey": key}, args.rpc_timeout)["publisher"]
    manifest, digest, signed = _verify_bundle(args.bundle, publisher, args.manifest_sha256, args.rpc_timeout)
    reference = signed["release"]["manifest"]
    if reference["url"].startswith("ipfs://") and len(encode_manifest(manifest)) > MAX_IPFS_MANIFEST_BYTES:
        raise ValueError("IPFS manifests over 1 MiB need a new signature with --manifest-url and a public HTTPS URL")
    # Other hub readers receive the signed record only. Check the public
    # manifest bytes before submitting a reference they will have to resolve.
    manifest_from_reference(reference, rpc=rpc, timeout=args.rpc_timeout, allow_local=False)
    result = bridge({"op": "community-share", "community": args.community, "rpc": rpc, "privateKey": key,
                     "publisher": publisher, "cid": signed["cid"], "rawComment": signed["rawComment"],
                     "name": manifest["name"], "version": manifest["version"]}, args.rpc_timeout)
    if result["publisher"] != publisher or result["releaseCid"] != signed["cid"]:
        raise ValueError("community crosspost differs from the signed release")
    return {"command": "share", "community": args.community, "publisher": publisher, "post_cid": result["postCid"],
            "release_cid": signed["cid"], "manifest_sha256": digest, "signed": True,
            "files": [_file_info(manifest["name"], entry, signed["cid"], community=args.community, post=result["postCid"])
                      for entry in manifest["files"]]}


def add_publisher_commands(commands):
    setup = commands.add_parser("setup-bridge", help="install the optional pinned Node dependencies for signed releases")
    setup.set_defaults(function=setup_bridge)
    sign = commands.add_parser("sign", help="save a signed portable release locally without a node or upload")
    source = sign.add_mutually_exclusive_group(required=True)
    source.add_argument("manifest", nargs="?", type=Path, help="canonical JSON written by modelswarm make")
    source.add_argument("--hub", help="public Hugging Face owner/model or pinned file URL")
    sign.add_argument("--key", type=Path, required=True, help="existing publisher key from modelswarm keygen")
    sign.add_argument("-o", "--output", type=Path, required=True, help="new signed .modelswarm file")
    sign.add_argument("--manifest-url", help="public HTTPS location for a future hub crosspost (default: manifest IPFS CID)")
    sign.add_argument("--card", type=Path, help="optional UTF-8 model card up to 24 KiB")
    sign.add_argument("--revision", help="Hub commit (40 lowercase hex characters)")
    sign.add_argument("--file", action="append", default=[], help="explicit GGUF within --hub (repeatable)")
    sign.add_argument("--local-file", type=Path, help="verify an existing GGUF against the Hub revision without downloading another copy")
    sign.add_argument("--sha256", help="expected SHA-256 of a single Hub file")
    sign.add_argument("--license", help="publisher-provided license label for --hub")
    sign.add_argument("--version", help="release label for --hub (defaults to the full commit)")
    sign.add_argument("--cache-dir", type=Path, help="local Hub cache directory")
    sign.add_argument("--timeout", type=float, default=3600, help="network timeout for --hub in seconds")
    sign.set_defaults(function=sign_release)
    inspect = commands.add_parser("inspect", help="verify a local signed bundle offline without downloading the weights")
    inspect.add_argument("bundle", type=Path)
    inspect.add_argument("--publisher", required=True, help="expected Ed25519 Peer ID from a trusted source")
    inspect.add_argument("--manifest-out", type=Path, help="write the verified manifest to a new file")
    inspect.set_defaults(function=inspect_release)
    share = commands.add_parser("share", help="publish your portable release to a Bitsocial community")
    share.add_argument("bundle", type=Path)
    share.add_argument("--community", required=True, help="destination community Peer ID")
    share.add_argument("--key", type=Path, required=True, help="publisher key that signed the release")
    share.add_argument("--rpc", help="PKC WebSocket RPC URL; defaults to MODELSWARM_RPC")
    share.set_defaults(function=share_release)
    for command in (inspect, share):
        command.add_argument("--manifest-sha256", help="optional additional pin for the manifest bytes")
    for command in (sign, inspect, share):
        command.add_argument("--rpc-timeout", type=float, default=120, help="signing bridge timeout in seconds")
