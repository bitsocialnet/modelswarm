"""Local fit tests. Hub metadata and runtime commands never leave this process."""

from contextlib import redirect_stderr, redirect_stdout
import ctypes
import hashlib
import io
import json
import os
from pathlib import Path, PureWindowsPath
import struct
import sys
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import MagicMock, patch

from modelswarm import fit, hub
from modelswarm.cache import check_windows_paths
from modelswarm.cli import fit_text, main
from modelswarm.upstream import PublicHub, UpstreamFile, UpstreamModel


REPO = "fixture/model"
COMMIT = "a" * 40
Q4 = "example-Q4_K_M.gguf"
Q8 = "example-Q8_0.gguf"
F16 = "example-F16.gguf"
GGUF = b"GGUF" + struct.pack("<IQQ", 3, 0, 0)


def qwen():
    # Same pinned sizes and expected choices as scripts/__tests__/model-fit.node-test.ts.
    source = Path(__file__).resolve().parents[2] / "src/data/openface.json"
    records = json.loads(source.read_text(encoding="utf-8"))["entries"]
    repo = next(item for item in records if item["name"] == "Qwen/Qwen3-14B-GGUF")
    files = {f["path"]: UpstreamFile(f["path"], f["bytes"], f["sha256"], "sha256") for f in repo["files"]}
    return UpstreamModel(repo["name"], repo["revision"], files)


class MemoryTests(unittest.TestCase):
    def test_manual_values_do_not_probe_or_accept_ambiguous_units(self):
        with patch.object(fit, "detect", side_effect=AssertionError):
            self.assertEqual(fit.memory("gpu:16"), {"kind": "gpu", "gib": 16, "source": "manual"})
            for spec in ("16", "gpu:0", "gpu:4.5", "cpu:-1", "gpu:4097", "unified:2e3", "8GB"):
                with self.subTest(spec=spec), self.assertRaises(ValueError):
                    fit.memory(spec)

    def test_apple_silicon_and_intel_are_distinguished(self):
        with (patch.object(sys, "platform", "darwin"), patch.object(fit, "_ram", return_value=24 * fit.GIB),
              patch.object(fit, "_metal_gib", return_value=18.0),
              patch.object(fit.platform, "machine", side_effect=["arm64", "x86_64"])):
            self.assertEqual(fit.detect()["kind"], "unified")
            self.assertEqual(fit.detect()["kind"], "cpu")

    def test_apple_budget_follows_the_metal_limit_or_a_safe_share(self):
        # A 48 GiB Mac reports 37.44 GiB to Metal, less than the 80% used before.
        measured = {"kind": "unified", "gib": 48, "source": "test", "gpu_limit_gib": 37.44}
        self.assertEqual(fit.memory_budget(measured), 37.44)
        for gib, budget in ((16, 16 * 2 / 3), (36, 24), (48, 36), (128, 96)):
            self.assertAlmostEqual(fit.memory_budget(fit.memory(f"unified:{gib}")), budget)
        with (patch.object(sys, "platform", "darwin"), patch.object(fit, "_ram", return_value=48 * fit.GIB),
              patch.object(fit, "_metal_gib", side_effect=[37.44, None]),
              patch.object(fit.platform, "machine", return_value="arm64")):
            self.assertEqual(fit.detect()["gpu_limit_gib"], 37.44)
            self.assertNotIn("gpu_limit_gib", fit.detect())

    def test_linux_cpu_obeys_container_limit_and_avoids_gpu_probe(self):
        with (patch.object(sys, "platform", "linux"), patch.object(fit, "_nvidia_gib", side_effect=AssertionError),
              patch.object(os, "sysconf", create=True, side_effect=[16 * 2**20, 4096]),
              patch.object(Path, "read_text", side_effect=[str(8 * fit.GIB), FileNotFoundError])):
            self.assertEqual(fit.detect(cpu_only=True), {"kind": "cpu", "gib": 8, "source": "system RAM"})

    def test_windows_calls_local_memory_status_and_floors_capacity(self):
        def status(pointer):
            words = ctypes.cast(pointer, ctypes.POINTER(ctypes.c_uint64))
            self.assertEqual(words[0], 64)
            words[1] = 12 * fit.GIB + 1024
            return 1

        native = SimpleNamespace(kernel32=SimpleNamespace(GlobalMemoryStatusEx=status))
        with patch.object(sys, "platform", "win32"), patch.object(ctypes, "windll", native, create=True):
            self.assertEqual(fit.detect(cpu_only=True)["gib"], 12)

    def test_single_gpu_is_detected_without_summing_multiple_or_masked_devices(self):
        with (patch.object(sys, "platform", "linux"), patch.dict(os.environ, {}, clear=True),
              patch.object(fit, "_ram", return_value=24 * fit.GIB), patch.object(fit.shutil, "which", return_value="nvidia-smi"),
              patch.object(fit.subprocess, "run", side_effect=[SimpleNamespace(stdout="16917\n"),
                    SimpleNamespace(stdout="8192\n8192\n"), OSError("unavailable")]) as query):
            self.assertEqual(fit.memory("auto")["gib"], 16)
            self.assertEqual(fit.memory("auto")["kind"], "cpu")
            self.assertEqual(fit.memory("auto")["kind"], "cpu")
            os.environ["CUDA_VISIBLE_DEVICES"] = ""
            self.assertEqual(fit.memory("auto")["kind"], "cpu")
            self.assertEqual(query.call_count, 3)
            self.assertEqual(query.call_args.kwargs["timeout"], 3)


