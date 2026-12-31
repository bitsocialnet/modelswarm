"""Public Hub file selection and verified snapshots for pull and run."""

from dataclasses import dataclass
from functools import cache
import os
from pathlib import Path
import re
import sys
import time

from . import reports
from .cache import _open_regular, cache_root, check_windows_paths, ensure_directory
from .formats import MTP, data_filename, detect_format, is_flagged, split_paths, standalone_path
from .manifest import HEX256, MAX_TOTAL_BYTES, validate_relative_path
from .upstream import PublicHub, UpstreamError, UpstreamFile, UpstreamModel, parse_model_ref


_Q4 = re.compile(r"(?:^|[/._-])Q4_K_M(?:[._-]mtp)?(?:-\d{5}-of-\d{5})?\.gguf$", re.I)


@dataclass(frozen=True)
class SplitFile(UpstreamFile):
    """A GGUF in several parts, named after its first part and sized as a whole."""

    parts: tuple = ()


def _parts(file):
    return getattr(file, "parts", (file,))


def is_model_ref(value):
    # A local manifest always wins, including the ambiguous owner/name case.
    if "://" in value:
        return True
    return (value.count("/") == 1 and not value.lower().endswith((".json", ".modelswarm"))
            and not value.startswith(("/", ".")) and not os.path.lexists(value))


def _standalone(file):
    return standalone_path(file.path) and file.size >= 24 and file.algorithm == "sha256"


def _split(model, path):
    paths = split_paths(path)
    parts = tuple(model.files[name] for name in paths or () if name in model.files)
    if not parts or len(parts) != len(paths) or any(part.size < 24 or part.algorithm != "sha256" for part in parts):
        return None
    return SplitFile(path, sum(part.size for part in parts), parts[0].digest, "sha256", parts)


def _runnable(model):
    return [choice for path, file in model.files.items()
            if (choice := file if _standalone(file) else _split(model, path))]


def _default(model):
    """The file to take when nobody names one, or nothing when the choice is unclear.

    Plain single files decide first. A split or MTP copy beside them must not make an obvious choice unclear.
    """
    options = _runnable(model)
    if not options:
        raise ValueError("no complete GGUF with a SHA-256 found; use pull --list to inspect available files")
    single = [file for file in options if not isinstance(file, SplitFile)]
    for group in ([file for file in single if not MTP.search(file.path)], single, options):
        for choice in (group, [file for file in group if _Q4.search(file.path)]):
            if len(choice) == 1:
                return choice
    return None


def select_files(model, files, expected, *, run=False):
    if files:
        for path in files:
            validate_relative_path(path)
            if path not in model.files:
                raise ValueError(f"file absent from the pinned revision: {path}")
        selected = [model.files[path] for path in dict.fromkeys(files)]
    elif expected is not None:
        selected = [file for file in model.files.values() if file.digest == expected]
    elif run or any(path.lower().endswith(".gguf") for path in model.files):
        selected = _default(model)
        if selected is None:
            raise ValueError("multiple GGUF files available; use pull --list and select one with --file")
    else:
        selected = [file for file in model.files.values() if data_filename(file.path)]
    if expected is not None and (len(selected) != 1 or selected[0].digest != expected):
        raise ValueError("--sha256 must match exactly one selected file in the pinned metadata")
    if run:
        selected = [_split(model, file.path) or file for file in selected]
        if len(selected) != 1 or not (_standalone(selected[0]) or isinstance(selected[0], SplitFile)):
            raise ValueError("run needs one GGUF model with a SHA-256. For a split model choose part 00001. Sidecars cannot run alone")
    if not selected or any(not data_filename(part.path) for file in selected for part in _parts(file)):
        raise ValueError("public pulls require a GGUF, safetensors, JSON or supported text file")
    if sum(file.size for file in selected) > MAX_TOTAL_BYTES:
        raise ValueError("selection exceeds the transfer size limit; narrow it with --file")
    return selected


