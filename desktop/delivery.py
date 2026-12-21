"""Receive one verified file without exposing arbitrary URLs, paths or runtime flags."""
from collections import deque
import json
import math
import os
from pathlib import Path
import re
import shutil
import tempfile
import threading
import time

import libtorrent as lt
from cache_seeding import scan, upload_params
from modelswarm.cache import _open_regular, ensure_directory, release_lock
from modelswarm.engine import InterruptedDownload, MIB, check_file, public_source_filter, session_settings
from modelswarm.formats import standalone_path
from modelswarm.upstream import PublicHub, UpstreamError, UpstreamFile, validate_repo


def target_entry(target, digest):
    if not isinstance(target, dict) or set(target) != {"repo", "revision", "bytes", "path"}:
        raise ValueError("Expected a pinned Hub file")
    name = target["path"]
    validate_repo(target["repo"])
    if (not re.fullmatch("[a-f0-9]{64}", digest) or not re.fullmatch("[a-f0-9]{40}", target["revision"])
            or type(target["bytes"]) is not int or not 0 < target["bytes"] <= 2**40
            or len(name) > 512 or not standalone_path(name)
            or not all(re.fullmatch(r"[a-zA-Z0-9_][a-zA-Z0-9_.-]*", part) for part in name.split("/"))):
        raise ValueError("Unsupported Hub file")
    # Neither the renderer nor an upstream filename gets to choose a local path.
    return {"sha256": digest, "format": "gguf", "path": "weights.gguf", "size": target["bytes"]}


def room_for(folder, size, partial):
    allocated = partial.stat().st_blocks * 512 if partial.exists() else 0
    if shutil.disk_usage(folder).free < max(0, size - allocated) + 256 * MIB:
        raise SystemExit(28)


def reuse(entry, path, home):
    digest = entry["sha256"]
    record = {digest: {"sha256": digest, "bytes": entry["size"], "path": entry["path"], "license": ""}}
    with tempfile.TemporaryDirectory(dir=path.parent) as temp:
        matched = scan(home, record, Path(temp), include_cli=True)
        if not matched:
            return None
        copy = Path(temp) / digest
        check_file(entry, copy, check_root=False)
        os.replace(copy, path)
        return matched[0]["source"]


def hub_spec(target, entry):
    # A Hub prefix is keyed by digest, including when a catalogue filename differs.
    return UpstreamFile((target or entry)["path"], entry["size"], entry["sha256"], "sha256")


def discard_hub_prefix(target, entry, folder):
    PublicHub(folder).discard_partial(hub_spec(target, entry))


def _hub_prefix(hub, file, entry, path, *, recover, restart=False):
    partial = hub.partial_path(file)
    if not os.path.lexists(partial):
        return 0
    # PublicHub can be interrupted after its last write, before publishing a blob.
    # Use the downloader's lock so recovery never consumes a live writer's prefix.
    with release_lock(ensure_directory(partial.parent), hub.blob_path(file).name):
        with _open_regular(partial, single_link=True, writable=restart) as stream:
            size = os.fstat(stream.fileno()).st_size
            if size < file.size or (not recover and size == file.size):
                return size
            if size == file.size:
                try:
                    check_file(entry, partial, check_root=bool(entry.get("pieces_root")))
                except ValueError:
                    pass
                else:
                    os.replace(partial, path)
                    return size
            # An offline selection can have stale metadata. Only a user-requested
            # pull with independently verified Hub metadata can restart from zero.
            if restart:
                stream.truncate(0)
            return 0


