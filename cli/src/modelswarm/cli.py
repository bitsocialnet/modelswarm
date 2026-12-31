"""ModelSwarm commands. JSON for scripts, live transfers and local chat for humans."""

import argparse
import hashlib
import json
import math
import os
from pathlib import Path
import shlex
import signal
import stat
import sys
import tempfile
import threading
from urllib.parse import quote, urlsplit, urlunsplit

from . import __version__, hub
from .cache import (cache_root, cached_files, cached_snapshot_file, check_windows_paths,
                    ensure_directory, materialize, release_lock, snapshot_revision)
from .engine import InterruptedDownload, MIB, check_file, describe_file, download_file, peer_address, public_source_filter
from .fit import DEFAULT_CONTEXT, KV_RATIOS
from .formats import detect_format, is_flagged, is_flagged_path
from .manifest import HEX256, MAX_FILES, SCHEMA, encode_manifest, load_manifest, validate_manifest, validate_relative_path, validate_source_url
from .upstream import UpstreamError


def progress(event, **fields):
    print(json.dumps({"event": event, **fields}), file=sys.stderr, flush=True)


def write_new(path, data):
    """Publish a complete manifest without replacing a preexisting file."""
    if not path.parent.is_dir():
        raise ValueError("manifest output parent directory does not exist")
    descriptor, temporary = tempfile.mkstemp(prefix=".modelswarm-", dir=path.parent)
    try:
        with os.fdopen(descriptor, "wb") as stream:
            stream.write(data)
            stream.flush()
            os.fsync(stream.fileno())
        os.link(temporary, path)
    finally:
        os.unlink(temporary)


def make(args):
    if args.directory.is_symlink():
        raise ValueError("source directory must not be a symlink")
    directory = args.directory.resolve(strict=True)
    if not directory.is_dir():
        raise ValueError("make requires a directory")
    output = args.output.absolute()
    if output.resolve().is_relative_to(directory):
        raise ValueError("write the manifest outside the input directory")
    if output.exists() or output.is_symlink():
        raise ValueError("manifest output already exists; choose a new path")
    if args.piece_size < 16384 or args.piece_size > 16 * MIB or args.piece_size & (args.piece_size - 1):
        raise ValueError("piece size must be a power of two between 16 KiB and 16 MiB")
    bases = []
    for url in args.http_base:
        if any(char.isspace() for char in url):
            raise ValueError("HTTP base URLs cannot contain unencoded whitespace")
        # Check the raw URL because reconstruction drops empty queries and fragments.
        if "?" in url:
            raise ValueError("HTTP base URLs cannot contain query parameters")
        if "#" in url:
            raise ValueError("HTTP base URLs cannot contain a fragment")
        parts = urlsplit(url)
        validate_source_url(url if parts.path else url + "/")
        bases.append(parts)

    def raise_walk_error(error):
        raise error

    paths = []
    for root, directories, files in os.walk(directory, onerror=raise_walk_error, followlinks=False):
        root = Path(root)
        for name in directories + files:
            path = root / name
            if path.is_symlink():
                raise ValueError(f"source symlinks are not supported: {path.relative_to(directory)}")
        if root == directory:
            directories[:] = [name for name in directories if name not in {".git", ".hg", ".svn"}]
        # Hugging Face uses this subtree for local-dir metadata and partial downloads.
        elif root == directory / ".cache" and "huggingface" in directories:
            directories.remove("huggingface")
        for name in files:
            path = root / name
            if not stat.S_ISREG(path.stat().st_mode):
                raise ValueError(f"source is not a regular file: {path.relative_to(directory)}")
            # Linked Git worktrees store a .git pointer file at their root.
            if root == directory and name == ".git":
                continue
            relative = validate_relative_path(path.relative_to(directory).as_posix())
            paths.append((relative, path))
            if len(paths) > MAX_FILES:
                raise ValueError(f"at most {MAX_FILES} files are allowed")
    if not paths:
        raise ValueError("source directory contains no files")
    entries = []
    for relative, path in sorted(paths):
        sources = []
        for parts in bases:
            url = urlunsplit(parts._replace(path=parts.path.rstrip("/") + "/" + quote(relative, safe="/")))
            sources.append({"type": "http", "url": url})
        entry = describe_file(path, relative, detect_format(path), sources, args.piece_size)
        entries.append(entry)
        progress("file_hashed", path=relative, size=entry["size"], format=entry["format"])
    manifest = {"schema": SCHEMA, "name": args.name, "version": args.version,
                "license": args.license, "files": entries}
    validate_manifest(manifest)
    encoded = encode_manifest(manifest)
    write_new(output, encoded)
    return {"command": "make", "manifest": str(output), "manifest_sha256": hashlib.sha256(encoded).hexdigest(),
            "files": len(entries), "bytes": sum(entry["size"] for entry in entries),
            "flagged": [entry["path"] for entry in entries if is_flagged(entry["format"])], "signed": False}