def cache_candidates(cache, repo, file):
    # Only look up this file in known caches. Never traverse user directories.
    if file.algorithm != "sha256":
        return ()
    home = Path.home()
    hf_home = Path(os.getenv("HF_HOME") or home / ".cache/huggingface")
    hf = Path(os.getenv("HF_HUB_CACHE") or hf_home / "hub")
    ollama = Path(os.getenv("OLLAMA_MODELS") or home / ".ollama/models")
    blob = Path("models--" + repo.replace("/", "--")) / "blobs" / file.digest
    candidates = (cache_root(cache) / blob, hf / blob, ollama / "blobs" / ("sha256-" + file.digest),
                  home / ".lmstudio/models" / repo / file.path,
                  home / ".cache/lm-studio/models" / repo / file.path)
    if "/" in repo:
        candidates += (home / ".openface/models" / repo.replace("/", "--") / file.path,)
    return candidates


def cached_release_file(hub, entry):
    """Find local Hub bytes for a signed entry. Caller checks all signed hashes."""
    file = UpstreamFile(entry["path"], entry["size"], entry["sha256"], "sha256")
    path = hub.blob_path(file)
    try:
        with _open_regular(path):
            return path
    except FileNotFoundError:
        return None


def _link(blob, output):
    # The private Hub snapshot contains hard links, including on Windows where
    # symlinks often require administrator privileges or Developer Mode.
    ensure_directory(output.parent)
    try:
        os.link(blob, output, follow_symlinks=False)
    except FileExistsError:
        if output.is_symlink() or not output.samefile(blob):
            raise ValueError(f"unexpected file in Hub snapshot: {output}") from None


def _item(file):
    item = {"path": file.path, "bytes": file.size, file.algorithm: file.digest}
    if isinstance(file, SplitFile):
        item["parts"] = [_item(part) for part in file.parts]
    return item


def _check_split_run(args, file, unpinned):
    if not isinstance(file, SplitFile) or args.command != "run":
        return
    if args.sha256 is not None and unpinned:
        raise ValueError(f"--sha256 covers only the first of this model's {len(file.parts)} files. "
                         f"Add --revision {unpinned} to pin them all")
    if args.runtime != "llama.cpp":
        raise ValueError("split models run with --runtime llama.cpp. Choose a single-file GGUF for Ollama or LM Studio")
    if reports.wanted(args):
        raise ValueError("--report and --share cover single-file models. A report names one file hash and this model has "
                         f"{len(file.parts)} files")


def _fit_memory(args):
    from .fit import memory
    if not 512 <= args.context <= 131072:
        raise ValueError("fit requires --context between 512 and 131072 tokens")
    capacity = memory(args.fit, cpu_only=args.gpu_layers == 0)
    if args.command == "run":
        if capacity["kind"] == "cpu":
            if args.runtime != "llama.cpp" or args.gpu_layers not in (None, 0):
                raise ValueError("CPU fit requires llama.cpp with --gpu-layers 0. Specify gpu:N or unified:N for offload")
            args.gpu_layers = 0
        elif capacity["kind"] == "gpu" and args.gpu_layers == 0:
            raise ValueError("GPU fit conflicts with --gpu-layers 0. Specify cpu:N for CPU inference")
    return capacity


def _local_candidate(hub, root, repo, snapshot, file):
    # A peer download with gaps can have its final length. Ask the local
    # verifier once and retain the verified blob for the selected variant.
    check_windows_paths([snapshot / file.path])
    try:
        blob, _ = hub.obtain_local(file, progress=None, reuse=cache_candidates(root, repo, file))
        return blob
    except UpstreamError as error:
        if error.code != "CacheMiss":
            raise
        return None


