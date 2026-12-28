"""Opt-in local memory detection and GGUF estimates shared with the web UI."""

import ctypes
import json
import os
from pathlib import Path
import platform
import re
import shutil
import subprocess
import sys

from .formats import MTP


GIB = 2**30
CONTEXTS = (512, 1024, 2048, 4096, 8192, 16384, 32768, 65536, 131072)
DEFAULT_CONTEXT = 2048
KV_RATIOS = {"f16": 1, "q8_0": 34 / 64, "q4_0": 18 / 64}
STANDARD = re.compile(r"(?:^|[/._-])(?:UD[-_])?(I?Q([4568])(?:_[a-z0-9]+)+)\.gguf$", re.I)


def _windows_ram():
    class MemoryStatus(ctypes.Structure):
        # MEMORYSTATUSEX has two DWORDs followed by seven DWORDLONGs.
        _fields_ = [("length", ctypes.c_uint32), ("load", ctypes.c_uint32),
                    ("total", ctypes.c_uint64), ("remaining", ctypes.c_uint64 * 6)]

    status = MemoryStatus()
    status.length = ctypes.sizeof(status)
    if not ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(status)):
        raise OSError("GlobalMemoryStatusEx failed")
    return status.total


def _ram():
    if sys.platform == "win32":
        return _windows_ram()
    total = os.sysconf("SC_PHYS_PAGES") * os.sysconf("SC_PAGE_SIZE")
    if sys.platform == "linux":
        # A container may see the host's RAM but have a much smaller limit.
        for path in ("/sys/fs/cgroup/memory.max", "/sys/fs/cgroup/memory/memory.limit_in_bytes"):
            try:
                limit = int(Path(path).read_text().strip())
            except (OSError, ValueError):
                continue
            if limit > 0:
                total = min(total, limit)
    return total


def _nvidia_gib():
    # Do not assume the first GPU is usable, sum boards, or ignore device masks.
    if "CUDA_VISIBLE_DEVICES" in os.environ or "NVIDIA_VISIBLE_DEVICES" in os.environ:
        return None
    binary = shutil.which("nvidia-smi.exe" if sys.platform == "win32" else "nvidia-smi")
    if not binary:
        return None
    try:
        result = subprocess.run([binary, "--query-gpu=memory.total", "--format=csv,noheader,nounits"],
                                stdin=subprocess.DEVNULL, capture_output=True, text=True, timeout=3, check=True)
    except (OSError, UnicodeError, subprocess.SubprocessError):
        return None
    value = result.stdout.strip()
    if re.fullmatch(r"[0-9]{1,8}", value):
        return int(value) // 1024
    return None


def _metal_gib():
    """The memory macOS lets the GPU wire, including any iogpu.wired_limit_mb override."""
    try:
        metal = ctypes.CDLL("/System/Library/Frameworks/Metal.framework/Metal")
        objc = ctypes.CDLL("/usr/lib/libobjc.A.dylib")
        metal.MTLCreateSystemDefaultDevice.restype = ctypes.c_void_p
        objc.sel_registerName.restype = ctypes.c_void_p
        objc.sel_registerName.argtypes = [ctypes.c_char_p]
        device = metal.MTLCreateSystemDefaultDevice()
        if not device:
            return None
        send = ctypes.CFUNCTYPE(ctypes.c_uint64, ctypes.c_void_p, ctypes.c_void_p)(("objc_msgSend", objc))
        return send(device, objc.sel_registerName(b"recommendedMaxWorkingSetSize")) / GIB
    except (AttributeError, OSError):
        return None


def detect(*, cpu_only=False):
    """Use only local capacity, rounded down. CPU estimates imply CPU inference."""
    if not cpu_only and sys.platform in ("linux", "win32"):
        gpu = _nvidia_gib()
        if gpu and 1 <= gpu <= 4096:
            return {"kind": "gpu", "gib": gpu, "source": "NVIDIA VRAM"}
    try:
        gib = _ram() // GIB
    except (OSError, ValueError, AttributeError):
        gib = 0
    if not 1 <= gib <= 4096:
        raise ValueError("could not detect local memory. Enter a manual capacity, e.g. --memory cpu:16 for fit or --fit cpu:16 for run")
    if sys.platform == "darwin" and platform.machine() == "arm64" and not cpu_only:
        found = {"kind": "unified", "gib": gib, "source": "Apple unified memory"}
        limit = _metal_gib()
        if limit and 0 < limit <= gib:
            found["gpu_limit_gib"] = round(limit, 2)
        return found
    return {"kind": "cpu", "gib": gib, "source": "system RAM"}