def pack(args):
    from . import packing
    directory = packing.source_root(args.directory)
    output = args.output.absolute()
    if output.resolve().is_relative_to(directory) or output.exists() or output.is_symlink():
        raise ValueError("choose a new torrent output outside the input directory")
    if args.repo is not None or args.revision is not None:
        if args.name is not None or args.repo is None or args.revision is None:
            raise ValueError("supply --repo and --revision together without --name")
        name = packing.repo_name(args.repo, args.revision)
    else:
        name = packing.local_name(directory.name if args.name is None else args.name)
    paths = packing.sources(directory, args.selection, args.file)
    encoded, info = packing.build(name, paths, args.padding)
    result = packing.identity(info, args.expect_v1, args.expect_v2)
    write_new(output, encoded)
    return {"command": "pack", "torrent": str(output), "padding": args.padding, **result}


def transfer_torrent(args):
    from .hybrid import transfer
    return transfer(args, progress)


def select(manifest, requested):
    known = {entry["path"] for entry in manifest["files"]}
    missing = set(requested) - known
    if missing:
        raise ValueError(f"files not in manifest: {', '.join(sorted(missing))}")
    return [entry for entry in manifest["files"] if not requested or entry["path"] in requested]


def verify(args):
    manifest, digest = load_manifest(args.manifest, args.manifest_sha256)
    directory = args.directory.resolve(strict=True)
    if not directory.is_dir():
        raise ValueError("verify requires a directory")
    checked, errors = [], []
    for entry in select(manifest, args.file):
        try:
            # Following ordinary cache links is necessary for HF snapshots.
            # This command only reads; it never loads model code or writes files.
            check_file(entry, directory / entry["path"])
            checked.append(entry["path"])
        except (OSError, ValueError, RuntimeError) as error:
            errors.append({"path": entry["path"], "error": str(error)})
    return {"command": "verify", "manifest_sha256": digest, "verified": checked, "errors": errors, "signed": False}


def human_progress(args):
    progress = getattr(args, "progress", "json")
    return progress == "human" or (progress == "auto" and sys.stderr.isatty())


def resolve_manifest(args, view):
    if args.publisher is not None:
        from .portable import read_bundle
        return read_bundle(args.manifest, args.publisher, args.manifest_sha256, args.rpc_timeout)
    if not args.manifest.startswith("pkc://"):
        manifest, digest = load_manifest(args.manifest, args.manifest_sha256)
        return manifest, digest, {}
    if args.manifest_sha256 is not None and not HEX256.fullmatch(args.manifest_sha256):
        raise ValueError("expected manifest SHA-256 must be 64 lowercase hexadecimal characters")
    if view is not None:
        view.resolving(args.manifest)
    from .releases import resolve
    manifest, digest, provenance = resolve(args.manifest, rpc=args.rpc,
        timeout=args.rpc_timeout, allow_local=args.allow_local_sources)
    if args.manifest_sha256 is not None and args.manifest_sha256 != digest:
        raise ValueError("signed manifest does not match the requested SHA-256")
    return manifest, digest, provenance