def _listing(hub, repo, revision, offline, requested, expected, *, swarm=False):
    # Only a full commit can reuse a saved listing implicitly. Re-parse it
    # through the same public metadata checks and fail closed on corruption.
    if re.fullmatch(r"[0-9a-f]{40}", revision):
        try:
            return hub.metadata(repo, revision, offline=True), True
        except UpstreamError as error:
            if error.code != "CacheMiss":
                raise
            if offline or requested or expected or swarm:
                from .fit import catalogue_files
                pins = catalogue_files(repo, revision)
                files = {path: UpstreamFile(path, info["bytes"], digest, "sha256")
                         for (path, digest), info in pins.items()}
                # These are selected files, never a complete repository listing.
                # For ordinary HTTPS, only resolve an explicitly named file or hash.
                named = requested and all(path in files for path in requested)
                by_digest = not requested and any(f.digest == expected for f in files.values())
                if files and (offline or swarm or named or by_digest):
                    return UpstreamModel(repo, revision, files, bundled=True), True
            if offline:
                raise
    return hub.metadata(repo, revision, persist=True, offline=offline), offline


def _check_listing(client, model, selected):
    fresh = client.metadata(model.repo, model.commit)
    if model.bundled:
        if any(fresh.files.get(item.path) != item for item in selected):
            raise ValueError("the selected catalogue file differs from the public metadata for this commit")
    elif fresh != model:
        raise ValueError("the saved listing differs from the public metadata for this commit")


