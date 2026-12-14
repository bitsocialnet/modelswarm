"""Loopback-only exchange of complete, unsigned hybrid torrents."""

from contextlib import nullcontext
import ctypes
from itertools import pairwise
import math
import os
from pathlib import Path
import re
import signal
import sys
import tempfile
import threading
import time

import libtorrent as lt

from . import packing
from .cache import _open_regular
from .engine import InterruptedDownload, session_settings
from .formats import detect_format, is_flagged, is_flagged_path
from .manifest import MAX_FILES, MAX_MANIFEST_BYTES, validate_relative_path


def address(value, *, listen=False):
    match = re.fullmatch(r"127\.0\.0\.1:([0-9]{1,5})", value)
    if not match or not (0 if listen else 1) <= int(match[1]) <= 65535:
        raise ValueError("hybrid transfers require 127.0.0.1:port")
    return "127.0.0.1", int(match[1])


def layout(info, layers):
    if (not isinstance(info, dict) or set(info) != {b"name", b"meta version", b"piece length", b"files", b"file tree", b"pieces"}
            or info[b"meta version"] != 2 or (layers is not None and not isinstance(layers, dict))):
        raise ValueError("expected hybrid torrent metadata")
    name = validate_relative_path(info[b"name"].decode())
    length = info[b"piece length"]
    if "/" in name or type(length) is not int or not packing.BLOCK <= length <= 1 << 28 or length & (length - 1):
        raise ValueError("invalid torrent root or piece length")
    entries = info[b"files"]
    if not isinstance(entries, list) or len(entries) > 2 * MAX_FILES:
        raise ValueError("invalid torrent file list")
    files = []
    for entry in entries:
        if entry.get(b"attr") == b"p":
            continue
        if not isinstance(entry[b"path"], list) or any(b"/" in part for part in entry[b"path"]):
            raise ValueError("invalid torrent path")
        files.append((b"/".join(entry[b"path"]).decode(), entry[b"length"]))
    packing.validate_files(files)
    for padding in ("indexed", "bare"):
        expected = packing.file_list(files, length, padding)
        if entries == expected:
            break
        # Only the pad at the end of the byte stream may be omitted. Empty
        # files can follow it, but an aligned nonempty file cannot.
        tail = next(i for i in reversed(range(len(expected))) if expected[i][b"length"])
        if expected[tail].get(b"attr") == b"p" and entries == expected[:tail] + expected[tail + 1:]:
            break
    else:
        raise ValueError("unexpected file attributes or padding")

    tree, expected_layers, count = {}, {}, 0
    for path, size in files:
        branch, declared = tree, info[b"file tree"]
        for part in packing.path_parts(path):
            branch = branch.setdefault(part, {})
            declared = declared[part]
        leaf = {b"length": size}
        if size:
            root = declared[b""][b"pieces root"]
            if not isinstance(root, bytes) or len(root) != 32:
                raise ValueError("invalid pieces root")
            leaf[b"pieces root"] = root
            pieces = (size + length - 1) // length
            count += pieces
            if pieces > 1:
                expected_layers[root] = pieces * 32
        branch[b""] = leaf
    if tree != info[b"file tree"] or not isinstance(info[b"pieces"], bytes) or len(info[b"pieces"]) != 20 * count:
        raise ValueError("inconsistent v1/v2 file trees or piece count")
    if layers is not None and (set(layers) != set(expected_layers) or any(
            not isinstance(layers[k], bytes) or len(layers[k]) != n for k, n in expected_layers.items())):
        raise ValueError("missing or unexpected piece layers")
    return files


def read_torrent(path):
    with _open_regular(path.parent.resolve(strict=True) / path.name) as stream:
        raw = stream.read(MAX_MANIFEST_BYTES + 1)
    if len(raw) > MAX_MANIFEST_BYTES:
        raise ValueError("torrent metadata exceeds 16 MiB")
    try:
        envelope = lt.bdecode(raw)
        if not isinstance(envelope, dict) or lt.bencode(envelope) != raw:
            raise ValueError("torrent must use canonical bencoding")
        info = envelope[b"info"]
        files = layout(info, envelope.get(b"piece layers"))
        # Strip every transport hint (trackers, web seeds, nodes) before passing metadata to the engine.
        clean = lt.bencode({key: envelope[key] for key in (b"info", b"piece layers") if key in envelope})
        torrent = lt.torrent_info(clean)
        storage = torrent.layout()
        real = [i for i in range(storage.num_files()) if not storage.file_flags(i) & lt.file_storage.flag_pad_file]
        root = info[b"name"].decode()
        if len(real) != len(files):
            raise ValueError("native torrent file count differs")
        for i, (name, size) in zip(real, files):
            if (Path(storage.file_path(i)).as_posix() != f"{root}/{name}" or storage.file_size(i) != size
                    or int(storage.file_flags(i))):
                raise ValueError("native torrent file layout differs")
        return torrent, info, files
    except (KeyError, TypeError, AttributeError, IndexError, RuntimeError, OverflowError, RecursionError) as error:
        raise ValueError(f"malformed hybrid torrent: {error}") from error