def signed_gguf(entries, args):
    choices = [entry for entry in entries if entry["format"] == "gguf" and entry["size"] >= 24
               and hub.standalone_path(entry["path"])]
    if len(choices) == 1 and args.sha256 is not None and choices[0]["sha256"] != args.sha256:
        raise ValueError("selected file does not match --sha256")
    if args.sha256 is not None:
        choices = [entry for entry in choices if entry["sha256"] == args.sha256]
    if len(choices) != 1 or (args.file and len(entries) != 1):
        raise ValueError("select one standalone GGUF from the signed release with --file")
    return choices


def pull(args):
    running = args.command == "run"
    remote_release = args.manifest.startswith("pkc://")
    if args.swarm and (args.offline or args.list or (not running and args.no_discovery)):
        raise ValueError("--swarm requires network access and peer discovery without --list")
    if args.publisher is None and not remote_release and hub.is_model_ref(args.manifest):
        if (args.manifest_sha256 is not None or args.peer or args.rate_limit or args.allow_unsafe
                or args.checkpoint_interval != 15 or args.rpc is not None or args.rpc_timeout != 120 or args.allow_local_sources):
            raise ValueError("use --file, --revision and --sha256 for public Hub pulls, without manifest or peer options")
        return hub.pull(args, hub.display if human_progress(args) and not args.list else progress)
    if args.swarm:
        raise ValueError("--swarm is for a single catalogue file from a public Hub repository")
    if running and args.publisher is None and not remote_release:
        raise ValueError("use a public Hub model, a signed bundle with --publisher, or a pkc:// release")
    if args.publisher is not None and (remote_release or args.rpc is not None):
        raise ValueError("--publisher verifies a local signed bundle without a pkc:// URL or RPC")
    if args.revision is not None or args.list or (args.sha256 is not None and not running):
        raise ValueError("use --manifest-sha256 to pin a manifest. --revision and --list require a public Hub model")
    if args.offline and args.publisher is None:
        raise ValueError("--offline requires a public Hub model or a local signed bundle with --publisher")
    if args.offline and args.peer:
        raise ValueError("--offline cannot use peers")
    if args.sha256 is not None and not HEX256.fullmatch(args.sha256):
        raise ValueError("--sha256 must be 64 lowercase hexadecimal characters")
    view = None
    if human_progress(args):
        from .view import PullView
        view = PullView(sys.stderr)
    manifest, digest, provenance = resolve_manifest(args, view)
    entries = select(manifest, args.file)
    if running:
        if not provenance.get("signed"):
            raise ValueError("an authenticated publisher is required to run a release")
        entries = signed_gguf(entries, args)
    flagged = [entry["path"] for entry in entries if is_flagged(entry["format"]) or is_flagged_path(entry["path"])]
    if flagged and args.file and not args.allow_unsafe:
        raise ValueError(f"flagged files require --allow-unsafe: {', '.join(flagged)}")
    skipped = [] if args.allow_unsafe else flagged
    if not args.allow_unsafe:
        entries = [entry for entry in entries if entry["path"] not in flagged]
    if not entries:
        raise ValueError("no unflagged files selected; review the manifest before using --allow-unsafe")
    if not math.isfinite(args.timeout) or args.timeout <= 0 or not 0 <= args.rate_limit <= 2**31 - 1:
        raise ValueError("timeout must be finite and positive; rate limit must be between 0 and 2147483647")
    if not math.isfinite(args.checkpoint_interval) or args.checkpoint_interval < 1:
        raise ValueError("checkpoint interval must be finite and at least one second")
    allow_local_sources = not provenance or args.allow_local_sources
    source_filter = public_source_filter() if args.peer and not allow_local_sources else None
    peers = []
    for value in args.peer:
        peer = peer_address(value)
        if source_filter is not None and source_filter.access(peer[0]):
            raise ValueError(f"explicit --peer {value} is blocked by the signed-release IP policy "
                             f"(address {peer[0]}); use --allow-local-sources to permit it")
        peers.append(peer)
    cancel = threading.Event()
    original_handlers = {}
    for signum in (signal.SIGINT, signal.SIGTERM):
        original_handlers[signum] = signal.signal(signum, lambda *_: cancel.set())
    try:
        if view is not None:
            view.start(manifest, digest, entries, skipped, provenance, pinned=args.manifest_sha256 is not None)
        existing = None
        if running:
            entry, = entries
            existing = cached_snapshot_file(args.cache_dir, manifest, digest, entry["path"])
        if existing is not None:
            check_file(entry, existing)
            snapshot = existing.parents[len(Path(entry["path"]).parts) - 1]
            result = {"snapshot": str(snapshot), "files": [entry["path"]]}
        else:
            result = pull_release(manifest, digest, entries, skipped, args.cache_dir, peers=peers,
                                discovery=not args.no_discovery and not args.offline, timeout=args.timeout,
                                rate=args.rate_limit, checkpoint_interval=args.checkpoint_interval,
                                cancel=cancel, emit=progress if view is None else view,
                                allow_local_sources=allow_local_sources, piece_events=view is not None,
                                reuse_hub=bool(provenance), offline=args.offline)
        if running:
            if cancel.is_set():
                raise InterruptedDownload("interrupted before launch")
            result["verified"] = entries
        if view is not None:
            view.finish(result)
        return {**result, **provenance}
    finally:
        for signum, handler in original_handlers.items():
            signal.signal(signum, handler)


