"""Share only verified, selected GGUFs in existing swarms on macOS."""
import base64
import ctypes
import hashlib
import json
import os
from pathlib import Path
import stat
import tempfile
import time

import libtorrent as lt
from modelswarm.cache import ensure_directory
from modelswarm.engine import MIB, file_sha256, public_source_filter, session_settings


def roots(home):
    return (
        ("Hugging Face", home / ".cache/huggingface/hub"),
        ("LM Studio", home / ".lmstudio/models"),
        ("LM Studio", home / ".cache/lm-studio/models"),
        ("Ollama", home / ".ollama/models/blobs"),
    )


def catalogue(native, demo):
    snapshot = json.loads((native / "openface.json").read_text())
    records = {}
    for repo in snapshot["entries"]:
        for item in repo["files"]:
            records[item["sha256"]] = {**item, "archive": repo["infohashV2"], "license": repo["license"]}
    if snapshot["demo"]["sha256"] != demo["sha256"] or snapshot["demo"]["piecesRoot"] != demo["pieces_root"]:
        raise ValueError("Unexpected demo identity")
    records[demo["sha256"]] = {**snapshot["demo"], "archive": None, "license": "apache-2.0"}
    return records


def clone(source, destination):
    # Darwin's fclonefileat creates a private copy-on-write snapshot from an
    # already open descriptor. Never fall back to a hard link or a full copy.
    target = os.open(destination.parent, os.O_RDONLY | os.O_DIRECTORY)
    try:
        if ctypes.CDLL(None, use_errno=True).fclonefileat(source, target, os.fsencode(destination.name), 0):
            raise OSError(ctypes.get_errno(), "Cannot clone this cached file")
    finally:
        os.close(target)


def scan(home, records, staging=None):
    sizes = {entry["bytes"] for entry in records.values()}
    matches = {}
    for source, root in roots(home):
        # HF snapshots link to blobs. Visit the regular blobs themselves.
        if not root.is_dir() or root.resolve() != root:
            continue
        for _, _, names, directory in os.fwalk(root, follow_symlinks=False):
            for name in names:
                if os.getppid() == 1:
                    raise SystemExit(130)
                try:
                    info = os.stat(name, dir_fd=directory, follow_symlinks=False)
                    if not stat.S_ISREG(info.st_mode) or info.st_size not in sizes:
                        continue
                    fd = os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=directory)
                    with os.fdopen(fd, "rb") as stream:
                        opened = os.fstat(fd)
                        if not stat.S_ISREG(opened.st_mode) or not os.path.samestat(info, opened):
                            continue
                        digest = hashlib.file_digest(stream, "sha256").hexdigest()
                        entry = records.get(digest)
                        if not entry or digest in matches or entry["bytes"] != opened.st_size:
                            continue
                        if staging:
                            snapshot = staging / digest
                            clone(fd, snapshot)
                            if file_sha256(snapshot) != digest:
                                raise ValueError("Cache changed while preparing upload")
                        matches[digest] = {"id": digest, "name": entry["path"], "bytes": entry["bytes"],
                                           "source": source, "license": entry["license"]}
                except OSError:
                    # An inaccessible or disappearing cache entry is not a match.
                    continue
    return list(matches.values())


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


def serve(session, torrents, emit):
    handles = []
    try:
        for params in torrents:
            handles.append(session.add_torrent(params))
        last = None
        while os.getppid() != 1:
            stats = [handle.status() for handle in handles]
            if any(status.errc.value() or not status.upload_mode or status.total_payload_download for status in stats):
                raise RuntimeError("Unexpected share state")
            if all(status.state in (lt.torrent_status.finished, lt.torrent_status.seeding) for status in stats):
                if last is None:
                    for handle in handles:
                        handle.force_dht_announce()
                uploaded = sum(status.total_payload_upload for status in stats)
                if uploaded != last:
                    emit("shared", uploaded=uploaded)
                    last = uploaded
            elif any(status.state == lt.torrent_status.downloading for status in stats):
                raise RuntimeError("Could not verify selected pieces")
            time.sleep(0.5)
    finally:
        session.pause()
        for handle in handles:
            session.remove_torrent(handle)


def share(native, root, demo, request, emit):
    records = catalogue(native, demo)
    home = Path.home()
    if request is None:
        emit("matches", matches=scan(home, records))
        return
    ids, rate, cap = request["ids"], request["uploadMiB"], request["storageGiB"]
    if not (type(rate) is int and 1 <= rate <= 100 and type(cap) is int and 1 <= cap <= 1024
            and isinstance(ids, list) and 0 < len(ids) <= len(records) and len(set(ids)) == len(ids)):
        raise ValueError("Invalid cache sharing request")
    chosen = {digest: records[digest] for digest in ids}
    if sum(entry["bytes"] for entry in chosen.values()) > cap * 1024 * MIB:
        raise ValueError("Selection exceeds the sharing limit")
    with tempfile.TemporaryDirectory(prefix="share-", dir=ensure_directory(root)) as directory:
        staging = Path(directory)
        if len(scan(home, chosen, staging)) != len(chosen):
            raise ValueError("Selected files missing or unavailable")
        groups = {}
        for entry in chosen.values():
            groups.setdefault(entry["archive"], []).append(entry)
        torrents = []
        for archive, entries in groups.items():
            if archive:
                raw = (native / "weights" / (archive + ".torrent")).read_bytes()
            else:
                raw = base64.b64decode(demo["torrent"]["metadata"])
                archive = demo["torrent"]["infohash_v2"]
            torrents.append(upload_params(raw, entries, staging, archive))
        if os.getppid() == 1:
            return
        session = lt.session({**session_settings(True, 0), "upload_rate_limit": rate * MIB})
        session.set_ip_filter(public_source_filter())
        serve(session, torrents, emit)
