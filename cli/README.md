# ModelSwarm CLI

Download open-weight models from public Hugging Face repositories or verified ModelSwarm releases. Run a GGUF with llama.cpp, Ollama or LM Studio. Use [signed releases](RELEASES.md) to share a manifest and [the local endpoint](ENDPOINT.md) to use verified weights with the Hugging Face SDK.

## Install

Install the latest release with [uv](https://docs.astral.sh/uv/guides/tools/) and Python 3.11. No checkout is needed.

```sh
uv tool install --python 3.11 "https://github.com/bitsocialnet/modelswarm/archive/refs/tags/v0.4.0.zip#subdirectory=cli"
```

From a checkout, use `uv tool install --python 3.11 ./cli`. A wheel built with `uv build --wheel cli` also works in place of `./cli`. Make sure uv's executable directory is on your PATH. The CLI has not been published to PyPI. The `modelswarm` package there is a different project.

The native [libtorrent 2.1.1 wheels](https://pypi.org/project/libtorrent/2.1.1/#files) for CPython 3.11 cover Linux x64 and arm64, Windows x86 and x64, macOS 14+ on Apple Silicon and macOS 15+ on Intel.

For development, use an editable install in the worktree.

```sh
uv venv --python 3.11 cli/.venv
uv pip install --python cli/.venv/bin/python -e cli
cli/.venv/bin/modelswarm --help
```

## Choose a file for this machine

Use `fit` to get an estimate without downloading weights. It measures this machine unless you enter a memory budget. For a single step that chooses a file, verifies it and launches a local runtime, use `run --fit`.

```sh
modelswarm fit unsloth/SmolLM2-360M-Instruct-GGUF
modelswarm fit Qwen/Qwen3-14B-GGUF --memory gpu:16 --context 32768
modelswarm run unsloth/SmolLM2-360M-Instruct-GGUF --fit auto --prompt "What is the largest planet?"
```

- Detection uses Apple unified memory, the capacity of a single NVIDIA GPU when available on Linux or Windows, or system RAM for CPU inference. The capacity stays on this computer. On a Mac it also asks Metal how much of that memory the GPU may use, about 37 of 48 GiB by default. A manual `unified:N` value assumes two thirds up to 36 GiB and three quarters above. Use `--memory gpu:16`, `cpu:32` or `unified:24` for a manual estimate. Pass the same value to `run --fit` instead of `auto`.
- The estimate reserves room for the OS or GPU, weights, context cache and runtime overhead. The [catalogue checks](../catalogue/README.md#check-pinned-download-availability) provide context limits and cache costs where available. Unknown architectures use an approximate allowance. Other apps and runtime support can change the result.
- The recommendation keeps the context when possible and prefers the highest fitting bit depth between 4 and 8. At the same depth it favors common formats such as Q8_0 and Q4_K_M, then the larger file. `fit` may suggest a shorter context. `run --fit` starts at 2,048 tokens, or 8,192 for `inventory-v1`. Automatic selection stops before downloading if that longer sample would have less than 4,096 tokens. Explicit context, file and digest pins always take precedence. CPU fitting requires llama.cpp and sets zero GPU layers. For signed bundles choose the file explicitly.
- Split models need CLI 0.3.0 or newer. They count as one choice with the size of all parts. `run` takes part `00001`, downloads and verifies every part, then opens the first in llama.cpp. Ollama, LM Studio, `--report`, `--share` and `--swarm` still need a single-file GGUF.
- In a terminal `fit` prints the pick and the command to run it. Redirect the output for JSON.
- `fit --offline` can use saved public metadata. An unpinned `run --fit auto --offline` looks for a local variant and verifies it before running.

## Download and run a public model

The example below uses a 271 MB SmolLM2 file. `--list` reads public metadata only. `run` downloads the selected file over HTTPS, verifies it and passes it to [llama.cpp](https://github.com/ggml-org/llama.cpp). If llama.cpp is missing, `run` [offers to download it](#llamacpp).

```sh
modelswarm pull unsloth/SmolLM2-360M-Instruct-GGUF --list

modelswarm run unsloth/SmolLM2-360M-Instruct-GGUF \
  --revision 391ed11137586e383b1be0fab9acf01d282c2e11 \
  --file SmolLM2-360M-Instruct-Q4_K_M.gguf \
  --sha256 16c7f1667fea34bacad196a57b548effcb37614db4ab5677a20c8c7b823b9e63 \
  --context 2048 \
  --prompt "Name the largest planet in our Solar System."

modelswarm run https://huggingface.co/unsloth/SmolLM2-360M-Instruct-GGUF/blob/391ed11137586e383b1be0fab9acf01d282c2e11/SmolLM2-360M-Instruct-Q4_K_M.gguf --offline
```

- Replace `run` with `pull` and omit runtime and prompt options to download only. Paste a public model, revision, file or direct download URL. An existing local manifest takes priority over a matching `owner/model` ID. Use `./` for a local path or the full HTTPS URL for a model.
- For repositories with GGUFs, the default choice is the single standalone GGUF or a unique Q4_K_M. If several choices remain, select one with `--file`. A supplied SHA-256 must match exactly one selected file before transfer. For a repository without GGUFs, `pull` selects supported data files, including safetensors, JSON and text. Use `--list` to review sizes and repeat `--file` to limit a download. Companion files can be downloaded explicitly. A GGUF needs SHA-256 metadata to run. A split GGUF also needs every part and llama.cpp. To run one with `--sha256`, add `--revision` with the full commit, because the hash covers only the first part.
- The [public upstream client](ENDPOINT.md#resolution-integrity-and-policy) resolves a full commit, checks every file's digest, size and format, and excludes private, gated, executable, pickle and unknown files. By default this path uses only HTTPS and sends no account credentials. It makes no claim of publisher authorship. `--allow-unsafe` applies to manifest pulls only.
- ModelSwarm looks for the requested SHA-256 in its own cache, the Hugging Face cache and known OpenFace, Ollama and LM Studio paths. It copies matching bytes into a private cache without a network download and checks the digest during the copy. Its snapshot uses hard links to the verified blobs. Treat the snapshots as read-only.
- Use a full 40-character commit to recheck local bytes before any network lookup. Even on first use, the packaged catalogue pins sizes and hashes for selected GGUFs. With a matching file URL, filename or digest, the CLI can import a local copy while Hugging Face is unavailable. A missing file triggers a fresh public access check before download.
- `--offline` forbids fetching. It uses a saved listing or, for a known full commit, the packaged subset. When the CLI uses this subset, `fit` and `pull` label it `"metadata": "bundled-subset"`. Branches and tags need an earlier saved listing for offline use. An unlisted file needs that listing too.
- For a fresh public GGUF of at least 256 MiB, the CLI requests up to four nonoverlapping ranges after the server confirms range support. It records the received bytes for each part and verifies the whole file against the pinned SHA-256. Existing short downloads resume from their last byte. The SDK endpoint keeps a single stream.
- Interrupted transfers retain the incomplete file privately. ModelSwarm retries transient interruptions twice within the original deadline. Repeat the command to continue a paused transfer. Public Hub timeouts are in seconds per request or file, up to 3,600 (`run` defaults to 3,600 and `pull` to 300). A server ignoring the byte range restarts that file from zero. Completed files are verified before appearing in the snapshot.

### Download from peers and HTTPS together

Use `--swarm` on `pull` or `run` to opt in for one standalone GGUF with a [packaged archive match](../catalogue/README.md). Public discovery exposes your IP address and which archive you want. Peers can receive pieces at up to 2 MiB/s during the transfer. The command leaves no background seeder.

```sh
modelswarm run unsloth/SmolLM2-360M-Instruct-GGUF \
  --revision 391ed11137586e383b1be0fab9acf01d282c2e11 \
  --file SmolLM2-360M-Instruct-Q4_K_M.gguf \
  --swarm --sample planet-v2 --context 2048
```

The CLI checks local copies first. On a cache miss it checks the public Hub, retrieves matching OpenFace or Pirate Face metadata by HTTPS if needed, and validates both infohashes. It discards trackers and web seeds. BitTorrent and HTTPS fill missing pieces together. If a swarm stalls, the CLI tries another match or resumes HTTPS from the verified prefix. The whole file must pass SHA-256 before use.

Save the full commit and filename. If the origin later disappears or cannot be reached, that pin allows a peer-only attempt even on a new machine. If the torrent is also missing locally and its HTTPS host is down, the CLI can request the metadata from peers. It checks both pinned infohashes and the file layout before requesting any model pieces. Recovery still needs a reachable peer with the missing data. A branch name needs a live lookup. Access denials, private or gated metadata and mismatched file identities stop the transfer. For other public files omit `--swarm`. Use `--offline` separately for local files only.

## Run a signed release

Follow [signed release setup](RELEASES.md) once. Obtain the expected publisher's Peer ID from a trusted channel. Use `inspect` to see the signed files and choose one standalone GGUF.

```sh
modelswarm inspect ./model.modelswarm --publisher PUBLISHER_ID
modelswarm run ./model.modelswarm --publisher PUBLISHER_ID --file model.gguf
modelswarm run ./model.modelswarm --publisher PUBLISHER_ID --file model.gguf --offline
# With MODELSWARM_RPC set to your provider
modelswarm run 'pkc://PUBLISHER_ID/example/model@v1#RELEASE_CID' --file model.gguf
```

Both forms verify the publisher and manifest, then check the selected file's SHA-256, torrent pieces and format before launching. Add `--manifest-sha256` to pin the signed manifest or `--sha256` to pin the GGUF. A local unsigned manifest supports `pull` and `verify` only.

`run` uses previously verified bytes or the release's public HTTPS sources with peer discovery disabled. For a peer-only release, first [pull from peers](#peers-discovery-and-recovery) with the same publisher pin. A local signed bundle can run offline using the cached release or a matching public Hub blob in the same ModelSwarm cache. A `pkc://` reference always needs an RPC provider to resolve the signed record.

## Runtime options

Omit `--prompt` to chat. Use `--prompt -` to read a single prompt from stdin without putting the text in the shell history. `run` sends the runtime output to stdout and progress and errors to stderr. It never posts prompts, results or hardware information to ModelSwarm. With [`--share`](#share-a-run) you review the result in your browser and publish it yourself. The selected runtime may keep its own history. Offline mode controls ModelSwarm transfers. Check your runtime’s own network and update settings separately.

- `--runtime llama.cpp` passes `--context` (default 4,096), optional `--gpu-layers` and `--cache-type f16|q8_0|q4_0`. Quantized caches enable flash attention. A single prompt disables reasoning, sets temperature zero and allows up to 128 new tokens by default. Use `--max-tokens` with `--prompt` to change that limit. Interactive use prefers `llama-cli`, which may need loopback sockets. For offline and single-prompt runs, `llama-completion` takes priority.
- `--runtime ollama` uses [Ollama's GGUF import](https://docs.ollama.com/import) and the local server on port 11434. This creates a reusable model tagged with the file digest prefix and context size in the Ollama library, which may consume additional disk space.
- `--runtime lmstudio` uses [lms import](https://lmstudio.ai/docs/cli/local-models/import) to hard-link the verified file into a digest-specific folder. Keep the LM Studio library on the same volume as the cache. A recent `lms` with `load --local --exact` must be installed. This worked with llmster 0.1.6-1 on Apple Silicon. ModelSwarm loads the exact file with the chosen context, opens chat and unloads its instance after the session.

### llama.cpp

`run` uses `llama-completion` or `llama-cli` from PATH. If neither is there, it asks before downloading the [official b13171 build](https://github.com/ggml-org/llama.cpp/releases/tag/b13171) from GitHub, the release that the desktop app bundles. A script has to add `--yes`. With `--offline` nothing is downloaded.

| System                            | Download        | Uses                        |
| --------------------------------- | --------------- | --------------------------- |
| macOS on Apple Silicon            | 17 MB           | Metal                       |
| macOS on Intel (not tested by us) | 13 MB           | CPU                         |
| Linux x64 and arm64               | 37 MB and 30 MB | Vulkan graphics card or CPU |
| Windows x64                       | 39 MB           | Vulkan graphics card or CPU |

The CLI pins the SHA-256 of each archive and starts the program once before it downloads a model. If a system library is missing, it says which one to install. The build stays in `~/.cache/modelswarm/llama.cpp`. Delete that folder to remove it. For another build, such as one with CUDA, put its programs on PATH.

## Share a run

```sh
modelswarm run unsloth/SmolLM2-360M-Instruct-GGUF --fit auto --share
```

`--share` asks the model a public test question, measures the answer and opens [Share a run](https://modelswarm.org/#/share) with the result filled in. You check it there and choose **Publish run report**. Until then nothing is posted. It works for any single-file GGUF, also when the run failed.

- The link holds the same fields as a [saved report](#compare-a-local-measurement). They come after the `#`, which browsers do not send to a website, and the page removes them from the address as it opens. The link stays in your terminal's output.
- `--sample` picks another test question. `--prompt` measures your own text and leaves it out of the report.
- Over SSH, or on Linux without a desktop, the command prints the link so you can open it on another device.
- Add `--report run.json` to keep a copy.

## Compare a local measurement

Run a standard prompt through `llama-completion`. Omit `--report` to check the result without saving anything. With the default 128-token limit, the CLI shows whether the answer contains the expected words, the prompt and context sizes, generation speed and peak resident memory where available. It writes the summary to stderr and the answer to stdout.

To compare the result later, choose a new filename for the report.

```sh
modelswarm run unsloth/SmolLM2-360M-Instruct-GGUF \
  --file SmolLM2-360M-Instruct-Q4_K_M.gguf \
  --revision 391ed11137586e383b1be0fab9acf01d282c2e11 \
  --context 2048 --sample planet-v2 --report ./planet.json
```

Use `--sample inventory-v1 --context 8192` for a longer lookup, or `--prompt -` for private text from stdin. Reports use temperature zero, reasoning off and 128 output tokens. Use a build that prints its build number with `llama-completion --version`. This flow was tested with b13171.

The report contains the GGUF name, SHA-256, BitTorrent v2 pieces root, quantization, runtime, hardware label, settings and available timings. It records actual prompt length, generation steps, allocated context, backend and layers when the runtime reports them. Peak process memory is recorded on macOS and Linux when it is measurable. Your prompt and answer stay out of the report. A public sample includes only its identifier and whether the expected words appeared. A completed run can still miss the expected words. Check `profile.sample_match` separately from the runtime `verdict`. A runtime failure still saves a report and exits with an error. Invalid input, failed verification and missing prerequisites stop before measurement.

Open **Run reports → Your runs** to compare up to 32 JSON reports against runs saved on this device for bundled files. Each group keeps the prompt sample, hardware label, runtime and settings together. Imported reports disappear when you leave the view. For a file outside the catalogue, open its page and choose **Compare reports from another device**. Imported measurements are unsigned. Review the hardware label and notes before saving or signing your own result. Nobody else receives a copy automatically.

## Make, verify and pull

Put model files, configuration, tokenizer files and documentation in one directory. Nested paths are supported. The output manifest must be outside that directory and must not already exist.

`make` skips checkout metadata at the source root, including the `.git/`, `.hg/` and `.svn/` directories and the `.git` file used by Git worktrees. It also skips the root `.cache/huggingface/` directory that `hf download --local-dir` uses for local metadata and partial downloads. Other `.cache/` paths are included. If `make` encounters an error reading the source tree, it exits without writing a manifest.

```sh
cli/.venv/bin/modelswarm make ./model \
  --output ./release.json --name example/model --version v1 --license apache-2.0 \
  --http-base https://mirror.example.org/model/

cli/.venv/bin/modelswarm verify ./release.json ./model

cli/.venv/bin/modelswarm pull ./release.json \
  --manifest-sha256 DIGEST_PRINTED_BY_MAKE \
  --cache-dir ./model-cache
```

The example mirror must actually serve those files, including HTTP Range requests. `--http-base` can be repeated for multiple mirrors or omitted for peer-only distribution. File paths are appended to each base URL. With a pinned Hugging Face revision, the base is `https://huggingface.co/OWNER/REPO/resolve/COMMIT/`.

Payload source URLs cannot contain a query delimiter (`?`) or query parameters: the pinned native web-seed transport does not support them. For files with torrent padding, the decoded URL basename must match the model filename. Unsupported URLs are rejected during manifest validation. A signed release's separate HTTPS manifest URL can still use query parameters.

These manifest commands print one JSON result to stdout, except the terminal `pull` view described below; progress events go to stderr. Errors return status 1; an interrupted pull that saves its progress returns 130. `verify` checks all listed files by default, including flagged ones, without executing them. A missing file, changed size/hash/root or detected format mismatch makes verification fail.

When stderr is a terminal, `pull` draws a live view instead of JSON events: the release header (with the publisher signature for `pkc://` pulls), a map of the current file's pieces, the latest verified pieces and their sources, a piece count per source, and the transfer rate. Bad pieces, sources dropped for sending one, refetched pieces and finished files stay in the scrollback. When stdout is a terminal too, the view replaces the JSON result and an error prints as one `error` line; redirected stdout still receives the JSON result. `--progress json` keeps JSON events and the JSON result on a terminal; `--progress human` forces the view and, without a terminal, prints only those lasting lines. `NO_COLOR` turns off colour. A peer is named by its address and an HTTP source by its manifest host, including after a redirect when the file has one HTTP source. libtorrent 2.1.1 reports which connection each block was requested from, not which one delivered it, so a piece is credited to the source asked for most of its blocks. In JSON mode, `file_started` includes `total_pieces` and `piece_size`, and a `source_banned` event names a source libtorrent dropped after a bad piece.

`make` builds one v2-only torrent per nonempty file and embeds complete metadata, including piece layers, into the JSON manifest. An empty file needs no torrent. The manifest is portable: neither relative `.torrent` paths nor online peers are needed to bootstrap an HTTP download.

### Select files and formats

```sh
cli/.venv/bin/modelswarm pull ./release.json --file weights/model.gguf
cli/.venv/bin/modelswarm verify ./release.json ./model --file weights/model.gguf
cli/.venv/bin/modelswarm pull ./release.json --allow-unsafe
```

Default pulls exclude code, pickle/ZIP-based model files and unknown formats. Known risky filename suffixes are excluded even if a manifest claims a safe format. `--file` is repeatable; explicitly selecting a flagged path requires `--allow-unsafe`. This flag permits downloading, never execution. The output lists any excluded paths as `skipped_flagged`. To verify a default snapshot containing only a safe subset, pass the same `--file` selection, or download the full release explicitly before verifying all files.

GGUF detection checks its header, not every tensor descriptor. Safetensors detection checks bounded header structure, dtype/shape and data offsets. JSON/text receive content checks. A misleading declaration is rejected before publication to the cache, although its bytes may already have been downloaded into staging. Formats that only hold data can still trigger bugs in consuming applications; a hash is not a safety verdict.

### Peers, discovery and recovery

```sh
cli/.venv/bin/modelswarm pull ./release.json --peer 192.0.2.10:6881
cli/.venv/bin/modelswarm pull ./release.json --no-discovery --timeout 120
```

By default libtorrent uses DHT discovery as well as manifest HTTP sources; `--peer` adds explicit endpoints and is repeatable. `--no-discovery` disables DHT, leaving explicit peers and HTTP. Tracker, LSD and PEX discovery are disabled in v0. Downloading can upload verified pieces to peers while the command runs; there is no persistent background seeder after it exits.

Pulls retain partial data privately in `<cache>/.modelswarm/`. Ctrl-C/SIGTERM and the per-file timeout request a flushed checkpoint. During active progress a checkpoint is also requested every 15 seconds; `--checkpoint-interval` changes this (minimum one second). Periodic checkpoints flush to disk while the transfer continues. Completion, interruption and timeout pause the transfer before the final save. `--rate-limit` sets bytes per second; zero means unlimited.

Rerun the same pull with the same cache to resume. Existing staged data is rechecked before network sources are enabled, so modified completed pieces can be repaired. A forced kill can lose bytes still buffered since the last checkpoint; recovery after a completed checkpoint is tested. Power-loss durability is not established. A malformed checkpoint is ignored and available file data is rechecked. A corrupt published cache blob is reported rather than silently overwritten.

The native-session `--timeout` defaults to 300 seconds and includes resume rechecking and periodic checkpoint work. For a large partial file or slow disk, raise it to allow both the recheck and the remaining transfer; repeatedly using a budget shorter than the recheck cannot make download progress. Checkpoint shutdown after the budget expires and synchronous file verification before or after the native session can extend total command time beyond this budget.

### Use the verified cache

The default root is `~/.cache/modelswarm/hub`, overridden by a nonempty `MODELSWARM_CACHE` or `--cache-dir`. An empty environment value uses the default; an explicit `--cache-dir` still takes precedence. This keeps ModelSwarm's declared model namespace separate from the normal Hugging Face cache. JSON output provides `cache_dir`, `revision` and `snapshot`:

```text
models--example--model/
  blobs/<whole-file-sha256>
  snapshots/<manifest-digest-prefix>/<relative-file-path>
```

The revision is the first 40 hex characters of the manifest's SHA-256. A full-digest marker detects revision-prefix conflicts. There are no `refs/main` updates. Snapshot files are relative symlinks to verified blobs. Windows uses hard links if it denies symlink creation. Only a successfully validated selection becomes visible. A new snapshot is published atomically. Extending an existing safe subset adds complete files atomically after the selected set verifies, but the extension is not transactional as a group.

```python
from huggingface_hub import snapshot_download

directory = snapshot_download(
    repo_id="example/model",
    revision="REVISION_FROM_PULL",
    cache_dir="CACHE_DIR_FROM_PULL",
    local_files_only=True,
)
```

Consumers can also use the returned snapshot directory directly; a GGUF consumer uses the file path inside it. Offline `snapshot_download` and `hf_hub_download` were tested with huggingface_hub 2.4.0. The [Qwen run report](https://modelswarm.org/release.html#run) shows offline inference with llama.cpp from the verified GGUF. Transformers inference remains untested. For online SDK downloads through `HF_ENDPOINT`, see [serve setup and limitations](ENDPOINT.md).

The selected cache root's parent path is resolved, so system aliases such as `/tmp` and `/var` can contain a cache. The cache root itself and its internal directories must be real directories; symlinks there, foreign snapshot entries and corrupt existing blobs are rejected. The cache assumes local directories are controlled by the current user, not concurrently writable by an attacker. Staging and cache publication may temporarily require roughly twice the payload size; staging is currently retained for recovery and reuse.

## Pack and exchange a hybrid torrent

`pack` creates one **unsigned** v1+v2 torrent offline using [Pirate Face’s Model Packing Standard v1.1](https://github.com/pirateface/pirateface_cli/blob/d4980a4763055fb79f530416c53fe79fa1e5b620/docs/PACKING_SPEC.md). It writes a new file outside the source folder. Its JSON includes `infohash_v1`, `infohash_v2`, a tracker-free hybrid magnet and the unpadded byte count. The signed release flow continues to use v0 manifests with one v2-only torrent per nonempty file.

```sh
cli/.venv/bin/modelswarm pack ./model -o ./model.torrent \
  --repo unsloth/Qwen4-35B-A3B-GGUF --revision 3ef64303abd0e81681d257437fc35d1ab0d49519
cli/.venv/bin/modelswarm seed-torrent ./model.torrent ./model --listen 127.0.0.1:46881

# In a second terminal, after the "seeding" event
cli/.venv/bin/modelswarm pull-torrent ./model.torrent -o ./received --peer 127.0.0.1:46881
```

All three commands accept `--expect-v1` (40 lowercase hex characters) and `--expect-v2` (64 lowercase hex characters, without the magnet’s `1220` prefix). Supply either or both from an independent source. A mismatch stops before writing or joining the torrent. Matching hashes identify the exact torrent layout and contents. They cannot authenticate the publisher, establish a license or prove that a model is safe.

### Reproduce an existing swarm

- For a repository, supply `--repo` and `--revision` together. The example produces `unsloth--Qwen4-35B-A3B-GGUF@3ef64303abd0`. A bare `--repo model` gives `model@3ef64303abd0`. Supply the full 40-digit hex commit ID. Only its first 12 lowercase digits enter the name. These inputs set the name only. The CLI does not contact the repository or verify the revision.
- For local files, omit both options to use the directory basename. To reproduce an older torrent, `--name owner/model` still uses `model`. The root must use ASCII letters, digits, `-`, `_`, `.` or `@`, without a leading or trailing dot.
- Even one file uses a directory layout. Multiple files are padded individually, including the final file. Choose `--padding indexed` (default, `.pad/1-123`) or `--padding bare` (`.pad/123`) to match the original.
- The default `--selection staged` skips hidden paths, `__pycache__/`, names starting with `id_rsa`, `id_dsa`, `id_ecdsa` or `id_ed25519`, and files ending in `.pem`, `.key`, `.ppk`, `.p12`, `.pfx`, `.kdbx`, `.incomplete`, `.lock` or `.part`. These checks ignore case.
- `--selection unstaged` includes hidden files and skips the top-level `.pad/`. Alternatively, repeat `--file RELATIVE_PATH` for the exact file list, including paths such as `.gitattributes`. Both options bypass staged exclusions. Review the list before sharing.
- Selection retains ModelSwarm’s [portable path and size limits](MANIFEST.md). Unsafe, colliding or reserved paths such as `.git/` fail validation. File links must resolve to regular files within the input tree. Staged selection also rejects links to excluded files. Directory links are refused. Empty directories are ignored. Packing and transfers require at least one nonempty file. Empty files can accompany it.

### Exchange on this machine

Both commands require a local `.torrent` and use only TCP on `127.0.0.1`. DHT, local discovery, peer exchange, port mapping, trackers and web seeds are disabled. The seed accepts connections from local processes. With no `--listen` argument it announces a free port in the `seeding` event on stderr. Repeat `--peer` on the receiver for additional loopback peers. The default `--timeout` is 300 seconds for the native session. Stop a ready seed with Ctrl+C.

Supply the directory containing the listed files directly to `seed-torrent`. It copies them into a private temporary directory while checking v1 pieces and v2 roots, so allow room for one extra copy. `pull-torrent` checks both v1 pieces and v2 roots before moving the result into a new output directory under an existing parent. If the destination already exists or the platform cannot move the directory atomically without overwriting it, the pull fails. The move uses exclusive rename on macOS, `renameat2` on Linux and `os.rename` on Windows. These commands exchange whole torrents, have no resume or cache, and require `--allow-unsafe` for code, pickle or unknown formats. They never run model code.

Existing hybrid metadata may use a different power-of-two piece size, omit the last pad or omit outer piece layers. Transfers preserve its original infohashes and check the resulting files. Repacking with different choices can produce a different swarm.

## Trust boundary

Manifests are **unsigned** in v0. A local manifest is trusted input; an independently obtained `--manifest-sha256` pins its exact bytes. A digest received from the same untrusted source does not establish publisher identity. Embedded torrent roots and final SHA-256 checks bind downloaded bytes to that manifest. The displayed owner/model and license are declarations, not independently verified claims. [Publisher release URIs](RELEASES.md) authenticate the manifest digest against an explicit signing key; they do not prove upstream organization ownership or model safety.

## Tests

```sh
uv pip install --python cli/.venv/bin/python -r cli/requirements-test.txt
cli/.venv/bin/python -m unittest discover -s cli/tests -v
```

Tests use local servers and explicit loopback peers with DHT disabled. They exercise the installed package in subprocesses, safe/flagged selection, nested files, metadata rejection, cache reuse, corrupted sources, checkpoint recovery and the real Hugging Face SDK with networking disabled. The separate real-model experiment in [EVALUATION.md](EVALUATION.md) uses a pinned public HTTPS model. Signed profile tests need the optional Node bridge and Kubo 0.43.1; see [release test setup](RELEASES.md#reproduce-the-tests). Without that Kubo version they explicitly skip.

See [PR scope and hardening](PR-READINESS.md) for the latest review corrections, verification and remaining milestone boundaries.