def fit(args):
    if not hub.is_model_ref(args.manifest) or args.manifest.startswith("pkc://"):
        raise ValueError("fit requires a public Hub owner/model or Hugging Face URL")
    if args.memory == "auto":
        raise ValueError("use --detect to read local memory or specify --memory with a capacity")
    args.fit = args.memory or "auto"
    return hub.pull(args, progress)


def fit_text(result):
    memory, file, change = result["memory"], result["file"], ""
    if result["context"] != result["requested_context"]:
        change = f" (reduced from {result['requested_context']:,} to fit)"
    # The command must run the same bytes with the settings the estimate assumed.
    settings = f"--revision {result['revision']} --file={shlex.quote(file['path'])} --context {result['context']}"
    if memory["kind"] == "cpu":
        settings += " --gpu-layers 0"
    if result["cache_type"] != "f16":
        settings += f" --cache-type {result['cache_type']}"
    size = f"{file['bytes'] / 1e9:.2f} GB"
    if file.get("parts"):
        size += f" in {len(file['parts'])} parts"
    return "\n".join([
        f"{result['name']}",
        f"  Best fit   {file['path']} · {size}",
        f"  Needs      about {result['required_gib']:.1f} GiB at {result['context']:,} tokens of context{change}",
        f"  You have   {result['budget_gib']:.1f} GiB for models, of {memory['gib']:g} GiB {memory['source']}",
        "",
        "Download, check and run it:",
        f"  modelswarm run {result['name']} {settings} --prompt \"Hello\"",
    ])


def run(args):
    from . import runtime
    if args.fit is not None and (args.publisher is not None or args.manifest.startswith("pkc://")
                                 or not hub.is_model_ref(args.manifest)):
        raise ValueError("--fit applies only to public Hub models. Choose a signed release file explicitly")
    args.fixed_context = args.context is not None
    if not args.fixed_context:
        if args.sample == "inventory-v1":
            args.context = 8192
        else:
            args.context = DEFAULT_CONTEXT if args.fit is not None else 4096
    command = runtime.executable(args)
    result = pull(args)
    runtime.launch(args, command, result)


