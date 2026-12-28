"""Public Hugging Face fallback: pin revisions and verify complete files first.

No requests inherit tokens, cookies, netrc credentials, or proxy environment
variables. This module returns only complete verified local files; the endpoint
owns response streaming and model-format policy.
"""

from collections import OrderedDict
from contextlib import contextmanager, nullcontext
from dataclasses import dataclass
import errno
import hashlib
import http.client
import io
import ipaddress
import json
import os
from pathlib import Path
import queue
import re
import shutil
import socket
import ssl
import tempfile
import threading
import time
from types import MappingProxyType
from typing import Mapping
import unicodedata
from urllib.parse import quote, unquote, urljoin, urlsplit

from . import __version__
from .cache import _open_regular, cache_root, ensure_directory, release_lock
from .manifest import MAX_FILE_BYTES, MAX_FILES, NAME_PART, validate_relative_path


MAX_METADATA_BYTES = 16 * 1024 * 1024
_COMMIT = re.compile(r"[0-9a-f]{40}\Z")
_SHA256 = re.compile(r"[0-9a-f]{64}\Z")
_REVISION = re.compile(r"[A-Za-z0-9][A-Za-z0-9._/-]{0,127}\Z")
_CHUNK = 1024 * 1024
_PARALLEL_MIN = 256 * _CHUNK


class UpstreamError(Exception):
    def __init__(self, status, message, code="UpstreamError"):
        super().__init__(message)
        self.status = status
        self.message = message
        self.code = code


class OriginUnavailable(UpstreamError):
    """A missing or unreachable origin, distinct from a denied or invalid response."""


