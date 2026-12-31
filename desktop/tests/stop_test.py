"""A stop request, or a missing app, ends the real worker process on every system."""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import time
import unittest
from unittest.mock import patch

DESKTOP = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(DESKTOP), str(DESKTOP.parent / "cli/src")]
import worker
from modelswarm.completion import _gpu_names

# Runs worker.main with one step replaced, so no model or network is needed.
HARNESS = """
import json, os, subprocess, sys, time
sys.path[:0] = {paths!r}
import worker
worker.model = lambda _: {{}}  # The pinned files only exist in a packaged app.
{setup}
sys.argv = ["worker.py", "scan-cache", {root!r}, "demo", "--supervised"]
worker.main()
"""


class StopTests(unittest.TestCase):
    def start(self, setup):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        code = HARNESS.format(paths=sys.path[:2], setup=setup, root=self.temp.name)
        child = subprocess.Popen([sys.executable, "-B", "-Xutf8", "-c", code], stdin=subprocess.PIPE, stdout=subprocess.PIPE)
        self.addCleanup(child.stdout.close)
        self.addCleanup(child.kill)
        child.stdin.write(b"null\n")
        child.stdin.flush()
        self.assertEqual(json.loads(child.stdout.readline())["event"], "ready")
        return child

    def test_closing_the_input_interrupts_a_long_wait(self):
        child = self.start("""
import cache_seeding
def wait(*_):
    worker.emit("ready")
    time.sleep(60)
cache_seeding.share = wait
""")
        started = time.monotonic()
        child.stdin.close()
        self.assertEqual(child.wait(10), 130)
        self.assertLess(time.monotonic() - started, 5)

    def test_a_transfer_can_save_its_progress_first(self):
        child = self.start("""
import cache_seeding
def transfer(*_):
    cancel = worker.Cancellation()
    worker.on_stop(lambda *_: cancel.set())
    worker.emit("ready")
    while not cancel.wait(0.05): pass
    worker.emit("saved")
    raise SystemExit(130)
cache_seeding.share = transfer
""")
        child.stdin.close()
        self.assertEqual(json.loads(child.stdout.readline())["event"], "saved")
        self.assertEqual(child.wait(10), 130)

    def test_a_stop_during_the_last_piece_still_prevents_the_run(self):
        child = self.start("""
import cache_seeding
def settle(*_):
    worker.on_stop(lambda *_: None)
    worker.emit("ready")
    deadline = time.monotonic() + 5
    while not worker.stop_requested and time.monotonic() < deadline: time.sleep(0.01)
    worker.on_stop(worker.terminate)
    worker.emit("running")
cache_seeding.share = settle
""")
        child.stdin.close()
        self.assertEqual(child.stdout.read(), b"")
        self.assertEqual(child.wait(10), 130)

    def test_the_model_process_ends_with_the_worker(self):
        child = self.start("""
import cache_seeding
def run(*_):
    # Stands in for llama.cpp. It holds the marker open for as long as it lives.
    code = "import sys, time; f = open(sys.argv[1], 'w'); f.write('x'); f.flush(); time.sleep(60)"
    marker = os.path.join(sys.argv[2], "marker")
    import threading
    def ready():
        while not (os.path.exists(marker) and os.path.getsize(marker)): time.sleep(0.02)
        worker.emit("ready", pid=0)
    threading.Thread(target=ready, daemon=True).start()
    subprocess.run([sys.executable, "-c", code, marker], stdin=subprocess.DEVNULL, capture_output=True, timeout=50)
cache_seeding.share = run
""")
        child.stdin.close()
        self.assertEqual(child.wait(10), 130)
        marker = str(Path(self.temp.name) / "marker")
        if sys.platform == "win32":
            # Windows refuses to delete a file that another process has open.
            deadline = time.monotonic() + 5
            while True:
                try:
                    os.unlink(marker)
                    break
                except PermissionError:
                    self.assertLess(time.monotonic(), deadline, "the model process is still running")
                    time.sleep(0.1)
        else:
            time.sleep(0.2)
            found = subprocess.run(["pgrep", "-f", marker], capture_output=True, text=True).stdout
            self.assertEqual(found, "")

    def test_requests_from_a_test_or_the_packager_need_no_open_pipe(self):
        with patch.object(sys, "argv", ["worker.py", "hardware", "", ""]), patch.object(worker, "emit") as emit, \
                patch.object(worker, "end_children_with_worker", create=True), patch.object(worker, "on_stop"):
            worker.main()
        (event,), found = emit.call_args
        self.assertEqual(event, "hardware")
        self.assertIn(found["kind"], ("cpu", "gpu", "unified"))
        self.assertGreater(found["gib"], 0)