def pull_release(manifest, digest, entries, skipped, cache, *, peers, discovery,
                 timeout, rate, checkpoint_interval, cancel, emit, allow_local_sources=True, piece_events=False,
                 reuse_hub=False, offline=False):
    """Pull a validated selection; reusable by worker threads without signal hooks."""
    root = ensure_directory(cache_root(cache))
    state = ensure_directory(root / ".modelswarm")
    with release_lock(state, digest):
        working = ensure_directory(state / digest / "files")
        if sys.platform == "win32":
            repository = root / ("models--" + manifest["name"].replace("/", "--"))
            snapshot = repository / "snapshots" / snapshot_revision(digest)
            check_windows_paths(path for entry in entries for path in
                                (snapshot / entry["path"], repository / "blobs" / entry["sha256"]))
        cached = cached_files(root, manifest, digest)
        public = hub.PublicHub(root) if reuse_hub else None
        verified = {}
        for entry in entries:
            if cancel.is_set():
                raise InterruptedDownload("interrupted; verified files and partial data retained")
            source = cached.get(entry["path"])
            if source is None and public is not None:
                source = hub.cached_release_file(public, entry)
            if source is not None:
                # Preserve suffix-sensitive inspection without another staged copy.
                with tempfile.TemporaryDirectory(dir=working) as private:
                    payload = Path(private) / Path(entry["path"]).name
                    check_windows_paths([payload])
                    os.link(source, payload, follow_symlinks=False)
                    check_file(entry, payload)
                verified[entry["path"]] = source
                emit("file_cached", path=entry["path"])
                continue
            if offline:
                raise ValueError(f"file not available offline: {entry['path']}")
            directory = working / hashlib.sha256(entry["path"].encode("utf-8")).hexdigest()
            check_windows_paths([directory / "payload" / Path(entry["path"]).name])
            ensure_directory(directory)
            verified[entry["path"]] = download_file(entry, directory, peers=peers,
                discovery=discovery, timeout=timeout, rate=rate,
                checkpoint_interval=checkpoint_interval, cancel=cancel, emit=emit,
                allow_local_sources=allow_local_sources, piece_events=piece_events)
        if cancel.is_set():
            raise InterruptedDownload("interrupted before cache publication; verified data retained")
        snapshot = materialize(root, manifest, digest, verified)
        return {"command": "pull", "name": manifest["name"], "manifest_sha256": digest,
                "revision": snapshot_revision(digest), "cache_dir": str(root), "snapshot": str(snapshot),
                "files": [entry["path"] for entry in entries], "skipped_flagged": skipped, "signed": False}


def publisher_options(command):
    command.add_argument("--rpc", help="PKC WebSocket RPC URL; defaults to MODELSWARM_RPC")
    command.add_argument("--rpc-timeout", type=float, default=120)
    command.add_argument("--allow-local-sources", action="store_true", help="explicitly permit loopback manifest URLs and private-network payload sources")


def hub_options(command, *, metadata_only=False):
    if not metadata_only:
        command.add_argument("--swarm", action="store_true",
                             help="combine public BitTorrent and HTTPS for one pinned catalogue GGUF. "
                                  "Peers see your IP and may receive pieces during the transfer")
    command.add_argument("--cache-dir", type=Path)
    command.add_argument("--revision", help="Hub branch, tag or full 40-hex commit")
    command.add_argument("--sha256", help="pin one model file by its 64-hex SHA-256")
    command.add_argument("--offline", action="store_true",
                         help="estimate using saved metadata or bundled file pins" if metadata_only else
                         "recheck local bytes against saved metadata, bundled pins or a signed release without fetching")


