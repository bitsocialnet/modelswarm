"""Share verified GGUFs from local caches or a limited, opt-in preservation pass."""
import base64
import ctypes
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import stat
import tempfile
import time

import libtorrent as lt
from modelswarm import packing
from modelswarm.cache import ensure_directory
from modelswarm.formats import validate_file_format
from modelswarm.upstream import PublicHub, UpstreamError
from modelswarm.engine import MIB, file_sha256, public_source_filter, session_settings


def roots(home):
    return (
        ("Hugging Face", home / ".cache/huggingface/hub"),
        ("LM Studio", home / ".lmstudio/models"),
        ("LM Studio", home / ".cache/lm-studio/models"),
        ("Ollama", home / ".ollama/models/blobs"),
        ("OpenAgents", home / ".openagents/models"),
        ("OpenFace", home / ".openface/models"),
        ("ModelSwarm CLI", home / ".cache/modelswarm/hub"),
    )


def catalogue(native, demo):
    snapshot = json.loads((native / "openface.json").read_text())
    records = {}
    for repo in snapshot["entries"]:
        for index, item in enumerate(repo["files"]):
            records[item["sha256"]] = {
                **item, "archive": repo["infohashV2"], "license": repo["license"], "primary": index == 0,
                "repo": repo["name"], "revision": repo["revision"], "seeders": repo["seeders"],
                "observedAt": snapshot["observedAt"],
            }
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


def match_for(entry, source):
    match = {"id": entry["sha256"], "name": entry["path"], "bytes": entry["bytes"],
             "source": source, "license": entry["license"]}
    if "observedAt" in entry:
        match.update(seeders=entry["seeders"], observedAt=entry["observedAt"])
    return match


def cache_files(root):
    # HF snapshots link to blobs. Visit the regular blobs themselves.
    try:
        if root.is_dir() and root.resolve() == root:
            yield from os.fwalk(root, follow_symlinks=False)
    except (OSError, RuntimeError):
        # An inaccessible root or a symlink loop must not hide other caches.
        return


def scan(home, records, staging=None, room=None, misses=None, downloads=None):
    if not records:
        return []
    sizes = {entry["bytes"] for entry in records.values()}
    matches = {}
    locations = roots(home)
    if downloads is not None:
        # A scan must never adopt temporary preservation or sharing clones.
        locations += tuple(("ModelSwarm", downloads / key / "payload") for key in records
                           if re.fullmatch(r"[a-f0-9]{64}", key))
    for source, root in locations:
        for _, _, names, directory in cache_files(root):
            for name in names:
                if os.getppid() == 1:
                    raise SystemExit(130)
                try:
                    info = os.stat(name, dir_fd=directory, follow_symlinks=False)
                    if not stat.S_ISREG(info.st_mode) or info.st_size not in sizes:
                        continue
                    if room is not None and info.st_size > room:
                        continue
                    # Don't keep rehashing the same unrelated multi-GB files.
                    fingerprint = (info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns, info.st_ctime_ns)
                    if misses is not None and fingerprint in misses and misses[fingerprint] not in records:
                        continue
                    fd = os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=directory)
                    with os.fdopen(fd, "rb") as stream:
                        opened = os.fstat(fd)
                        if not stat.S_ISREG(opened.st_mode) or not os.path.samestat(info, opened) or opened.st_size != info.st_size:
                            continue
                        digest = hashlib.file_digest(stream, "sha256").hexdigest()
                        entry = records.get(digest)
                        if not entry:
                            if misses is not None:
                                misses[fingerprint] = digest
                            continue
                        if digest in matches or entry["bytes"] != opened.st_size:
                            continue
                        if staging:
                            snapshot = staging / digest
                            clone(fd, snapshot)
                            try:
                                if snapshot.stat().st_size != entry["bytes"] or file_sha256(snapshot) != digest:
                                    raise ValueError("Cache changed while preparing upload")
                            except (OSError, ValueError):
                                snapshot.unlink(missing_ok=True)
                                continue
                        if room is not None:
                            room -= entry["bytes"]
                        matches[digest] = match_for(entry, source)
                        if len(matches) == len(records):
                            return list(matches.values())
                except OSError:
                    # An inaccessible or disappearing cache entry is not a match.
                    continue
    return list(matches.values())


def rebuild_torrent(plan, archive, files, staging):
    """Try only pinned, complete archives. Hash the private snapshots once per rebuild."""
    if {entry["sha256"] for entry in files} != set(plan["files"]):
        return None
    paths = {entry["path"]: staging / entry["sha256"] for entry in files}
    if len(paths) != len(files):
        raise ValueError("Duplicate archive path")
    encoded, info = packing.build(plan["root"], paths, "indexed")
    # Earlier Pirate Face packs used the repo basename or owner__repo.
    names = (plan["root"], plan["repo"].rsplit("/", 1)[-1], plan["repo"].replace("/", "__"))
    lengths = [(entry["path"], entry["bytes"]) for entry in sorted(files, key=lambda f: packing.path_parts(f["path"]))]
    # Pad names and root names change the infohashes without changing any pieces.
    layouts = [info[b"files"]]
    if len(files) > 1:
        layouts.append(packing.file_list(lengths, info[b"piece length"], "bare"))
    for layout in layouts:
        info[b"files"] = layout
        for name in names:
            info[b"name"] = name.encode()
            hashes = packing.identity(info)
            if hashes["infohash_v1"] == plan["infohash"] and hashes["infohash_v2"] == archive:
                return lt.bencode({b"info": info, b"piece layers": lt.bdecode(encoded)[b"piece layers"]})
    return None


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


