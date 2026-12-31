"""Shared single-turn options for the native llama-completion client."""
import math
import os
from pathlib import Path
import re
import struct
import subprocess
import sys
import tempfile
from time import monotonic


EXPECTED_TEXT = {"planet-v2": "Jupiter", "planet-v1": "Jupiter", "inventory-v1": "34 copper rings"}


# b13171's built-in ChatML fallback ignores --reasoning off on Qwen3.5.
# Use the model's text-only, non-thinking turn suffix. No user text is
# interpolated into the template, nor is a template loaded from a model card.
_QWEN35 = (
    "{% for message in messages %}"
    "{{ '<|im_start|>' + message.role + '\\n' + message.content + '<|im_end|>\\n' }}"
    "{% endfor %}"
    "{% if add_generation_prompt %}{{ '<|im_start|>assistant\\n<think>\\n\\n</think>\\n\\n' }}{% endif %}"
)
# The bundled llama-completion cannot parse Gemma 4's multimodal template
# in its default mode. Use the text turn boundaries and omit the thinking flag.
_GEMMA4 = (
    "{% for message in messages %}"
    "{{ '<|turn>' + ('model' if message.role == 'assistant' else message.role) + '\\n' + message.content + '<turn|>\\n' }}"
    "{% endfor %}"
    "{% if add_generation_prompt %}{{ '<|turn>model\\n' }}{% endif %}"
)
_TEMPLATES = {b"qwen35": _QWEN35, b"qwen35moe": _QWEN35, b"gemma4": _GEMMA4}
_KEY = struct.pack("<Q", 20) + b"general.architecture" + struct.pack("<I", 8)


def completion_options(path):
    # Identify the leading architecture tag on the GGUF v3 files tested here.
    # Leave other file layouts and families to the runtime's normal handler.
    with path.open("rb") as model:
        prefix = model.read(80)
    if prefix.startswith(b"GGUF\x03\x00\x00\x00"):
        for arch, template in _TEMPLATES.items():
            if prefix[24:].startswith(_KEY + struct.pack("<Q", len(arch)) + arch):
                return ["--jinja", "--chat-template", template]
    return []


def needs_jinja(log):
    """llama-completion aborts on a chat template outside its built-in list.

    Retry with --jinja only then. Using it everywhere would change the prompt of
    models that already work and break comparison with earlier measurements.
    """
    return "custom template is not supported" in log


def final_answer(output):
    text = output.strip().removesuffix("[end of text]").strip()
    if text.startswith("<think>"):
        # A token limit may truncate the thought block before a final answer exists.
        text = text.partition("</think>")[2].strip()
    if text.startswith("<|channel>thought"):
        text = text.partition("<channel|>")[2].strip()
    return text


def _timings(log, settings, prompt, samples, answer):
    profile = {"gpu_layers": settings["gpuLayers"], "cache_type": settings["cacheType"],
               "temperature": 0, "max_tokens": 128, "reasoning": "off"}
    # Identify only public test vectors. Never hash or copy a private prompt.
    for name, text in samples.items():
        if text == prompt:
            profile["workload"] = name
            if answer:
                phrase = r"\s+".join(re.escape(word) for word in EXPECTED_TEXT[name].split())
                profile["sample_match"] = bool(re.search(r"\b" + phrase + r"\b", answer, re.I))
    # Read only measured numeric fields and known device types. In particular
    # never copy unstructured log text, paths, device IDs or model metadata.
    for name, pattern, limit in (
        ("effective_context", r"llama_context:\s+n_ctx_seq\s*=\s*(\d+)", 1048576),
        ("threads", r"threadpool init, n_threads = (\d+)", 65536),
        ("offloaded_layers", r"load_tensors: offloaded (\d+)/\d+ layers to GPU", 65536),
    ):
        value = re.search(pattern, log)
        if value and 0 < int(value[1]) <= limit:
            profile[name] = int(value[1])
    device = re.search(r"llama_prepare_model_devices: using device (MTL|CUDA|Vulkan|ROCm|SYCL)\d+\b", log)
    if device and "offloaded_layers" in profile:
        profile["backend"] = "Metal" if device[1] == "MTL" else device[1]
    else:
        # The Linux CPU build can log a positive GPU layer count in auto
        # mode. Without a selected device that line alone proves no offload.
        profile.pop("offloaded_layers", None)
        buffers = set(re.findall(r"load_tensors:\s+(\S+) model buffer size", log))
        if settings["gpuLayers"] == 0 or (buffers and buffers <= {"CPU", "CPU_Mapped", "CPU_REPACK"}):
            profile["backend"] = "CPU"
    report = {"context_tokens": settings["context"], "profile": profile}
    too_long = re.search(r"prompt is too long \((\d+) tokens", log)
    if too_long and int(too_long[1]) <= 131072:
        profile["prompt_tokens"] = int(too_long[1])
    for match in re.finditer(r"common_perf_print:\s+(prompt )?eval time = [^\n]*/\s+(\d+) (?:runs|tokens)\s+[^\n]*,\s*(\d+(?:\.\d+)?) tokens per second", log):
        count, rate = int(match[2]), float(match[3])
        if count > (settings["context"] if match[1] else 128) or not math.isfinite(rate):
            continue
        key = "prompt_tokens_per_second" if match[1] else "generation_tokens_per_second"
        report[key] = rate
        profile["prompt_tokens" if match[1] else "generation_steps"] = count
    return report


