"""Deterministic PACKING_SPEC hybrid metadata, independent of signed manifest v0."""

import hashlib
import os
from pathlib import Path
import re
import stat
import unicodedata

import libtorrent as lt

from .cache import _open_regular
from .engine import InterruptedDownload
from .manifest import MAX_FILE_BYTES, MAX_FILES, MAX_MANIFEST_BYTES, MAX_TOTAL_BYTES, validate_relative_path

BLOCK = 16 * 1024
ZERO = bytes(32)
EXCLUDED = re.compile(
    r"(^|/)(\.|__pycache__/|id_(rsa|dsa|ecdsa|ed25519)(?:[-_]sk)?)|\.(pem|key|ppk|p12|pfx|kdbx|incomplete|lock|part)$",
    re.IGNORECASE,
)


def repo_name(repo, revision):
    """PACKING_SPEC v1.1 root for a repository at a full commit ID."""
    if (not isinstance(repo, str) or repo.count("/") > 1
            or any(not re.fullmatch(r"[A-Za-z0-9._-]+", part) or part.startswith(".") or part.endswith(".")
                   for part in repo.split("/"))):
        raise ValueError("--repo must be owner/model or model")
    if not isinstance(revision, str) or not re.fullmatch(r"[0-9a-fA-F]{40}", revision):
        raise ValueError("--revision must be a full 40-character hex commit ID")
    return validate_relative_path(f"{repo.replace('/', '--')}@{revision[:12].lower()}")


def local_name(value):
    name = validate_relative_path(value).rsplit("/", 1)[-1]
    if name.startswith(".") or not re.fullmatch(r"[A-Za-z0-9._@-]+", name):
        raise ValueError("choose a --name with letters, digits, -, _, . or @ and no leading or trailing dot")
    return name


def piece_length(total):
    size = 1 << 18
    while size < 1 << 26 and total > 2_000 * size:
        size *= 2
    while size < 1 << 28 and total > 57_000 * size:
        size *= 2
    return size


def path_parts(name):
    return [part.encode() for part in name.split("/")]


def validate_files(files):
    if not 1 <= len(files) <= MAX_FILES:
        raise ValueError(f"expected between 1 and {MAX_FILES} files")
    leaves, directories = set(), {}
    for path, size in files:
        if type(size) is not int or not 0 <= size <= MAX_FILE_BYTES:
            raise ValueError(f"invalid file size for {path}")
        parts = validate_relative_path(path).split("/")
        for depth in range(1, len(parts) + 1):
            spelling = "/".join(parts[:depth])
            key = unicodedata.normalize("NFC", spelling).casefold()
            if depth == len(parts):
                if key in leaves or key in directories:
                    raise ValueError(f"duplicate or colliding file path: {path}")
                leaves.add(key)
            elif key in leaves or directories.setdefault(key, spelling) != spelling:
                raise ValueError(f"colliding directory path: {spelling}")
    total = sum(size for _, size in files)
    if not total:
        raise ValueError("hybrid torrent requires at least one nonempty file")
    if total > MAX_TOTAL_BYTES:
        raise ValueError("torrent total file size exceeds 4 TiB")
    return total


def source_root(folder):
    if folder.is_symlink() or not folder.is_dir():
        raise ValueError("source must be a real directory")
    return folder.resolve(strict=True)


def select_paths(directory, selection):
    def fail(error):
        raise error

    for base, dirs, names in os.walk(directory, onerror=fail):
        prefix = Path(base).relative_to(directory)
        if selection == "staged":
            dirs[:] = [d for d in dirs if not EXCLUDED.search((prefix / d).as_posix() + "/")]
        elif not prefix.parts and ".pad" in dirs:
            dirs.remove(".pad")
        if any((Path(base) / part).is_symlink() for part in dirs):
            raise ValueError(f"directory symlinks are not supported: {base}")
        for name in names:
            relative = (prefix / name).as_posix()
            if selection != "staged" or not EXCLUDED.search(relative):
                yield relative


def sources(directory, selection="staged", requested=()):
    """Resolve regular-file links only within the input, preserving their logical names."""
    paths = {}
    for name in requested or select_paths(directory, selection):
        validate_relative_path(name)
        if name in paths:
            raise ValueError(f"duplicate selected file: {name}")
        file = directory / name
        if file.parent.resolve(strict=True) != file.parent:
            raise ValueError(f"directory symlinks are not supported: {name}")
        resolved = file.resolve(strict=True)
        if not resolved.is_relative_to(directory) or not stat.S_ISREG(resolved.stat().st_mode):
            raise ValueError(f"expected a regular file inside the input: {name}")
        target = validate_relative_path(resolved.relative_to(directory).as_posix())
        if not requested and selection == "staged" and EXCLUDED.search(target):
            raise ValueError(f"symlink points at an excluded file: {name}")
        paths[name] = resolved
        if len(paths) > MAX_FILES:
            raise ValueError(f"at most {MAX_FILES} files are allowed")
    return paths