class HardwareLabelTests(unittest.TestCase):
    def label(self, chip, gpu=None):
        with patch.object(worker.sys, "platform", "linux"), patch.dict(os.environ, {"MODELSWARM_CHIP": chip}), \
                patch.object(worker.fit, "_ram", return_value=int(31.2 * 2**30)):
            return worker.hardware_label(gpu)

    def test_a_processor_run_names_the_processor(self):
        self.assertEqual(self.label("AMD Ryzen 7 5800X 8-Core Processor"), "AMD Ryzen 7 5800X 8-Core Processor · 31 GiB RAM")

    def test_a_graphics_card_run_does_not_say_cpu(self):
        # src/lib/hub-feed.ts files a run whose hardware says "CPU" as a processor run.
        label = self.label("Intel(R) Core(TM) i7-8700K CPU @ 3.70GHz", "NVIDIA GeForce RTX 3060")
        self.assertEqual(label, "NVIDIA GeForce RTX 3060 · Intel Core i7-8700K · 31 GiB RAM")

    def test_names_come_from_the_devices_that_ran_the_model(self):
        log = ("0.01 I llama_prepare_model_devices: using device Vulkan0 (AMD Radeon RX 7900 XTX (RADV NAVI31)) (0000:03:00.0) - 24000 MiB free\n"
               "0.02 I llama_prepare_model_devices: using device Vulkan1 (NVIDIA GeForce RTX 3060) (0000:04:00.0) - 12000 MiB free\n"
               "0.03 I llama_prepare_model_devices: using device Vulkan2 (NVIDIA GeForce RTX 3060) (0000:05:00.0) - 12000 MiB free\n")
        self.assertEqual(_gpu_names(log), "AMD Radeon RX 7900 XTX (RADV NAVI31), NVIDIA GeForce RTX 3060")
        self.assertEqual(_gpu_names("no device here"), "")


class DetectionTests(unittest.TestCase):
    INTEL = "  Vulkan0: Intel(R) UHD Graphics 770 (ADL-S GT1) (40890 MiB, 40000 MiB free)\n"
    AMD = "  Vulkan1: AMD Radeon RX 7900 XTX (RADV NAVI31) (24560 MiB, 24000 MiB free)\n"
    LISTING = "Available devices:\n" + INTEL + AMD + "  BLAS: OpenBLAS (0 MiB, 0 MiB free)\n"
    LOG = ("0.00.051.101 D ggml_vulkan: 0 = Intel(R) UHD Graphics 770 (ADL-S GT1) (Intel open-source Mesa driver) | uma: 1 | rebar: 0 | fp16: 1\n"
           "0.00.051.102 D ggml_vulkan: 1 = AMD Radeon RX 7900 XTX (RADV NAVI31) (radv) | uma: 0 | rebar: 1 | fp16: 1\n")

    def detect(self, listing, log, ram):
        with patch.object(worker.fit, "_ram", return_value=ram * 2**30), patch.object(worker.subprocess, "run") as run:
            run.return_value.stdout, run.return_value.stderr = listing.encode(), log.encode()
            return worker.detect_hardware()

    def test_every_card_is_read_by_name_and_memory(self):
        self.assertEqual(worker.graphics_cards(self.LISTING, self.LOG),
                         [("Intel UHD Graphics 770 (ADL-S GT1)", 40890 / 1024, True), ("AMD Radeon RX 7900 XTX (RADV NAVI31)", 24560 / 1024, False)])

    def test_a_separate_card_wins_over_built_in_graphics_with_more_memory(self):
        for end in ("\n", "\r\n"):
            self.assertEqual(self.detect(self.LISTING.replace("\n", end), self.LOG.replace("\n", end), 64),
                             {"kind": "gpu", "chip": "AMD Radeon RX 7900 XTX (RADV NAVI31)", "gib": 24, "ram": 64})

    def test_the_largest_separate_card_sets_the_budget(self):
        second = "  Vulkan2: NVIDIA GeForce RTX 3060 (12288 MiB, 12000 MiB free)\n"
        self.assertEqual(self.detect(self.LISTING + second, self.LOG, 64)["gib"], 24)

    def test_built_in_graphics_alone_use_the_memory_of_the_computer(self):
        # Reported: the reserved part only, about half the memory, and more than the system shows.
        for mib, ram, expected in ((512, 16, 16), (8192, 16, 16), (114688, 32, 112)):
            listing = "Available devices:\n" + self.INTEL.replace("40890", str(mib))
            self.assertEqual(self.detect(listing, self.LOG, ram),
                             {"kind": "unified", "chip": "Intel UHD Graphics 770 (ADL-S GT1)", "gib": expected, "ram": ram})

    def test_no_card_or_no_driver_uses_the_memory_of_the_computer(self):
        self.assertEqual(self.detect("Available devices:\n  (none)\n", "", 32), {"kind": "cpu", "gib": 32, "ram": 32})
        with patch.object(worker.fit, "_ram", return_value=32 * 2**30), \
                patch.object(worker.subprocess, "run", side_effect=subprocess.TimeoutExpired("llama", 10)):
            self.assertEqual(worker.detect_hardware(), {"kind": "cpu", "gib": 32, "ram": 32})


if __name__ == "__main__":
    unittest.main()
