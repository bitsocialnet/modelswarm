# ModelSwarm for desktop

This local alpha includes the static catalogue, Electron, the ModelSwarm transfer engine, libtorrent and llama.cpp. [Build the app](#build-locally) or [make an installer](PACKAGING.md). There is no public installer yet.

| System | Needs | Runs models on |
|---|---|---|
| Mac | Apple Silicon, macOS 15 or newer | Metal |
| Windows | 64-bit Intel or AMD, Windows 10 or newer | A graphics card through its Vulkan driver, or the processor |
| Linux | 64-bit Intel or AMD, glibc 2.34 or newer (Ubuntu 22.04, Debian 12) | A graphics card through its Vulkan driver, or the processor |

The Mac app is tested on real hardware. The Windows and Linux apps build, but have not run on a real computer yet. They cannot [share models from other apps](#share-models-you-already-have), and the Windows app does not measure peak memory.

## Get an answer

1. Choose **Try Qwen** for a 491 MB first run, search the catalogue, or paste a public Hugging Face repository or file URL. Searching for an address requests its public listing. So does opening a link to a model, unless **You → Live posts** is off. Choose a standalone text GGUF with a published SHA-256. For a publisher's file, choose **Open a release** and open the signed `.modelswarm` bundle. Compare its key with one you trust.
2. Choose **Detect my hardware** to read the chip or graphics card and its memory locally, or enter memory manually. **Find a fit** estimates one file and context per model. The app remembers your budget in this window. Other apps and runtime support still affect whether a run succeeds.
3. Review the file, context limit, cache type, GPU layers and prompt. **Download & run** gets one file and checks it before inference. You can pause and resume a transfer. On the first run, optionally check other local caches for a verified match. This uses a private copy on the same APFS volume.
4. **View result** returns to the latest run while you browse. **Review run report** includes the exact file, settings, measured fields and outcome, even for supported failures. Save privately or review before publishing to a verified thread. The prompt and answer stay local. A saved report omits both. Reloading the window clears the temporary result. Under **Run reports → Your runs**, compare saved results for catalogue files or open private CLI reports. A saved result stays on this device until you remove it or replace it for that file.
5. Use **On this computer** to reopen any of the 214 bundled variants downloaded by the app. File sizes help locate candidates. The worker verifies the file again on each run. For other public models, choose **Save file link for offline use** before quitting. Keep the original signed bundle to reopen a publisher release. **Show in folder** locates a verified file.

The client runs one text prompt at a time, up to 16,384 characters and 128 generated tokens. The default context is 2,048 tokens. Use 8,192 for the longer inventory test. Some architectures need a newer runtime. Images, adapters and split GGUFs are outside this runner.

## Network choices

HTTPS is the default. On catalogue files, **Use BitTorrent alongside HTTPS** lets peers see your IP address and receive pieces from you. Qwen uses its signed release's v2 torrent. Curated imports try matching hybrid swarms and HTTPS together, rotate on stalls and fall back to HTTPS. A Hub URL offers the same opt-in transfer for a matching revision, path, size and SHA-256 in the 214 packaged variants. The app verifies packaged torrent metadata locally. If the public origin is unreachable, peers may still have the file. A gated response, permission denial or a different file stops the transfer. Other Hub URLs use HTTPS. For archive-only listings, copy the magnet into a separate torrent client. ModelSwarm does not open arbitrary magnets.

**Seed Qwen until I quit** is separate, off at startup and capped at 2 MiB/s. The home page and an open public thread check for new posts by themselves, which contacts Bitsocial peers and gateways that can see your IP address. Turn that off under **You → Live posts** to connect only when you choose **Check now** or **Check live replies**. Qwen is the bundled public thread. Other files can use a verified discussion when available. A saved discussion opens offline.

## Share models you already have

This works on a Mac only. It relies on APFS clones to keep a shared file from changing.

1. Open **Models** and choose **Scan caches**. This offline scan checks regular files in the default Hugging Face (`~/.cache/huggingface/hub`), LM Studio (`~/.lmstudio/models` and `~/.cache/lm-studio/models`), Ollama (`~/.ollama/models/blobs`) OpenAgents (`~/.openagents/models`), OpenFace (`~/.openface/models`) and ModelSwarm CLI (`~/.cache/modelswarm/hub`) folders, plus the app’s own catalogue downloads. It skips symlinks and inaccessible files. A size match triggers a SHA-256 check against Qwen and the 53 curated GGUFs.
2. **Choose files** keeps you in control of individual files. **Share matching files automatically** also checks for new matches every minute while space remains. A check due during a preservation download runs after that file finishes. It can start with empty caches. Neither mode uploads until you start it. Check licenses before opting in. Peers can see your IP address.
3. Set **Total upload** and **Shared file limit**. One upload rate covers all cache swarms. Stop a separate Qwen peer transfer first. Each selected file counts once at its full size, even in several swarms. Temporary copy-on-write clones need the same APFS volume as the app data. Editing or deleting an original may leave its previous blocks in use until sharing stops.
4. **Preserve endangered models** is a separate opt-in within automatic mode. It downloads missing primary GGUFs from pinned Hugging Face revisions over HTTPS. An OpenFace archive qualifies with zero, one or two observed seeders and an Apache-2.0 or MIT license. Unknown counts are excluded. The snapshot can be stale and another swarm may be healthy. The app takes the fewest seeders first, then the smallest file. Matches found by the latest scan take priority. If you add a file between scans, the app may still download a second copy. Downloads must fit the remaining storage budget. The time limit scales with file size from one hour to 24 hours. The app checks size, SHA-256 and format before seeding.
5. Return to **Models** to see activity or **Stop sharing**. Normal stop or quit removes temporary clones and preservation downloads. A crash or forced termination can leave temporary files. No scan, upload or preservation restarts on launch. Keep a separate permanent copy for long-term archival.

Each preservation attempt counts the full file size against the session download allowance, even on failure. If the server omits the file length, the worker needs one spare byte of allowance to check for an oversized response. It rejects any excess data and charges that byte if received.

A matching file can serve the original OpenFace, Pirate Face and NostrFace hybrid torrents as well as the signed Qwen swarm where applicable. The worker verifies the pinned torrent IDs and the file's name, size and v2 pieces root, and joins each distinct swarm once. It uses DHT and upload-only mode without trackers, web seeds or downloads of unselected torrent files.

If the app lacks a hybrid torrent, it can rebuild it automatically after you start sharing. This requires every file in that archive to be among the verified catalogue GGUFs you chose. The worker tries the [v1.1 repository name](../cli/interop/README.md), older Pirate Face names and both padding styles. It joins only when both infohashes match. An automatic session can retry when a later scan finds the remaining weights. Reconstruction uses temporary local copies and never fetches missing files. Archives containing other files such as a README still need the original torrent.

## Build locally

Build on the system you want the app for, with Node.js 22 (22.23.5 or later) or 24 (24.22.3 or later), Corepack and uv. Windows also needs Visual Studio with the C++ tools, for the C++ runtime that ships in the app. Linux needs `libgomp1`. Use a trusted local checkout.

Run the following from the repository root.

```sh
corepack yarn install --immutable
corepack yarn build
cd desktop
corepack yarn install --immutable
uv python install 3.11.15
uv venv --managed-python --python 3.11.15 build/runtime
uv pip install --python build/runtime/bin/python libtorrent==2.1.1
export CLI_PYTHON="$PWD/build/runtime/bin/python"
corepack yarn inputs
corepack yarn test
corepack yarn build
```

On Windows, run this in Git Bash and use `build/runtime/Scripts/python.exe` for both Python paths. `corepack yarn inputs` downloads the pinned Electron, llama.cpp, Python and libtorrent archives and checks each SHA-256. [inputs.mts](inputs.mts) lists them for every system. The packager then starts the bundled programs and confirms llama.cpp build 13171, commit 88405c1af.

The result is `desktop/build/ModelSwarm-darwin-arm64/ModelSwarm.app`, `desktop/build/ModelSwarm-win32-x64/` or `desktop/build/ModelSwarm-linux-x64/`. This build is for local testing. See [Packaging](PACKAGING.md) for the source archive, notices, optional Developer ID signing, notarization and rollback checks. Local signing does not submit the app to Apple. There is no update service.

- If you already have a uv-managed Python 3.11 with the pinned libtorrent installed at `cli/.venv/bin/python`, skip the uv commands and leave `CLI_PYTHON` unset.
- The packager fetches torrent metadata from OpenFace and Pirate Face and checks both infohashes against the pinned snapshots in `src/data/`. No model weights ship in the app. For an offline build, point `TORRENT_DIR` to a folder containing `owner--repo.torrent` files for primary archives and `<v2-hex>.torrent` for alternate swarms. Primary archives supply verification data for HTTPS downloads and remain required at build time. For missing alternates the packager retains eligible reconstruction details and warns about skipped swarms. A hash mismatch on a primary archive fails the build. A changed or missing alternate is left out with a warning.
- To reuse an existing llama.cpp archive, set `LLAMA_CPP_ARCHIVE` to its path. To use a cached Electron archive, set `ELECTRON_ZIP_DIR` to its folder. `corepack yarn inputs` then skips that download, and the packager checks the archive against the pinned SHA-256.
- Local data lives under `~/Library/Application Support/ModelSwarm/` on a Mac, `%LOCALAPPDATA%\ModelSwarm\Data` on Windows and `~/.local/share/ModelSwarm/` on Linux, or `$XDG_DATA_HOME/ModelSwarm/` if that variable holds an absolute path. The `models` directory contains partial and complete downloads by SHA-256. Keep other folders intact, including local discussion keys and profiles. The client rechecks downloaded files on each new run.

## Verify the package

From `desktop/`, run the worker and packaging tests before building. These use temporary directories and loopback peers.

```sh
"${CLI_PYTHON:-../cli/.venv/bin/python}" -B -m unittest discover -s tests -p "*_test.py" -v
```

GitHub runs these checks on all three systems for pull requests that change the app, the site's pages, or its build and dependencies. A version tag or a manual run also starts them. See the [workflow](../.github/workflows/desktop.yml). It keeps the unsigned installers for 14 days and publishes nothing.

Run these from `desktop/` after building. The cache test validates every bundled file entry and checks unsafe paths and corrupted payloads. The peer test sends generated bytes between two loopback endpoints with discovery off. The Electron smoke uses an isolated temporary profile, blocked Chromium network access and an existing local Qwen GGUF. Set `SMOLLM_FILE` to an existing SmolLM2 Q4_K_M file to test a second inference.

```sh
"${CLI_PYTHON:-../cli/.venv/bin/python}" -B tests/prepare_models_test.py
node tests/cache.mjs
QWEN_FILE="/path/to/qwen2.5-0.5b-instruct-q4_k_m.gguf" node tests/recheck.mjs
# On Windows use build/ModelSwarm-win32-x64/resources/native/python/python.exe,
# on Linux build/ModelSwarm-linux-x64/resources/native/python/bin/python3.11.
build/ModelSwarm-darwin-arm64/ModelSwarm.app/Contents/Resources/native/python/bin/python3.11 -IBS tests/loopback.py
# Mac only.
build/ModelSwarm-darwin-arm64/ModelSwarm.app/Contents/Resources/native/python/bin/python3.11 -IBS tests/cache_seeding_test.py -v
QWEN_FILE="/path/to/qwen2.5-0.5b-instruct-q4_k_m.gguf" corepack yarn smoke
```

Run `node tests/hub.mjs` for a live 105 MB [SmolLM2 file outside the catalogue](https://huggingface.co/bartowski/SmolLM2-135M-Instruct-GGUF/tree/09816acd5d99df7be770d85ea30822623dab342c). It checks that the pasted URL requests only the listing, downloads and runs the file, verifies its SHA-256 independently, then relaunches with renderer requests blocked. It checks the same file and pieces root after reopening the saved link. The temporary profile is removed on exit. Set `MODELSWARM_APP` to an installed copy to test that one: its folder, or the `.app` on a Mac. The offline smoke also accepts `RELEASE_BUNDLE` for a signed bundle of the pinned Qwen file.

To exercise an origin outage, run `node tests/hub.mjs --loopback /path/to/SmolLM2-360M-Instruct-Q5_K_M.gguf` with the [exact Q5 file](https://huggingface.co/unsloth/SmolLM2-360M-Instruct-GGUF/tree/391ed11137586e383b1be0fab9acf01d282c2e11). This checks consent, supplies a private loopback peer to the packaged worker with discovery disabled, and runs the recovered file from **On this computer** after restart. The test uses a temporary profile.

The tests start the bundled Python and worker directly, which an AppImage only exposes while it runs. Extract it first and set both paths:

```sh
export MODELSWARM_EXECUTABLE="$(realpath ModelSwarm-*-x64.AppImage)"
"$MODELSWARM_EXECUTABLE" --appimage-extract
export MODELSWARM_APP="$PWD/squashfs-root"
```

For an optional real transfer, `node tests/transfer.mjs` downloads about 271 MB of SmolLM2 from Hugging Face into a new `build/transfer-*` directory. It checks pause and resume when the transfer lasts long enough, runs the downloaded file and leaves the fixture there for the offline smoke. With `SMOLLM_FILE` set, this test starts from an incomplete private copy to check recovery. Public peers and seeding stay off.

For an optional read-only check of the live public Bitsocial thread, run `node tests/discussion.mjs`. It opens a fresh temporary profile and waits for the app to verify signatures. It never signs or posts. An unreachable thread can still leave the offline snapshot usable.