def memory(spec, *, cpu_only=False):
    if spec == "auto":
        return detect(cpu_only=cpu_only)
    match = re.fullmatch(r"(cpu|gpu|unified):([1-9][0-9]{0,3})", spec)
    if not match or int(match[2]) > 4096:
        raise ValueError("specify cpu:N, unified:N or gpu:N with 1 to 4096 whole GiB, e.g. gpu:16")
    return {"kind": match[1], "gib": int(match[2]), "source": "manual"}


def catalogue_files(repo, commit):
    records = json.loads(Path(__file__).with_name("delivery.json").read_text(encoding="utf-8"))
    base = f"https://huggingface.co/{repo}/resolve/{commit}/"
    return {(r["url"][len(base):], r["sha256"]): r for r in records
            if r["url"][:len(base)].lower() == base.lower()}


def memory_budget(capacity):
    """Mirrors memoryBudget in src/lib/model-fit.ts, which cannot ask macOS for the real limit."""
    gib = capacity["gib"]
    if capacity["kind"] == "unified":
        # macOS keeps part of unified memory from the GPU: about a third up to
        # 36 GiB and a quarter above. A larger model fails to load or swaps.
        return capacity.get("gpu_limit_gib") or gib * (2 / 3 if gib <= 36 else 3 / 4)
    return gib - (max(0.5, 0.05 * gib) if capacity["kind"] == "gpu" else max(2, 0.2 * gib))


def _whole(path):
    # Rank a split model, or one with an MTP head, by its quantization instead of as an unnamed file.
    return re.sub(r"(?:[._-]mtp)?(?:-\d{5}-of-\d{5})?(?=\.gguf$)", "", path, count=1, flags=re.I)


def _rank(file):
    # An MTP head makes a file larger at the same precision. That must not beat the plain file.
    plain = not MTP.search(file.path)
    variant = STANDARD.search(_whole(file.path))
    if not variant:
        return 0, False, plain, file.size
    common = variant[1].upper() in ("Q4_K_M", "Q5_K_M", "Q6_K", "Q8_0")
    return int(variant[2]), common, plain, file.size


def _cells(length):
    # llama.cpp b13171 uses 256-cell padding for one text sequence.
    return (length + 255) // 256 * 256


def recommend(model, files, capacity, context, cache_type, *, pinned=False, available=None):
    """Prefer keeping context, then higher precision and common quantizations.

    Mirrors src/lib/model-fit.ts. Only the repository id is case-insensitive.
    """
    gib = capacity["gib"]
    budget = memory_budget(capacity)
    probes = catalogue_files(model.repo, model.commit)
    ordered = sorted(files, key=_rank, reverse=True)
    missing = False
    for length in [context] + [c for c in reversed(CONTEXTS) if c < context]:
        for file in ordered:
            probe = probes.get((file.path, file.digest), {})
            if probe.get("bytes") != file.size:
                probe = {}
            maximum = probe.get("maxContext")
            if maximum and length > maximum:
                continue
            per_token = probe.get("kvBytesPerToken")
            global_bytes = (per_token or 131072) * _cells(length)
            # The local window can also hold one default 512-token micro-batch.
            local_bytes = probe.get("windowBytesPerToken", 0) * _cells(min(length, probe.get("windowTokens", 0) + 512))
            kv = (global_bytes + local_bytes) * KV_RATIOS[cache_type] / GIB
            recurrent = probe.get("recurrentBytes", 0) / GIB
            weights = file.size / GIB
            required = weights + kv + recurrent + max(0.5, weights * 0.1)
            if required > budget:
                continue
            if available is not None and not available(file):
                missing = True
                continue
            detail = "from the GGUF header" if per_token else "using a rough 128 KiB/token F16 allowance"
            if recurrent:
                detail += f" and {recurrent * 1024:.2f} MiB of fixed recurrent state"
            change = f" Reduced from {context} tokens to fit." if length != context else ""
            reason = "highest fitting 4-8 bit precision, common formats first" if STANDARD.search(_whole(file.path)) else "largest eligible alternative"
            if pinned:
                reason = "explicit selection"
            if available is not None:
                reason += " in local caches"
            explanation = (
                f"{file.path} at {length} tokens ({reason}). "
                f"Estimated {required:.2f} GiB including {kv:.2f} GiB of {cache_type} KV cache {detail}. "
                f"Budget {budget:.2f} of {gib} GiB {capacity['kind']} memory ({capacity['source']}).{change}"
            )
            return file, {"memory": capacity, "context": length, "requested_context": context,
                          "cache_type": cache_type, "budget_gib": budget, "required_gib": required,
                          "kv_gib": kv, "recurrent_gib": recurrent, "rough": not per_token, "max_context": maximum,
                          "explanation": explanation}
    if missing:
        raise ValueError("no fitting GGUF available offline. Pull a suitable file first")
    raise ValueError(f"no eligible GGUF fits the estimated {max(0, budget):.2f} GiB budget and context limit. "
                     "Try a smaller file, a larger memory budget or a different model")
