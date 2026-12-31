"""The official llama.cpp build that `modelswarm run` can fetch when none is installed.

One pinned release with a known digest per system, so the download cannot change
under us. It lives in its own folder and never touches PATH or another install.
"""
import hashlib
import os
from pathlib import Path
import platform
import shutil
import subprocess
import sys
import tarfile
import tempfile
import time
import urllib.request
import zipfile

from .cache import ReleaseBusyError, ensure_directory, release_lock

BUILD = "b13171"
_RELEASE = f"https://github.com/ggml-org/llama.cpp/releases/download/{BUILD}/llama-{BUILD}-bin-"
# The desktop app bundles the same release. Its builds in desktop/inputs.mts must match these.
# The Vulkan builds use a graphics card when its driver is there and the processor otherwise.
_BUILDS = {
    ("darwin", "arm64"): ("macos-arm64.tar.gz", 17281988, "2aabc6be47f7287c30c734c6af2118a765b8e1db17bde84af3a34c134561d84b"),
    ("darwin", "x86_64"): ("macos-x64.tar.gz", 12864698, "bae9cd399cb4d676a85c736edbc7c0ef4e186a5be615efd0b8d17bdaaff04b86"),
    ("linux", "x86_64"): ("ubuntu-vulkan-x64.tar.gz", 36947787, "40233e459624654c2d05cc4e43df51c3072be4ac255e3d83e69380fe1a2708b0"),
    ("linux", "aarch64"): ("ubuntu-vulkan-arm64.tar.gz", 29674076, "ca976ee4314b0555021d4592864b46f0529731bb13defbcd88d3b035d03c139f"),
    ("win32", "AMD64"): ("win-vulkan-x64.zip", 39010051, "71436f810fce3195ce5f90603184cc14da31f5401c60d1624ef8c723ff74a0cd"),
}


def build():
    """This system's archive as (name, bytes, SHA-256), or None if there is no build we know."""
    return _BUILDS.get((sys.platform, platform.machine()))


def folder():
    return Path.home() / ".cache" / "modelswarm" / "llama.cpp" / BUILD


def installed(name):
    path = folder() / (name + ".exe" if sys.platform == "win32" else name)
    return str(path) if path.is_file() else None


def _agreed(size):
    """Ask in a terminal. A script has to say --yes, so nothing is ever fetched by surprise."""
    if not (sys.stdin.isatty() and sys.stderr.isatty()):
        raise ValueError(f"llama.cpp runs the model and was not found on PATH. Add --yes to download the official build "
                         f"({size / 1e6:.0f} MB from github.com), or install it yourself")
    print(f"llama.cpp runs the model, and it isn't installed yet.\n"
          f"Download the official build {BUILD} ({size / 1e6:.0f} MB) from github.com? [Y/n] ", end="", file=sys.stderr, flush=True)
    # Enter means yes. No line at all means nobody is there to answer.
    answer = sys.stdin.readline()
    return bool(answer) and answer.strip().lower() in ("", "y", "yes")


def _download(url, size, digest, target):
    received, check = 0, hashlib.sha256()
    live = sys.stderr.isatty()
    request = urllib.request.Request(url, headers={"User-Agent": "modelswarm"})
    try:
        with urllib.request.urlopen(request, timeout=30) as response, open(target, "xb") as output:
            while received <= size and (block := response.read(1 << 18)):
                output.write(block)
                check.update(block)
                received += len(block)
                if live:
                    print(f"\rDownloading llama.cpp · {received / 1e6:.0f} of {size / 1e6:.0f} MB", end="", file=sys.stderr, flush=True)
    except OSError as error:
        raise RuntimeError(f"could not download llama.cpp from github.com ({getattr(error, 'reason', None) or error}). "
                           "Check the connection and run this command again") from error
    finally:
        if live and received:
            print(file=sys.stderr)
    if received != size or check.hexdigest() != digest:
        raise RuntimeError("the llama.cpp download does not match its pinned SHA-256. Nothing was installed. Run this command again")


def _unpack(archive, name, directory):
    if name.endswith(".zip"):
        with zipfile.ZipFile(archive) as source:
            source.extractall(directory)
        return directory
    with tarfile.open(archive) as source:
        # Python 3.11.0 to 3.11.3 have no filter. The digest already fixes the contents.
        source.extractall(directory, **({"filter": "data"} if hasattr(tarfile, "data_filter") else {}))
    return directory / f"llama-{BUILD}"


def _check(target):
    """Start it once. A system library can be missing on a new computer."""
    command = target / ("llama-completion.exe" if sys.platform == "win32" else "llama-completion")
    try:
        # A setting meant for another install must not make this one look broken. A run ignores them too.
        result = subprocess.run([str(command), "--version"], capture_output=True, stdin=subprocess.DEVNULL, timeout=60,
                                text=True, encoding="utf-8", errors="replace",
                                env={key: value for key, value in os.environ.items() if not key.startswith("LLAMA_ARG_")})
        log = result.stdout + result.stderr
        if result.returncode == 0 and BUILD[1:] in log:
            return
    except (OSError, subprocess.TimeoutExpired) as error:
        log = str(error)
    if sys.platform == "win32":
        hint = "Install the Microsoft Visual C++ Redistributable from https://aka.ms/vs/17/release/vc_redist.x64.exe"
    elif "libgomp" in log:
        hint = "Install libgomp, for example with 'sudo apt install libgomp1'"
    else:
        hint = "It may need a newer system. " + (log.strip().splitlines() or ["It printed no message"])[-1][:300]
    raise RuntimeError(f"the downloaded llama.cpp does not start on this computer. {hint}")


def _install(unpacked, target, name):
    """Replace and start the folder while no other command touches it. A second first run waits, then uses the same copy."""
    deadline = time.monotonic() + 90
    while True:
        try:
            with release_lock(target.parent, BUILD):
                if installed(name) is not None:
                    return
                # Left over when someone deleted only part of the folder.
                shutil.rmtree(target, ignore_errors=True)
                os.rename(unpacked, target)
                try:
                    _check(target)
                except RuntimeError:
                    shutil.rmtree(target, ignore_errors=True)
                    raise
                return
        except ReleaseBusyError:
            if time.monotonic() > deadline:
                raise RuntimeError("another command is still installing llama.cpp. Wait for it, then run this command again") from None
            time.sleep(0.2)


def fetch(name, *, yes=False):
    """Download, check and unpack the pinned build after a yes. Returns the program's path, or None after a no."""
    archive_name, size, digest = build()
    if not yes and not _agreed(size):
        return None
    target = folder()
    parent = ensure_directory(target.parent.resolve())
    with tempfile.TemporaryDirectory(dir=parent, prefix=".download-") as private:
        archive = Path(private) / "archive"
        _download(_RELEASE + archive_name, size, digest, archive)
        _install(_unpack(archive, archive_name, Path(private) / "files"), target, name)
    print(f"Installed llama.cpp {BUILD} in {target}. Delete that folder to remove it.", file=sys.stderr)
    return installed(name)
