"""Isolated desktop worker for one pinned GGUF. No network lookup for inference."""
import base64
import ctypes
import errno
import json
import os
from pathlib import Path
import platform
import re
import signal
import subprocess
import sys
import threading
import time

ROOT = Path(__file__).resolve().parent
# The packaged interpreter runs with -I -B -S. The only extra modules it sees
# are the bundled copies of the transfer engine and libtorrent in this app.
sys.path.insert(0, str(ROOT))
import libtorrent as lt
from delivery import room_for
from modelswarm.cache import ensure_directory
from modelswarm.completion import measured_turn
from modelswarm.engine import (
    InterruptedDownload, MIB, check_file, download_file, public_source_filter,
    session_settings,
)
from modelswarm import fit
from modelswarm.manifest import load_manifest
from modelswarm.upstream import UpstreamError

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


stop_action = terminate
stop_requested = False
stop_lock = threading.Lock()


def on_stop(action):
    """Set what a stop request does from now on. One that already arrived still counts."""
    global stop_action
    with stop_lock:
        stop_action = action
        requested = stop_requested
    signal.signal(signal.SIGTERM, action)
    if requested:
        action()


def watch_parent():
    """Stop when the app closes this worker's input. That also happens if the app dies.

    Windows cannot deliver SIGTERM, so closing the input is how the app stops a
    worker there. An orphan keeps its parent ID on Windows and can get another
    one on Linux, so getppid alone does not notice a missing app.
    """
    global stop_requested
    while os.read(0, 4096):
        pass
    with stop_lock:
        stop_requested = True
        action = stop_action
    if sys.platform != "win32":
        # The handler has to interrupt whatever the main thread is waiting for.
        signal.pthread_kill(threading.main_thread().ident, signal.SIGTERM)
    elif action is terminate:
        # Nothing to save. The job object ends llama.cpp together with this
        # process, and the app removes the prompt file.
        os._exit(130)
    else:
        action()


def end_children_with_worker():
    """On Windows a child outlives its parent unless both belong to a job object."""
    from ctypes import wintypes

    class Limits(ctypes.Structure):
        # JOBOBJECT_EXTENDED_LIMIT_INFORMATION. Only LimitFlags is set.
        _fields_ = [("times", ctypes.c_int64 * 2), ("LimitFlags", wintypes.DWORD), ("sizes", ctypes.c_size_t * 2),
                    ("ActiveProcessLimit", wintypes.DWORD), ("Affinity", ctypes.c_size_t),
                    ("classes", wintypes.DWORD * 2), ("io", ctypes.c_uint64 * 6), ("memory", ctypes.c_size_t * 4)]

    kernel = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel.CreateJobObjectW.restype = kernel.GetCurrentProcess.restype = wintypes.HANDLE
    kernel.CreateJobObjectW.argtypes = [ctypes.c_void_p, wintypes.LPCWSTR]
    kernel.SetInformationJobObject.argtypes = [wintypes.HANDLE, ctypes.c_int, ctypes.c_void_p, wintypes.DWORD]
    kernel.AssignProcessToJobObject.argtypes = [wintypes.HANDLE, wintypes.HANDLE]
    limits = Limits(LimitFlags=0x2000)  # JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
    # The handle stays open on purpose. Windows closes it when this process ends.
    job = kernel.CreateJobObjectW(None, None)
    if (not job or not kernel.SetInformationJobObject(job, 9, ctypes.byref(limits), ctypes.sizeof(limits))
            or not kernel.AssignProcessToJobObject(job, kernel.GetCurrentProcess())):
        raise ctypes.WinError(ctypes.get_last_error())


class Cancellation:
    # SIGTERM can interrupt Event.wait() or Event.set() while its lock is held.
    # The worker only needs a one-way flag and short, bounded polling waits.
    def __init__(self):
        self._cancelled = False

    def set(self):
        self._cancelled = True

    def is_set(self):
        return self._cancelled

    def wait(self, timeout):
        if not self._cancelled:
            time.sleep(timeout)
        return self._cancelled