def verify(directory, info, files, allow_unsafe, cancel, snapshot=None):
    paths = packing.sources(directory, requested=[name for name, _ in files])
    pieces, layers = bytearray(), {}
    padded = {tuple(entry[b"path"]) for entry, following in pairwise(info[b"files"]) if following.get(b"attr") == b"p"}
    for name, size in files:
        if cancel.is_set():
            raise InterruptedDownload("hybrid verification interrupted")
        if paths[name].stat().st_size != size:
            raise ValueError(f"file size mismatch: {name}")
        checked = paths[name]
        if snapshot is not None:
            checked = snapshot / name
            checked.parent.mkdir(parents=True, exist_ok=True)
        parts = tuple(packing.path_parts(name))
        with (checked.open("xb") if snapshot is not None else nullcontext()) as copy:
            root = packing.hash_file(paths[name], size, info[b"piece length"], parts in padded, pieces, layers,
                                     snapshot=copy, cancel=cancel)
        if not allow_unsafe and is_flagged(detect_format(checked)):
            raise ValueError(f"flagged file requires --allow-unsafe: {name}")
        branch = info[b"file tree"]
        for part in parts:
            branch = branch[part]
        if root != branch[b""].get(b"pieces root"):
            raise ValueError(f"v2 pieces root mismatch: {name}")
    if pieces != info[b"pieces"]:
        raise ValueError("v1 piece hashes do not match the files")
    if cancel.is_set():
        raise InterruptedDownload("hybrid verification interrupted")
    return layers


def exchange(torrent, directory, listen, peers, timeout, emit, cancel):
    seed = not peers
    settings = {**session_settings(False, 0), "listen_interfaces": f"127.0.0.1:{listen}",
                "dht_bootstrap_nodes": "", "max_retry_port_bind": 0, "listen_system_port_fallback": False,
                "enable_incoming_tcp": seed, "enable_outgoing_tcp": not seed}
    session = lt.session(settings)
    allowed = lt.ip_filter()
    allowed.add_rule("0.0.0.0", "255.255.255.255", 1)
    allowed.add_rule("::", "ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff", 1)
    allowed.add_rule("127.0.0.1", "127.0.0.1", 0)
    session.set_ip_filter(allowed)
    params = lt.add_torrent_params()
    params.ti, params.save_path = torrent, str(directory)
    flags = lt.torrent_flags
    params.flags &= ~(flags.paused | flags.auto_managed)
    params.flags |= (flags.disable_dht | flags.disable_lsd | flags.disable_pex | flags.apply_ip_filter
                     | flags.override_trackers | flags.override_web_seeds)
    if seed:
        params.flags |= flags.upload_mode
    handle = session.add_torrent(params)
    ready = stopping = False
    deadline = time.monotonic() + timeout
    try:
        while True:
            for alert in session.pop_alerts():
                if isinstance(alert, (lt.file_error_alert, lt.torrent_error_alert, lt.listen_failed_alert)):
                    raise RuntimeError(alert.message())
                if stopping and isinstance(alert, lt.torrent_paused_alert):
                    return result
            status = handle.status()
            if status.errc.value():
                raise RuntimeError(status.errc.message())
            if not ready:
                if seed and status.is_seeding and session.listen_port():
                    port = session.listen_port()
                    if listen and port != listen:
                        raise RuntimeError("unable to bind requested loopback port")
                    emit("seeding", peer=f"127.0.0.1:{port}")
                    ready = True
                elif not seed and status.state not in (lt.torrent_status.checking_files, lt.torrent_status.checking_resume_data):
                    for peer in peers:
                        handle.connect_peer(peer)
                    ready = True
            expired = time.monotonic() >= deadline
            if stopping and expired:
                raise TimeoutError("timeout flushing torrent files")
            if not stopping and ((not seed and status.is_seeding) or expired or cancel.is_set()):
                if not (seed and ready) and cancel.is_set():
                    raise InterruptedDownload("hybrid transfer interrupted")
                if expired and (not status.is_seeding or not ready):
                    raise TimeoutError("hybrid transfer timed out")
                result = {"downloaded": status.total_payload_download, "uploaded": status.total_payload_upload}
                handle.pause()
                deadline = time.monotonic() + 15
                stopping = True
            time.sleep(0.03)
    finally:
        session.pause()
        session.remove_torrent(handle)


