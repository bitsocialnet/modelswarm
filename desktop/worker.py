"""Isolated desktop worker for one pinned GGUF. No network lookup for inference."""
import base64
import json
import os
from pathlib import Path
import platform
import re
import resource
import shutil
import signal
import subprocess
import sys
import tempfile
import threading
import time

ROOT = Path(__file__).resolve().parent
# The packaged interpreter runs with -I -B -S. The only extra modules it sees
# are the bundled copies of the transfer engine and libtorrent in this app.
sys.path.insert(0, str(ROOT))
import libtorrent as lt
from modelswarm.cache import ensure_directory
from modelswarm.engine import (
    InterruptedDownload, MIB, check_file, download_file, public_source_filter,
    session_settings,
)
from modelswarm.manifest import load_manifest

MANIFEST = "3f68e711527da88dd2fac91b32b5bb22218f69590c46d3dfef41b17bd3ee8ac1"
CONTEXT = 2048


def emit(event, **fields):
    print(json.dumps({"event": event, **fields}, allow_nan=False), flush=True)


def model(selected):
    if selected != "demo":
        if not re.fullmatch(r"[a-f0-9]{64}", selected):
            raise ValueError("Invalid digest")
        manifest, _ = load_manifest(ROOT / "weights" / (selected + ".json"))
        entry, = manifest["files"]
        if entry["sha256"] != selected or entry["format"] != "gguf" or not re.fullmatch(r"[A-Za-z0-9_.-]+\.gguf", entry["path"]):
            raise ValueError("Unexpected GGUF")
        return entry
    manifest, _ = load_manifest(ROOT / "qwen-q4-k-m.json", MANIFEST)
    return next(item for item in manifest["files"] if item["format"] == "gguf")


def local_state(entry, path):
    if path.is_symlink() or (path.exists() and (not path.is_file() or path.stat().st_nlink != 1)):
        raise ValueError("Unsafe local file")
    if not path.exists():
        return "idle"
    try:
        check_file(entry, path, check_root=False)
    except ValueError:
        return "paused"
    return "ready"


def terminate(*_):
    # No transfer checkpoint is needed while hashing. Raising also terminates
    # the llama child when subprocess.run is waiting for a local response.
    raise SystemExit(130)


def ensure_active(cancel):
    if cancel.is_set() or os.getppid() == 1:
        raise InterruptedDownload("Transfer cancelled")


def download(entry, folder, peers, cancel):
    ensure_active(cancel)
    partial = folder / "payload" / entry["path"]
    allocated = partial.stat().st_blocks * 512 if partial.exists() else 0
    if shutil.disk_usage(folder).free < entry["size"] - allocated + 256 * MIB:
        sys.exit(28)

    last_count = 0
    last_change = None

    def progress(event, **fields):
        nonlocal last_count, last_change
        if event == "file_started":
            # A libtorrent session is now active. Let the engine checkpoint
            # partial pieces before exiting on pause or quit.
            signal.signal(signal.SIGTERM, lambda *_: cancel.set())
        if os.getppid() == 1 or (event == "http_source_error" and not peers):
            cancel.set()
        if event == "file_ready":
            last_change = time.monotonic()
        if event == "progress":
            count = fields["verified_pieces"]
            if count != last_count:
                last_count, last_change = count, time.monotonic()
            elif last_change is not None and time.monotonic() - last_change > 120:
                cancel.set()
            emit("progress", completed=count, total=fields["total_pieces"])
    ensure_active(cancel)
    return download_file(
        entry, folder, peers=[], discovery=peers, timeout=12 * 3600, rate=0,
        checkpoint_interval=5, cancel=cancel, emit=progress, allow_local_sources=False,
    )


def seed(entry, path, cancel):
    ensure_active(cancel)
    session = lt.session({**session_settings(True, 0), "upload_rate_limit": 2 * MIB})
    session.set_ip_filter(public_source_filter())
    share(entry, path, cancel, session)