def ensure_active(cancel):
    if cancel.is_set() or os.getppid() == 1:
        raise InterruptedDownload("Transfer cancelled")


def download(entry, folder, peers, cancel):
    ensure_active(cancel)
    room_for(folder, entry["size"], folder / "payload" / entry["path"])

    # A web seed can drop out until a new session is started. Checkpoint
    # first, then retry once without changing the user's discovery choice.
    for attempt in range(2):
        ensure_active(cancel)
        stop = Cancellation()
        try:
            return _transfer(entry, folder, peers, cancel, stop)
        except InterruptedDownload:
            if attempt or cancel.is_set() or not stop.is_set():
                raise
            emit("source", source="Retrying HTTPS")
            cancel.wait(0.5)


def _transfer(entry, folder, peers, cancel, stop):
    last_count = 0
    last_change = None

    def pause(*_):
        cancel.set()
        stop.set()

    def progress(event, **fields):
        nonlocal last_count, last_change
        if event == "file_started":
            # A libtorrent session is now active. Let the engine checkpoint
            # partial pieces before exiting on pause or quit.
            on_stop(pause)
        if cancel.is_set() or os.getppid() == 1:
            pause()
        if event == "http_source_error" and not peers:
            stop.set()
        if event == "file_ready":
            last_change = time.monotonic()
        if event == "progress":
            count = fields["verified_pieces"]
            if count != last_count:
                last_count, last_change = count, time.monotonic()
            elif last_change is not None and time.monotonic() - last_change > 120:
                pause()
            emit("progress", completed=count, total=fields["total_pieces"])
    ensure_active(cancel)
    return download_file(
        entry, folder, peers=[], discovery=peers, timeout=12 * 3600, rate=0,
        checkpoint_interval=5, cancel=stop, emit=progress, allow_local_sources=False,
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


def run_settings(settings):
    if settings is None:
        return {"context": CONTEXT, "gpuLayers": "auto", "cacheType": "f16"}
    if set(settings) != {"context", "gpuLayers", "cacheType"}:
        raise ValueError("Unknown run setting")
    context, layers = settings["context"], settings["gpuLayers"]
    if (type(context) is not int or not 512 <= context <= 131072
            or (layers != "auto" and (type(layers) is not int or not 0 <= layers <= 256))
            or settings["cacheType"] not in ("f16", "q8_0", "q4_0")):
        raise ValueError("Unsupported run setting")
    return settings


def hardware_label(gpu=None):
    if sys.platform == "darwin":
        chip = subprocess.check_output(["/usr/sbin/sysctl", "-n", "machdep.cpu.brand_string"], text=True).strip()
        memory = os.sysconf("SC_PHYS_PAGES") * os.sysconf("SC_PAGE_SIZE")
        return f"{chip} · {memory / 2**30:g} GiB unified memory"
    # The app passes the processor name it reads from the system. "CPU" in it
    # would make a reader take a run on a graphics card for a CPU run.
    chip = re.sub(r"\((?:R|TM)\)|\bCPU\b|@.*", " ", os.environ.get("MODELSWARM_CHIP") or platform.machine() or "Unknown processor")
    parts = [" ".join(chip.split())[:80], f"{fit._ram() / 2**30:.0f} GiB RAM"]
    return " · ".join([gpu, *parts] if gpu else parts)


def llama():
    return ROOT / "llama" / ("llama-completion.exe" if sys.platform == "win32" else "llama-completion")


def graphics_cards(listing, log=""):
    """Read `llama-completion -lv 5 --list-devices` as (name, GiB, shares the computer's memory)."""
    shared = {f"Vulkan{n}" for n in re.findall(r"ggml_vulkan: (\d+) = .* \| uma: 1 \|", log)}
    found = re.findall(r"^ {2}(\w+): (.+) \((\d+) MiB, \d+ MiB free\)$", listing, re.MULTILINE)
    return [(" ".join(re.sub(r"\((?:R|TM)\)", " ", name).split())[:80], int(mib) / 1024, device in shared)
            for device, name, mib in found if int(mib)]


def list_cards():
    # Only the debug log says whether a card shares the computer's memory.
    done = subprocess.run([llama(), "-lv", "5", "--list-devices"], stdin=subprocess.DEVNULL, capture_output=True, timeout=10, check=True)
    return graphics_cards(*(text.decode("utf-8", "replace").replace("\r\n", "\n") for text in (done.stdout, done.stderr)))


def detect_hardware():
    """The memory that limits a run. llama.cpp knows the cards it can use, whoever made them."""
    try:
        cards = list_cards()
    except (OSError, subprocess.SubprocessError):
        cards = []
    ram = fit._ram() / 2**30
    if not cards:
        return {"kind": "cpu", "gib": round(ram), "ram": round(ram)}
    # llama.cpp uses built-in graphics only when there is no other card.
    name, gib, shared = max(cards, key=lambda card: (not card[2], card[1]))
    if shared:
        # Built-in graphics and the processor use the same memory. The system may
        # hide the part reserved for graphics, so take the larger number.
        return {"kind": "unified", "chip": name, "gib": round(max(ram, gib)), "ram": round(ram)}
    return {"kind": "gpu", "chip": name, "gib": max(1, round(gib)), "ram": round(ram)}


def infer(path, prompt, settings, private):
    on_stop(terminate)
    samples = json.loads((ROOT / "test-prompts.json").read_text(encoding="utf-8"))
    answer, verdict, metrics = measured_turn(llama(), path, prompt, settings, samples, name_gpu=True, folder=private)
    metrics["hardware"] = hardware_label(metrics.pop("gpu", None))
    system = f"macOS {platform.mac_ver()[0]}" if sys.platform == "darwin" else platform.system()
    metrics["runtime"] = f"llama.cpp b13171 · {system}"
    emit("result", answer=answer, verdict=verdict, metrics=metrics)


def main():
    command, root, selected, *flags = sys.argv[1:]
    on_stop(terminate)
    if sys.platform == "win32":
        end_children_with_worker()
    if command == "hardware":
        emit("hardware", **detect_hardware())
        return
    if flags[-1:] == ["--supervised"]:
        # The app sends one line and keeps the pipe open until it wants to stop.
        flags.pop()
        request_text = sys.stdin.readline(131073)
        threading.Thread(target=watch_parent, daemon=True).start()
    else:
        request_text = None

    def read(limit):
        return sys.stdin.read(limit) if request_text is None else request_text

    if command in ("scan-cache", "share-cache"):
        from cache_seeding import share as share_cache
        request = None if command == "scan-cache" else json.loads(read(8192))
        share_cache(ROOT, Path(root), model("demo"), request, emit)
        return
    from delivery import download_curated, fetch_hub, reuse, target_entry, staged_hub, discard_hub_prefix, validate_swarm
    from modelswarm.engine import create_file_torrent
    if selected != "demo" and (command == "seed" or (command in ("pull", "swarm") and not flags)):
        raise ValueError("Expected an explicit request for the selected GGUF")
    if selected == "demo" and command == "download":
        raise ValueError("Use pull for Qwen")
    cancel = Cancellation()
    request = json.loads(read(131072)) if flags == ["--request"] else {}
    target = request.get("target")
    if target is not None and (not target or selected == "demo" or command not in ("download", "pull", "swarm", "run", "status")):
        raise ValueError("Only public Hub downloads are supported for unlisted models")
    if target:
        entry = target_entry(target, selected)
        if command == "swarm":
            validate_swarm(target, entry, request.get("expectedRoot"))
        # Share the verified local payload with catalogue and demo views, but
        # keep the requested Hub revision and path for every network request.
        known = model(selected if (ROOT / "weights" / (selected + ".json")).is_file() else "demo")
        if known["sha256"] == selected:
            if known["size"] != entry["size"]:
                sys.exit(66)
            entry["path"] = known["path"]
    else:
        entry = model(selected)
    folder = ensure_directory(Path(root) / entry["sha256"])
    path = ensure_directory(folder / "payload") / entry["path"]
    state = local_state(entry, path)
    ensure_active(cancel)
    if command != "seed":
        emit("file", digest=entry["sha256"], name=entry["path"])
    if command != "seed" and state != "ready":
        recovered = staged_hub(target, entry, folder, path, recover=True)
        # Only the Hub downloader can resume a short HTTP prefix. All views
        # can adopt complete files after verifying them against their own pins.
        if recovered and (target or recovered == entry["size"]):
            state = "ready" if recovered == entry["size"] else "paused"
            if command == "status":
                emit("progress", completed=recovered, total=entry["size"], unit="bytes")
    if command == "status":
        if state == "ready":
            discard_hub_prefix(target, entry, folder)
        if target and state == "ready":
            _, info = create_file_torrent(path)
            emit("identity", digest=entry["sha256"], root=str(info.layout().root(0)))
        emit("status", phase=state)
    elif command == "download":
        if state != "ready":
            if target:
                fetch_hub(target, entry, folder, path, cancel, emit)
            else:
                download(entry, folder, False, cancel)
        discard_hub_prefix(target, entry, folder)
        emit("status", phase="ready")
    elif command == "seed":
        if state != "ready":
            raise ValueError("Missing model")
        seed(entry, path, cancel)
    elif command in ("pull", "swarm", "run"):
        prompt = request.get("prompt", "") if flags else read(501)
        settings = run_settings(request.get("settings"))
        if not prompt.strip() or len(prompt) > 16384 or "\x00" in prompt:
            raise ValueError("Invalid prompt")
        if state != "ready":
            if command == "run":
                # Cached-only operation must not implicitly start a download.
                emit("status", phase=state)
                return
            cached = None
            if request.get("reuse") is True:
                emit("source", source="Checking local caches")
                cached = reuse(entry, path, Path.home())
            ensure_active(cancel)
            if cached:
                emit("source", source=cached + " cache")
            elif target:
                on_stop(lambda *_: cancel.set())
                emit("source", source="Checking Hugging Face" if command == "swarm" else "Hugging Face")
                fetch_hub(target, entry, folder, path, cancel, emit,
                          archives=ROOT / "weights" if command == "swarm" else None)
            elif command == "swarm" and selected != "demo":
                on_stop(lambda *_: cancel.set())
                path = download_curated(ROOT, entry, folder, cancel, emit,
                                        lambda: download(entry, folder, False, cancel))
            else:
                emit("source", source="BitTorrent + HTTPS" if command == "swarm" else "HTTPS")
                path = download(entry, folder, command == "swarm", cancel)
        # The transfer has settled. A late pause must also interrupt hashing
        # or the transition to inference after the final cancellation check.
        on_stop(terminate)
        ensure_active(cancel)
        discard_hub_prefix(target, entry, folder)
        pieces_root = entry.get("pieces_root")
        if not pieces_root:
            _, info = create_file_torrent(path)
            pieces_root = str(info.layout().root(0))
        ensure_active(cancel)
        if "expectedRoot" in request and request["expectedRoot"] != pieces_root:
            sys.exit(66)
        emit("identity", digest=entry["sha256"], root=pieces_root)
        emit("running")
        infer(path, prompt, settings, ensure_directory(Path(root) / "prompt"))
    else:
        raise ValueError("Unknown action")


if __name__ == "__main__":
    try:
        main()
    except InterruptedDownload:
        sys.exit(130)
    except UpstreamError as error:
        if error.code in ("UpstreamVerificationError", "UpstreamMetadataError", "UnsafeUpstream"):
            sys.exit(66)
        if error.status in (401, 403, 404):
            sys.exit(65)
        raise
    except OSError as error:
        if error.errno in (errno.ENOSPC, errno.EDQUOT):
            sys.exit(28)
        raise