def _retry_hint(limit, after):
    # Hugging Face sends RateLimit: "api";r=0;t=212, where t is the seconds until the count resets.
    match = re.search(r"\bt=(\d{1,5})\b", limit or "") or re.fullmatch(r"\s*(\d{1,5})\s*", after or "")
    if not match:
        return "Try again in a few minutes"
    minutes = max(1, -(-int(match[1]) // 60))
    return f"Try again in {minutes} minute{'' if minutes == 1 else 's'}"


@dataclass(frozen=True)
class UpstreamFile:
    path: str
    size: int
    digest: str
    algorithm: str

    @property
    def etag(self):
        return self.digest


@dataclass(frozen=True)
class UpstreamModel:
    repo: str
    commit: str
    files: Mapping[str, UpstreamFile]
    bundled: bool = False


def validate_repo(repo):
    parts = repo.split("/") if isinstance(repo, str) else []
    if (not 1 <= len(parts) <= 2 or any(not NAME_PART.fullmatch(part) or ".." in part or "--" in part for part in parts)):
        raise UpstreamError(400, "invalid upstream repository identifier", "BadRequest")
    return repo


def validate_revision(revision):
    if (not isinstance(revision, str) or not _REVISION.fullmatch(revision)
            or any(part in ("", ".", "..") or part.endswith(".lock") for part in revision.split("/"))):
        raise UpstreamError(400, "invalid upstream revision", "BadRequest")
    return revision


def parse_model_ref(value, revision=None):
    """Parse a public model reference locally. Never send a pasted URL as-is."""
    if not isinstance(value, str) or len(value) > 8192 or any(ord(c) < 32 or c == "\\" for c in value):
        raise ValueError("invalid Hugging Face model reference")
    repo, url_revision, path = value, None, None
    if "://" in value:
        url = urlsplit(value)
        if url.scheme != "https" or url.netloc.lower() not in ("huggingface.co", "hf.co"):
            raise ValueError("use a public https://huggingface.co model URL without credentials")
        parts = url.path.removeprefix("/").removesuffix("/").split("/")
        if parts[0] in {"api", "datasets", "spaces", "models", "collections"}:
            raise ValueError("expected a model repository URL")
        # The Hub also accepts legacy unnamespaced models such as /gpt2.
        routes = ("tree", "resolve", "blob")
        count = 1 if len(parts) == 1 or (len(parts) >= 3 and parts[1] in routes and parts[2] not in routes) else 2
        repo = "/".join(parts[:count])
        rest = parts[count:]
        if rest:
            if len(rest) < 2 or rest[0] not in routes:
                raise ValueError("use a model URL, /tree/REVISION, or /blob/REVISION/FILE")
            url_revision = unquote(rest[1], errors="strict")
            if rest[0] == "tree":
                if len(rest) != 2:
                    raise ValueError("select a file or use the repository root instead of a subdirectory")
            else:
                path = validate_relative_path(unquote("/".join(rest[2:]), errors="strict"))
    if url_revision is not None and revision is not None and revision != url_revision:
        raise ValueError("URL revision conflicts with --revision")
    selected = url_revision if url_revision is not None else revision
    return validate_repo(repo), validate_revision("main" if selected is None else selected), path


def _unique_keys(pairs):
    value = {}
    for key, item in pairs:
        if key in value:
            raise ValueError("duplicate metadata JSON key")
        value[key] = item
    return value


def _origin(parts):
    return parts.scheme, parts.hostname, parts.port or (443 if parts.scheme == "https" else 80)


def _new_digest(file):
    if file.algorithm == "sha256":
        return hashlib.sha256()
    return hashlib.sha1(b"blob " + str(file.size).encode("ascii") + b"\0")


def _remaining_storage(file, stream):
    info = os.fstat(stream.fileno())
    if info.st_size > file.size:
        raise UpstreamError(502, "partial file exceeds pinned size", "UpstreamVerificationError")
    allocated = min(info.st_size, info.st_blocks * 512) if hasattr(info, "st_blocks") else info.st_size
    return file.size - allocated


class _ResponseReader(io.RawIOBase):
    """Let HTTPResponse buffer partial headers and body while recv checks cancellation."""

    def __init__(self, sock, remaining):
        self.sock = sock
        self.remaining = remaining
        self.idle_timeout = sock.gettimeout()

    def makefile(self, mode):
        # HTTPResponse borrows the socket. The one-shot connection owns it.
        if mode != "rb":
            raise ValueError("response stream is read-only")
        return io.BufferedReader(self)

    def readable(self):
        return True

    def readinto(self, buffer):
        # A shutdown in another thread need not wake a Windows reader. Poll
        # below the buffer so a short socket timeout cannot discard input.
        idle_deadline = time.monotonic() + self.idle_timeout
        while True:
            remaining = self.remaining()
            idle = idle_deadline - time.monotonic()
            if idle <= 0:
                raise TimeoutError("upstream read timed out")
            self.sock.settimeout(min(0.1, remaining, idle))
            try:
                return self.sock.recv_into(buffer)
            except TimeoutError:
                continue


class PublicHub:
    MAX_TIMEOUT = 3600

    def __init__(self, cache, base_url="https://huggingface.co", timeout=30, cancel=None):
        if not isinstance(timeout, (int, float)) or isinstance(timeout, bool) or not 0 < timeout <= self.MAX_TIMEOUT:
            raise ValueError(f"upstream timeout must be between 0 and {self.MAX_TIMEOUT} seconds")
        self.timeout = float(timeout)
        self.cancel = cancel if cancel is not None else threading.Event()
        self.base_url = base_url.rstrip("/")
        self._base = self._parse_url(self.base_url)
        if self._base.query or self._base.fragment:
            raise ValueError("upstream base URL cannot contain a query or fragment")
        self._fixture_origin = None
        if self._base.scheme == "http":
            host = self._base.hostname
            try:
                local = ipaddress.ip_address(host).is_loopback
            except ValueError:
                local = host == "localhost"
            if not local:
                raise ValueError("HTTP upstream is allowed only for an explicitly configured loopback fixture")
            self._fixture_origin = _origin(self._base)
        self.cache = cache_root(cache) / ".modelswarm-upstream" / hashlib.sha256(self.base_url.encode()).hexdigest()
        self._context = ssl.create_default_context()
        self._models = OrderedDict()
        self._lock = threading.Lock()

    @staticmethod
    def _parse_url(url):
        if (not isinstance(url, str) or not url or len(url) > 8192 or "\\" in url
                or any(ord(char) < 32 or ord(char) == 127 for char in url)):
            raise ValueError("invalid upstream URL")
        parts = urlsplit(url)
        if (parts.scheme not in ("https", "http") or not parts.hostname or parts.username is not None
                or parts.password is not None or parts.fragment or (parts.port is not None and not 1 <= parts.port <= 65535)):
            raise ValueError("upstream URL requires HTTP(S), a hostname, and no credentials or fragment")
        return parts

    def _remaining(self, deadline):
        if self.cancel.is_set():
            raise UpstreamError(503, "upstream request cancelled", "UpstreamCancelled")
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            raise OriginUnavailable(504, "upstream request exceeded its total time limit", "UpstreamTimeout")
        return remaining

    def _addresses(self, host, port, deadline, local):
        # getaddrinfo has no timeout API. A daemon resolver lets the request
        # honor its deadline/cancellation even if the system resolver stalls.
        resolved = queue.Queue(maxsize=1)

        def resolve():
            try:
                resolved.put(socket.getaddrinfo(host, port, type=socket.SOCK_STREAM))
            except OSError as error:
                resolved.put(error)

        threading.Thread(target=resolve, daemon=True).start()
        while True:
            try:
                result = resolved.get(timeout=min(0.1, self._remaining(deadline)))
                break
            except queue.Empty:
                continue
        if isinstance(result, Exception):
            raise result
        if not result:
            raise OriginUnavailable(502, "upstream hostname has no addresses", "UpstreamUnavailable")
        for _, _, _, _, address in result:
            ip = ipaddress.ip_address(address[0])
            if not (ip.is_loopback if local else ip.is_global):
                raise UpstreamError(502, "upstream target is not an allowed public/fixture address", "UnsafeUpstream")
        return result

    def _connect(self, parts, deadline):
        local = parts.scheme == "http" and self._fixture_origin is not None and _origin(parts) == self._fixture_origin
        if parts.scheme != "https" and not local:
            raise UpstreamError(502, "upstream redirect must use public HTTPS or the configured loopback origin", "UnsafeUpstream")
        port = parts.port or (443 if parts.scheme == "https" else 80)
        addresses = self._addresses(parts.hostname, port, deadline, local)
        error = None
        for family, kind, protocol, _, address in addresses:
            raw = socket.socket(family, kind, protocol)
            try:
                raw.settimeout(min(10, self._remaining(deadline)))
                # Connect to the validated address rather than resolving again.
                raw.connect(address)
                if parts.scheme == "https":
                    raw = self._context.wrap_socket(raw, server_hostname=parts.hostname)
                if parts.scheme == "https":
                    connection = http.client.HTTPSConnection(parts.hostname, port, timeout=min(10, self._remaining(deadline)), context=self._context)
                else:
                    connection = http.client.HTTPConnection(parts.hostname, port, timeout=min(10, self._remaining(deadline)))
                connection.sock = raw
                return connection, raw
            except OSError as caught:
                raw.close()
                error = caught
            except BaseException:
                raw.close()
                raise
        raise error or OSError("upstream connection failed")

    @contextmanager
    def _response(self, url, deadline, *, offset=0, last=None):
        for _ in range(6):
            connection = response = None
            try:
                self._remaining(deadline)
                try:
                    parts = self._parse_url(url)
                except ValueError as error:
                    raise UpstreamError(502, "upstream returned an unsafe redirect", "UnsafeUpstream") from error
                connection, active_socket = self._connect(parts, deadline)

                self._remaining(deadline)
                target = parts.path or "/"
                if parts.query:
                    target += "?" + parts.query
                headers = {"User-Agent": f"modelswarm/{__version__}", "Accept-Encoding": "identity", "Connection": "close"}
                ranged = offset > 0 or last is not None
                if ranged:
                    headers["Range"] = f"bytes={offset}-" + (str(last) if last is not None else "")
                connection.request("GET", target, headers=headers)
                reader = _ResponseReader(active_socket, lambda: self._remaining(deadline))
                response = http.client.HTTPResponse(reader, method="GET")
                response.begin()
                self._remaining(deadline)
                if response.status in (301, 302, 303, 307, 308):
                    location = response.getheader("Location")
                    if not location:
                        raise UpstreamError(502, "upstream redirect has no target", "UpstreamUnavailable")
                    url = urljoin(url, location)
                    continue
                if response.status != 200 and not (ranged and response.status == 206):
                    code = response.getheader("X-Error-Code")
                    known = {"RepoNotFound", "RevisionNotFound", "EntryNotFound", "GatedRepo"}
                    if code not in known:
                        code = "RepoNotFound" if response.status == 404 else "UpstreamUnavailable"
                    status = response.status if response.status in (401, 403, 404, 429) else 502
                    if response.status == 429:
                        raise UpstreamError(429, "Hugging Face is limiting requests from this network. "
                                            + _retry_hint(response.getheader("RateLimit"), response.getheader("Retry-After")), code)
                    unavailable = (response.status == 404 or 500 <= response.status < 600) and code != "GatedRepo"
                    error_type = OriginUnavailable if unavailable else UpstreamError
                    raise error_type(status, f"public upstream request failed ({response.status}, {code})", code)
                if response.getheader("Content-Encoding", "identity").lower() != "identity":
                    raise UpstreamError(502, "compressed upstream response is unsupported", "UpstreamVerificationError")
                yield response
                self._remaining(deadline)
                return
            except UpstreamError:
                raise
            except (OSError, http.client.HTTPException) as error:
                # The body consumer may be writing a local multi-GB file. Network
                # retries cannot resolve disk quota, file size, or space failures.
                if isinstance(error, OSError) and error.errno in (errno.ENOSPC, errno.EFBIG, getattr(errno, "EDQUOT", -1)):
                    raise
                self._remaining(deadline)
                status = 504 if isinstance(error, TimeoutError) else 502
                raise OriginUnavailable(status, "public upstream connection failed", "UpstreamUnavailable") from error
            finally:
                if response is not None:
                    response.close()
                if connection is not None:
                    connection.close()
        raise UpstreamError(502, "upstream exceeded the redirect limit", "UpstreamUnavailable")

    @staticmethod
    def _content_length(response):
        value = response.getheader("Content-Length")
        if value is None:
            return None
        try:
            if not value.isdecimal():
                raise ValueError
            return int(value)
        except ValueError as error:
            raise UpstreamError(502, "upstream Content-Length is invalid", "UpstreamVerificationError") from error

    def metadata(self, repo, revision="main", *, persist=False, offline=False):
        validate_repo(repo)
        validate_revision(revision)
        if _COMMIT.fullmatch(revision):
            with self._lock:
                cached = self._models.get((repo, revision))
                if cached is not None:
                    self._models.move_to_end((repo, revision))
                    return cached
        if offline:
            try:
                with _open_regular(self._metadata_path(repo, revision), single_link=True) as source:
                    encoded = source.read(MAX_METADATA_BYTES + 1)
            except FileNotFoundError as error:
                raise UpstreamError(404, "no offline metadata for this repository and revision", "CacheMiss") from error
            if len(encoded) > MAX_METADATA_BYTES:
                raise UpstreamError(502, "cached metadata exceeds the size limit", "UpstreamMetadataError")
        else:
            encoded = self._get_metadata(repo, revision)
        try:
            data = json.loads(encoded, object_pairs_hook=_unique_keys)
            if not isinstance(data, dict):
                raise ValueError("upstream metadata must be an object")
            if "id" in data and (not isinstance(data["id"], str) or data["id"].casefold() != repo.casefold()):
                raise ValueError("upstream returned a different repository; use its canonical model ID")
            private = data.get("private", False)
            if private is True:
                raise UpstreamError(404, "repository is not available from the public upstream", "RepoNotFound")
            if private is not False:
                raise ValueError("upstream private flag is invalid")
            gated = data.get("gated", False)
            if gated is True or gated in ("auto", "manual"):
                raise UpstreamError(403, "gated repositories are excluded from the public upstream", "GatedRepo")
            if gated is not False:
                raise ValueError("upstream gated flag is invalid")
            commit = data["sha"]
            siblings = data["siblings"]
            if not isinstance(commit, str) or not _COMMIT.fullmatch(commit):
                raise ValueError("upstream has no full commit SHA")
            if _COMMIT.fullmatch(revision) and commit != revision:
                raise ValueError("upstream returned a different commit")
            if not isinstance(siblings, list) or len(siblings) > MAX_FILES:
                raise ValueError("invalid or excessive upstream file list")
            files, path_keys = {}, set()
            for sibling in siblings:
                path = validate_relative_path(sibling["rfilename"])
                key = unicodedata.normalize("NFC", path).casefold()
                if key in path_keys:
                    raise ValueError("duplicate or colliding upstream file path")
                path_keys.add(key)
                size = sibling["size"]
                if type(size) is not int or not 0 <= size <= MAX_FILE_BYTES:
                    raise ValueError("upstream file has invalid size")
                lfs = sibling.get("lfs")
                if lfs is not None:
                    digest = lfs["sha256"]
                    if (not isinstance(digest, str) or not _SHA256.fullmatch(digest)
                            or type(lfs["size"]) is not int or lfs["size"] != size):
                        raise ValueError("upstream LFS digest/size is invalid")
                    algorithm = "sha256"
                else:
                    digest = sibling["blobId"]
                    if not isinstance(digest, str) or not _COMMIT.fullmatch(digest):
                        raise ValueError("upstream Git blob digest is invalid")
                    algorithm = "git-sha1"
                files[path] = UpstreamFile(path, size, digest, algorithm)
            for path in path_keys:
                if any("/".join(path.split("/")[:index]) in path_keys for index in range(1, len(path.split("/")))):
                    raise ValueError("upstream file collides with another file's directory")
        except (ValueError, KeyError, TypeError, UnicodeError, RecursionError) as error:
            raise UpstreamError(502, f"invalid upstream metadata: {error}", "UpstreamMetadataError") from error
        if persist and not offline:
            # Save only validated public metadata for explicit offline reads. A
            # mutable ref may change, so also retain its immutable commit.
            for name in {commit, revision}:
                target = self._metadata_path(repo, name)
                descriptor, temporary = tempfile.mkstemp(dir=ensure_directory(target.parent))
                try:
                    with os.fdopen(descriptor, "wb") as stream:
                        stream.write(encoded)
                    os.replace(temporary, target)
                finally:
                    Path(temporary).unlink(missing_ok=True)
        model = UpstreamModel(repo, commit, MappingProxyType(files))
        with self._lock:
            self._models[(repo, commit)] = model
            self._models.move_to_end((repo, commit))
            while len(self._models) > 16:
                self._models.popitem(last=False)
        return model

    def _metadata_path(self, repo, revision):
        tag = hashlib.sha256(f"{repo}\0{revision}".encode()).hexdigest()
        return self.cache / "models" / (tag + ".json")

    def _get_metadata(self, repo, revision):
        deadline = time.monotonic() + self.timeout
        url = f"{self.base_url}/api/models/{quote(repo, safe='/')}/revision/{quote(revision, safe='')}?blobs=true"
        with self._response(url, deadline) as response:
            length = self._content_length(response)
            if length is not None and length > MAX_METADATA_BYTES:
                raise UpstreamError(502, "upstream metadata exceeds the size limit", "UpstreamMetadataError")
            encoded = bytearray()
            while True:
                self._remaining(deadline)
                block = response.read(min(_CHUNK, MAX_METADATA_BYTES + 1 - len(encoded)))
                if not block:
                    break
                encoded.extend(block)
                if len(encoded) > MAX_METADATA_BYTES:
                    raise UpstreamError(502, "upstream metadata exceeds the size limit", "UpstreamMetadataError")
        return encoded

    def _verify_cached(self, path, file, deadline):
        digest, size = _new_digest(file), 0
        with _open_regular(path) as stream:
            while True:
                self._remaining(deadline)
                block = stream.read(_CHUNK)
                if not block:
                    break
                size += len(block)
                if size > file.size:
                    break
                digest.update(block)
        if size != file.size or digest.hexdigest() != file.digest:
            raise UpstreamError(502, "cached upstream file failed digest/size verification", "UpstreamVerificationError")

    def partial_path(self, file):
        """The on-disk prefix for a resumable public transfer."""
        return self.cache / "partial" / f"{file.algorithm}-{file.digest}.part"

    def blob_path(self, file):
        return self.cache / "blobs" / f"{file.algorithm}-{file.digest}"

    def check_space(self, files):
        """Budget every distinct blob before starting a multi-file pull."""
        remaining = 0
        for blob, file in {self.blob_path(file): file for file in files}.items():
            if os.path.lexists(blob):
                continue
            try:
                with _open_regular(self.partial_path(file), single_link=True) as stream:
                    remaining += _remaining_storage(file, stream)
            except FileNotFoundError:
                remaining += file.size
        if shutil.disk_usage(ensure_directory(self.cache)).free < remaining:
            raise ValueError(f"not enough free disk space for this selection: need {remaining:,} bytes")

    def file_url(self, repo, commit, path):
        return f"{self.base_url}/{quote(repo, safe='/')}/resolve/{commit}/{quote(path, safe='/')}"

    def obtain(self, repo, commit, path, *, resume=False, progress=None, offline=False, reuse=()):
        """Return verified bytes. An interrupted Range transfer stays private until verified."""
        deadline = time.monotonic() + self.timeout
        validate_repo(repo)
        if not isinstance(commit, str) or not _COMMIT.fullmatch(commit):
            raise UpstreamError(400, "upstream file fetch requires a full pinned commit SHA", "BadRequest")
        try:
            validate_relative_path(path)
        except ValueError as error:
            raise UpstreamError(400, str(error), "BadRequest") from error
        model = self.metadata(repo, commit, offline=offline)
        file = model.files.get(path)
        if file is None:
            raise UpstreamError(404, "file is absent from the pinned upstream revision", "EntryNotFound")
        url = self.file_url(repo, commit, path)
        return self._obtain(file, None if offline else url, deadline, resume, progress, reuse)

    def obtain_local(self, file, *, progress, reuse):
        """Recheck a packaged SHA-256 pin. A missing file cannot trigger a network request."""
        return self.obtain_pinned(file, progress=progress, reuse=reuse, receive=None)

    def obtain_pinned(self, file, *, progress, reuse, receive):
        """Check a SHA-256 pin before allowing an opt-in transport under the same blob lock."""
        if (file.algorithm != "sha256" or not _SHA256.fullmatch(file.digest)
                or not 0 < file.size <= MAX_FILE_BYTES):
            raise ValueError("invalid local file pin")
        validate_relative_path(file.path)
        return self._obtain(file, None, time.monotonic() + self.timeout, True, progress, reuse, receive)

    def _obtain(self, file, url, deadline, resume, progress, reuse, receive=None):
        offline = url is None and receive is None
        self._remaining(deadline)
        blob = self.blob_path(file)
        blobs = ensure_directory(blob.parent)
        if os.path.lexists(blob):
            try:
                self._verify_cached(blob, file, deadline)
            except (OSError, ValueError) as error:
                raise UpstreamError(502, "upstream cache path is unsafe or unreadable", "UpstreamVerificationError") from error
            if resume:
                self.discard_partial(file)
            return blob, file
        free = shutil.disk_usage(blobs).free
        if free >= file.size and self._import_cached(reuse, file, blob, deadline):
            if resume:
                self.discard_partial(file)
            return blob, file
        if offline and not (resume and os.path.lexists(self.partial_path(file))):
            raise UpstreamError(404, f"file not available offline: {file.path}", "CacheMiss")
        with self._partial(blob, file, resume) as temporary:
            if temporary is None:
                self._verify_cached(blob, file, deadline)
                return blob, file
            self._fill_partial(temporary, file, url, deadline, resume, progress, free, receive)
            try:
                os.link(temporary, blob, follow_symlinks=False)
            except FileExistsError:
                self._verify_cached(blob, file, deadline)
        return blob, file

    def _fill_partial(self, path, file, url, deadline, resume, progress, free, receive):
        prefix = None
        with _open_regular(path, single_link=True, writable=True) as output:
            needed = _remaining_storage(file, output)
            if free < needed and (url is not None or receive is not None):
                raise ValueError(f"not enough free disk space for {file.path}: need {needed:,} bytes")
            if os.fstat(output.fileno()).st_size == file.size:
                from .ranges import Ranges
                # Fast path for a paused multi-range transfer. A full-sized
                # file without a current checkpoint might be a completed file
                # left behind by a crash, so always try to verify it first.
                if not Ranges(path, output, file.size).known_gaps():
                    try:
                        self._verify_cached(path, file, deadline)
                    except UpstreamError as error:
                        if error.code != "UpstreamVerificationError":
                            raise
                    else:
                        os.fsync(output.fileno())
                        if progress:
                            progress(file.size, file.size)
                        return
                if url is None and receive is None:
                    raise UpstreamError(404, f"file not complete offline: {file.path}", "CacheMiss")
                # The file may contain verified peer pieces but no usable prefix.
                prefix = 0
        if receive is not None:
            # A stalled swarm can supply a verified prefix for HTTPS. Keep its
            # other pieces on disk until actual replacement bytes arrive.
            fallback = receive(path, deadline)
            if fallback is None:
                url, prefix = None, None
            else:
                url, contiguous = fallback
                if contiguous is not None:
                    prefix = contiguous
        with _open_regular(path, single_link=True, writable=True) as output:
            ranges = None
            if (resume and url is not None and file.algorithm == "sha256"
                    and (receive is None or os.fstat(output.fileno()).st_size == file.size)
                    and file.path.lower().endswith(".gguf") and file.size >= _PARALLEL_MIN):
                from .ranges import Ranges
                candidate = Ranges(path, output, file.size)
                if candidate.restore():
                    ranges = candidate
            for attempt in range(3):
                try:
                    if ranges is None:
                        self._download(url, output, file, deadline, progress, offline=url is None, prefix=prefix)
                    else:
                        ranges.fetch(self, url, file, deadline, progress)
                        if not ranges.whole:
                            output.flush()
                            try:
                                self._verify_cached(path, file, deadline)
                            except UpstreamError as error:
                                if error.code == "UpstreamVerificationError":
                                    output.truncate(0)
                                raise
                    break
                except UpstreamError as error:
                    if (not resume or attempt == 2 or error.code != "UpstreamUnavailable"
                            or error.status < 500):
                        raise
                    if ranges is None or ranges.whole:
                        prefix = output.tell()
                        ranges = None
                    elif not ranges.received():
                        # This origin may reject explicit ranges altogether.
                        prefix = 0
                        ranges = None
                    output.seek(0)
                    self.cancel.wait(min(0.25 * 2 ** attempt, self._remaining(deadline)))
                    self._remaining(deadline)
            output.flush()
            os.fsync(output.fileno())

    def discard_partial(self, file):
        """After separate verification, release only a matching, inactive private prefix."""
        partial = self.partial_path(file)
        if not os.path.lexists(partial):
            return
        try:
            with release_lock(ensure_directory(partial.parent), self.blob_path(file).name):
                with _open_regular(partial, single_link=True) as stream:
                    info = os.fstat(stream.fileno())
                if info.st_size <= file.size and os.path.samestat(info, partial.lstat()):
                    partial.unlink()
                    partial.with_suffix('.ranges').unlink(missing_ok=True)
        except (OSError, ValueError):
            # Keep a busy, changed or non-private entry intact.
            return

    def _import_cached(self, candidates, file, blob, deadline):
        # Avoid linking a mutable third-party cache into our own snapshot. Hash
        # the exact bytes being copied, then publish without replacement.
        for path in candidates:
            try:
                with _open_regular(path) as source:
                    if os.fstat(source.fileno()).st_size != file.size:
                        continue
                    digest = _new_digest(file)
                    descriptor, temporary = tempfile.mkstemp(dir=blob.parent)
                    try:
                        with os.fdopen(descriptor, "wb") as target:
                            remaining = file.size
                            while remaining:
                                self._remaining(deadline)
                                chunk = source.read(min(remaining, _CHUNK))
                                if not chunk:
                                    break
                                digest.update(chunk)
                                target.write(chunk)
                                remaining -= len(chunk)
                        if remaining or digest.hexdigest() != file.digest:
                            continue
                        try:
                            os.link(temporary, blob, follow_symlinks=False)
                        except FileExistsError:
                            self._verify_cached(blob, file, deadline)
                        return True
                    finally:
                        Path(temporary).unlink(missing_ok=True)
            except (FileNotFoundError, NotADirectoryError, PermissionError, ValueError):
                continue
        return False

    @contextmanager
    def _partial(self, blob, file, resume):
        if not resume:
            descriptor, name = tempfile.mkstemp(prefix=".incoming-", dir=blob.parent)
            os.close(descriptor)
            temporary = Path(name)
            try:
                yield temporary
            finally:
                temporary.unlink(missing_ok=True)
            return
        temporary = self.partial_path(file)
        with release_lock(ensure_directory(temporary.parent), blob.name):
            if os.path.lexists(blob):
                # Another process published the blob between lookup and locking.
                yield None
                return
            if not os.path.lexists(temporary):
                temporary.touch(mode=0o600, exist_ok=False)
            yield temporary
            temporary.unlink()
            temporary.with_suffix('.ranges').unlink(missing_ok=True)

    def _download(self, url, output, file, deadline, progress, *, offline, prefix=None, whole=None):
        # A partial is untrusted after every restart. Rehash it and authenticate
        # the final whole file even when the server honors the requested offset.
        size = os.fstat(output.fileno()).st_size
        if size > file.size:
            raise UpstreamError(502, "partial file exceeds pinned size", "UpstreamVerificationError")
        if prefix is not None:
            size = min(size, prefix)
        if offline and size != file.size:
            raise UpstreamError(404, f"file not available offline: {file.path}", "CacheMiss")
        digest = _new_digest(file)
        while output.tell() < size:
            self._remaining(deadline)
            block = output.read(min(_CHUNK, size - output.tell()))
            if not block:
                raise UpstreamError(502, "partial file changed during verification", "UpstreamVerificationError")
            digest.update(block)
        if progress:
            progress(size, file.size)
        if size < file.size:
            with (nullcontext(whole) if whole is not None else self._response(url, deadline, offset=size)) as response:
                if response.status == 206:
                    expected = f"bytes {size}-{file.size - 1}/{file.size}"
                    if response.getheader("Content-Range") != expected:
                        raise UpstreamError(502, "upstream returned an unexpected byte range", "UpstreamVerificationError")
                length = self._content_length(response)
                remaining = file.size - size if response.status == 206 else file.size
                if length is not None and length != remaining:
                    raise UpstreamError(502, "upstream file size differs from pinned metadata", "UpstreamVerificationError")
                if response.status == 200 and size:
                    # The server ignored Range. Use its complete response from byte zero.
                    digest, size = _new_digest(file), 0
                    output.seek(0)
                while True:
                    self._remaining(deadline)
                    block = response.read(min(_CHUNK, file.size + 1 - size))
                    if not block:
                        break
                    size += len(block)
                    if size > file.size:
                        raise UpstreamError(502, "upstream file exceeds its pinned size", "UpstreamVerificationError")
                    digest.update(block)
                    output.write(block)
                    if progress:
                        progress(size, file.size)
        if size < file.size:
            raise UpstreamError(502, "incomplete upstream file", "UpstreamUnavailable")
        if digest.hexdigest() != file.digest:
            if not offline:
                output.truncate(0)
            raise UpstreamError(502, "upstream file failed digest/size verification", "UpstreamVerificationError")