def share(entry, path, cancel, session):
    params = lt.add_torrent_params()
    params.ti = lt.torrent_info(base64.b64decode(entry["torrent"]["metadata"]))
    params.save_path = str(path.parent)
    params.flags &= ~(lt.torrent_flags.paused | lt.torrent_flags.auto_managed)
    params.flags |= lt.torrent_flags.disable_lsd | lt.torrent_flags.disable_pex | lt.torrent_flags.upload_mode
    handle = session.add_torrent(params)
    try:
        uploaded = None
        while not cancel.wait(1) and os.getppid() != 1:
            status = handle.status()
            if status.errc.value():
                raise RuntimeError("Seeding failed")
            if status.is_seeding and status.total_payload_upload != uploaded:
                if uploaded is None:
                    handle.force_dht_announce()
                uploaded = status.total_payload_upload
                emit("seed", uploaded=uploaded)
    finally:
        session.pause()
        session.remove_torrent(handle)


def metrics(log):
    hardware = subprocess.check_output(["/usr/sbin/sysctl", "-n", "machdep.cpu.brand_string"], text=True).strip()
    memory = os.sysconf("SC_PHYS_PAGES") * os.sysconf("SC_PAGE_SIZE")
    report = {
        "hardware": f"{hardware} · {memory / 2**30:g} GiB unified memory",
        "runtime": f"llama.cpp b13171 · macOS {platform.mac_ver()[0]}",
        "context_tokens": CONTEXT,
        "peak_memory_gib": round(resource.getrusage(resource.RUSAGE_CHILDREN).ru_maxrss / 2**30, 3),
    }
    for match in re.finditer(r"common_perf_print:\s+(prompt )?eval time = [^\n]*,\s*([0-9.]+) tokens per second", log):
        key = "prompt_tokens_per_second" if match[1] else "generation_tokens_per_second"
        report[key] = float(match[2])
    return report


def infer(path, prompt):
    signal.signal(signal.SIGTERM, terminate)
    # A private file avoids exposing prompts in the process list. No model or
    # runtime flags come from the renderer, even for input starting with '-'.
    with tempfile.NamedTemporaryFile("w", encoding="utf-8") as source:
        source.write(prompt)
        source.flush()
        result = subprocess.run([
            str(ROOT / "llama" / "llama-completion"), "--offline", "-m", str(path),
            "-c", str(CONTEXT), "-n", "128", "--temp", "0", "--single-turn",
            "--no-display-prompt", "--no-escape", "--color", "off", "-f", source.name,
        ], capture_output=True, timeout=120, check=True, text=True, errors="replace")
    answer = result.stdout.strip().removesuffix("[end of text]").strip()
    if not answer:
        raise RuntimeError("No answer")
    emit("result", answer=answer, metrics=metrics(result.stderr))


def main():
    command, root, selected = sys.argv[1:]
    if command in ("scan-cache", "share-cache"):
        from cache_seeding import share as share_cache
        signal.signal(signal.SIGTERM, terminate)
        request = None if command == "scan-cache" else json.loads(sys.stdin.read(8192))
        share_cache(ROOT, Path(root), model("demo"), request, emit)
        return
    if selected != "demo" and command not in ("download", "status", "run"):
        raise ValueError("Only the Qwen release supports public peer downloads")
    if selected == "demo" and command == "download":
        raise ValueError("Use pull for Qwen")
    cancel = threading.Event()
    signal.signal(signal.SIGTERM, terminate)
    entry = model(selected)
    folder = ensure_directory(Path(root) / entry["sha256"])
    path = ensure_directory(folder / "payload") / entry["path"]
    state = local_state(entry, path)
    ensure_active(cancel)
    if command != "seed":
        emit("file", digest=entry["sha256"], name=entry["path"])
    if command == "status":
        emit("status", phase=state)
    elif command == "download":
        if state != "ready":
            download(entry, folder, False, cancel)
        emit("status", phase="ready")
    elif command == "seed":
        if state != "ready":
            raise ValueError("Missing model")
        seed(entry, path, cancel)
    elif command in ("pull", "swarm", "run"):
        prompt = sys.stdin.read(501)
        if not prompt.strip() or len(prompt) > 500 or "\x00" in prompt:
            raise ValueError("Invalid prompt")
        if state != "ready":
            if command == "run":
                # Cached-only operation must not implicitly start a download.
                emit("status", phase=state)
                return
            path = download(entry, folder, command == "swarm", cancel)
        if not cancel.is_set():
            emit("running")
            infer(path, prompt)
    else:
        raise ValueError("Unknown action")


if __name__ == "__main__":
    try:
        main()
    except InterruptedDownload:
        sys.exit(130)
