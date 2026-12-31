"""Hand one verified GGUF to an installed local runtime without running shell text."""

import hashlib
import os
from pathlib import Path
import re
import secrets
import shutil
import subprocess
import sys
import tempfile

from .cache import _open_regular
from . import llama, reports
from .completion import completion_options, needs_jinja


def executable(args):
    reports.validate_options(args)
    if not 1 <= args.context <= 1048576:
        raise ValueError("--context must be between 1 and 1048576 tokens")
    if args.gpu_layers is not None and not 0 <= args.gpu_layers <= 999:
        raise ValueError("--gpu-layers must be between 0 and 999")
    if args.max_tokens is not None and not 1 <= args.max_tokens <= 1048576:
        raise ValueError("--max-tokens must be between 1 and 1048576")
    if args.max_tokens is not None and args.prompt is None:
        raise ValueError("--max-tokens requires --prompt")
    if args.runtime != "llama.cpp" and any(v is not None for v in (args.max_tokens, args.cache_type, args.gpu_layers)):
        raise ValueError("--gpu-layers, --cache-type and --max-tokens require --runtime llama.cpp")
    if args.prompt == "-":
        args.prompt = sys.stdin.read(1048577)
    if args.prompt is not None and (not args.prompt.strip() or "\0" in args.prompt or len(args.prompt) > 1048576):
        raise ValueError("use a nonempty prompt of at most 1048576 characters")
    if args.runtime == "llama.cpp":
        # Recent llama-cli builds start a loopback server even when offline.
        choices = ["llama-completion", "llama-cli"] if args.prompt or args.offline else ["llama-cli", "llama-completion"]
    else:
        choices = ["ollama" if args.runtime == "ollama" else "lms"]
    if reports.wanted(args):
        choices = ["llama-completion"]
    for find in (shutil.which, *([llama.installed] if args.runtime == "llama.cpp" else [])):
        for name in choices:
            if command := find(name):
                return command
    if args.runtime == "llama.cpp" and not args.offline and llama.build():
        if command := llama.fetch(choices[0], yes=args.yes):
            return command
        raise ValueError("llama.cpp is needed to run a model. " + _install_hint(args.runtime))
    raise ValueError(f"{' or '.join(choices)} was not found on PATH. " + _install_hint(args.runtime))


def _install_hint(runtime):
    if runtime == "ollama":
        return "Install Ollama from https://ollama.com/download, open it once and run this command again"
    if runtime == "lmstudio":
        return "Install LM Studio from https://lmstudio.ai, open it once and run this command again"
    install = "Run 'brew install llama.cpp'" if sys.platform == "darwin" else (
        "Run 'winget install llama.cpp'" if sys.platform == "win32" else "Install llama.cpp with Homebrew, Nix or your package manager")
    return install + ", or unpack a build from https://github.com/ggml-org/llama.cpp/releases, then run this command again"


def _invoke(command, *, setup=False, prompt=None, env=None):
    result = subprocess.run(command, input=prompt, text=True, encoding="utf-8", env=env,
                            stdout=sys.stderr if setup else None,
                            stdin=subprocess.DEVNULL if setup else None)
    if result.returncode:
        raise RuntimeError(f"{Path(command[0]).name} exited with status {result.returncode}")


def _llama(args, executable, path):
    command = [executable, "--offline", "-m", str(path), "-c", str(args.context), "--log-verbosity", "1" if args.prompt else "2"]
    if args.gpu_layers is not None:
        command += ["--gpu-layers", str(args.gpu_layers)]
    if args.cache_type:
        command += ["--cache-type-k", args.cache_type, "--cache-type-v", args.cache_type]
        if args.cache_type != "f16":
            command += ["--flash-attn", "on"]
    if args.prompt:
        command += ["-n", str(args.max_tokens or 128)]
    if Path(executable).stem == "llama-completion":
        command += completion_options(path)
    env = {key: value for key, value in os.environ.items() if not key.startswith("LLAMA_ARG_")}
    if not args.prompt:
        if Path(executable).stem == "llama-completion":
            command += ["--conversation", "--interactive-first"]
        if not sys.stdin.isatty():
            command += ["--simple-io"]
        _invoke(command, env=env)
        return
    with tempfile.TemporaryDirectory(prefix="modelswarm-prompt-") as private:
        prompt = Path(private) / "prompt.txt"
        prompt.write_text(args.prompt, encoding="utf-8")
        command += ["--temp", "0", "--reasoning", "off", "--single-turn", "--no-display-prompt",
                    "--no-escape", "--color", "off", "-f", str(prompt)]
        result = subprocess.run(command, env=env, stderr=subprocess.PIPE, text=True, encoding="utf-8", errors="replace")
        log = result.stderr or ""
        if result.returncode and needs_jinja(log):
            _invoke([*command, "--jinja"], env=env)
            return
        sys.stderr.write(log)
        if result.returncode:
            raise RuntimeError(f"{Path(executable).name} exited with status {result.returncode}")