def pull(args, emit):
    repo, revision, file = parse_model_ref(args.manifest, args.revision)
    if file and args.file and args.file != [file]:
        raise ValueError("URL path conflicts with --file")
    if args.list and (file or args.file or args.sha256):
        raise ValueError("use --list with a repository, without a file or SHA-256")
    if args.sha256 is not None and not HEX256.fullmatch(args.sha256):
        raise ValueError("--sha256 must be 64 lowercase hexadecimal characters")
    capacity = _fit_memory(args) if getattr(args, "fit", None) is not None else None
    hub = PublicHub(args.cache_dir, timeout=args.timeout)
    requested = [file] if file else args.file
    swarm = getattr(args, "swarm", False)
    model, local_only = _listing(hub, repo, revision, args.offline, requested, args.sha256, swarm=swarm)
    result = {"command": "pull", "source": "huggingface", "signed": False,
              "name": repo, "revision": model.commit, "cache_dir": str(cache_root(args.cache_dir))}
    if model.bundled:
        result["metadata"] = "bundled-subset"
    if args.list:
        records = [_item(entry) for entry in model.files.values() if data_filename(entry.path)]
        return {**result, "available": records}
    snapshot = hub.cache / ("models--" + repo.replace("/", "--")) / "snapshots" / model.commit
    available = None
    if capacity is not None:
        from .fit import recommend
        pinned = bool(requested) or args.sha256 is not None
        if pinned:
            choices = select_files(model, requested, args.sha256, run=True)
        else:
            choices = _runnable(model)
            if args.command == "run" and (args.runtime != "llama.cpp" or reports.wanted(args)):
                # These runs take one file, so a split model must not outrank a file that works.
                # With nothing else to choose, _check_split_run says why the model cannot run.
                choices = [item for item in choices if not isinstance(item, SplitFile)] or choices
        if not choices:
            raise ValueError("no complete GGUF with a SHA-256 available to fit")
        if not pinned and swarm:
            from .fit import catalogue_files
            from .peer_delivery import pin_for
            pins = catalogue_files(repo, model.commit)
            choices = [item for item in choices if pin_for(pins, item)]
            if not choices:
                raise ValueError("No pinned swarm for any standalone file at this revision. Omit --swarm for HTTPS.")
        if not pinned and args.offline and args.command == "run":
            local = cache(lambda entry: _local_candidate(hub, args.cache_dir, repo, snapshot, entry))
            available = lambda entry: all(local(part) for part in _parts(entry))
        choice, plan = recommend(model, choices, capacity, args.context, args.cache_type or "f16",
                                 pinned=pinned, available=available)
        if args.command == "fit":
            if model.bundled:
                plan["metadata"] = "bundled-subset"
            return {"command": "fit", "name": repo, "revision": model.commit, "file": _item(choice), **plan}
        # The inventory prompt alone exceeds 2,048 tokens on the tested
        # tokenizers. Preserve intentional short runs for failure reports.
        if not args.fixed_context and args.sample == "inventory-v1" and plan["context"] < 4096:
            raise ValueError("inventory-v1 needs a larger context. Try a smaller model or the planet-v2 sample")
        if args.fixed_context and plan["context"] != args.context:
            raise ValueError(f"no eligible GGUF fits at the requested {args.context} tokens. "
                             f"Try --context {plan['context']} for {choice.path}")
        args.context = plan["context"]
        emit("hub_fit", explanation=plan["explanation"])
        selected = [choice]
    else:
        selected = select_files(model, requested, args.sha256, run=args.command == "run")
    if len(selected) == 1:
        # A branch can change the other parts while the first keeps its hash. A commit fixes all of them.
        _check_split_run(args, selected[0], None if revision == model.commit else model.commit)
    selected = list(dict.fromkeys(part for file in selected for part in _parts(file)))
    check_windows_paths(snapshot / entry.path for entry in selected)
    if swarm and (len(selected) != 1 or not _standalone(selected[0])):
        raise ValueError("--swarm requires one standalone catalogue GGUF")
    if len(selected) > 1 and not args.offline:
        hub.check_space(selected)
    verified = []
    for entry in selected:
        emit("hub_file", path=entry.path, bytes=entry.size, revision=model.commit)
        last = 0

        def report(completed, total):
            nonlocal last
            now = time.monotonic()
            if completed == total or now - last > 1:
                emit("hub_progress", path=entry.path, completed=completed, bytes=total)
                last = now

        try:
            reuse = cache_candidates(args.cache_dir, repo, entry)
            if available is not None:
                blob = local(entry)
            elif swarm:
                from .peer_delivery import receiver

                def check_access(deadline):
                    if local_only:
                        client = PublicHub(args.cache_dir, timeout=min(12, hub._remaining(deadline)))
                        _check_listing(client, model, selected)

                transfer = receiver(hub, model, entry, check_access, emit, report)
                blob, _ = hub.obtain_pinned(entry, progress=report, reuse=reuse, receive=transfer)
            elif model.bundled and local_only:
                blob, _ = hub.obtain_local(entry, progress=report, reuse=reuse)
            else:
                blob, _ = hub.obtain(repo, model.commit, entry.path, resume=True, progress=report,
                                     offline=local_only, reuse=reuse)
        except UpstreamError as error:
            if args.offline or swarm or not local_only or error.code != "CacheMiss":
                raise
            # A saved listing can authorize local reuse only. A fresh client
            # checks current public access once before the first network fetch,
            # without satisfying that check from its in-memory model cache.
            hub = PublicHub(args.cache_dir, timeout=args.timeout)
            _check_listing(hub, model, selected)
            local_only = False
            blob, _ = hub.obtain(repo, model.commit, entry.path, resume=True, progress=report)
        detected = detect_format(blob, filename=entry.path)
        suffix = Path(entry.path).suffix.lower()
        if is_flagged(detected) or (suffix in {".gguf", ".safetensors", ".json"} and suffix != "." + detected):
            raise ValueError(f"unexpected or unsafe file format for {entry.path}: {detected}")
        verified.append((blob, entry))
    for blob, entry in verified:
        _link(blob, snapshot / entry.path)
        emit("hub_verified", path=entry.path, digest=entry.digest)
    emit("hub_snapshot", snapshot=str(snapshot))
    return {**result, "snapshot": str(snapshot), "files": [entry.path for entry in selected],
            "verified": [_item(entry) for entry in selected]}


def display(event, **fields):
    if event == "hub_fit":
        message = fields["explanation"]
    elif event == "hub_source":
        message = fields["source"]
    elif event == "hub_progress":
        total = fields["bytes"]
        percent = 100 * fields["completed"] / total if total else 100
        message = f'{percent:5.1f}% received · {fields["completed"]:,} of {total:,} bytes'
    elif event == "hub_verified":
        message = f'Verified {fields["path"]} · {fields["digest"]}'
    elif event == "hub_file":
        message = f'Hugging Face · {fields["path"]} · {fields["bytes"]:,} bytes · {fields["revision"]}'
    else:
        message = fields["snapshot"]
    print(message, file=sys.stderr, flush=True)