def staged_hub(target, entry, folder, path, *, client=None, recover=False):
    """Resume inspection and crash recovery use only the original local digest and size."""
    hub = client or PublicHub(folder)
    file = hub_spec(target, entry)
    blob = hub.blob_path(file)
    if recover and os.path.lexists(blob):
        partial = hub.partial_path(file)
        with release_lock(ensure_directory(partial.parent), blob.name), _open_regular(blob) as stream:
            # PublicHub links the verified prefix to the blob before unlinking
            # the prefix. A crash can leave exactly these two names for it.
            info = os.fstat(stream.fileno())
            if info.st_nlink != 1 and not (
                    info.st_nlink == 2 and os.path.lexists(partial) and os.path.samestat(info, partial.lstat())):
                raise ValueError("Expected a private download")
            check_file(entry, blob, check_root=bool(entry.get("pieces_root")))
            if not os.path.samestat(info, blob.lstat()) or os.fstat(stream.fileno()).st_nlink != info.st_nlink:
                raise ValueError("Downloaded blob changed during verification")
            if info.st_nlink == 2:
                if not os.path.samestat(info, partial.lstat()):
                    raise ValueError("Download prefix changed during verification")
                partial.unlink()
            os.replace(blob, path)
        hub.discard_partial(file)
        return file.size
    return _hub_prefix(hub, file, entry, path, recover=recover)


def fetch_hub(target, entry, folder, path, cancel, emit, *, client=None):
    # Never accept location metadata or bearer credentials from the renderer.
    hub = client or PublicHub(folder, timeout=3600, cancel=cancel)
    repo, commit, name = target["repo"], target["revision"], target["path"]
    meta = hub.metadata(repo, commit)
    selected = meta.files.get(name)
    if (meta.commit != commit or not selected or selected.algorithm != "sha256"
            or selected.digest != entry["sha256"] or selected.size != entry["size"]):
        raise UpstreamError(502, "Hub file differs from requested digest", "UpstreamVerificationError")
    if not os.path.lexists(hub.blob_path(selected)):
        if _hub_prefix(hub, selected, entry, path, recover=True, restart=True) == selected.size:
            return path
        room_for(folder, selected.size, hub.partial_path(selected))
    last = 0

    def progress(done, total):
        nonlocal last
        if os.getppid() == 1:
            cancel.set()
        if time.monotonic() - last > 0.2 or done == total:
            emit("progress", completed=done, total=total, unit="bytes")
            last = time.monotonic()

    blob, _ = hub.obtain(repo, commit, name, resume=True, progress=progress)
    check_file(entry, blob, check_root=False)
    if blob.is_symlink() or blob.stat().st_nlink != 1:
        raise ValueError("Expected a private download")
    os.replace(blob, path)
    return path


def swarm_archives(native, entry):
    digest = entry["sha256"]
    secondary = json.loads((native / "swarm-sources.json").read_text())["additional"].get(digest, [])
    primary = [repo["infohashV2"] for repo in json.loads((native / "openface.json").read_text())["entries"]
               if any(file["sha256"] == digest for file in repo["files"])]
    for archive in dict.fromkeys(primary + secondary):
        if not re.fullmatch(r"[a-f0-9]{64}", archive):
            raise ValueError("Unexpected swarm identity")
        torrent = native / "weights" / (archive + ".torrent")
        if torrent.exists():
            yield archive, torrent.read_bytes()


