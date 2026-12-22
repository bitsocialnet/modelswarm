"""Parallel public GGUF downloads. Offsets are hints, never proof of integrity."""

from concurrent.futures import ThreadPoolExecutor, as_completed
from contextlib import nullcontext
from copy import copy
import os
import struct
import threading

from .cache import _open_regular
from .upstream import UpstreamError, _CHUNK

# Four equal ranges amortize the cost of a separate Hub redirect per request.
# Each slot is eligible for exactly one contiguous suffix, even across restarts.
_COUNT = 4
_CURSORS = struct.Struct("!4Qq")


class _AttemptCancel:
    """Stop sibling requests, including DNS, without cancelling a later retry."""

    def __init__(self, parent):
        self.parent = parent
        self.abort = threading.Event()

    def is_set(self):
        return self.parent.is_set() or self.abort.is_set()


class Ranges:
    def __init__(self, path, output, size):
        self.output = output
        self.size = size
        self.limits = [size * i // _COUNT for i in range(_COUNT + 1)]
        self.next = self.limits[:-1]
        self.stamp = None
        self.whole = False
        self.marker = path.with_suffix(".ranges")
        self.lock = threading.Lock()

    def identity(self):
        info = os.fstat(self.output.fileno())
        return f"{info.st_dev}:{info.st_ino}:{self.size}".encode("ascii")

    def known_gaps(self):
        # Only skip reading a huge incomplete file when the checkpoint is
        # current. On Windows the write time can change again on handle close.
        info = os.fstat(self.output.fileno())
        return (info.st_size == self.size and self.restore()
                and ((os.name != "nt" and info.st_mtime_ns == self.stamp)
                     or (hasattr(info, "st_blocks") and info.st_blocks * 512 < self.size)))

    def restore(self):
        length = os.fstat(self.output.fileno()).st_size
        if length == 0:
            return True
        # A prefix from a normal request (or a sparse file from a peer) belongs
        # to the existing recovery path unless all four cursors are in bounds.
        if length != self.size:
            return False
        try:
            with _open_regular(self.marker, single_link=True) as stream:
                data = stream.read(256)
        except FileNotFoundError:
            return False
        if data[_CURSORS.size:] != self.identity():
            return False
        # A crash between writing a block and updating the marker can leave
        # an older stamp. Resume conservatively from the last saved offsets.
        *cursors, self.stamp = _CURSORS.unpack_from(data)
        if any(not self.limits[i] <= pos <= self.limits[i + 1] for i, pos in enumerate(cursors)):
            return False
        if cursors == self.limits[1:]:
            return False
        self.next = cursors
        return True

    def received(self):
        return sum(self.next) - sum(self.limits[:-1])

    def save(self, marker):
        self.output.flush()
        marker.seek(0)
        stamp = os.fstat(self.output.fileno()).st_mtime_ns
        marker.write(_CURSORS.pack(*self.next, stamp) + self.identity())
        marker.truncate()
        marker.flush()

    def fetch(self, hub, url, file, deadline, progress):
        pending = [i for i in range(_COUNT) if self.next[i] < self.limits[i + 1]]
        if not pending:
            return
        first = pending[0]
        hub = copy(hub)
        hub.cancel = _AttemptCancel(hub.cancel)
        abort = hub.cancel.abort

        def request(i):
            return hub._response(url, deadline, offset=self.next[i], last=self.limits[i + 1] - 1)

        def check(response, i):
            end = self.limits[i + 1]
            if response.status != 206:
                raise UpstreamError(502, "upstream stopped honoring ranges", "UpstreamUnavailable")
            expected = f"bytes {self.next[i]}-{end - 1}/{self.size}"
            if response.getheader("Content-Range") != expected or hub._content_length(response) not in (None, end - self.next[i]):
                raise UpstreamError(502, "upstream returned an unexpected byte range", "UpstreamVerificationError")

        def consume(i, marker, existing=None):
            end = self.limits[i + 1]
            with (nullcontext(existing) if existing is not None else request(i)) as response:
                check(response, i)
                while not abort.is_set():
                    hub._remaining(deadline)
                    data = response.read(min(_CHUNK, end + 1 - self.next[i]))
                    if not data:
                        if self.next[i] != end:
                            raise UpstreamError(502, "incomplete upstream range", "UpstreamUnavailable")
                        return
                    if len(data) > end - self.next[i]:
                        raise UpstreamError(502, "upstream exceeded its byte range", "UpstreamVerificationError")
                    with self.lock:
                        hub._remaining(deadline)
                        if abort.is_set():
                            return
                        self.output.seek(self.next[i])
                        self.output.write(data)
                        self.next[i] += len(data)
                        self.save(marker)
                        if progress:
                            progress(self.received(), self.size)

        # Do not fan out if the server ignores Range. Consume the original
        # response once, without discarding or requesting those bytes again.
        with request(first) as response:
            if response.status == 200:
                self.whole = True
                self.output.seek(0)
                return hub._download(url, self.output, file, deadline, progress, offline=False, prefix=0, whole=response)
            check(response, first)
            if progress:
                progress(self.received(), self.size)
            if not os.path.lexists(self.marker):
                self.marker.touch(mode=0o600, exist_ok=False)
            with _open_regular(self.marker, single_link=True, writable=True) as marker:
                # Establish full length first. A crash must never leave holes
                # that an older client could mistake for a contiguous prefix.
                self.output.truncate(self.size)
                self.save(marker)
                with ThreadPoolExecutor(max_workers=_COUNT) as pool:
                    try:
                        workers = [pool.submit(consume, i, marker, response if i == first else None) for i in pending]
                        for finished in as_completed(workers):
                            finished.result()
                    except BaseException:
                        abort.set()
                        raise