def file_list(files, length, padding):
    result = []
    pads = 0
    for path, size in files:
        result.append({b"path": path_parts(path), b"length": size})
        pad = -size % length
        if pad and len(files) > 1:
            pads += 1
            basename = f"{pads}-{pad}" if padding == "indexed" else str(pad)
            result.append({b"path": [b".pad", basename.encode()], b"length": pad, b"attr": b"p"})
    return result


def merkle(nodes, pad=ZERO, minimum=1):
    width = max(minimum, 1 << (len(nodes) - 1).bit_length())
    layer = nodes + [pad] * (width - len(nodes))
    while len(layer) > 1:
        layer = [hashlib.sha256(layer[i] + layer[i + 1]).digest() for i in range(0, len(layer), 2)]
    return layer[0]


def hash_file(path, size, length, padded, pieces, layers, *, snapshot=None, cancel=None):
    """Stream once. v1 appends zero bytes, while v2 pads with zero digests."""
    with _open_regular(path) as stream:
        before = os.fstat(stream.fileno())
        roots = []
        for start in range(0, size, length):
            if cancel is not None and cancel.is_set():
                raise InterruptedDownload("hybrid verification interrupted")
            count = min(length, size - start)
            v1 = hashlib.sha1()
            leaves = []
            for offset in range(0, count, BLOCK):
                needed = min(BLOCK, count - offset)
                block = stream.read(needed)
                if len(block) != needed:
                    raise ValueError(f"source truncated while hashing: {path}")
                if snapshot is not None:
                    snapshot.write(block)
                v1.update(block)
                leaves.append(hashlib.sha256(block).digest())
            if padded:
                missing = length - count
                while missing:
                    chunk = min(BLOCK, missing)
                    v1.update(bytes(chunk))
                    missing -= chunk
            pieces.extend(v1.digest())
            roots.append(merkle(leaves, minimum=length // BLOCK if size > length else 1))
        after = path.stat()
        if (stream.tell() != size or before.st_size != size or before.st_mtime_ns != after.st_mtime_ns
                or after.st_size != size or not os.path.samestat(before, after)):
            raise ValueError(f"source changed while hashing: {path}")
    if not roots:
        return None
    if len(roots) == 1:
        return roots[0]
    root = merkle(roots, merkle([ZERO], minimum=length // BLOCK))
    layers[root] = b"".join(roots)
    return root


def build(name, paths, padding):
    validate_relative_path(name)
    if "/" in name or padding not in ("bare", "indexed"):
        raise ValueError("expected a root basename and indexed or bare padding")
    files = [(path, paths[path].stat().st_size) for path in sorted(paths, key=path_parts)]
    length = piece_length(validate_files(files))
    tree, layers, pieces = {}, {}, bytearray()
    for path, size in files:
        branch = tree
        for part in path_parts(path):
            branch = branch.setdefault(part, {})
        root = hash_file(paths[path], size, length, len(files) > 1, pieces, layers)
        branch[b""] = {b"length": size}
        if root is not None:
            branch[b""][b"pieces root"] = root
    info = {b"name": name.encode(), b"meta version": 2, b"piece length": length, b"pieces": bytes(pieces),
            b"files": file_list(files, length, padding), b"file tree": tree}
    encoded = lt.bencode({b"info": info, b"piece layers": layers})
    if len(encoded) > MAX_MANIFEST_BYTES:
        raise ValueError("torrent metadata exceeds 16 MiB")
    return encoded, info


def identity(info, expected_v1=None, expected_v2=None):
    raw = lt.bencode(info)
    v1, v2 = hashlib.sha1(raw).hexdigest(), hashlib.sha256(raw).hexdigest()
    if (expected_v1 is not None and v1 != expected_v1) or (expected_v2 is not None and v2 != expected_v2):
        raise ValueError(f"infohash mismatch: got v1 {v1}, v2 {v2}")
    files = [f for f in info[b"files"] if b"attr" not in f]
    return {"name": info[b"name"].decode(), "files": len(files), "bytes": sum(f[b"length"] for f in files),
            "piece_length": info[b"piece length"], "infohash_v1": v1, "infohash_v2": v2,
            "magnet": f"magnet:?xt=urn:btih:{v1}&xt=urn:btmh:1220{v2}", "signed": False}