class FitTests(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory())).resolve()
        self.enterContext(patch.object(Path, "home", return_value=self.root))
        self.enterContext(patch.dict(os.environ, {"HF_HUB_CACHE": str(self.root / "hf"), "OLLAMA_MODELS": str(self.root / "ollama")}))
        self.client = PublicHub(self.root)
        self.enterContext(patch.object(hub, "PublicHub", return_value=self.client))
        self.enterContext(patch.object(self.client, "_connect", side_effect=AssertionError("network access")))
        self.metadata = self.enterContext(patch.object(self.client, "metadata"))
        self.enterContext(patch("modelswarm.runtime.executable", return_value="llama-completion"))
        self.launch = self.enterContext(patch("modelswarm.runtime.launch"))
        self.payloads = {Q4: GGUF, Q8: GGUF + b"x", F16: GGUF + b"yy", "mmproj-Q8_0.gguf": GGUF + b"zzz"}
        self.files = {path: UpstreamFile(path, len(data), hashlib.sha256(data).hexdigest(), "sha256")
                      for path, data in self.payloads.items()}
        self.metadata.return_value = UpstreamModel(REPO, COMMIT, self.files)

    def command(self, *args, expected=0):
        out, err = io.StringIO(), io.StringIO()
        with redirect_stdout(out), redirect_stderr(err):
            code = main([*args, "--cache-dir", str(self.root)])
        self.assertEqual(code, expected, out.getvalue() + err.getvalue())
        if args[0] == "run":
            self.assertFalse(out.getvalue())
            return err.getvalue()
        return json.loads(out.getvalue())

    def cache(self, name):
        blob = self.client.blob_path(self.files[name])
        blob.parent.mkdir(parents=True, exist_ok=True)
        blob.write_bytes(self.payloads[name])
        return blob

    def test_metadata_only_fit_matches_web_header_estimates(self):
        model = self.metadata.return_value = qwen()
        with patch.object(self.client, "obtain", side_effect=AssertionError("payload transfer")):
            for memory, context, precision, variant, kv in [
                ("gpu:16", 4096, "f16", "Q6_K", 0.625), ("gpu:16", 32768, "f16", "Q4_K_M", 5),
                ("gpu:16", 32768, "q4_0", "Q6_K", 5 * 18 / 64), ("unified:16", 4096, "f16", "Q4_K_M", 0.625),
            ]:
                result = self.command("fit", model.repo, "--memory", memory, "--context", str(context), "--cache-type", precision)
                self.assertIn(variant, result["file"]["path"])
                self.assertEqual(result["kv_gib"], kv)
                self.assertFalse(result["rough"])
                self.assertEqual(result["revision"], model.commit)
            suggestion = self.command("fit", model.repo, "--memory", "gpu:64", "--context", "65536")
            self.assertEqual(suggestion["context"], 32768)
            self.assertIn("Reduced from 65536", suggestion["explanation"])
            self.command("fit", model.repo, "--memory", "gpu:2", expected=1)
        self.launch.assert_not_called()

    def test_an_extra_variant_cannot_win_by_underestimating_the_cache(self):
        model = self.metadata.return_value = qwen()
        extra = UpstreamFile("Qwen3-14B-Q5_K_M.gguf", 10514569568,
                             "e7c9aba1129ca2936be9eca01419d9f86af40e08caa01230d5574b34d08e3e31", "sha256")
        model.files[extra.path] = extra
        args = ["fit", model.repo, "--context", "32768"]
        self.assertEqual(self.command(*args, "--memory", "gpu:16")["file"]["path"], "Qwen3-14B-Q4_K_M.gguf")
        plan = self.command(*args, "--memory", "gpu:17", "--file", extra.path)
        self.assertEqual(plan["kv_gib"], 5)
        self.assertFalse(plan["rough"])
        wrong_size = UpstreamFile(extra.path, extra.size + 1, extra.digest, extra.algorithm)
        _, estimate = fit.recommend(model, [wrong_size], fit.memory("gpu:17"), 32768, "f16")
        self.assertTrue(estimate["rough"])

    def test_common_formats_win_at_equal_precision_before_larger_specialized_variants(self):
        files = [UpstreamFile(f"demo-{q}.gguf", size, "a" * 64, "sha256") for q, size in [
            ("Q6_K", 3000), ("UD-Q8_K_XL", 5700), ("Q8_0", 4500), ("F16", 8100)]]
        choose = lambda options: fit.recommend(self.metadata.return_value, options, fit.memory("gpu:16"), 2048, "f16")[0]
        self.assertEqual(choose(files), files[2])
        self.assertEqual(choose(files[:2]), files[1])
        # An MTP marker after the quantization does not hide it.
        for name in ("demo-Q8_0-mtp.gguf", "demo-Q8_0-MTP-00001-of-00002.gguf"):
            mtp = UpstreamFile(name, 4500, "b" * 64, "sha256")
            self.assertEqual(choose([files[0], mtp]), mtp)
        # At the same quantization the plain file wins, though the extra head makes the other larger.
        for name in ("demo-Q8_0-mtp.gguf", "demo-MTP-Q8_0.gguf", "demo-Q8_0-MTP-00001-of-00002.gguf"):
            mtp = UpstreamFile(name, 4700, "b" * 64, "sha256")
            self.assertEqual(choose([mtp, files[2]]), files[2])

    def test_standard_variants_first_and_header_requires_an_exact_pin(self):
        self.assertEqual(self.command("fit", REPO, "--memory", "gpu:16")["file"]["path"], Q8)
        for name in (Q4, "model.UD-IQ4_XS.gguf", "folder/q5_k_s.GGUF", "file-Q6_K.gguf"):
            self.assertTrue(fit.STANDARD.search(name))
        for name in (F16, "model-Q3_K_S.gguf", "model-Q8_0-extra.gguf"):
            self.assertFalse(fit.STANDARD.search(name))
        model = qwen()
        file = next(iter(model.files.values()))
        other = UpstreamFile(file.path, file.size, COMMIT + "b" * 24, "sha256")
        _, plan = fit.recommend(model, [other], fit.memory("gpu:32"), 4096, "q8_0")
        self.assertTrue(plan["rough"])
        self.assertEqual(plan["kv_gib"], 0.5 * 34 / 64)

    def test_cache_and_recurrent_allocations_match_offline_llama_cpp_b13171(self):
        catalogue = json.loads(Path(__file__).resolve().parents[2].joinpath("src/data/openface.json").read_bytes())
        for repo, expected, recurrent in [
            ("unsloth/Qwen3.5-4B-GGUF", [64, 256, 1024, 6.75, 136], 50.25),
            ("unsloth/gemma-4-E2B-it-GGUF", [24, 60, 204, 3.796875, 31.875], 0),
        ]:
            source = next(item for item in catalogue["entries"] if item["name"] == repo)
            item = source["files"][0]
            file = UpstreamFile(item["path"], item["bytes"], item["sha256"], "sha256")
            model = UpstreamModel(repo, source["revision"], {file.path: file})
            for (length, precision), mib in zip([(2048, "f16"), (8192, "f16"), (32768, "f16"),
                                                 (513, "q4_0"), (8192, "q8_0")], expected, strict=True):
                with self.subTest(repo=repo, length=length, precision=precision):
                    _, plan = fit.recommend(model, [file], fit.memory("unified:16"), length, precision)
                    self.assertEqual(plan["kv_gib"] * 1024, mib)
                    self.assertEqual(plan["recurrent_gib"] * 1024, recurrent)
                    self.assertAlmostEqual(plan["required_gib"], file.size / 2**30 + (mib + recurrent) / 1024 + 0.5)

    def test_probe_matches_repo_case_but_preserves_filename_and_revision(self):
        model = qwen()
        item = next(iter(model.files.values()))
        alias = UpstreamModel(model.repo.swapcase(), model.commit, model.files)
        def plan(source, file):
            return fit.recommend(source, [file], fit.memory("gpu:64"), 65536, "f16")[1]

        self.assertEqual(plan(alias, item)["context"], 32768)
        self.assertFalse(plan(alias, item)["rough"])
        renamed = UpstreamFile(item.path.swapcase(), item.size, item.digest, item.algorithm)
        self.assertTrue(plan(alias, renamed)["rough"])
        self.assertTrue(plan(UpstreamModel(alias.repo, COMMIT, alias.files), item)["rough"])

    def test_context_wins_over_variant_and_automatic_reduction_is_explicit(self):
        large = UpstreamFile(Q4, int(0.8 * fit.GIB), "a" * 64, "sha256")
        small = UpstreamFile(F16, int(0.7 * fit.GIB), "b" * 64, "sha256")
        model, capacity = self.metadata.return_value, fit.memory("gpu:2")
        choice, plan = fit.recommend(model, [large, small], capacity, 2048, "f16")
        self.assertEqual((choice, plan["context"]), (small, 2048))
        _, plan = fit.recommend(model, [large], capacity, 2048, "f16")
        self.assertEqual(plan["context"], 1024)

    def test_run_refuses_to_change_context_file_or_digest(self):
        model = self.metadata.return_value = qwen()
        largest = max(model.files.values(), key=lambda file: file.size)
        with patch.object(self.client, "obtain", side_effect=AssertionError("payload transfer")):
            for flags in (["--file", largest.path], ["--sha256", largest.digest], ["--context", "65536"]):
                self.command("run", model.repo, "--fit", "gpu:16", *flags, expected=1)
        self.launch.assert_not_called()

    def test_long_sample_selects_a_useful_context_and_respects_an_explicit_limit(self):
        self.cache(Q4)
        args = ["run", REPO, "--offline", "--sample", "inventory-v1"]
        for flags, expected in [([], 8192), (["--fit", "cpu:8"], 8192), (["--fit", "gpu:2"], 4096),
                                (["--fit", "cpu:8", "--context", "1024"], 1024)]:
            self.command(*args, *flags)
            self.assertEqual(self.launch.call_args.args[0].context, expected)

    def test_auto_fit_rejects_a_context_known_to_be_too_short_for_the_inventory(self):
        file = UpstreamFile(Q4, fit.GIB // 4, self.files[Q4].digest, "sha256")
        self.metadata.return_value = UpstreamModel(REPO, COMMIT, {Q4: file})
        with patch.object(self.client, "obtain", side_effect=AssertionError("unexpected weight transfer")):
            self.assertIn("inventory-v1", self.command("run", REPO, "--fit", "cpu:3", "--sample", "inventory-v1", expected=1))
        self.launch.assert_not_called()

    def test_offline_run_prefers_present_blobs_and_rechecks_every_byte(self):
        blob = self.cache(Q4)
        message = self.command("run", REPO, "--fit", "cpu:16", "--offline")
        self.assertIn("in local caches", message)
        args, _, result = self.launch.call_args.args
        self.assertEqual((args.context, args.gpu_layers, result["files"]), (2048, 0, [Q4]))
        self.command("run", REPO, "--fit", "gpu:16", "--offline", "--file", Q8, expected=1)
        blob.write_bytes(bytes(len(GGUF)))
        self.command("run", REPO, "--fit", "gpu:16", "--offline", expected=1)
        self.assertEqual(self.launch.call_count, 1)

    def test_unfinished_high_precision_file_does_not_hide_working_offline_variant(self):
        self.cache(Q4)
        larger = self.files[Q8]
        part = self.client.partial_path(larger)
        part.parent.mkdir(parents=True)
        incomplete = bytes(larger.size)
        part.write_bytes(incomplete)
        self.command("run", REPO, "--fit", "cpu:16", "--offline")
        self.assertEqual(self.launch.call_args.args[2]["files"], [Q4])
        self.assertEqual(part.read_bytes(), incomplete)
        self.command("run", REPO, "--fit", "cpu:16", "--offline", "--file", Q8, expected=1)
        self.launch.assert_called_once()

    def test_offline_fit_needs_no_space_for_unavailable_weights(self):
        self.cache(Q4)
        part = self.client.partial_path(self.files[Q8])
        part.parent.mkdir(parents=True)
        part.write_bytes(GGUF[:4])
        with patch("modelswarm.upstream.shutil.disk_usage", return_value=SimpleNamespace(free=0)):
            self.command("run", REPO, "--fit", "cpu:16", "--offline")
        self.assertEqual(self.launch.call_args.args[2]["files"], [Q4])
        self.assertEqual(part.read_bytes(), GGUF[:4])

    def test_offline_fit_recovers_only_complete_verified_partials(self):
        item = self.files[Q4]
        part = self.client.partial_path(item)
        part.parent.mkdir(parents=True)
        args = ["run", REPO, "--fit", "gpu:16", "--offline"]
        for data in (GGUF[:-1], GGUF + b"x", bytes(item.size)):
            part.write_bytes(data)
            self.command(*args, expected=1)
            self.assertFalse(self.client.blob_path(item).exists())
            self.launch.assert_not_called()
        part.write_bytes(GGUF)
        self.command(*args)
        self.assertFalse(part.exists())
        self.assertEqual(self.client.blob_path(item).read_bytes(), GGUF)
        self.assertEqual(self.launch.call_args.args[2]["files"], [Q4])

    def test_fit_reads_memory_by_default_and_prints_the_command_to_run(self):
        capacity = {"kind": "gpu", "gib": 16, "source": "NVIDIA VRAM"}
        with patch.object(fit, "detect", return_value=capacity):
            result = self.command("fit", REPO, "--offline")
        self.assertEqual(result["memory"], capacity)
        text = fit_text({**result, "context": 1024})
        self.assertIn(f"modelswarm run {REPO} --revision {result['revision']} --file={Q8} --context 1024 --prompt", text)
        self.assertIn("reduced from 2,048 to fit", text)
        dashed = fit_text({**result, "file": {**result["file"], "path": "-demo-Q8_0.gguf"}})
        self.assertIn(" --file=-demo-Q8_0.gguf --context", dashed)

    def test_the_suggested_command_keeps_what_the_estimate_assumed(self):
        text = fit_text(self.command("fit", REPO, "--offline", "--memory", "cpu:16", "--cache-type", "q4_0"))
        self.assertIn(" --gpu-layers 0 --cache-type q4_0 --prompt", text)

    def test_detect_uses_only_metadata_but_auto_run_requires_available_bytes(self):
        capacity = {"kind": "gpu", "gib": 16, "source": "NVIDIA VRAM"}
        with patch.object(fit, "detect", return_value=capacity):
            estimate = self.command("fit", REPO, "--detect", "--offline")
            self.assertEqual((estimate["memory"], estimate["file"]["path"]), (capacity, Q8))
            self.assertNotIn("cache_dir", estimate)
            self.assertIn("available offline", self.command("run", REPO, "--fit", "auto", "--offline", expected=1))
            self.launch.assert_not_called()
            external = self.root / "hf/models--fixture--model/blobs" / self.files[Q4].digest
            external.parent.mkdir(parents=True)
            external.write_bytes(self.payloads[Q4])
            self.command("run", REPO, "--fit", "auto", "--offline")
            self.assertEqual(self.launch.call_args.args[2]["files"], [Q4])
            self.assertFalse(external.samefile(self.client.blob_path(self.files[Q4])))

    def test_file_url_and_pinned_sha_win_even_with_more_popular_variants(self):
        for name in (F16, Q8):
            self.cache(name)
        url = f"https://huggingface.co/{REPO}/resolve/{COMMIT}/{F16}"
        for ref, extra in ((url, []), (REPO, ["--sha256", self.files[F16].digest])):
            self.command("run", ref, "--fit", "gpu:16", "--context", "3072", "--offline", *extra)
            args, _, result = self.launch.call_args.args
            self.assertEqual((args.context, result["files"]), (3072, [F16]))

    def test_invalid_sources_guesses_and_conflicting_offload_fail_before_resolution(self):
        with patch.object(fit, "detect", side_effect=AssertionError("unexpected hardware inspection")):
            for args in (["run", "model.modelswarm", "--publisher", "peer", "--fit", "auto"],
                         ["run", "pkc://peer/model", "--fit", "auto"], ["fit", REPO, "--memory", "auto"],
                         ["run", REPO, "--fit", "gpu:8", "--gpu-layers", "0"],
                         ["run", REPO, "--fit", "cpu:8", "--gpu-layers", "5"]):
                self.command(*args, expected=1)
        with patch.object(fit, "_ram", side_effect=OSError), patch.object(fit, "_nvidia_gib", return_value=None):
            self.assertIn("could not detect", self.command("fit", REPO, "--detect", expected=1)["error"])
        self.metadata.assert_not_called()
        self.launch.assert_not_called()

    def test_default_selection_recognizes_a_unique_nested_quantization(self):
        self.cache(Q4)
        nested = UpstreamFile("weights/Q4_K_M.gguf", len(GGUF), self.files[Q4].digest, "sha256")
        choices = {nested.path: nested, Q8: self.files[Q8]}
        self.metadata.return_value = UpstreamModel(REPO, COMMIT, choices)
        self.command("run", REPO, "--offline")
        self.assertEqual(self.launch.call_args.args[2]["files"], [nested.path])
        choices[Q4] = self.files[Q4]
        self.assertIn("multiple GGUF", self.command("run", REPO, "--offline", expected=1))
        self.launch.assert_called_once()

    def test_run_without_fit_keeps_the_existing_context_default(self):
        self.cache(Q4)
        self.command("run", REPO, "--file", Q4, "--offline")
        args = self.launch.call_args.args[0]
        self.assertEqual(args.context, 4096)

    def test_windows_refuses_only_known_unsupported_long_snapshot_paths(self):
        root = PureWindowsPath("C:/cache")
        long = PureWindowsPath("C:/cache") / ("x" * 222) / COMMIT
        registry = MagicMock()
        with patch.object(sys, "platform", "win32"), patch.dict(sys.modules, {"winreg": registry}):
            registry.QueryValueEx.return_value = (0, 4)
            check_windows_paths([root / Q4])
            check_windows_paths([PureWindowsPath("\\\\?\\" + str(long)) / Q4])
            with self.assertRaisesRegex(ValueError, "--cache-dir"):
                check_windows_paths([long / Q4])
            registry.QueryValueEx.return_value = (1, 4)
            check_windows_paths([long / Q4])
            registry.QueryValueEx.side_effect = PermissionError
            check_windows_paths([long / Q4])

    def test_windows_path_failure_precedes_payload_request(self):
        registry = MagicMock()
        registry.QueryValueEx.return_value = (0, 4)
        self.client.cache = self.root / ("x" * 200)
        with (patch.object(sys, "platform", "win32"), patch.dict(sys.modules, {"winreg": registry}),
              patch.object(self.client, "obtain", side_effect=AssertionError("payload transfer"))):
            message = self.command("run", REPO, "--fit", "gpu:16", expected=1)
            self.assertIn("--cache-dir", message)
            self.launch.assert_not_called()
