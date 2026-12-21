"""Exercise the range scheduler against a plain HTTP server with a pinned GGUF."""

import os
from pathlib import Path
import socket
import tempfile
import threading
import unittest
from unittest.mock import patch

from modelswarm.upstream import PublicHub, UpstreamError
from test_upstream import public_hub_fixture


MIB = 1024 * 1024
NAME = "nested/weights-Q4_K_M.gguf"
PAYLOAD = b"GGUF" + bytes(range(251)) * 35000
SIZE = len(PAYLOAD)
LIMITS = [i * SIZE // 4 for i in range(5)]


class RangeTests(unittest.TestCase):
    def setUp(self):
        self.enterContext(patch("modelswarm.upstream._PARALLEL_MIN", MIB))
        self.cache = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.url, self.state = self.enterContext(public_hub_fixture({NAME: PAYLOAD}, [NAME]))
        self.client = PublicHub(self.cache, self.url)
        self.file = self.client.metadata(self.state.repo).files[NAME]
        self.partial = self.client.partial_path(self.file)
        self.marker = self.partial.with_suffix(".ranges")
        self.blob = self.client.blob_path(self.file)

    def obtain(self, **kwargs):
        return self.client.obtain(self.state.repo, self.state.commit, NAME, resume=True, **kwargs)[0]

    def requests(self):
        return [item["headers"].get("Range") for item in self.state.requests if "/resolve/" in item["path"]]

    def assert_complete(self, path):
        self.assertEqual(path, self.blob)
        self.assertEqual(path.read_bytes(), PAYLOAD)
        self.assertFalse(self.partial.exists())
        self.assertFalse(self.marker.exists())

    def test_four_disjoint_ranges_cover_an_uneven_file(self):
        done = []
        self.assert_complete(self.obtain(progress=lambda count, total: done.append(count)))
        expected = [f"bytes={start}-{end - 1}" for start, end in zip(LIMITS, LIMITS[1:])]
        self.assertCountEqual(self.requests(), expected)
        self.assertEqual(done[0], 0)
        self.assertEqual(done[-1], SIZE)
        self.assertEqual(sorted(set(done)), done)

    def test_cancellation_resumes_each_missing_suffix_after_an_offline_check(self):
        def cancel(count, total):
            if count >= 3 * MIB:
                self.client.cancel.set()
                done.append(count)

        done = []
        with self.assertRaisesRegex(UpstreamError, "cancelled"):
            self.obtain(progress=cancel)
        self.assertEqual(len(done), 1)
        self.assertTrue(self.marker.is_file())
        self.assertFalse(self.blob.exists())
        self.assertEqual(self.partial.stat().st_size, SIZE)
        self.client = PublicHub(self.cache, self.url)
        self.client.metadata(self.state.repo, self.state.commit, persist=True)
        self.state.requests.clear()
        with self.assertRaisesRegex(UpstreamError, "offline"):
            self.obtain(offline=True)
        self.assertFalse(self.requests())
        seen = []
        self.assert_complete(self.obtain(progress=lambda count, total: seen.append(count)))
        self.assertEqual(seen[0], done[0])
        spans = [tuple(map(int, value.removeprefix("bytes=").split("-"))) for value in self.requests()]
        self.assertEqual(sum(last + 1 - first for first, last in spans), SIZE - done[0])

    def test_ignored_first_range_consumes_one_whole_response(self):
        self.state.ranges = "ignore"
        self.assert_complete(self.obtain())
        self.assertEqual(self.requests(), [f"bytes=0-{LIMITS[1] - 1}"])

    def test_mismatched_range_stops_before_requesting_more(self):
        self.state.ranges = "mismatch"
        with self.assertRaisesRegex(UpstreamError, "unexpected byte range"):
            self.obtain()
        self.assertFalse(self.blob.exists())
        self.assertEqual(self.partial.stat().st_size, 0)
        self.assertEqual(len(self.requests()), 1)

    def test_bad_digest_never_promotes_and_fresh_retry_succeeds(self):
        self.state.payload_overrides[NAME] = PAYLOAD[:-1] + b"!"
        with self.assertRaisesRegex(UpstreamError, "digest"):
            self.obtain()
        self.assertFalse(self.blob.exists())
        self.assertEqual(self.partial.stat().st_size, 0)
        self.state.payload_overrides.clear()
        self.assert_complete(self.obtain())

    def test_normal_prefix_is_preserved_and_not_split(self):
        self.partial.parent.mkdir(parents=True)
        self.partial.write_bytes(PAYLOAD[:MIB])
        self.assert_complete(self.obtain())
        self.assertEqual(self.requests(), [f"bytes={MIB}-"])

    def test_a_dropped_connection_does_not_require_other_bytes_again(self):
        # The first data block arrives but the connection goes away before
        # the end of its declared range.
        self.state.truncate_first_range = MIB
        seen = []
        self.assert_complete(self.obtain(progress=lambda count, _: seen.append(count)))
        self.assertIn(f"bytes={MIB}-{LIMITS[1] - 1}", self.requests())
        self.assertEqual(seen, sorted(seen))
        self.assertEqual(seen[-1], SIZE)

    def test_changed_range_support_can_still_finish_without_more_parallel_attempts(self):
        self.state.ranges = "first-only"
        self.assert_complete(self.obtain())
        self.assertLessEqual(len(self.requests()), 5)

    def test_partial_replaced_by_another_source_cannot_reuse_stale_offsets(self):
        with self.assertRaisesRegex(UpstreamError, "cancelled"):
            self.obtain(progress=lambda count, _: count and self.client.cancel.set())
        other = self.cache / "from-peer"
        other.write_bytes(bytes(SIZE))
        other.replace(self.partial)
        self.client.cancel.clear()
        self.state.requests.clear()
        self.assert_complete(self.obtain())
        self.assertEqual(self.requests(), [None])

    def test_sibling_failure_interrupts_a_blocked_resolver_without_poisoning_the_client(self):
        real_resolve = socket.getaddrinfo
        blocked, release, expired = threading.Event(), threading.Event(), threading.Event()
        self.client.metadata(self.state.repo, self.state.commit)

        def resolve(*args, **kwargs):
            if blocked.is_set():
                return real_resolve(*args, **kwargs)
            if self.requests():
                blocked.set()
                if not release.wait(5):
                    expired.set()
            return real_resolve(*args, **kwargs)

        def interrupt(done, total):
            if done and blocked.wait(timeout=1):
                raise ValueError("progress callback stopped transfer")

        try:
            with patch("modelswarm.upstream.socket.getaddrinfo", side_effect=resolve):
                with self.assertRaisesRegex(ValueError, "stopped transfer"):
                    self.obtain(progress=interrupt)
                self.assertTrue(blocked.is_set())
                self.assertFalse(expired.is_set())
        finally:
            release.set()
        self.assertFalse(self.client.cancel.is_set())
        self.assert_complete(self.obtain())

    def test_swarm_stall_resumes_only_the_hole_and_preserves_verified_ranges(self):
        from modelswarm.ranges import Ranges
        self.partial.parent.mkdir(parents=True)
        with self.partial.open("w+b") as output, self.marker.open("wb") as marker:
            ranges = Ranges(self.partial, output, SIZE)
            output.write(PAYLOAD[:LIMITS[1]])
            output.seek(LIMITS[2])
            output.write(PAYLOAD[LIMITS[2]:])
            ranges.next = [LIMITS[1], LIMITS[1], LIMITS[3], SIZE]
            ranges.save(marker)

        def stall(path, deadline):
            self.assertEqual(path, self.partial)
            return self.client.file_url(self.state.repo, self.state.commit, NAME), LIMITS[1]

        blob, _ = self.client.obtain_pinned(self.file, progress=None, reuse=(), receive=stall)
        self.assert_complete(blob)
        self.assertEqual(self.requests(), [f"bytes={LIMITS[1]}-{LIMITS[2] - 1}"])

    def test_crash_before_last_checkpoint_recovers_a_completed_file_offline(self):
        with self.assertRaisesRegex(UpstreamError, "cancelled"):
            self.obtain(progress=lambda count, _: count and self.client.cancel.set())
        self.client.cancel.clear()
        self.state.requests.clear()
        with self.partial.open("r+b") as output:
            output.write(PAYLOAD)
        # Simulate the last write after a persisted checkpoint, even on a
        # filesystem with a coarse modification timestamp.
        os.utime(self.partial, (100, 100))
        blob, _ = self.client.obtain_local(self.file, progress=None, reuse=())
        self.assert_complete(blob)
        self.assertFalse(self.requests())

    def test_crash_during_the_next_block_preserves_persisted_progress(self):
        done = []

        def stop(count, _):
            if count:
                done.append(count)
                self.client.cancel.set()

        with self.assertRaisesRegex(UpstreamError, "cancelled"):
            self.obtain(progress=stop)
        self.client.cancel.clear()
        self.state.requests.clear()
        with self.partial.open("r+b") as output:
            output.write(PAYLOAD[:128])
        os.utime(self.partial, (100, 100))
        self.assert_complete(self.obtain())
        spans = [tuple(map(int, value.removeprefix("bytes=").split("-"))) for value in self.requests()]
        self.assertEqual(sum(last + 1 - first for first, last in spans), SIZE - done[0])

    def test_transient_error_followed_by_denial_stops_retry(self):
        self.state.truncate_first_range = MIB
        self.state.deny_from = MIB
        with self.assertRaises(UpstreamError) as raised:
            self.obtain()
        self.assertEqual(raised.exception.status, 403)
        self.assertFalse(self.blob.exists())
        self.assertEqual(self.requests().count(f"bytes={MIB}-{LIMITS[1] - 1}"), 1)
        self.state.deny_from = None
        self.assert_complete(self.obtain())

    def test_broken_checkpoint_falls_back_to_a_full_download(self):
        self.partial.parent.mkdir(parents=True)
        self.partial.write_bytes(bytes(SIZE))
        self.marker.write_bytes(b"\xff" * 32)
        self.assert_complete(self.obtain())
        self.assertEqual(self.requests(), [None])

    def test_does_not_write_through_an_aliased_checkpoint(self):
        self.partial.parent.mkdir(parents=True)
        old = self.cache / "unrelated"
        old.write_bytes(b"unrelated content")
        self.marker.hardlink_to(old)
        with self.assertRaisesRegex(ValueError, "private file"):
            self.obtain()
        self.assertFalse(self.blob.exists())
        self.assertEqual(old.read_bytes(), b"unrelated content")
