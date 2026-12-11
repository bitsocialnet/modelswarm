# Roadmap

What is built, what is next, what each step waits on, and where each decision is written down. Update this file in the same change that finishes or reshapes an item.

Durations are rough estimates of focused work, not dates. Last reviewed 2026-12-07.

The order follows what users need first: an install that works, then any model they want in the tools they already use, then a catalogue worth browsing, then a reason to come back and talk, and then a way for publishers to join without running a node.

## Built

- [x] Idea docs: [README.md](README.md), [how-it-could-work.md](how-it-could-work.md), [open-questions.md](open-questions.md) (2026-11-13).
- [x] Isolated [download-engine prototype](prototypes/download-engine/README.md): libtorrent 2.1.1, v2-only peers and HTTP, corrupted-source recovery and persisted resume after SIGKILL (2026-11-13). See the [evaluation](prototypes/download-engine/EVALUATION.md).
- [x] [Manifest v0 and CLI](cli/README.md): `make`, `verify`, `pull`, nested files, format policy (code, pickle and unknown files excluded unless `--allow-unsafe`), resumable transfers and a verified Hugging Face-compatible cache (2026-11-13). See [verification and remaining work](cli/EVALUATION.md).
- [x] [Local Hugging Face endpoint](cli/ENDPOINT.md): `serve`/`HF_ENDPOINT`, registered manifests, verified public upstream fallback and real SDK end-to-end downloads with `huggingface_hub` 2.4.0 (2026-11-13). See [evidence and remaining scope](cli/ENDPOINT-EVALUATION.md).
- [x] [Signed publisher releases](cli/RELEASES.md): `keygen`, `profile-init`, `profile-start`, `profile-renew` and `publish` on an operator-controlled PKC node; `pull pkc://…` and `serve --release` verify signatures before downloading. Profiles survive restarts and hard kills, and a reader on a second machine pulled a signed 491 MB model from the first. See the [release evaluation](cli/RELEASES-EVALUATION.md) and [persistence evaluation](cli/PERSISTENCE-EVALUATION.md).
- [x] A [public demo publisher and release](https://modelswarm.org/release.html) serving Qwen2.5-0.5B-Instruct GGUF under Apache-2.0, with a BitTorrent v2 download discovered by DHT and a pinned HTTPS fallback. A separate reader verified the signed release and downloaded both files from a public BitTorrent peer.
- [x] A [self-hostable static catalogue](catalogue/README.md) with the signed demo, starter picks, grouped variants, and search by name, format and size. The bundled 104-model preview keeps the original public torrent infohashes. A self-hosted mirror can also verify individual torrent variants against the weekly export.
- [x] Crossposts and replies from the community CLI. An operator can export signed releases and replies from selected Bitsocial communities and rebuild a static catalogue.

The CLI is a working prototype, not a product: it installs only from source and was tested on macOS arm64 and Linux x86-64.

## Next

### 1. One-line install

- [ ] Publish the CLI to PyPI as `modelswarm-cli`, which installs the `modelswarm` command. The name `modelswarm` is taken there by an unrelated project; `cli/pyproject.toml` already uses the new name.
- [ ] Make `uv tool install` and `pipx install` work with no compiler. The CLI is pure Python; its only native dependency, libtorrent 2.1.1, publishes wheels for CPython 3.9 to 3.13 on Linux (glibc and musl), Windows, macOS 14 or later on Apple silicon and macOS 15 or later on Intel, but none for 3.14 and none for Intel Macs before macOS 15. Cap `requires-python` or move to a libtorrent release that has 3.14 wheels, and either state the macOS minimum in the install instructions or build an Intel wheel for macOS 14.
- [ ] Install and run the quickstart on macOS (arm64, x86-64), Linux (x86-64, arm64) and Windows, following [versioning.md](docs/agent-playbooks/versioning.md). Windows has never been tried.
- [ ] Replace the source install in the README with the one-line install.

Publishing still needs the Node bridge, which the wheel does not bundle; that is milestone 5. Estimate: about 1 week. Blocked by: nothing.

### 2. Any Hugging Face model, in the tools you use

- [ ] `modelswarm pull owner/repo[@revision]` for any public Hugging Face model: pin the revision, verify each file against Hugging Face's hashes (the SHA-256 for LFS files, the Git blob SHA-1 for small files kept in Git, such as `config.json`), resume, and join a swarm with a matching infohash where one is known, such as one in the Pirate Face index.
- [ ] A hand-off to Ollama, LM Studio and llama.cpp, so the verified files are usable without copying them by hand. Test each with a real model, including inference.
- [ ] Measure a multi-gigabyte download from HTTP and peers together, with hashing cost and CPU and memory profiles. The 491 MB demo is the largest real model tested so far.

After this milestone the tool is useful to one person with no publishers and no hubs: any model, verified, resumable, in their own runtime. Estimate: 1 to 2 weeks. Blocked by: 1.

### 3. Mirror hub and live catalogue

- [ ] Finish classifying the weekly export and bundle the full public snapshot.
- [ ] **Measure community size first.** Extend the seeded-board benchmark in `pkc-js-benchmarks` beyond its current 2,000 posts to the size of the mirror hub: thousands of listings with replies. Record load time for a reader and CPU, disk and memory for the operator. The result sets how many models the bot lists. Answers [open-questions.md](open-questions.md#scale).
- [ ] A mirror-hub bot that lists popular public, ungated Hugging Face models with a pinned revision, license, files, sizes and Hugging Face's hashes, and updates listings on new revisions. Its code is public so that others can run their own. See [the mirror hub](how-it-could-work.md#the-mirror-hub).
- [ ] Seeding after `pull` exits, with a ratio cap. Today the CLI uploads only while it runs.
- [ ] Mirror records v0: publish one when seeding a listed model, link it to the listing, and check records on completed downloads.
- [ ] Manifest and listing parsing in `bitsocial-indexer`, with filters for base model, format, quantization, license and size.
- [ ] A live catalogue in the website: search, popular and trending models, and model pages with files, download options and the discussion thread.
- [ ] Live data in the website: read the followed hubs with pkc-js in the browser or through an RPC provider the reader picks, query indexers only for full-text search, and render from a snapshot bundled at build time when nothing answers. Relax the static-site rule in `AGENTS.md` in the same change. See [open-questions.md](open-questions.md#live-catalogue).
- [ ] Release the website as 5chan and Seedit do: attach the built site as `modelswarm-<version>-html.zip` to each GitHub release with a signed release manifest, pin it to IPFS and point a `.eth` or `.bso` name at it. Move the Content-Security-Policy from `vercel.json` into a `<meta>` tag on each page so that copies on other hosts keep it; headers a `<meta>` tag cannot set, such as `frame-ancestors`, stay with each host.

Estimate: 3 to 4 weeks. Blocked by: the community-size measurement.

### 4. Run reports and discussion

- [x] Experimental single-file browser report for the signed Qwen demo. It identifies the GGUF by `pieces_root` and `sha256` and records the hardware, runtime, quantization and verdict with optional measurements. See [run reports](how-it-could-work.md#discussion-and-run-reports).
- [ ] `modelswarm report`: fill in hardware, runtime and file identity from the machine and the verified cache, and post to a hub.
- [ ] Model pages that group reports by hardware class and show the ones closest to the reader's machine first, matched in the reader's client.
- [x] Read a hub’s crosspost of the signed Qwen demo and post a signed text reply from the browser through a reader-selected PKC node. A bundled hub snapshot supplies replies offline when available.
- [x] Host a discussion hub on Forge with a locally held anchor, enable chronological post and reply pages, and preselect its verified crosspost on the Qwen release page.
- [x] Publish signed hardware reports in Qwen threads and display reports for the exact weights.
- [ ] Extend discussion and reports to other releases and multi-file models, and add voting.
- [ ] Manage followed hubs in the browser.

Estimate: 2 to 3 weeks. Blocked by: 3.

### 5. Publishing without a node, and sponsor links

- [ ] Hosted publisher profiles on Forge RPC or another compatible provider. Publishers keep their keys, and can switch providers or self-host.
- [ ] `modelswarm publish --from-hf owner/repo`: turn a model already on Hugging Face into a signed release, with pieces roots, Hugging Face as an HTTP mirror, and seeding.
- [ ] Release format v1 with a `funding` field for sponsor links, shown on release and publisher pages. See [sponsor links](how-it-could-work.md#sponsor-links-and-tips).
- [ ] Publisher pages and release pages with model cards.
- [ ] An install path for the Node bridge, or a replacement for it, so publishing needs no manual setup.

Estimate: 2 to 3 weeks. Blocked by: hosted profile support on Forge RPC.

## What Blocks What

| Part | Depends on | State of the dependency (2026-12-07) |
|---|---|---|
| One-line install | A PyPI name and libtorrent wheels | The package is `modelswarm-cli`, free on PyPI; `modelswarm` is taken. libtorrent 2.1.1 has wheels for CPython 3.9–3.13 on all three platforms, none for 3.14 |
| `pull owner/repo` | Hugging Face metadata and file hashes | The endpoint's verified upstream fallback already reads them |
| Runtime hand-off | How Ollama, LM Studio and llama.cpp import local files | [Manual offline inference with the signed Qwen GGUF](https://modelswarm.org/release.html#run) tested in llama.cpp. Automatic hand-off and the other runtimes remain untested |
| Mirror hub | Communities ([BSIP-3](https://bsips.bitsocial.net/bsip-3)) at the size of thousands of listings | Implemented in pkc-js; measured only to 2,000 posts |
| Live catalogue | A Bitsocial connection in the browser. Full-text search can also use an indexer that parses manifests and listings; without one, the page filters the followed hubs' listings locally | pkc-js runs in the browser, as 5chan and Seedit use it. `bitsocial-indexer` exists without manifest parsing. The catalogue uses bundled data. The Qwen discussion can connect to a reader-selected PKC node |
| Website releases | A build-and-release pipeline like 5chan's | Not built. Release v0.1.0 has no attached files, and the site is deployed only to Vercel from `master` |
| Run reports and browser posting | A Bitsocial connection in the browser | pkc-js runs in the browser, as 5chan and Seedit use it, or through a compatible RPC |
| Publishing without a node | Hosted author communities ([BSIP-14](https://bsips.bitsocial.net/bsip-14)) on a public RPC | Implemented in pkc-js; no hosted provider offers them yet |
| Names, tips | `.bso` names ([BSIP-13](https://bsips.bitsocial.net/bsip-13)), Bitsocial Chain | Deferred. Publishers work as bare keys until then |

## Deferred

None of these help a first user, so they wait until the five milestones above have users.

- [ ] Desktop client: a node, a torrent engine, a transfers dashboard and the local endpoint in one app. The CLI and a BitTorrent client cover downloading until then.
- [ ] BSIPs. All existing BSIPs are drafts; ModelSwarm builds on BSIP-2, 3, 10, 12, 13, 14 and 15. It would add a model-release BSIP (manifest, file hashes, sources, `base`, `funding` and withdrawal), one for mirror records and confirmations, and one for scan results, each written after real use has tested the format.
- [ ] Datasets.
- [ ] Scanner services and the scan result record.
- [ ] `.bso` names for publishers, and tips on Bitsocial Chain. Tip totals are never used for ranking.
- [ ] AI agents as participants and a treasury to pay them. Undecided; see [open-questions.md](open-questions.md#agents-as-participants).
- [ ] Compatibility with `transformers` and the `hf` command through the local endpoint.
- [ ] Hub-funded seedboxes.
- [ ] Mobile clients for browsing and discussion.