def _peak():
    # RUSAGE_CHILDREN reports the largest child so far. Only use a newly
    # observed maximum, never a value belonging to another command.
    if sys.platform not in ("linux", "darwin"):
        return None
    import resource
    return resource.getrusage(resource.RUSAGE_CHILDREN).ru_maxrss / (2**30 if sys.platform == "darwin" else 2**20)


def _gpu_names(log):
    """The graphics cards that ran the model, by the name their driver reports."""
    names = re.findall(r"llama_prepare_model_devices: using device \w+ \((.+?)\) \((?:[^()]*)\) - ", log)
    unique = dict.fromkeys(" ".join(re.sub(r"\((?:R|TM)\)", " ", name).split()) for name in names)
    return ", ".join(name for name in unique if name.isprintable())[:120]


def measured_turn(executable, path, prompt, settings, samples, *, name_gpu=False, folder=None):
    """One private, deterministic llama-completion turn for desktop or CLI."""
    cache = settings["cacheType"]
    options = ["--cache-type-k", cache, "--cache-type-v", cache, *completion_options(path)]
    if cache != "f16":
        options += ["--flash-attn", "on"]
    if settings["gpuLayers"] != "auto":
        options += ["--gpu-layers", str(settings["gpuLayers"])]
    env = {key: value for key, value in os.environ.items() if not key.startswith("LLAMA_ARG_")}
    # Close the prompt file before the runtime opens it, also on Windows.
    with tempfile.TemporaryDirectory(prefix="modelswarm-prompt-", dir=folder) as private:
        source = Path(private) / "prompt.txt"
        source.write_text(prompt, encoding="utf-8", newline="")
        args = [
            str(executable), "--offline", "-m", str(path),
            "-c", str(settings["context"]), "-n", "128", "--temp", "0", "--single-turn", "--log-verbosity", "4",
            "--reasoning", "off", *options,
            "--no-display-prompt", "--no-escape", "--color", "off", "-f", str(source),
        ]
        before = _peak()
        # A retry shares the three-minute limit with the attempt it replaces.
        deadline = monotonic() + 180

        def turn(*extra):
            return subprocess.run([*args, *extra], capture_output=True, stdin=subprocess.DEVNULL, env=env,
                                  timeout=max(0, deadline - monotonic()), text=True, encoding="utf-8", errors="replace")

        try:
            result = turn()
            if result.returncode and needs_jinja(result.stderr):
                result = turn("--jinja")
        except subprocess.TimeoutExpired:
            answer, verdict, log = "", "timed-out", ""
        else:
            answer, verdict, log = final_answer(result.stdout), "works", result.stderr
            if result.returncode or not answer:
                answer = ""
                if "prompt is too long" in log:
                    verdict = "context-limit"
                elif re.search(r"out of memory|cannot allocate memory|failed to allocate", log, re.I):
                    verdict = "out-of-memory"
                else:
                    verdict = "no-output"
                    if result.returncode:
                        # A signal is negative. Windows ends a crashed process with an NTSTATUS error code.
                        crashed = result.returncode < 0 or result.returncode >= 0xC0000000
                        verdict = "crashes" if crashed else "runtime-error"
        peak = _peak()
    metrics = _timings(log, settings, prompt, samples, answer)
    if peak is not None and peak > before:
        metrics["peak_memory_gib"] = round(peak, 3)
    if name_gpu and "offloaded_layers" in metrics["profile"]:
        metrics["gpu"] = _gpu_names(log)
    return answer, verdict, metrics