def _ollama(args, executable, path, digest):
    name = f"modelswarm-{digest[:32]}-c{args.context}"
    env = {**os.environ, "OLLAMA_HOST": "127.0.0.1:11434"}
    with tempfile.TemporaryDirectory(dir=path.parent) as private:
        # Never interpolate a model filename into a Modelfile.
        os.link(path, Path(private) / "weights.gguf", follow_symlinks=False)
        spec = Path(private) / "Modelfile"
        spec.write_text(f"FROM ./weights.gguf\nPARAMETER num_ctx {args.context}\n", encoding="utf-8")
        _invoke([executable, "create", name, "-f", str(spec)], setup=True, env=env)
    _invoke([executable, "run", name], prompt=args.prompt, env=env)


def _lmstudio(args, executable, path, digest):
    namespace = "modelswarm/" + digest
    result = subprocess.run([executable, "import", str(path), "--hard-link", "--user-repo", namespace, "--yes"],
                            capture_output=True, stdin=subprocess.DEVNULL, text=True, encoding="utf-8")
    if result.returncode:
        # lms import refuses repeat imports. A signed and a public snapshot can
        # have separate blobs for the same digest, so verify that case again.
        message = re.sub(r"\x1b\[[0-9;]*m", "", result.stdout + result.stderr)
        target = re.search(r"Target file already exists:\s*(.+)", message)
        if not target:
            raise RuntimeError("LM Studio import failed. Check lms and ensure your model folder is on the cache volume.")
        existing = Path(target.group(1).strip())
        if existing.parts[-3:] != ("modelswarm", digest, path.name):
            raise RuntimeError("LM Studio reported an unexpected import path")
        with _open_regular(existing) as source:
            if not path.samefile(existing) and hashlib.file_digest(source, "sha256").hexdigest() != digest:
                raise RuntimeError("LM Studio already contains a different file at the requested path")
    identifier = "modelswarm-" + secrets.token_hex(12)
    _invoke([executable, "load", f"{namespace}/{path.name}", "--local", "--exact",
             "--identifier", identifier, "--context-length", str(args.context), "--ttl", "120"], setup=True)
    try:
        _invoke([executable, "chat", identifier, "--dont-fetch-catalog"], prompt=args.prompt)
    finally:
        _invoke([executable, "unload", identifier], setup=True)


def launch(args, command, result):
    # llama.cpp opens the first part of a split model and finds the rest by name.
    file, *parts = result["verified"]
    path = Path(result["snapshot"]) / file["path"]
    measured = (not parts and args.sample and args.runtime == "llama.cpp" and Path(command).stem == "llama-completion"
                and args.max_tokens in (None, 128))
    if reports.wanted(args) or measured:
        reports.measure(args, command, path, file)
    elif args.runtime == "llama.cpp":
        _llama(args, command, path)
    elif args.runtime == "ollama":
        _ollama(args, command, path.resolve(strict=True), file["sha256"])
    elif path.is_symlink():
        # Signed snapshots point at digest-named blobs. Give lms a hard link
        # with the GGUF basename, never a relative symlink from another tree.
        blob = path.resolve(strict=True)
        with tempfile.TemporaryDirectory(dir=blob.parent) as private:
            alias = Path(private) / path.name
            os.link(blob, alias, follow_symlinks=False)
            _lmstudio(args, command, alias, file["sha256"])
    else:
        _lmstudio(args, command, path, file["sha256"])