def _receive_http(handle, info, first, count, url, size, hub, stop, deadline):
    """Feed missing pieces to the same verifier as peers. No unbounded disk queue."""
    width = info.piece_length()
    # Keep at most four outstanding HTTPS pieces and at most 128 MiB of
    # unverified payload even on archives with 64 MiB pieces.
    queue_limit = min(4, 128 * MIB // width)
    index = 0
    pending = deque()
    while index < count and not stop.is_set():
        while index < count and handle.have_piece(first + index):
            index += 1
        if index == count:
            return
        # Only ask for a contiguous gap. Keep a single open connection on a
        # fresh file, but never stream through a verified interior after resume.
        limit = index + 1
        while limit < count and not handle.have_piece(first + limit):
            limit += 1
        offset = width * index
        last = min(width * limit, size) - 1
        with hub._response(url, deadline, offset=offset, last=last if limit < count else None) as response:
            if offset or limit < count:
                if response.status != 206 or response.getheader("Content-Range") != f"bytes {offset}-{last}/{size}":
                    return
            if hub._content_length(response) not in (None, last + 1 - offset):
                return
            while index < limit:
                while pending and handle.have_piece(pending[0]):
                    pending.popleft()
                if len(pending) >= queue_limit:
                    start = time.monotonic()
                    while not handle.have_piece(pending[0]):
                        if stop.wait(0.025) or time.monotonic() - start > 5:
                            return
                    pending.popleft()
                piece = first + index
                if stop.is_set() or handle.status().is_finished:
                    return
                if handle.have_piece(piece):
                    break  # Peers made progress. Recompute the next missing span.
                amount = min(width, size - index * width)
                chunk = response.read(amount)
                if len(chunk) != amount or stop.is_set():
                    return
                if not handle.have_piece(piece):
                    # BEP 52 aligns hybrid files on whole pieces with virtual padding.
                    handle.add_piece(piece, chunk.ljust(info.piece_size(piece), b'\0'), 0)
                    pending.append(piece)
                index += 1


def receive_archive(entry, folder, archive, raw, cancel, emit, *, peer=None, stall=30, client=None):
    """Join a pinned hybrid. A direct loopback peer replaces discovery in tests."""
    path = folder / "payload" / entry["path"]
    spec = {"path": entry["path"], "sha256": entry["sha256"], "bytes": entry["size"],
            "piecesRoot": entry["pieces_root"]}
    params = upload_params(raw, [spec], path.parent, archive)
    info = params.ti
    index, = [i for i, priority in enumerate(params.file_priorities) if priority]
    aliases = dict(params.renamed_files)
    aliases[index] = path.name
    params.renamed_files = aliases
    for name in aliases.values():
        candidate = path.parent / name
        if candidate.is_symlink() or (candidate.exists() and (not candidate.is_file() or candidate.stat().st_nlink != 1)):
            raise ValueError("Unsafe staging file")
    params.flags &= ~lt.torrent_flags.upload_mode
    first = info.layout().file_offset(index) // info.piece_length()
    total = math.ceil(entry["size"] / info.piece_length())
    if info.piece_length() > 64 * MIB or not total:
        raise ValueError("Unexpected piece length")
    settings = session_settings(peer is None, 0)
    session = lt.session({**settings, "upload_rate_limit": 2 * MIB})
    if peer is None:
        session.set_ip_filter(public_source_filter())
    stop = threading.Event()
    handle = session.add_torrent(params)
    http = None
    last = time.monotonic()
    previous = -1
    try:
        def feed():
            try:
                _receive_http(handle, info, first, total, entry["sources"][0]["url"], entry["size"],
                              client or PublicHub(folder, cancel=stop), stop, time.monotonic() + 43200)
            except (OSError, RuntimeError, UpstreamError, ValueError):
                pass  # Peers can finish an interrupted HTTPS transfer.

        ready = False
        while True:
            if cancel.is_set() or os.getppid() == 1:
                raise InterruptedDownload("Transfer cancelled")
            status = handle.status()
            if status.errc.value():
                raise RuntimeError("Archive transfer failed")
            if status.state not in (lt.torrent_status.checking_files, lt.torrent_status.checking_resume_data):
                if not ready:
                    ready = True
                    if peer:
                        handle.connect_peer(peer)
                    if entry["sources"]:
                        http = threading.Thread(target=feed, daemon=True)
                        http.start()
                complete = handle.file_progress(1)[index]
                if complete != previous:
                    emit("progress", completed=complete, total=entry["size"], unit="bytes")
                    previous, last = complete, time.monotonic()
                if status.is_finished and complete == entry["size"]:
                    break
                if time.monotonic() - last > stall:
                    raise TimeoutError("No new pieces from this swarm")
            else:
                last = time.monotonic()
            cancel.wait(0.1)
    finally:
        stop.set()
        if http:
            http.join(timeout=2)
        session.pause()
        session.remove_torrent(handle)
    check_file(entry, path)
    return path


def download_curated(native, entry, folder, cancel, emit, fallback):
    """Rotate on a stalled source; each swarm rechecks the same private payload."""
    room_for(folder, entry["size"], folder / "payload" / entry["path"])
    for archive, raw in swarm_archives(native, entry):
        if cancel.is_set():
            raise InterruptedDownload("Transfer cancelled")
        emit("source", source="BitTorrent + HTTPS")
        try:
            return receive_archive(entry, folder, archive, raw, cancel, emit)
        except InterruptedDownload:
            raise
        except (TimeoutError, RuntimeError, ValueError, OSError):
            continue
    emit("source", source="HTTPS fallback")
    return fallback()
