# ModelSwarm for Mac

The local alpha requires an Apple Silicon Mac running macOS 15 or newer. It opens the same static catalogue as the web app. It bundles Electron, the ModelSwarm transfer engine, libtorrent and llama.cpp. The Qwen release works end to end inside the app.

On the Qwen release, choose **Download & run**. The first download is about 491 MB. You can pause and resume. Once the file checks out, **Run on this Mac** works offline. Use **Show in Finder** to locate the verified file. To share a result, **Review run report before sharing** fills in the hardware, runtime, speed and memory fields. The prompt and answer stay local. Review the details before publishing to Bitsocial. The saved discussion opens offline. Choose **Check live replies** to contact Bitsocial peers and gateways. They can see your IP address. Live discussion and new transfers require a network connection.

HTTPS is the default. On Qwen, you can opt into BitTorrent v2 during transfer or seed the verified file until you quit. Either option exposes your IP address to peers. Seeding is off at startup and capped at 2 MiB/s. Only the signed Qwen release uses BitTorrent for downloads inside the app. For an archive-only listing, use **Copy magnet** and paste the link into a separate torrent client. ModelSwarm does not open arbitrary magnets.

For a curated GGUF, choose a size and download just that file over HTTPS. You can download and run these files inside the Mac app without an external tool. The client checks pieces, the full SHA-256 and the file format before offering a separate run button. Those files are pinned to catalogue hashes and upstream revisions. They have no ModelSwarm publisher signature. Large files need enough free space and memory. The alpha handles one text prompt at a time, up to 500 characters, a 2,048-token context and 128 generated tokens. Some model architectures may need a newer runtime. Text-only use excludes image inputs and adapters.

For a curated file, choose **Review run report** after a successful run to inspect its measurements. Save privately on your Mac or submit to a verified thread if the catalogue includes one. Qwen is the bundled public thread.

## Share models you already have

1. Open **Models** and choose **Scan caches**. This offline scan checks regular files in the default Hugging Face (`~/.cache/huggingface/hub`), LM Studio (`~/.lmstudio/models` and `~/.cache/lm-studio/models`), Ollama (`~/.ollama/models/blobs`) and OpenAgents (`~/.openagents/models`) folders. It skips symlinks and inaccessible files. A size match triggers a SHA-256 check against Qwen and the 53 curated GGUFs.
2. **Choose files** keeps you in control of individual files. **Share matching files automatically** also checks for new matches every minute while space remains. A check due during a preservation download runs after that file finishes. It can start with empty caches. Neither mode uploads until you start it. Check licenses before opting in. Peers can see your IP address.
3. Set **Total upload** and **Shared file limit**. One upload rate covers all cache swarms. Stop a separate Qwen peer transfer first. Each selected file counts once at its full size, even in several swarms. Temporary copy-on-write clones need the same APFS volume as the app data. Editing or deleting an original may leave its previous blocks in use until sharing stops.
4. **Preserve endangered models** is a separate opt-in within automatic mode. It downloads missing primary GGUFs from pinned Hugging Face revisions over HTTPS. An OpenFace archive qualifies with zero, one or two observed seeders and an Apache-2.0 or MIT license. Unknown counts are excluded. The snapshot can be stale and another swarm may be healthy. The app takes the fewest seeders first, then the smallest file. Matches found by the latest scan take priority. If you add a file between scans, the app may still download a second copy. Downloads must fit the remaining storage budget. The time limit scales with file size from one hour to 24 hours. The app checks size, SHA-256 and format before seeding.
5. Return to **Models** to see activity or **Stop sharing**. Normal stop or quit removes temporary clones and preservation downloads. A crash or forced termination can leave temporary files. No scan, upload or preservation restarts on launch. Keep a separate permanent copy for long-term archival.

Each preservation attempt counts the full file size against the session download allowance, even on failure. If the server omits the file length, the worker needs one spare byte of allowance to check for an oversized response. It rejects any excess data and charges that byte if received.

A matching file can serve the original OpenFace, Pirate Face and NostrFace hybrid torrents as well as the signed Qwen swarm where applicable. The worker verifies the pinned torrent IDs and the file's name, size and v2 pieces root, and joins each distinct swarm once. It uses DHT and upload-only mode without trackers, web seeds or downloads of unselected torrent files.