def parser():
    result = argparse.ArgumentParser(prog="modelswarm", description="Download verified models, run a GGUF locally or share a signed release")
    result.add_argument("--version", action="version", version=__version__)
    commands = result.add_subparsers(dest="command", required=True)
    command = commands.add_parser("make", help="hash a directory and create a portable manifest")
    command.add_argument("directory", type=Path)
    command.add_argument("--output", "-o", type=Path, required=True)
    command.add_argument("--name", required=True, help="owner/model")
    command.add_argument("--version", default="v0")
    command.add_argument("--license", required=True)
    command.add_argument("--http-base", action="append", default=[], help="HTTP(S) directory containing the release files")
    command.add_argument("--piece-size", type=int, default=MIB)
    command.set_defaults(function=make)
    command = commands.add_parser("pack", help="create a deterministic unsigned hybrid torrent offline")
    command.add_argument("directory", type=Path)
    command.add_argument("--output", "-o", type=Path, required=True)
    command.add_argument("--repo", help="repository ID (owner/model or model) to pack with --revision")
    command.add_argument("--revision", help="full 40-character hex commit ID for --repo")
    command.add_argument("--name", help="local root name or owner/model (default: directory basename)")
    command.add_argument("--padding", choices=("indexed", "bare"), default="indexed",
                         help="pad filenames .pad/N-length (default) or .pad/length")
    selection = command.add_mutually_exclusive_group()
    selection.add_argument("--selection", choices=("staged", "unstaged"), default="staged",
                           help="exclude hidden and sensitive paths (default) or include all eligible files")
    selection.add_argument("--file", action="append", default=[], help="pack only these exact relative paths (repeatable)")
    command.set_defaults(function=pack)
    torrent_commands = [command]
    for name in ("seed-torrent", "pull-torrent"):
        action = "seed" if name == "seed-torrent" else "download"
        command = commands.add_parser(name, help=f"{action} an unsigned hybrid torrent on loopback only")
        torrent_commands.append(command)
        command.add_argument("torrent", type=Path)
        command.add_argument("--timeout", type=float, default=300, help="network session duration in seconds (default: 300)")
        command.add_argument("--allow-unsafe", action="store_true", help="permit flagged formats, never execute them")
        if name == "seed-torrent":
            command.add_argument("directory", type=Path, help="folder to copy into a private, verified temporary seed")
            command.add_argument("--listen", default="127.0.0.1:0", help="127.0.0.1:port (default: automatic port)")
        else:
            command.add_argument("--output", "-o", type=Path, required=True, help="new directory for the files")
            command.add_argument("--peer", action="append", required=True, help="127.0.0.1:port (repeatable)")
        command.set_defaults(function=transfer_torrent)
    for command in torrent_commands:
        command.add_argument("--expect-v1", help="require this exact 40-character lowercase v1 infohash")
        command.add_argument("--expect-v2", help="require this exact 64-character lowercase v2 infohash")
    for name, function in (("verify", verify), ("pull", pull)):
        command = commands.add_parser(name, help="verify local files" if name == "verify" else "download a manifest, signed release or public Hub model")
        command.add_argument("manifest", type=Path if name == "verify" else str,
                             help="local manifest" if name == "verify" else "local manifest, signed release, owner/model or Hugging Face URL")
        command.add_argument("--manifest-sha256", help="optional out-of-band digest of the manifest bytes")
        command.add_argument("--file", action="append", default=[], help="select an exact path; repeat for several files")
        command.set_defaults(function=function)
        if name == "verify":
            command.add_argument("directory", type=Path)
        else:
            publisher_options(command)
            command.add_argument("--publisher", help="expected publisher Peer ID to verify a local signed release bundle")
            hub_options(command)
            command.add_argument("--list", action="store_true", help="list supported Hub files and digests as JSON without downloading them")
            command.add_argument("--allow-unsafe", action="store_true", help="explicitly include code, pickle and unknown formats; never execute them")
            command.add_argument("--peer", action="append", default=[], help="explicit peer host:port or [IPv6]:port")
            command.add_argument("--no-discovery", action="store_true", help="disable DHT; use only explicit peers and HTTP sources")
            command.add_argument("--timeout", type=float, default=300, help="seconds per file before saving progress and failing")
            command.add_argument("--rate-limit", type=int, default=0, help="download bytes/s; zero means unlimited")
            command.add_argument("--checkpoint-interval", type=float, default=15, help="seconds between flushed resume checkpoints; minimum one")
            command.add_argument("--progress", choices=("auto", "human", "json"), default="auto",
                                 help="stderr progress: auto draws a live piece map on a terminal and writes JSON events otherwise")
    command = commands.add_parser("fit", help="estimate a public GGUF and context from metadata without downloading weights")
    command.add_argument("manifest", metavar="model", help="owner/model or Hugging Face URL")
    hub_options(command, metadata_only=True)
    memory = command.add_mutually_exclusive_group()
    memory.add_argument("--detect", action="store_true", help="read local memory capacity for this estimate (default)")
    memory.add_argument("--memory", metavar="KIND:GiB", help="manual capacity, e.g. gpu:16, cpu:32 or unified:24")
    command.add_argument("--file", action="append", default=[], help="restrict the estimate to one GGUF")
    command.add_argument("--context", type=int, default=DEFAULT_CONTEXT, help="preferred context in tokens (default: 2048)")
    command.add_argument("--cache-type", choices=KV_RATIOS, default="f16", help="KV cache precision (default: f16)")
    command.add_argument("--timeout", type=float, default=30, help="metadata deadline in seconds (default: 30)")
    command.set_defaults(function=fit, list=False, gpu_layers=None)
    command = commands.add_parser("run", help="verify a GGUF and run it with llama.cpp, Ollama or LM Studio")
    command.add_argument("manifest", metavar="model", help="owner/model, Hugging Face URL, local signed bundle or pkc:// release")
    hub_options(command)
    publisher_options(command)
    command.add_argument("--publisher", help="expected publisher Peer ID for a local signed bundle")
    command.add_argument("--manifest-sha256", help="additionally pin the signed release's manifest bytes")
    command.add_argument("--file", action="append", default=[], help="exact path to one GGUF")
    command.add_argument("--timeout", type=float, default=3600, help="transfer deadline in seconds (default: 3600)")
    command.add_argument("--runtime", default="llama.cpp", choices=("llama.cpp", "ollama", "lmstudio"))
    command.add_argument("--fit", metavar="auto|KIND:GiB", help="fit a public GGUF to local or manual memory, e.g. auto or gpu:16")
    command.add_argument("--context", type=int, help="fixed context length (8192 for inventory-v1, otherwise 4096 or up to 2048 with --fit)")
    command.add_argument("--prompt", help="send a single prompt instead of chatting; use - to read stdin")
    command.add_argument("--report", type=Path, help="write hardware and llama-completion measurements to a new local JSON file")
    command.add_argument("--share", action="store_true",
                         help="ask a test question, then open modelswarm.org with the result filled in. You review and publish it there")
    command.add_argument("--yes", "-y", action="store_true", help="download llama.cpp without asking if it is not installed")
    command.add_argument("--sample", choices=("planet-v2", "inventory-v1", "planet-v1"),
                         help="run a bundled test prompt (planet-v1 repeats the older wording)")
    command.add_argument("--gpu-layers", type=int, help="number of layers to offload to the GPU in llama.cpp")
    command.add_argument("--cache-type", choices=KV_RATIOS, help="llama.cpp key and value cache type")
    command.add_argument("--max-tokens", type=int, help="maximum generated tokens in llama.cpp (default: 128 for --prompt)")
    # Running a model alone never opts the user into peer discovery or flagged files.
    command.set_defaults(function=run, list=False, peer=[], no_discovery=True, progress="human",
                         rate_limit=0, checkpoint_interval=15, allow_unsafe=False)
    command = commands.add_parser("serve", help="serve a loopback Hugging Face-compatible read-only model endpoint")
    command.add_argument("--manifest", type=Path, action="append", default=[], help="register a local manifest; repeat for different model names")
    command.add_argument("--release", action="append", default=[], help="register a signed pkc:// publisher release; repeat for different model names")
    publisher_options(command)
    command.add_argument("--cache-dir", type=Path)
    command.add_argument("--host", default="127.0.0.1")
    command.add_argument("--port", type=int, default=8866, help="loopback HTTP port; zero selects a free port")
    command.add_argument("--upstream", default="https://huggingface.co", help="public upstream Hub; HTTPS or a loopback test origin")
    command.add_argument("--no-upstream", action="store_true", help="serve registered manifests only")
    command.add_argument("--allow-unsafe", action="store_true", help="include flagged formats; never execute them")
    command.add_argument("--peer", action="append", default=[])
    command.add_argument("--no-discovery", action="store_true")
    command.add_argument("--timeout", type=float, default=300)
    command.add_argument("--rate-limit", type=int, default=0)
    command.add_argument("--checkpoint-interval", type=float, default=15)
    command.set_defaults(function=serve)
    from .releases import keygen, profile_init, profile_renew, profile_start, publish
    command = commands.add_parser("keygen", help="create a local Ed25519 publisher key; never overwrite")
    command.add_argument("--output", "-o", type=Path, required=True)
    command.add_argument("--rpc-timeout", type=float, default=120)
    command.set_defaults(function=keygen)
    command = commands.add_parser("profile-init", help="create and start your delegated publisher profile on your RPC node")
    command.add_argument("--key", type=Path, required=True)
    publisher_options(command)
    command.set_defaults(function=profile_init)
    command = commands.add_parser("profile-start", help="ask your RPC node to host your existing profile again, e.g. after a crash")
    command.add_argument("publisher", help="publisher Peer ID printed by keygen")
    publisher_options(command)
    command.set_defaults(function=profile_start)
    command = commands.add_parser("profile-renew", help="sign and publish a newer delegation to the same node-held minter")
    command.add_argument("--key", type=Path, required=True)
    command.add_argument("--minter", required=True, help="the node-held minter Peer ID printed by profile-init")
    publisher_options(command)
    command.set_defaults(function=profile_renew)
    command = commands.add_parser("publish", help="publish a signed manifest announcement to your publisher profile")
    command.add_argument("manifest", type=Path)
    command.add_argument("--key", type=Path, required=True)
    command.add_argument("--manifest-url", required=True, help="existing public HTTPS or ipfs:// manifest location")
    command.add_argument("--card", type=Path, help="optional UTF-8 model card, at most 24 KiB")
    publisher_options(command)
    command.set_defaults(function=publish)
    from .portable import add_publisher_commands
    add_publisher_commands(commands)
    return result


