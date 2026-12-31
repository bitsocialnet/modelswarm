"""Receive one verified file without exposing arbitrary URLs, paths or runtime flags."""
import json
import os
from pathlib import Path
import re
import shutil
import tempfile
import time

from cache_seeding import scan
from modelswarm.cache import _open_regular, ensure_directory, release_lock
from modelswarm.engine import InterruptedDownload, MIB, check_file
from modelswarm import fit, peer_delivery
from modelswarm.ranges import Ranges
from modelswarm.swarm import receive
from modelswarm.formats import standalone_path
from modelswarm.upstream import PublicHub, UpstreamError, UpstreamFile, UpstreamModel, validate_repo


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


def allocated(path):
    """The disk space a file takes. A paused torrent has its full length and holds only the pieces that arrived."""
    info = path.stat()
    if hasattr(info, "st_blocks"):
        return info.st_blocks * 512
    # Windows leaves the space out of stat() and has a call for it.
    import ctypes
    from ctypes import wintypes
    size_on_disk = ctypes.WinDLL("kernel32", use_last_error=True).GetCompressedFileSizeW
    size_on_disk.argtypes = [wintypes.LPCWSTR, ctypes.POINTER(wintypes.DWORD)]
    size_on_disk.restype = wintypes.DWORD
    high = wintypes.DWORD()
    ctypes.set_last_error(0)
    low = size_on_disk(str(path), ctypes.byref(high))
    if low == 0xFFFFFFFF and ctypes.get_last_error():
        raise ctypes.WinError(ctypes.get_last_error())
    return (high.value << 32) + low


def room_for(folder, size, partial):
    held = allocated(partial) if partial.exists() else 0
    if shutil.disk_usage(folder).free < max(0, size - held) + 256 * MIB:
        raise SystemExit(28)


def reuse(entry, path, home):
    digest = entry["sha256"]
    record = {digest: {"sha256": digest, "bytes": entry["size"], "path": entry["path"], "license": ""}}
    with tempfile.TemporaryDirectory(dir=path.parent) as temp:
        matched = scan(home, record, Path(temp))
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
    # Windows cannot move an open file. Close it first and keep the lock.
    with release_lock(ensure_directory(partial.parent), hub.blob_path(file).name):
        with _open_regular(partial, single_link=True, writable=restart) as stream:
            size = os.fstat(stream.fileno()).st_size
            if size < file.size:
                return size
            if size == file.size:
                ranges = Ranges(partial, stream, file.size)
                if recover and ranges.known_gaps():
                    return ranges.received()
                if not recover:
                    return ranges.received() if ranges.restore() else size
                try:
                    check_file(entry, partial, check_root=bool(entry.get("pieces_root")))
                except ValueError:
                    return ranges.received() if ranges.restore() else 0
            else:
                # Only reset an oversized prefix after checking the public metadata.
                # A file of the expected length can contain useful sparse pieces.
                if restart:
                    stream.truncate(0)
                return 0
        os.replace(partial, path)
        ranges.marker.unlink(missing_ok=True)
        return size


def staged_hub(target, entry, folder, path, *, client=None, recover=False):
    """Resume inspection and crash recovery use only the original local digest and size."""
    hub = client or PublicHub(folder)
    file = hub_spec(target, entry)
    blob = hub.blob_path(file)
    if recover and os.path.lexists(blob):
        partial = hub.partial_path(file)
        with release_lock(ensure_directory(partial.parent), blob.name):
            with _open_regular(blob) as stream:
                # PublicHub links the verified prefix to the blob before unlinking
                # the prefix. A crash can leave exactly these two names for it.
                info = os.fstat(stream.fileno())
                if info.st_nlink != 1 and not (
                        info.st_nlink == 2 and os.path.lexists(partial) and os.path.samestat(info, partial.lstat())):
                    raise ValueError("Expected a private download")
                check_file(entry, blob, check_root=bool(entry.get("pieces_root")))
                if not os.path.samestat(info, blob.lstat()) or os.fstat(stream.fileno()).st_nlink != info.st_nlink:
                    raise ValueError("Downloaded blob changed during verification")
                if info.st_nlink == 2 and not os.path.samestat(info, partial.lstat()):
                    raise ValueError("Download prefix changed during verification")
            if info.st_nlink == 2:
                partial.unlink()
            os.replace(blob, path)
        hub.discard_partial(file)
        return file.size
    return _hub_prefix(hub, file, entry, path, recover=recover)


def validate_swarm(target, entry, expected):
    pins = fit.catalogue_files(target["repo"], target["revision"])
    pin = peer_delivery.pin_for(pins, hub_spec(target, entry))
    if not pin or pin["piecesRoot"] != expected:
        raise ValueError("No matching swarm for the selected file and revision")


def fetch_hub(target, entry, folder, path, cancel, emit, *, client=None, archives=None):
    # Never accept location metadata or bearer credentials from the renderer.
    hub = client or PublicHub(folder, timeout=3600, cancel=cancel)
    repo, commit, name = target["repo"], target["revision"], target["path"]
    selected = hub_spec(target, entry)

    def check_access(deadline=None):
        reader = hub
        if client is None and deadline is not None:
            reader = PublicHub(folder, timeout=min(12, hub._remaining(deadline)), cancel=cancel)
        meta = reader.metadata(repo, commit)
        if meta.commit != commit or meta.files.get(name) != selected:
            raise UpstreamError(502, "Hub file differs from requested digest", "UpstreamVerificationError")

    if archives is None:
        check_access()
    if not os.path.lexists(hub.blob_path(selected)):
        if _hub_prefix(hub, selected, entry, path, recover=True, restart=archives is None) == selected.size:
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

    if archives is None:
        blob, _ = hub.obtain(repo, commit, name, resume=True, progress=progress)
    else:
        model = UpstreamModel(repo, commit, {name: selected}, bundled=True)

        def source(_, *, source):
            emit("source", source=source)

        receive_file = peer_delivery.receiver(hub, model, selected, check_access, source, progress,
                                              archives=archives, stop_with_parent=True)
        blob, _ = hub.obtain_pinned(selected, progress=progress, reuse=(), receive=receive_file)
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


def receive_archive(entry, folder, archive, raw, cancel, emit, *, peer=None, stall=30, client=None):
    path = folder / "payload" / entry["path"]
    receive(entry, path, archive, raw, cancel, emit, peer=peer, stall=stall, client=client,
            stop_with_parent=True)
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
