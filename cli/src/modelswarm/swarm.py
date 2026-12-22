"""Select one file in a pinned hybrid swarm. Verify HTTP pieces alongside peer data."""
from collections import deque
from copy import copy
import math
import os
import threading
import time

import libtorrent as lt

from .engine import InterruptedDownload, MIB, public_source_filter, session_settings
from .manifest import MAX_MANIFEST_BYTES
from .upstream import PublicHub, UpstreamError


def _session(peer):
    settings = session_settings(peer is None, 0)
    session = lt.session({**settings, "upload_rate_limit": 2 * MIB, "max_metadata_size": MAX_MANIFEST_BYTES})
    if peer is None:
        session.set_ip_filter(public_source_filter())
    return session


def fetch_metadata(pin, staging, cancel, deadline, *, peer=None):
    """Ask a pinned hybrid swarm for its info dictionary only. No payload files."""
    if cancel.is_set():
        raise InterruptedDownload("Transfer cancelled")
    if time.monotonic() >= deadline:
        raise TimeoutError("Swarm metadata unavailable")
    params = lt.add_torrent_params()
    params.info_hashes = lt.info_hash_t(lt.sha1_hash(bytes.fromhex(pin["v1"])),
                                        lt.sha256_hash(bytes.fromhex(pin["v2"])))
    params.save_path = str(staging)
    # stop_when_ready pauses before a magnet gets metadata. Keep every file
    # deselected and upload mode locked on without automatic management.
    params.flags &= ~(lt.torrent_flags.auto_managed | lt.torrent_flags.paused)
    params.flags |= (lt.torrent_flags.default_dont_download | lt.torrent_flags.upload_mode
                     | lt.torrent_flags.disable_lsd | lt.torrent_flags.disable_pex
                     | lt.torrent_flags.override_trackers | lt.torrent_flags.override_web_seeds)
    session = _session(peer)
    handle = session.add_torrent(params)
    try:
        if peer:
            handle.connect_peer(peer)
        while not cancel.is_set():
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                raise TimeoutError("Swarm metadata unavailable")
            status = handle.status()
            if status.errc.value():
                raise RuntimeError("Swarm metadata transfer failed")
            if status.has_metadata:
                # Preserve the exact bencoded bytes for the caller's check of
                # both pinned identities and the complete hybrid file layout.
                return b"d4:info" + handle.torrent_file().info_section() + b"e"
            cancel.wait(min(0.1, remaining))
        raise InterruptedDownload("Transfer cancelled")
    finally:
        session.pause()
        session.remove_torrent(handle)


def upload_params(raw, files, staging, archive):
    info = lt.torrent_info(raw)
    if str(info.info_hashes().v2) != archive or info.priv():
        raise ValueError("Unexpected swarm")
    storage = info.layout()
    params = lt.add_torrent_params()
    params.ti = info
    params.save_path = str(staging)
    params.flags &= ~(lt.torrent_flags.auto_managed | lt.torrent_flags.paused)
    params.flags |= (lt.torrent_flags.upload_mode | lt.torrent_flags.disable_lsd | lt.torrent_flags.disable_pex
                     | lt.torrent_flags.override_trackers | lt.torrent_flags.override_web_seeds)
    # No archive-supplied paths reach disk. Leave everything else at zero
    # priority and keep upload_mode on even if an archive is only partly held.
    aliases = {i: f"{archive}.{i}.unused" for i in range(info.num_files())}
    priorities = [0] * info.num_files()
    for entry in files:
        index, = (i for i in range(info.num_files()) if str(storage.root(i)) == entry["piecesRoot"]
                  and storage.file_size(i) == entry["bytes"] and storage.file_name(i) == entry["path"])
        if storage.file_offset(index) % info.piece_length():
            raise ValueError("Weight must start on a piece boundary")
        aliases[index] = entry["sha256"]
        priorities[index] = 4
    params.renamed_files = aliases
    params.file_priorities = priorities
    return params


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


class Stalled(TimeoutError):
    def __init__(self, prefix):
        super().__init__("No new pieces from this swarm")
        self.prefix = prefix


def receive(entry, path, archive, raw, cancel, emit, *, peer=None, stall=30, client=None,
            stop_with_parent=False, deadline=None):
    """Join a pinned hybrid. A direct loopback peer replaces discovery in tests."""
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
    session = _session(peer)
    stop = threading.Event()
    handle = session.add_torrent(params)
    http = None
    last = time.monotonic()
    previous = -1
    try:
        def feed():
            try:
                # A completed or stalled swarm must interrupt any outstanding
                # HTTPS read without cancelling the next source or file.
                transport = copy(client) if client else PublicHub(path.parent)
                transport.cancel = stop
                _receive_http(handle, info, first, total, entry["sources"][0]["url"], entry["size"],
                              transport, stop, deadline or time.monotonic() + 43200)
            except (OSError, RuntimeError, UpstreamError, ValueError):
                pass  # Peers can finish an interrupted HTTPS transfer.

        ready = False
        while True:
            if cancel.is_set() or (stop_with_parent and os.getppid() == 1):
                raise InterruptedDownload("Transfer cancelled")
            if deadline is not None and time.monotonic() >= deadline:
                raise TimeoutError("Swarm transfer exceeded its time limit")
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
                    missing = next((n for n in range(total) if not handle.have_piece(first + n)), total)
                    raise Stalled(min(entry["size"], missing * info.piece_length()))
            else:
                last = time.monotonic()
            cancel.wait(0.1)
    finally:
        stop.set()
        if http:
            http.join(timeout=2)
        session.pause()
        session.remove_torrent(handle)
