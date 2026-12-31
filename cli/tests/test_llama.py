"""Offering the pinned llama.cpp build when none is installed. Nothing here touches the network."""
import hashlib
import io
import os
from pathlib import Path
import re
import subprocess
import sys
import tarfile
import tempfile
import threading
import unittest
from unittest.mock import patch
import urllib.error
import zipfile

from modelswarm import llama
from modelswarm.cache import release_lock
from modelswarm.cli import main

ROOT = Path(__file__).parents[2]
SUFFIX = ".exe" if sys.platform == "win32" else ""


class Terminal(io.StringIO):
    def isatty(self):
        return True


class LlamaTests(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory())).resolve()
        self.target = self.root / "llama.cpp" / llama.BUILD
        self.enterContext(patch("modelswarm.llama.folder", return_value=self.target))
        self.enterContext(patch("modelswarm.runtime.shutil.which", return_value=None))
        self.pull = self.enterContext(patch("modelswarm.cli.pull", return_value={}))
        self.launch = self.enterContext(patch("modelswarm.runtime.launch"))
        self.started = subprocess.CompletedProcess([], 0, "", f"version: 1.1.1-dev (build {llama.BUILD[1:]}, commit 88405c1af)")
        self.start = self.enterContext(patch("modelswarm.llama.subprocess.run", side_effect=lambda *_, **__: self.started))
        self.requests = []
        self.serve("macos-arm64.tar.gz")

    def serve(self, name, *, cut=0):
        """Stand in for the release host with a small archive of the same shape."""
        data = io.BytesIO()
        files = {f"{tool}{SUFFIX}": tool.encode() for tool in ("llama-completion", "llama-cli")}
        if name.endswith(".zip"):
            with zipfile.ZipFile(data, "w") as archive:
                for path, content in files.items():
                    archive.writestr(path, content)
        else:
            with tarfile.open(fileobj=data, mode="w:gz") as archive:
                for path, content in files.items():
                    entry = tarfile.TarInfo(f"llama-{llama.BUILD}/{path}")
                    entry.size, entry.mode = len(content), 0o755
                    archive.addfile(entry, io.BytesIO(content))
        content = data.getvalue()
        self.enterContext(patch("modelswarm.llama.build", return_value=(name, len(content), hashlib.sha256(content).hexdigest())))

        def respond(request, timeout):
            self.requests.append(request.full_url)
            return io.BytesIO(content[:len(content) - cut])

        self.enterContext(patch("modelswarm.llama.urllib.request.urlopen", side_effect=respond))

    def run_model(self, *options, typed=None, expected=0):
        stdin, stderr = (io.StringIO(), io.StringIO()) if typed is None else (Terminal(typed), Terminal())
        with patch("sys.stdin", stdin), patch("sys.stderr", stderr):
            self.assertEqual(main(["run", "some/model", *options]), expected, stderr.getvalue())
        return stderr.getvalue()

    def test_enter_installs_the_build_once_and_later_runs_use_it(self):
        for name in ("macos-arm64.tar.gz", "win-vulkan-x64.zip"):
            with self.subTest(name):
                self.serve(name)
                messages = self.run_model(typed="\n")
                self.assertIn("isn't installed yet", messages)
                self.assertEqual(self.requests, [f"https://github.com/ggml-org/llama.cpp/releases/download/{llama.BUILD}/llama-{llama.BUILD}-bin-{name}"])
                # Chat prefers llama-cli. A single prompt prefers llama-completion.
                self.assertEqual(self.launch.call_args.args[1], str(self.target / f"llama-cli{SUFFIX}"))
                self.run_model("--prompt", "hi")
                self.assertEqual(self.launch.call_args.args[1], str(self.target / f"llama-completion{SUFFIX}"))
                self.assertEqual(len(self.requests), 1)
                self.assertEqual({path.name for path in self.target.parent.iterdir()}, {llama.BUILD, llama.BUILD + ".lock"})
                for path in self.target.iterdir():
                    path.unlink()
                self.target.rmdir()
                self.requests.clear()

    def test_a_no_or_an_ended_input_downloads_nothing(self):
        for typed in ("n\n", "later\n", ""):
            self.assertIn("llama.cpp is needed", self.run_model(typed=typed, expected=1))
        self.assertFalse(self.requests)
        self.pull.assert_not_called()

    def test_a_script_must_say_yes(self):
        self.assertIn("Add --yes", self.run_model(expected=1))
        self.assertFalse(self.requests)
        self.run_model("--yes")
        self.assertEqual(len(self.requests), 1)

    def test_offline_and_unknown_systems_only_explain_what_to_install(self):
        self.assertIn("not found on PATH", self.run_model("--offline", "--yes", expected=1))
        with patch("modelswarm.llama.build", return_value=None):
            self.assertIn("not found on PATH", self.run_model("--yes", expected=1))
        self.assertIn("Install Ollama", self.run_model("--runtime", "ollama", "--yes", expected=1))
        self.assertFalse(self.requests)

    def test_an_installed_copy_on_path_comes_first(self):
        with patch("modelswarm.runtime.shutil.which", side_effect=lambda name: "/bin/" + name):
            self.run_model()
        self.assertEqual(self.launch.call_args.args[1], "/bin/llama-cli")
        self.assertFalse(self.requests)

    def test_a_cut_changed_or_failed_download_installs_nothing(self):
        self.serve("macos-arm64.tar.gz", cut=1)
        self.assertIn("does not match", self.run_model("--yes", expected=1))
        with patch("modelswarm.llama.urllib.request.urlopen", side_effect=urllib.error.URLError("no route to host")):
            self.assertIn("no route to host", self.run_model("--yes", expected=1))
        self.assertEqual(list(self.target.parent.iterdir()), [])
        self.pull.assert_not_called()
        self.serve("macos-arm64.tar.gz")
        self.run_model("--yes")

    def test_a_half_deleted_copy_is_replaced(self):
        self.run_model("--yes")
        (self.target / f"llama-cli{SUFFIX}").unlink()
        (self.target / f"llama-completion{SUFFIX}").unlink()
        (self.target / "leftover").touch()
        self.run_model("--yes")
        self.assertEqual(self.launch.call_args.args[1], str(self.target / f"llama-cli{SUFFIX}"))
        self.assertFalse((self.target / "leftover").exists())

    def test_two_first_runs_never_touch_the_folder_together(self):
        self.run_model("--yes")
        ready = threading.Event()
        found = []

        def second():
            ready.set()
            found.append(llama.fetch("llama-cli", yes=True))

        tool = self.target / f"llama-cli{SUFFIX}"
        with patch("sys.stderr", io.StringIO()):
            with release_lock(self.target.parent, llama.BUILD):
                # The first command has cleared a broken copy and has not put the new one in place yet.
                tool.unlink()
                (self.target / "first").touch()
                other = threading.Thread(target=second)
                other.start()
                ready.wait(5)
                other.join(0.6)
                self.assertTrue(other.is_alive())
                self.assertTrue((self.target / "first").exists())
                tool.touch()
            other.join(10)
        self.assertFalse(other.is_alive())
        self.assertEqual(found, [str(tool)])
        # The second command used the finished copy instead of replacing it.
        self.assertTrue((self.target / "first").exists())

    def test_settings_for_another_install_do_not_break_the_first_start(self):
        with patch.dict(os.environ, {"LLAMA_ARG_THREADS": "invalid", "KEEP_ME": "yes"}):
            self.run_model("--yes")
        env = self.start.call_args.kwargs["env"]
        self.assertNotIn("LLAMA_ARG_THREADS", env)
        self.assertEqual(env["KEEP_ME"], "yes")

    def test_a_build_that_does_not_start_is_removed_with_a_reason(self):
        self.started = subprocess.CompletedProcess([], 127, "", "error while loading shared libraries: libgomp.so.1: cannot open")
        self.assertIn("Visual C++" if sys.platform == "win32" else "libgomp1", self.run_model("--yes", expected=1))
        self.assertFalse(self.target.exists())
        self.pull.assert_not_called()

    def test_the_desktop_app_and_the_cli_pin_the_same_builds(self):
        pins = dict(re.findall(r"llama\('llama-(b\d+-bin-[^']+)', '([0-9a-f]{64})'\)", (ROOT / "desktop/inputs.mts").read_text(encoding="utf-8")))
        ours = {f"{llama.BUILD}-bin-{name}": digest for name, _, digest in llama._BUILDS.values()}
        self.assertEqual(len(pins), 3)
        self.assertLessEqual(pins.items(), ours.items())


if __name__ == "__main__":
    unittest.main()
