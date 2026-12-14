# ModelSwarm for Mac

The local alpha requires an Apple Silicon Mac running macOS 15 or newer. It opens the same static catalogue as the web app. It bundles Electron, the ModelSwarm transfer engine, libtorrent and llama.cpp. The Qwen release works end to end inside the app.

On the Qwen release, choose **Download & run**. The first download is about 491 MB. You can pause and resume. Once the file checks out, **Run on this Mac** works offline. Use **Show in Finder** to locate the verified file. To share a result, **Review run report before sharing** fills in the hardware, runtime, speed and memory fields. The prompt and answer stay local. Review the details before publishing to Bitsocial. The saved discussion opens offline. Choose **Check live replies** to contact Bitsocial peers and gateways. They can see your IP address. Live discussion and new transfers require a network connection.

HTTPS is the default. On Qwen, you can opt into BitTorrent v2 during transfer or seed the verified file until you quit. Either option exposes your IP address to peers. Seeding is off at startup and capped at 2 MiB/s. Only the signed Qwen release uses BitTorrent for downloads inside the app. For an archive-only listing, use **Copy magnet** and paste the link into a separate torrent client. ModelSwarm does not open arbitrary magnets.

For a curated GGUF, choose a size and download just that file over HTTPS. You can download and run these files inside the Mac app without an external tool. The client checks pieces, the full SHA-256 and the file format before offering a separate run button. Those files are pinned to catalogue hashes and upstream revisions. They have no ModelSwarm publisher signature. Large files need enough free space and memory. The alpha handles one text prompt at a time, up to 500 characters, a 2,048-token context and 128 generated tokens. Some model architectures may need a newer runtime. Text-only use excludes image inputs and adapters.

For a curated file, choose **Review run report** after a successful run to inspect its measurements. Save privately on your Mac or submit to a verified thread if the catalogue includes one. Qwen is the bundled public thread.

## Share models you already have

1. Open **Models** and choose **Scan caches**. This offline scan reads regular files in the default Hugging Face (`~/.cache/huggingface/hub`), LM Studio (`~/.lmstudio/models` and `~/.cache/lm-studio/models`) and Ollama (`~/.ollama/models/blobs`) folders. It skips symlinks and inaccessible files. A size match triggers a SHA-256 check against Qwen and the 53 curated GGUFs. Duplicate copies appear once. Custom cache locations are outside this scan.
2. Select files, check their licenses and set **Total upload** and **Shared file limit**. These limits cover all selected files together. The file limit counts their full sizes. Sharing creates temporary copy-on-write clones on the same APFS volume as your app data, so the existing cache stays untouched. If the original changes or is deleted, its old blocks can still occupy space until sharing stops.
3. **Start sharing** rechecks the files before connecting to public peers. They can see your IP address. Selected weights join their original OpenFace hybrid torrents or the signed Qwen torrent. The client uses DHT and upload-only mode, without trackers, web seeds or downloads of other files. This works even if you only have one file from a larger archive.
4. Return to **Models** to check uploaded bytes or **Stop sharing**. Quitting also stops uploads and removes the temporary clones. No scan or sharing starts automatically. Stop any separate Qwen seeding session before starting a cache share.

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
- The packager fetches only torrent metadata from OpenFace, checks each v2 infohash against `src/data/openface.json`, and derives single-file verification metadata. No model weights ship in the app. To build from cached metadata, point `TORRENT_DIR` to a folder containing `owner--repo.torrent` files. To reuse an existing llama.cpp tarball, set `LLAMA_CPP_ARCHIVE` to its path and skip the download. To use a cached Electron archive, set `ELECTRON_ZIP_DIR` to its folder. The packager verifies the Electron archive against the pinned checksums.
- Local data lives under `~/Library/Application Support/ModelSwarm/`. The `models` directory contains partial and complete downloads by SHA-256. Keep other folders intact, including local discussion keys and profiles. The client rechecks downloaded files on each new run.

## Verify the package

Run these from `desktop/` after building. The cache test validates every bundled file entry and checks unsafe paths and corrupted payloads. The peer test sends generated bytes between two loopback endpoints with discovery off. The Electron smoke uses an isolated temporary profile, blocked Chromium network access and an existing local Qwen GGUF. Set `SMOLLM_FILE` to an existing SmolLM2 Q4_K_M file to test a second inference.

```sh
node tests/cache.mjs
QWEN_FILE="/path/to/qwen2.5-0.5b-instruct-q4_k_m.gguf" node tests/recheck.mjs
build/ModelSwarm-darwin-arm64/ModelSwarm.app/Contents/Resources/native/python/bin/python3.11 -IBS tests/loopback.py
build/ModelSwarm-darwin-arm64/ModelSwarm.app/Contents/Resources/native/python/bin/python3.11 -IBS tests/cache_seeding_test.py -v
QWEN_FILE="/path/to/qwen2.5-0.5b-instruct-q4_k_m.gguf" corepack yarn smoke
```

For an optional real transfer, `node tests/transfer.mjs` downloads about 271 MB of SmolLM2 from Hugging Face into a new `build/transfer-*` directory. It checks pause and resume when the transfer lasts long enough, runs the downloaded file and leaves the fixture there for the offline smoke. With `SMOLLM_FILE` set, this test starts from an incomplete private copy to check recovery. Public peers and seeding stay off.

For an optional read-only check of the live public Bitsocial thread, run `node tests/discussion.mjs`. It opens a fresh temporary profile and waits for the app to verify signatures. It never signs or posts. An unreachable thread can still leave the offline snapshot usable.