def publish_directory(directory, output, cancel):
    """Atomically publish a complete directory without replacing a competing entry."""
    if sys.platform == "win32":
        # On Windows os.rename always fails if the destination exists.
        rename, args = os.rename, (directory, output)
    else:
        # POSIX rename can replace an empty directory. Fail closed if the
        # platform or filesystem lacks a no-replace operation.
        libc = ctypes.CDLL(None, use_errno=True)
        source, target = os.fsencode(directory), os.fsencode(output)
        if b"\0" in source or b"\0" in target:
            raise ValueError("embedded null in directory path")
        if sys.platform == "darwin" and hasattr(libc, "renamex_np"):
            rename = libc.renamex_np
            rename.argtypes = (ctypes.c_char_p, ctypes.c_char_p, ctypes.c_uint)
            args = (source, target, 0x4)  # RENAME_EXCL
        elif sys.platform == "linux" and hasattr(libc, "renameat2"):
            rename = libc.renameat2
            rename.argtypes = (ctypes.c_int, ctypes.c_char_p, ctypes.c_int, ctypes.c_char_p, ctypes.c_uint)
            args = (-100, source, -100, target, 1)  # AT_FDCWD, RENAME_NOREPLACE
        else:
            raise OSError("atomic no-replace directory rename is unavailable")

    if os.path.lexists(output):
        raise ValueError("output appeared during transfer")
    if cancel.is_set():
        raise InterruptedDownload("hybrid transfer interrupted before publication")
    if rename(*args):
        error = ctypes.get_errno()
        raise OSError(error, os.strerror(error), output)


def transfer(args, emit):
    if not math.isfinite(args.timeout) or args.timeout <= 0:
        raise ValueError("timeout must be finite and positive")
    seed = args.command == "seed-torrent"
    listen = address(args.listen, listen=True)[1] if seed else 0
    peers = [] if seed else [address(value) for value in args.peer]
    torrent, info, files = read_torrent(args.torrent)
    result = {"command": args.command, **packing.identity(info, args.expect_v1, args.expect_v2)}
    if not args.allow_unsafe and any(is_flagged_path(name) for name, _ in files):
        raise ValueError("flagged files require --allow-unsafe")
    cancel = threading.Event()
    handlers = {sig: signal.signal(sig, lambda *_: cancel.set()) for sig in (signal.SIGINT, signal.SIGTERM)}
    try:
        if seed:
            directory = packing.source_root(args.directory)
            # Never give libtorrent a mutable source, symlink or hard link to the original.
            with tempfile.TemporaryDirectory(prefix=".modelswarm-") as working:
                snapshot = Path(working) / result["name"]
                layers = verify(directory, info, files, args.allow_unsafe, cancel, snapshot)
                # Existing swarms can omit outer layers. Supply the independently computed ones.
                torrent = lt.torrent_info(lt.bencode({b"info": info, b"piece layers": layers}))
                result.update(exchange(torrent, Path(working), listen, peers, args.timeout, emit, cancel))
        else:
            output = args.output.parent.resolve(strict=True) / args.output.name
            if os.path.lexists(output):
                raise ValueError("choose a new directory for downloaded files")
            with tempfile.TemporaryDirectory(dir=output.parent, prefix=".modelswarm-") as working:
                result.update(exchange(torrent, Path(working), listen, peers, args.timeout, emit, cancel))
                directory = Path(working) / result["name"]
                for name, size in files:
                    if size == 0:
                        (directory / name).parent.mkdir(parents=True, exist_ok=True)
                        (directory / name).touch(exist_ok=True)
                verify(directory, info, files, args.allow_unsafe, cancel)
                publish_directory(directory, output, cancel)
            result["directory"] = str(output)
    finally:
        for sig, handler in handlers.items():
            signal.signal(sig, handler)
    return result