If the app lacks a hybrid torrent, it can rebuild it automatically after you start sharing. This requires every file in that archive to be among the verified catalogue GGUFs you chose. The worker tries the [v1.1 repository name](../cli/interop/README.md), older Pirate Face names and both padding styles. It joins only when both infohashes match. An automatic session can retry when a later scan finds the remaining weights. Reconstruction uses temporary local copies and never fetches missing files. Archives containing other files such as a README still need the original torrent.

## Build locally

Use an Apple Silicon Mac on macOS 15 or newer with Node.js 24 or later, Corepack, uv and the GitHub CLI. Verify [the upstream release](https://github.com/ggml-org/llama.cpp/releases/tag/b13171) before using it. The packager checks the SHA-256 of the official macOS arm64 archive before extraction and confirms build 13171 and commit 88405c1af. Use a trusted local checkout and native binaries.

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
gh release download b13171 --repo ggml-org/llama.cpp --pattern llama-b13171-bin-macos-arm64.tar.gz --dir build --skip-existing
corepack yarn test
corepack yarn build
```

The result is `desktop/build/ModelSwarm-darwin-arm64/ModelSwarm.app`. Open it in Finder. The Mac build is private and intended for local testing. It has no Developer ID signature, notarization, public installer or update service. Before distribution, review native dependency provenance, licenses, bundled notices, signing, macOS compatibility and release reproducibility.

- If you already have a uv-managed Python 3.11 with the pinned libtorrent installed at `cli/.venv/bin/python`, skip the uv commands and leave `CLI_PYTHON` unset.
- The packager fetches torrent metadata from OpenFace and Pirate Face and checks both infohashes against the pinned snapshots in `src/data/`. No model weights ship in the app. For an offline build, point `TORRENT_DIR` to a folder containing `owner--repo.torrent` files for primary archives and `<v2-hex>.torrent` for alternate swarms. Primary archives supply verification data for HTTPS downloads and remain required at build time. For missing alternates the packager retains eligible reconstruction details and warns about skipped swarms. A hash mismatch fails the build.
- To reuse an existing llama.cpp tarball, set `LLAMA_CPP_ARCHIVE` to its path and skip the download. To use a cached Electron archive, set `ELECTRON_ZIP_DIR` to its folder. The packager verifies the Electron archive against the pinned checksums.
- Local data lives under `~/Library/Application Support/ModelSwarm/`. The `models` directory contains partial and complete downloads by SHA-256. Keep other folders intact, including local discussion keys and profiles. The client rechecks downloaded files on each new run.

## Verify the package

Run these from `desktop/` after building. The cache test validates every bundled file entry and checks unsafe paths and corrupted payloads. The peer test sends generated bytes between two loopback endpoints with discovery off. The Electron smoke uses an isolated temporary profile, blocked Chromium network access and an existing local Qwen GGUF. Set `SMOLLM_FILE` to an existing SmolLM2 Q4_K_M file to test a second inference.

```sh
"${CLI_PYTHON:-../cli/.venv/bin/python}" -B tests/prepare_models_test.py
node tests/cache.mjs
QWEN_FILE="/path/to/qwen2.5-0.5b-instruct-q4_k_m.gguf" node tests/recheck.mjs
build/ModelSwarm-darwin-arm64/ModelSwarm.app/Contents/Resources/native/python/bin/python3.11 -IBS tests/loopback.py
build/ModelSwarm-darwin-arm64/ModelSwarm.app/Contents/Resources/native/python/bin/python3.11 -IBS tests/cache_seeding_test.py -v
QWEN_FILE="/path/to/qwen2.5-0.5b-instruct-q4_k_m.gguf" corepack yarn smoke
```

For an optional real transfer, `node tests/transfer.mjs` downloads about 271 MB of SmolLM2 from Hugging Face into a new `build/transfer-*` directory. It checks pause and resume when the transfer lasts long enough, runs the downloaded file and leaves the fixture there for the offline smoke. With `SMOLLM_FILE` set, this test starts from an incomplete private copy to check recovery. Public peers and seeding stay off.

For an optional read-only check of the live public Bitsocial thread, run `node tests/discussion.mjs`. It opens a fresh temporary profile and waits for the app to verify signatures. It never signs or posts. An unreachable thread can still leave the offline snapshot usable.