def serve(args):
    from .endpoint import serve as run_server
    return run_server(args)


def report_error(error, readable):
    print(f"{'error':<10}{error}" if readable else json.dumps({"ok": False, "error": str(error)}), flush=True)


def main(argv=None):
    args = parser().parse_args(argv)
    # The pull view already shows the outcome on stderr, so a terminal gets no
    # JSON copy. If either stream is redirected, stdout keeps the JSON result.
    readable = human_progress(args) and sys.stdout.isatty() and sys.stderr.isatty() and not getattr(args, "list", False)
    try:
        result = args.function(args)
        if args.command == "run":
            return 0
        result["ok"] = not result.get("errors")
        if args.command == "fit" and sys.stdout.isatty():
            print(fit_text(result), flush=True)
        elif not readable:
            print(json.dumps(result, sort_keys=True), flush=True)
        return 0 if result["ok"] else 1
    except KeyboardInterrupt:
        print("Interrupted.", file=sys.stderr)
        return 130
    except InterruptedDownload as error:
        if args.command == "run":
            print(f"modelswarm: {error}", file=sys.stderr)
        else:
            report_error(error, readable)
        return 130
    except (OSError, ValueError, RuntimeError, TimeoutError, UpstreamError) as error:
        if args.command == "run":
            print(f"modelswarm: {error}", file=sys.stderr)
        else:
            report_error(error, readable)
        return 1