def preserve(entry, destination, progress, *, allow_probe):
    # The same credential-free, DNS-pinned HTTPS transport used for release
    # manifests. Only packaged catalogue fields can select a file or revision.
    if not (re.fullmatch(r"[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+", entry["repo"])
            and re.fullmatch(r"[0-9a-f]{40}", entry["revision"])
            and re.fullmatch(r"[A-Za-z0-9_.-]+\.gguf", entry["path"])):
        raise ValueError("Expected a pinned GGUF")
    if shutil.disk_usage(destination.parent).free < entry["bytes"] + 256 * MIB:
        raise OSError("Insufficient storage")
    hub = PublicHub(destination.parent)
    url = f"{hub.base_url}/{entry['repo']}/resolve/{entry['revision']}/{entry['path']}"
    digest = hashlib.sha256()
    remaining = entry["bytes"]
    # Give large GGUFs time to arrive at 256 KiB/s, with a day-long ceiling.
    # PublicHub still limits each socket operation to ten seconds.
    timeout = min(24 * 3600, max(3600, 300 + remaining / (256 * 1024)))
    with hub._response(url, time.monotonic() + timeout) as response, destination.open("xb") as output:
        length = hub._content_length(response)
        if length is not None and (length != remaining or response.chunked):
            raise ValueError("Wrong file size")
        # Without a length we must have one spare byte to check EOF. Reject
        # an exact-budget attempt before reading the body in that case.
        if length is None and not allow_probe:
            raise ValueError("No allowance for size verification")
        while remaining:
            if os.getppid() == 1:
                raise SystemExit(130)
            block = response.read(min(MIB, remaining))
            if not block:
                raise ValueError("Truncated file")
            remaining -= len(block)
            progress(len(block))
            digest.update(block)
            output.write(block)
        if length is None and response.read(1):
            progress(1)
            raise ValueError("Oversized file")
    if digest.hexdigest() != entry["sha256"]:
        raise ValueError("Digest mismatch")
    validate_file_format(destination, "gguf")


