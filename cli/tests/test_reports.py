"""Portable reports from the same single-turn runner used on the Mac."""
import base64
from contextlib import redirect_stderr, redirect_stdout
import hashlib
import io
import json
from pathlib import Path
import re
import struct
import subprocess
import tempfile
import unittest
from unittest.mock import patch

from modelswarm.cli import main
from modelswarm.completion import EXPECTED_TEXT
from modelswarm.engine import create_file_torrent
from modelswarm.reports import _has_browser, samples


class ReportTests(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory())).resolve()
        self.path = self.root / "tiny-Q4_K_M.gguf"
        self.path.write_bytes(b"GGUF" + struct.pack("<IQQ", 3, 0, 0))
        self.file = {"path": self.path.name, "sha256": hashlib.sha256(self.path.read_bytes()).hexdigest()}
        self.output = self.root / "result.json"
        self.pull = self.enterContext(patch("modelswarm.cli.pull",
                                            return_value={"verified": [self.file], "snapshot": str(self.root)}))
        self.enterContext(patch("modelswarm.runtime.shutil.which", side_effect=lambda name: name))
        self.enterContext(patch("modelswarm.reports.hardware_label", return_value="Test machine"))
        self.enterContext(patch("modelswarm.completion._peak", side_effect=[0.1, 2.5]))
        self.version = "version: 1.1.1-dev (build 13171, commit 88405c1af)"
        self.result = subprocess.CompletedProcess([], 0, "Jupiter [end of text]", (
            "I llama_context: n_ctx_seq = 8192\n"
            "I cmn init: llama threadpool init, n_threads = 12\n"
            "common_perf_print: prompt eval time = 50 ms / 33 tokens (1 ms per token, 740.0 tokens per second)\n"
            "common_perf_print:        eval time = 25 ms / 12 runs (2 ms per token, 47.5 tokens per second)\n"
        ))
        self.enterContext(patch("modelswarm.completion.subprocess.run", side_effect=self.invoke))

    def invoke(self, command, **options):
        if "--version" in command:
            return subprocess.CompletedProcess(command, 0, "", self.version)
        self.prompt_file = Path(command[command.index("-f") + 1])
        self.prompt = self.prompt_file.read_text(encoding="utf-8")
        self.assertNotIn(self.prompt, str(command))
        self.assertIn("--offline", command)
        self.assertEqual(command[command.index("--temp") + 1], "0")
        if isinstance(self.result, Exception):
            raise self.result
        self.commands = [*getattr(self, "commands", []), command]
        self.timeouts = [*getattr(self, "timeouts", []), options.get("timeout")]
        if getattr(self, "refuse_template", False) and "--jinja" not in command:
            return subprocess.CompletedProcess(command, -6, "", "std::runtime_error: this custom template is not supported, try using --jinja")
        return self.result

    def execute(self, *extra, expected=0):
        out, err = io.StringIO(), io.StringIO()
        with redirect_stdout(out), redirect_stderr(err):
            code = main(["run", "some/model", "--context", "8192", "--report", str(self.output), *extra])
        self.assertEqual(code, expected, err.getvalue())
        self.messages = err.getvalue()
        return out.getvalue()

    def test_an_unlisted_chat_template_is_retried_instead_of_reported_as_a_crash(self):
        self.refuse_template = True
        self.assertEqual(self.execute("--sample", "planet-v1"), "Jupiter\n")
        self.assertEqual(["--jinja" in command for command in self.commands], [False, True])
        self.assertEqual(json.loads(self.output.read_text())["verdict"], "works")
        self.output.unlink()
        self.commands, self.refuse_template = [], False
        self.enterContext(patch("modelswarm.completion._peak", return_value=None))
        self.execute("--sample", "planet-v1")
        self.assertEqual(["--jinja" in command for command in self.commands], [False])
        self.output.unlink()
        # An ordinary prompt takes the same path without a report.
        self.commands, self.refuse_template = [], True
        with redirect_stderr(io.StringIO()):
            self.assertEqual(main(["run", "some/model", "--prompt", "hi"]), 0)
        self.assertEqual(["--jinja" in command for command in self.commands], [False, True])

    def test_a_retry_only_gets_what_is_left_of_the_three_minutes(self):
        self.refuse_template = True
        with patch("modelswarm.completion.monotonic", side_effect=[0, 0, 170]):
            self.execute("--sample", "planet-v1")
        self.assertEqual(self.timeouts, [180, 10])

    def test_sample_miss_is_visible_even_without_opening_a_saved_report(self):
        self.result.stdout = "Bin 083 contains 42 nylon spacers. [end of text]"
        self.assertEqual(self.execute("--sample", "inventory-v1"), "Bin 083 contains 42 nylon spacers.\n")
        self.assertIn("Missing expected text", self.messages)
        self.assertIn("34 copper rings", self.messages)
        self.assertNotIn("nylon", self.messages)
        self.assertIn("33 prompt tokens", self.messages)
        self.assertIn("8,192-token context", self.messages)
        self.assertIn("47.5 tokens/s", self.messages)
        self.assertIn("2.5 GiB peak", self.messages)
        self.assertFalse(json.loads(self.output.read_text())["profile"]["sample_match"])

    def test_sample_without_export_measures_without_storing_a_report_or_reading_hardware(self):
        out, err = io.StringIO(), io.StringIO()
        with (redirect_stdout(out), redirect_stderr(err), patch("modelswarm.reports.hardware_label", side_effect=AssertionError),
              patch("modelswarm.reports.create_file_torrent", side_effect=AssertionError)):
            code = main(["run", "some/model", "--sample", "planet-v1"])
        self.assertEqual(code, 0, err.getvalue())
        self.assertEqual(out.getvalue(), "Jupiter\n")
        self.assertIn("Found expected text", err.getvalue())
        self.assertIn("47.5 tokens/s", err.getvalue())
        self.assertNotIn("Saved a private report", err.getvalue())
        self.assertEqual(list(self.root.iterdir()), [self.path])

    def test_redirected_answers_are_utf8_even_with_a_legacy_system_encoding(self):
        self.result.stdout = "Jupiter 🪐 [end of text]"
        with io.TextIOWrapper(io.BytesIO(), encoding="cp1252") as pipe, redirect_stdout(pipe), redirect_stderr(io.StringIO()):
            self.assertEqual(main(["run", "some/model", "--sample", "planet-v1"]), 0)
            pipe.flush()
            self.assertEqual(pipe.buffer.getvalue().decode("utf-8"), "Jupiter 🪐\n")

    def test_report_quantization_matches_the_file_label_in_the_picker(self):
        from modelswarm.reports import _report_header
        for name in ["fp16", "MXFP4_MOE"]:
            file = {**self.file, "path": f"model-{name}.gguf"}
            self.assertEqual(_report_header("llama-completion", self.path, file)["quantization"], name.upper())
        self.assertEqual(_report_header("llama-completion", self.path, {**self.file, "path": "model-IQ3_S-mtp.gguf"})["quantization"], "IQ3_S")

    def test_custom_token_limit_still_reaches_the_runtime(self):
        with patch("modelswarm.runtime.subprocess.run", return_value=subprocess.CompletedProcess([], 0, None, "")) as invoke, redirect_stderr(io.StringIO()):
            self.assertEqual(main(["run", "some/model", "--sample", "planet-v1", "--max-tokens", "27"]), 0)
        command, = invoke.call_args.args
        self.assertEqual(command[command.index("-n") + 1], "27")
        self.assertFalse(self.output.exists())

    def test_both_wordings_of_the_planet_question_keep_their_own_id(self):
        self.assertEqual(set(samples()), set(EXPECTED_TEXT))
        for name in ("planet-v2", "planet-v1"):
            self.enterContext(patch("modelswarm.completion._peak", return_value=None))
            self.execute("--sample", name)
            self.assertEqual(self.prompt, samples()[name])
            profile = json.loads(self.output.read_text())["profile"]
            self.assertEqual((profile["workload"], profile["sample_match"]), (name, True))
            self.output.unlink()

    def test_measured_sample_has_exact_identity_settings_and_no_response_text(self):
        self.assertEqual(self.execute("--sample", "planet-v1", "--gpu-layers", "0", "--cache-type", "q8_0"), "Jupiter\n")
        self.assertEqual(self.prompt, samples()["planet-v1"])
        self.assertFalse(self.prompt_file.exists())
        text = self.output.read_text(encoding="utf-8")
        report = json.loads(text)
        self.assertNotIn("Jupiter", text)
        self.assertNotIn(self.prompt, text)
        self.assertNotIn(str(self.root), text)
        self.assertEqual(report["schema"], "modelswarm.run-report.v1")
        self.assertEqual(report["files"], [{**self.file, "pieces_root": str(create_file_torrent(self.path)[1].layout().root(0))}])
        self.assertEqual(report["quantization"], "Q4_K_M")
        self.assertEqual(report["peak_memory_gib"], 2.5)
        self.assertEqual(report["context_tokens"], 8192)
        self.assertEqual(report["prompt_tokens_per_second"], 740.0)
        self.assertEqual(report["generation_tokens_per_second"], 47.5)
        self.assertEqual(report["profile"], {"workload": "planet-v1", "sample_match": True, "gpu_layers": 0,
                         "backend": "CPU", "effective_context": 8192, "threads": 12,
                         "cache_type": "q8_0", "max_tokens": 128, "temperature": 0, "reasoning": "off",
                         "prompt_tokens": 33, "generation_steps": 12})
        self.assertIn("llama.cpp b13171", report["runtime"])

    def test_custom_prompt_does_not_leave_the_process_or_its_private_file(self):
        self.execute("--prompt", "my private question")
        self.assertFalse(self.prompt_file.exists())
        text = self.output.read_text(encoding="utf-8")
        for secret in ("my private", "Jupiter", "workload", "sample_match"):
            self.assertNotIn(secret, text)

    def test_runtime_setup_failure_is_distinct_from_a_signal_crash(self):
        self.result = subprocess.CompletedProcess([], 1, "", "no backends are loaded")
        self.execute("--sample", "planet-v1", expected=1)
        report = json.loads(self.output.read_bytes())
        self.assertEqual(report["verdict"], "runtime-error")
        self.assertNotIn("sample_match", report["profile"])

    def test_actual_offload_fields_exclude_private_device_descriptions(self):
        self.result.stderr += ("llama_prepare_model_devices: using device MTL0 (private-name)\n"
                               "load_tensors: offloaded 33/33 layers to GPU\n")
        self.execute("--sample", "planet-v1")
        report = json.loads(self.output.read_bytes())
        self.assertEqual(report["profile"]["gpu_layers"], "auto")
        self.assertEqual(report["profile"]["offloaded_layers"], 33)
        self.assertEqual(report["profile"]["backend"], "Metal")
        self.assertNotIn("private-name", str(report))

    def test_cpu_only_runtime_can_print_an_automatic_gpu_layer_count(self):
        # Observed with the b13171 Linux ARM64 CPU plugin in a Debian VM.
        self.result.stderr += ("load_backend: loaded CPU backend from /private/path.so\n"
                               "load_tensors: offloaded 33/33 layers to GPU\n"
                               "load_tensors:   CPU_Mapped model buffer size = 49.23 MiB\n"
                               "load_tensors:   CPU_REPACK model buffer size = 12.56 MiB\n")
        self.execute("--sample", "planet-v1")
        report = json.loads(self.output.read_bytes())
        self.assertNotIn("offloaded_layers", report["profile"])
        self.assertEqual(report["profile"]["backend"], "CPU")

    def test_real_failure_saves_without_inventing_performance(self):
        self.result = subprocess.CompletedProcess([], 1, "", "prompt is too long (9216 tokens, max 8188)")
        self.assertEqual(self.execute("--prompt", "my private question", expected=1), "")
        report = json.loads(self.output.read_bytes())
        self.assertEqual(report["verdict"], "context-limit")
        self.assertEqual(report["profile"]["prompt_tokens"], 9216)
        self.assertNotIn("generation_tokens_per_second", report)
        self.assertNotIn("prompt_tokens_per_second", report)

    def test_version_timeout_is_a_setup_error_without_a_report(self):
        error = subprocess.TimeoutExpired(["llama-completion", "--version"], 10)
        stderr = io.StringIO()
        with patch("modelswarm.reports.subprocess.run", side_effect=error), redirect_stderr(stderr):
            code = main(["run", "some/model", "--sample", "planet-v1", "--report", str(self.output)])
        self.assertEqual(code, 1)
        self.assertIn("llama-completion --version timed out", stderr.getvalue())
        self.assertFalse(self.output.exists())

    def test_timed_out_model_saves_no_unfinished_text(self):
        self.result = subprocess.TimeoutExpired([], 180, output="private")
        self.execute("--sample", "inventory-v1", expected=1)
        text = self.output.read_text(encoding="utf-8")
        self.assertEqual(json.loads(text)["verdict"], "timed-out")
        self.assertNotIn("sample_match", text)
        self.assertNotIn("private", text)

    def share(self, *extra, expected=0, opens=True):
        """The link that --share prints, read back the way the site reads it."""
        out, err = io.StringIO(), io.StringIO()
        with (redirect_stdout(out), redirect_stderr(err), patch("modelswarm.reports._has_browser", return_value=opens),
              patch("modelswarm.reports.webbrowser.open", return_value=True) as browser):
            self.assertEqual(main(["run", "some/model", "--share", *extra]), expected, err.getvalue())
        self.messages = err.getvalue()
        link, = re.findall(r"^https://modelswarm\.org/#/share\?run=([\w-]+)$", self.messages, re.MULTILINE)
        self.assertEqual([call.args for call in browser.call_args_list], [("https://modelswarm.org/#/share?run=" + link,)] if opens else [])
        text = base64.urlsafe_b64decode(link + "=" * (-len(link) % 4)).decode()
        return out.getvalue(), text

    def test_share_asks_the_test_question_and_puts_the_same_report_in_a_link(self):
        answer, text = self.share()
        self.assertEqual(answer, "Jupiter\n")
        self.assertEqual(self.prompt, samples()["planet-v2"])
        report = json.loads(text)
        self.assertEqual((report["profile"]["workload"], report["profile"]["sample_match"]), ("planet-v2", True))
        self.assertEqual(report["hardware"], "Test machine")
        for private in ("Jupiter", self.prompt, str(self.root)):
            self.assertNotIn(private, text)
        self.assertIn("Nothing is posted until you press Publish", self.messages)
        self.assertEqual(list(self.root.iterdir()), [self.path])
        self.enterContext(patch("modelswarm.completion._peak", return_value=None))
        _, text = self.share("--prompt", "my private question", "--report", str(self.output), opens=False)
        self.assertEqual(self.output.read_text(encoding="utf-8"), text)
        self.assertNotIn("private", text)

    def test_share_includes_failed_runs_and_the_graphics_card(self):
        self.result.stderr += ("llama_prepare_model_devices: using device Vulkan0 (NVIDIA GeForce RTX 4070) (0000:01:00.0) - 11000 MiB free\n"
                               "load_tensors: offloaded 33/33 layers to GPU\n")
        with patch("modelswarm.reports.sys.platform", "linux"):
            _, text = self.share()
        self.assertEqual(json.loads(text)["hardware"], "NVIDIA GeForce RTX 4070 · Test machine")
        self.assertNotIn("0000:01", text)
        self.enterContext(patch("modelswarm.completion._peak", return_value=None))
        self.result = subprocess.CompletedProcess([], 1, "", "ggml: failed to allocate buffer")
        answer, text = self.share(expected=1)
        self.assertEqual((answer, json.loads(text)["verdict"]), ("", "out-of-memory"))

    def test_a_remote_or_headless_session_prints_the_link_instead_of_opening_it(self):
        with patch.dict("os.environ", {}, clear=True):
            for platform, variables, expected in (("darwin", {}, True), ("win32", {}, True), ("linux", {}, False), ("linux", {"DISPLAY": ":0"}, True),
                                                  ("linux", {"WAYLAND_DISPLAY": "wayland-0"}, True), ("darwin", {"SSH_CONNECTION": "x"}, False)):
                with patch("modelswarm.reports.sys.platform", platform), patch.dict("os.environ", variables, clear=True):
                    self.assertEqual(_has_browser(), expected, (platform, variables))

    def test_reject_incompatible_options_or_overwrite_before_downloading(self):
        for extra in ([], ["--sample", "planet-v1", "--prompt", "custom"],
                      ["--prompt", "x", "--max-tokens", "72"], ["--prompt", "x", "--runtime", "ollama"]):
            self.execute(*extra, expected=1)
        for extra in (["--runtime", "ollama"], ["--max-tokens", "72"], ["--sample", "planet-v2", "--prompt", "custom"]):
            with redirect_stderr(io.StringIO()):
                self.assertEqual(main(["run", "some/model", "--share", *extra]), 1)
        self.assertFalse(self.output.exists())
        self.output.write_bytes(b"keep")
        self.execute("--sample", "planet-v1", expected=1)
        self.assertEqual(self.output.read_bytes(), b"keep")
        self.pull.assert_not_called()
