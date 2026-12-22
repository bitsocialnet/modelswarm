"""Mac pilot for one fixed download and answer. Each round downloads about 812 MB."""
import argparse
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import time


REPO = "unsloth/SmolLM2-360M-Instruct-GGUF"
REVISION = "391ed11137586e383b1be0fab9acf01d282c2e11"
FILE = "SmolLM2-360M-Instruct-Q4_K_M.gguf"
DIGEST = "16c7f1667fea34bacad196a57b548effcb37614db4ab5677a20c8c7b823b9e63"
PROMPT = json.loads((Path(__file__).resolve().parents[1] / "src/modelswarm/test-prompts.json")
                    .read_text(encoding="utf-8"))["planet-v1"]
OFFLINE = ["/usr/bin/sandbox-exec", "-p", "(version 1)(allow default)(deny network*)"]
CLIENTS = ["hf", "openface", "modelswarm"]


def run(args, home, *, offline):
    env = {"PATH": os.environ["PATH"], "HOME": str(home), "TMPDIR": str(home), "LANG": "en_US.UTF-8",
           "XDG_CACHE_HOME": str(home / "cache"), "HF_HOME": str(home / "hf"),
           "HF_HUB_DISABLE_IMPLICIT_TOKEN": "1", "HF_HUB_DISABLE_TELEMETRY": "1",
           "DO_NOT_TRACK": "1", "HF_HUB_DISABLE_PROGRESS_BARS": "1"}
    if offline:
        env["HF_HUB_OFFLINE"] = "1"
    start = time.perf_counter()
    try:
        result = subprocess.run((OFFLINE if offline else []) + args, env=env, cwd=home, timeout=300,
                                stdout=subprocess.PIPE, stderr=subprocess.PIPE, stdin=subprocess.DEVNULL)
    except subprocess.TimeoutExpired:
        return "timeout", b"", round(time.perf_counter() - start, 3)
    return result.returncode, result.stdout, round(time.perf_counter() - start, 3)


def attempt(name, commands, home, *, offline):
    cache = home / "models"
    source = home / "planet.txt"
    source.write_text(PROMPT, encoding="utf-8")
    args = {
        "hf": ["download", REPO, FILE, "--revision", REVISION, "--cache-dir", str(cache), "--quiet"],
        "openface": ["pull", "--mode", "http", "--no-seed", "--no-dht", "--repo", REPO,
                     "--revision", REVISION, "--file", FILE, "--out", str(cache)],
        "modelswarm": ["run", REPO, "--revision", REVISION, "--file", FILE, "--sha256", DIGEST,
                       "--cache-dir", str(cache), "--context", "2048", "--prompt", PROMPT],
    }[name]
    if offline and name != "hf":
        args.append("--offline")
    status, output, seconds = run([commands[name], *args], home, offline=offline)
    if status:
        return {"failed": "client", "status": status, "seconds": seconds}
    files = list(cache.rglob(FILE))
    if len(files) != 1 or not files[0].resolve().is_relative_to(home):
        return {"failed": "unexpected file location"}
    path = files[0]
    with path.open("rb") as model:
        if hashlib.file_digest(model, "sha256").hexdigest() != DIGEST:
            return {"failed": "wrong digest"}
    if name != "modelswarm":
        # Match the CLI's single-turn defaults. Exclude the harness's independent
        # digest check and directory walk from every client's timing.
        status, output, runtime = run([
            commands["llama-completion"], "--offline", "-m", str(path), "-c", "2048",
            "--log-verbosity", "1", "-n", "128", "--temp", "0", "--reasoning", "off",
            "--single-turn", "--no-display-prompt", "--no-escape", "--color", "off", "-f", str(source),
        ], home, offline=offline)
        seconds += runtime
    if status or not re.search(rb"\bJupiter\b", output, re.I):
        return {"failed": "answer", "status": status, "seconds": round(seconds, 3)}
    return {"matched": True, "bytes": path.stat().st_size, "seconds": round(seconds, 3)}


def measure(name, commands, home):
    result = {"client": name, "cold": attempt(name, commands, home, offline=False)}
    if result["cold"].get("matched"):
        result["offline"] = attempt(name, commands, home, offline=True)
        if name == "openface" and result["offline"].get("failed") == "client":
            status, _, elapsed = run([commands[name], "search", "--refresh", "--limit", "1", REPO], home, offline=False)
            result["refresh"] = {"status": status, "seconds": elapsed}
            if not status:
                result["after_refresh"] = attempt(name, commands, home, offline=True)
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--download", action="store_true", required=True, help="Allow public downloads into empty temporary profiles")
    parser.add_argument("--rounds", type=int, choices=[1, 3], default=1, help="Three rounds rotate the starting client")
    args = parser.parse_args()
    commands = {name: shutil.which(name) for name in [*CLIENTS, "llama-completion"]}
    if not commands["openface"]:
        commands["openface"] = shutil.which("openface-darwin-arm64")
    if not Path(OFFLINE[0]).exists() or not all(commands.values()):
        parser.error("Need macOS sandbox-exec, hf, openface, modelswarm and llama-completion on PATH")
    failed = False
    for index in range(args.rounds):
        for name in CLIENTS[index:] + CLIENTS[:index]:
            with tempfile.TemporaryDirectory(prefix="modelswarm-pilot-") as folder:
                result = measure(name, commands, Path(folder).resolve())
                print(json.dumps({"round": index + 1, "utc": datetime.now(timezone.utc).isoformat(), **result}), flush=True)
                failed |= not result.get("after_refresh", result.get("offline", {})).get("matched", False)
    return int(failed)


if __name__ == "__main__":
    raise SystemExit(main())