class Sharing:
    def __init__(self, native, demo, records, staging, rate, budget, emit):
        self.native, self.demo, self.records = native, demo, records
        self.staging, self.rate, self.emit = staging, rate, emit
        self.room = self.allowance = budget
        self.active, self.groups, self.handles = {}, {}, {}
        self.announced = set()
        self.session = None
        self.sources = json.loads((native / "swarm-sources.json").read_text())
        self.uploaded = self.downloaded = self.failed = 0
        self.fetching = None
        self.last = None
        self.next_scan = self.next_report = 0
        self.misses = {}

    def hybrid_metadata(self, archive):
        if not re.fullmatch(r"[a-f0-9]{64}", archive):
            raise ValueError("Unexpected swarm ID")
        try:
            return (self.native / "weights" / (archive + ".torrent")).read_bytes()
        except FileNotFoundError:
            files = self.groups[archive]
            plan = self.sources.get("rebuild", {}).get(archive)
            if plan:
                return rebuild_torrent(plan, archive, files, self.staging)
            if any(entry["archive"] == archive for entry in files):
                raise
            return None

    def adopt(self, matches):
        changed = set()
        for match in matches:
            digest = match["id"]
            entry = self.records[digest]
            self.active[digest] = match
            self.room -= entry["bytes"]
            for archive in {entry["archive"], *self.sources["additional"].get(digest, [])}:
                self.groups.setdefault(archive, []).append(entry)
                changed.add(archive)
        for archive in changed:
            if os.getppid() == 1:
                raise SystemExit(130)
            if archive is None:
                raw = base64.b64decode(self.demo["torrent"]["metadata"])
                expected = self.demo["torrent"]["infohash_v2"]
            else:
                raw = self.hybrid_metadata(archive)
                if raw is None:
                    # A later cache scan may supply the rest of this archive.
                    continue
                expected = archive
            params = upload_params(raw, self.groups[archive], self.staging, expected)
            if not self.session:
                self.session = lt.session({**session_settings(True, 0), "upload_rate_limit": self.rate * MIB})
                self.session.set_ip_filter(public_source_filter())
            # When a second quantization arrives in the same torrent, recheck
            # only that swarm with the expanded set of mapped files.
            if archive in self.handles:
                self.announced.discard(archive)
                previous = self.handles.pop(archive)
                self.uploaded += previous.status().total_payload_upload
                self.session.remove_torrent(previous)
            self.handles[archive] = self.session.add_torrent(params)

    def report(self, scanning=False):
        stats = {archive: handle.status() for archive, handle in self.handles.items()}
        if any(s.errc.value() or not s.upload_mode or s.total_payload_download for s in stats.values()):
            raise RuntimeError("Unexpected share state")
        if any(s.state == lt.torrent_status.downloading for s in stats.values()):
            raise RuntimeError("Could not verify selected pieces")
        ready = {key for key, s in stats.items() if s.state in (lt.torrent_status.finished, lt.torrent_status.seeding)}
        for key in ready - self.announced:
            self.handles[key].force_dht_announce()
        self.announced = ready
        verified = {entry["sha256"] for key in ready for entry in self.groups[key]}
        active = [match for key, match in self.active.items() if key in verified]
        summary = dict(uploaded=self.uploaded + sum(s.total_payload_upload for s in stats.values()),
                       downloaded=self.downloaded, active=active, checking=len(ready) < len(stats),
                       swarms=len(ready), scanning=scanning, failed=self.failed)
        if self.fetching:
            summary["fetching"] = self.fetching["path"]
        if summary != self.last:
            self.emit("shared", **summary)
            self.last = summary

    def check_caches(self):
        if os.getppid() == 1:
            raise SystemExit(130)
        if time.monotonic() >= self.next_scan and self.room:
            self.report(scanning=True)
            candidates = {key: entry for key, entry in self.records.items()
                          if key not in self.active and entry["bytes"] <= self.room}
            self.adopt(scan(Path.home(), candidates, self.staging, self.room, self.misses, self.staging.parent))
            self.next_scan = time.monotonic() + 60
        self.report()

    def progress(self, count):
        self.downloaded += count
        if time.monotonic() >= self.next_report:
            # Never hash caches while an upstream response is open.
            self.report()
            self.next_report = time.monotonic() + 1

    def rescue(self):
        for digest in dict.fromkeys(self.sources["scarce"]):
            self.check_caches()
            entry = self.records[digest]
            if (digest in self.active or entry["bytes"] > min(self.room, self.allowance)
                    or entry["license"] not in ("apache-2.0", "mit") or not entry.get("primary")
                    or type(entry.get("seeders")) is not int or not 0 <= entry["seeders"] < 3):
                continue
            self.fetching = entry
            before = self.downloaded
            path = self.staging / digest
            self.report()
            try:
                preserve(entry, path, self.progress, allow_probe=self.allowance > entry["bytes"])
            except (OSError, ValueError, UpstreamError):
                path.unlink(missing_ok=True)
                self.failed += 1
            finally:
                # Charge at least the full file even on failure, plus any excess probe byte.
                self.allowance -= max(entry["bytes"], self.downloaded - before)
                self.fetching = None
            if path.exists():
                self.adopt([match_for(entry, "Hugging Face HTTPS")])
            self.check_caches()

    def close(self):
        if self.session:
            self.session.pause()
            for handle in self.handles.values():
                self.session.remove_torrent(handle)


def share(native, root, demo, request, emit):
    records = catalogue(native, demo)
    if request is None:
        emit("matches", matches=scan(Path.home(), records, downloads=root))
        return
    if not isinstance(request, dict) or request.keys() - {"ids", "uploadMiB", "storageGiB", "auto", "preserve"}:
        raise ValueError("Unexpected cache sharing options")
    ids, rate, cap = request.get("ids"), request.get("uploadMiB"), request.get("storageGiB")
    auto, rescue = request.get("auto", False), request.get("preserve", False)
    if not (type(rate) is int and 1 <= rate <= 100 and type(cap) is int and 1 <= cap <= 1024
            and type(auto) is bool and type(rescue) is bool and (not rescue or auto)
            and isinstance(ids, list) and auto == (not ids)
            and all(isinstance(digest, str) and digest in records for digest in ids) and len(set(ids)) == len(ids)):
        raise ValueError("Invalid cache sharing request")
    chosen = {digest: records[digest] for digest in ids}
    budget = cap * 1024 * MIB
    if sum(entry["bytes"] for entry in chosen.values()) > budget:
        raise ValueError("Selection exceeds the sharing limit")
    with tempfile.TemporaryDirectory(prefix="share-", dir=ensure_directory(root)) as directory:
        sharing = Sharing(native, demo, records, Path(directory), rate, budget, emit)
        try:
            if auto:
                sharing.check_caches()
                if rescue:
                    sharing.rescue()
            else:
                matches = scan(Path.home(), chosen, sharing.staging, budget, downloads=root)
                if len(matches) != len(chosen):
                    raise ValueError("Selected files missing or unavailable")
                sharing.adopt(matches)
            while os.getppid() != 1:
                if auto:
                    sharing.check_caches()
                else:
                    sharing.report()
                time.sleep(0.5)
        finally:
            sharing.close()
