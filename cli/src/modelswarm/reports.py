"""Explicit local export of one verified llama-completion run. Nothing is published."""
import json
import os
from pathlib import Path
import platform
import re
import subprocess
import sys

from .completion import EXPECTED_TEXT, measured_turn
from .engine import create_file_torrent


def samples():
    return json.loads(Path(__file__).with_name("test-prompts.json").read_text(encoding="utf-8"))


def validate_options(args):
    if args.sample:
        if args.prompt is not None:
            raise ValueError("choose either --sample or --prompt")
        args.prompt = samples()[args.sample]
    if not args.report:
        return
    if args.runtime != "llama.cpp" or args.prompt is None:
        raise ValueError("--report requires llama-completion and --sample or --prompt")
    if (not 512 <= args.context <= 131072 or (args.gpu_layers is not None and args.gpu_layers > 256)
            or args.max_tokens not in (None, 128)):
        raise ValueError("--report supports 512–131072 context tokens, at most 256 GPU layers and 128 output tokens")
    if os.path.lexists(args.report) or not args.report.parent.is_dir():
        raise ValueError("--report needs a new filename in an existing directory")


def runtime_label(executable):
    try:
        version = subprocess.run([executable, "--version"], capture_output=True, text=True, encoding="utf-8",
                                 errors="replace", timeout=10, stdin=subprocess.DEVNULL,
                                 env={k: v for k, v in os.environ.items() if not k.startswith("LLAMA_ARG_")})
    except subprocess.TimeoutExpired as error:
        raise TimeoutError("llama-completion --version timed out. Check the runtime installation.") from error
    match = re.search(r"\b(?:build\s+|version:\s*b?)(\d{3,8})\b", version.stdout + version.stderr)
    if version.returncode or not match:
        raise ValueError("unable to identify the llama-completion build for this report")
    system = "macOS " + platform.mac_ver()[0] if sys.platform == "darwin" else platform.system()
    return f"llama.cpp b{match[1]} · {system}"


def hardware_label():
    # Omit hostnames, identifiers and environment values. A user can add
    # graphics card details when reviewing an imported CLI measurement.
    if sys.platform == "darwin":
        chip = subprocess.check_output(["/usr/sbin/sysctl", "-n", "machdep.cpu.brand_string"], text=True).strip()
        total = os.sysconf("SC_PHYS_PAGES") * os.sysconf("SC_PAGE_SIZE")
        kind = "unified memory" if chip.startswith("Apple ") else "RAM"
        return f"{chip[:120]} · {total / 2**30:g} GiB {kind}"
    from .fit import _ram
    machine = platform.machine() or "Local"
    try:
        total = _ram()
    except (OSError, ValueError, AttributeError):
        return f"{machine} · device unspecified"
    return f"{machine} · {total / 2**30:.1f} GiB RAM"


def quantization(name):
    quant = re.search(r"(?:^|[._-])((?:UD-)?(?:I?Q\d[\w]*|BF16|FP?16|FP?32|MXFP4(?:_MOE)?|TQ\d[\w]*))\.gguf$",
                      re.sub(r"[._-]mtp(?=\.gguf$)", "", Path(name).name, flags=re.I), re.I | re.ASCII)
    return quant[1].upper() if quant and len(quant[1]) <= 64 else "GGUF"


def _report_header(executable, path, file):
    name = file["path"]
    if len(name.encode("utf-16-le")) > 1024:
        raise ValueError("the model path is too long for a portable run report")
    hardware, runtime = hardware_label(), runtime_label(executable)
    identity = {key: file[key] for key in ("path", "sha256")}
    if "pieces_root" in file:
        identity["pieces_root"] = file["pieces_root"]
    else:
        _, torrent = create_file_torrent(path)
        identity["pieces_root"] = str(torrent.layout().root(0))
    return {
        "schema": "modelswarm.run-report.v1", "files": [identity],
        "quantization": quantization(name),
        "hardware": hardware, "runtime": runtime,
    }


def _save(path, report):
    data = json.dumps(report, separators=(",", ":"), allow_nan=False, ensure_ascii=False).encode()
    if len(data) > 4096:
        raise ValueError("the model path or device label is too long for a portable run report")
    with open(path, "xb", opener=lambda path, flags: os.open(path, flags, 0o600)) as output:
        output.write(data)
    print(f"Saved a private report to {path}. To share it, open the file at https://modelswarm.org/#/share. "
          "You review it there before anything is posted.", file=sys.stderr)


def _summary(metrics):
    # Keep stdout available for the answer. Never echo a user prompt or runtime log.
    parts = []
    profile = metrics["profile"]
    if "sample_match" in profile:
        check = "Found" if profile["sample_match"] else "Missing"
        parts.append(f'{check} expected text "{EXPECTED_TEXT[profile["workload"]]}"')
    if "prompt_tokens" in profile:
        parts.append(f'{profile["prompt_tokens"]:,} prompt tokens')
    if "effective_context" in profile:
        parts.append(f'{profile["effective_context"]:,}-token context')
    if "generation_tokens_per_second" in metrics:
        parts.append(f'{metrics["generation_tokens_per_second"]:g} tokens/s')
    if "peak_memory_gib" in metrics:
        parts.append(f'{metrics["peak_memory_gib"]:g} GiB peak RSS')
    if parts:
        print(" · ".join(parts), file=sys.stderr)


def measure(args, executable, path, file):
    header = _report_header(executable, path, file) if args.report else None
    settings = {"context": args.context, "cacheType": args.cache_type or "f16",
                "gpuLayers": args.gpu_layers if args.gpu_layers is not None else "auto"}
    answer, verdict, metrics = measured_turn(executable, path, args.prompt, settings, samples())
    _summary(metrics)
    if header:
        _save(args.report, {**header, "verdict": verdict, **metrics})
    if verdict != "works":
        hint = {
            "runtime-error": "Check runtime backends, supported settings and the model format.",
            "out-of-memory": "Try a smaller file or shorter context.",
            "context-limit": "Increase --context or shorten the prompt.",
            "timed-out": "The run exceeded the three-minute limit.",
            "no-output": "No final answer was produced within the limit.",
        }.get(verdict, "Run again with --prompt and without --sample or --report to see llama.cpp's own message.")
        raise RuntimeError(f"llama-completion failed ({verdict}). {hint}")
    # Windows pipes can default to a legacy code page. Keep redirected
    # output UTF-8 just like the unmeasured runtime's own byte stream.
    if not sys.stdout.isatty() and hasattr(sys.stdout, "buffer"):
        sys.stdout.buffer.write((answer + "\n").encode("utf-8"))
    else:
        print(answer)
