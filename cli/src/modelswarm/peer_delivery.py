"""Optional access to existing pinned hybrid archives for public, single-file Hub pulls."""
import os
import re
from pathlib import Path
from tempfile import TemporaryDirectory
import time

import libtorrent as lt

from . import fit, hybrid, packing, swarm
from .cache import _open_regular, ensure_directory
from .manifest import MAX_MANIFEST_BYTES
from .upstream import OriginUnavailable, UpstreamError


def checked_metadata(raw, pin):
    if len(raw) > MAX_MANIFEST_BYTES:
        raise ValueError("Oversized swarm metadata")
    try:
        envelope = lt.bdecode(raw)
        info = envelope[b"info"]
        if lt.bencode(envelope) != raw:
            raise ValueError("Expected canonical hybrid metadata")
        packing.identity(info, pin["v1"], pin["v2"])
        hybrid.layout(info, envelope.get(b"piece layers"))
        # Only file verification metadata reaches libtorrent. Never import
        # addresses, web seeds, trackers or credentials from the envelope.
        return lt.bencode({k: envelope[k] for k in (b"info", b"piece layers") if k in envelope})
    except (KeyError, TypeError, IndexError, RuntimeError, OverflowError, AttributeError, RecursionError) as error:
        raise ValueError("Invalid swarm metadata") from error


def archive_url(pin):
    if (not re.fullmatch("[a-f0-9]{40}", pin["v1"]) or not re.fullmatch("[a-f0-9]{64}", pin["v2"])
            or pin["source"] not in ("openface", "pirateface")):
        raise ValueError("Expected pinned hybrid identities")
    if pin["source"] == "openface":
        return f"https://openface.co/api/v1/torrents/{pin['v2']}.torrent"
    return f"https://pirateface.co/api/torrents/{pin['v1']}.torrent"


def _archive(hub, pin, deadline):
    url = archive_url(pin)
    cache = ensure_directory(hub.cache / "torrents")
    path = cache / (pin["v2"] + ".torrent")
    try:
        with _open_regular(path, single_link=True) as source:
            return checked_metadata(source.read(MAX_MANIFEST_BYTES + 1), pin)
    except FileNotFoundError:
        pass
    with hub._response(url, min(deadline, time.monotonic() + 10)) as response:
        if (hub._content_length(response) or 0) > MAX_MANIFEST_BYTES:
            raise ValueError("Oversized swarm metadata")
        clean = checked_metadata(response.read(MAX_MANIFEST_BYTES + 1), pin)
    with TemporaryDirectory(dir=cache) as directory:
        temp = Path(directory) / "verified.torrent"
        temp.write_bytes(clean)
        os.replace(temp, path)
    return clean


def receiver(hub, model, file, check_access, emit, progress):
    """Return a transfer callback. Only a cache miss may start a network session."""
    pin = fit.catalogue_files(model.repo, model.commit).get((file.path, file.digest))
    if not pin or not pin.get("swarms") or pin["bytes"] != file.size or file.algorithm != "sha256":
        raise ValueError("No pinned swarm for this exact file and revision. Omit --swarm for HTTPS.")

    def receive(path, deadline):
        url = hub.file_url(model.repo, model.commit, file.path)
        try:
            check_access(deadline)
        except OriginUnavailable:
            # Only an outage or missing endpoint permits peer-only recovery.
            # A private repo can also surface as RepoNotFound in the Hub API.
            url = None
        entry = {"path": file.path, "size": file.size, "sha256": file.digest, "pieces_root": pin["piecesRoot"],
                 "sources": [{"url": url}] if url else []}

        def event(_, *, completed, total, **ignored):
            if completed < total:
                progress(completed, total)

        prefix = None
        for index, archive in enumerate(pin["swarms"]):
            hub._remaining(deadline)
            try:
                raw = _archive(hub, archive, deadline)
            except (ValueError, UpstreamError):
                continue
            sources = "BitTorrent + HTTPS" if url else "BitTorrent only (origin unavailable)"
            emit("hub_source", source=f"{sources} · {archive['source']} · peers can see your IP and receive pieces")
            budget = hub._remaining(deadline) / (len(pin["swarms"]) - index + bool(url))
            try:
                swarm.receive(entry, path, archive["v2"], raw, hub.cancel, event, deadline=deadline,
                              client=hub, stall=min(30, budget))
                return None
            except swarm.Stalled as error:
                prefix = error.prefix
            except (ValueError, RuntimeError):
                continue
        if url is None:
            raise ValueError("Origin unavailable and no pinned swarm finished. Rerun with --swarm to resume.")
        # Only the verified, contiguous prefix can become an HTTP Range offset.
        with _open_regular(path, writable=True, single_link=True) as partial:
            size = os.fstat(partial.fileno()).st_size
            if prefix is not None and prefix < size:
                partial.truncate(prefix)
            elif prefix is None and size == file.size:
                # This full-length file already failed SHA-256. Without piece
                # metadata, there is no trustworthy nonzero offset to request.
                partial.truncate(0)
        emit("hub_source", source="HTTPS fallback")
        return url

    return receive
