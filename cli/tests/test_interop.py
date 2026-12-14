"""Seeder readiness in the local cross-client harness."""

from contextlib import redirect_stdout
import io
import os
from pathlib import Path
import runpy
import sys
import time
import unittest


seeder = runpy.run_path(str(Path(__file__).resolve().parents[1] / "interop/check.py"))["seeder"]


@unittest.skipUnless(os.name == "posix", "the interop harness selects on POSIX pipes")
class SeederTests(unittest.TestCase):
    def test_partial_line_cannot_block_the_deadline(self):
        child = "import time; print('partial', end='', flush=True); time.sleep(3)"
        start = time.monotonic()
        with self.assertRaisesRegex(TimeoutError, "Seeder not ready"):
            with seeder([sys.executable, "-B", "-c", child], None, ready_timeout=0.2):
                self.fail("a partial line is not a readiness event")
        self.assertLess(time.monotonic() - start, 2)

    def test_split_event_after_log_line(self):
        child = (
            "import time\n"
            "print('starting\\n{\"event\":\"seed', end='', flush=True)\n"
            "time.sleep(0.05)\n"
            "print('ing\",\"peer\":\"127.0.0.1:1234\"}', flush=True)\n"
            "time.sleep(3)\n"
        )
        with redirect_stdout(io.StringIO()) as out:
            with seeder([sys.executable, "-B", "-c", child], None, ready_timeout=2) as peer:
                self.assertEqual(peer, "127.0.0.1:1234")
        self.assertEqual(out.getvalue(), "starting\n")


if __name__ == "__main__":
    unittest.main()
