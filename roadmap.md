# Roadmap

What is built, what is next, what each step waits on, and where each decision is written down. Update this file in the same change that finishes or reshapes an item.

Last reviewed 30 December 2026. The current priority is an experience good enough to announce. Until it meets the [launch gates](docs/pmf-plan.md#launch-gates), there is no outreach or advertising. Repeat use by people running models and the publishers who make their files comes next.

## Built

- [x] Idea docs: [README.md](README.md), [how-it-could-work.md](how-it-could-work.md), [open-questions.md](open-questions.md) (2026-11-13).
- [x] Isolated [download-engine prototype](prototypes/download-engine/README.md): libtorrent 2.1.1, v2-only peers and HTTP, corrupted-source recovery and persisted resume after SIGKILL (2026-11-13). See the [evaluation](prototypes/download-engine/EVALUATION.md).
- [x] [Manifest v0 and CLI](cli/README.md): `make`, `verify`, `pull`, nested files, format policy (code, pickle and unknown files excluded unless `--allow-unsafe`), resumable transfers and a verified Hugging Face-compatible cache (2026-11-13). See [verification and remaining work](cli/EVALUATION.md).
- [x] [Local Hugging Face endpoint](cli/ENDPOINT.md): `serve`/`HF_ENDPOINT`, registered manifests, verified public upstream fallback and real SDK end-to-end downloads with `huggingface_hub` 2.4.0 (2026-11-13). See [evidence and remaining scope](cli/ENDPOINT-EVALUATION.md).
- [x] [Signed publisher releases](cli/RELEASES.md): `keygen`, `profile-init`, `profile-start`, `profile-renew` and `publish` on an operator-controlled PKC node; `pull pkc://…` and `serve --release` verify signatures before downloading. Profiles survive restarts and hard kills, and a reader on a second machine pulled a signed 491 MB model from the first. See the [release evaluation](cli/RELEASES-EVALUATION.md) and [persistence evaluation](cli/PERSISTENCE-EVALUATION.md).
- [x] A [public demo publisher and release](https://modelswarm.org/release.html) serving Qwen2.5-0.5B-Instruct GGUF under Apache-2.0, with a BitTorrent v2 download discovered by DHT and a pinned HTTPS fallback. A separate reader verified the signed release and downloaded both files from a public BitTorrent peer.
- [x] A [self-hostable static catalogue](catalogue/README.md) with the signed demo, starter picks, grouped variants, and search by name, format and size. The bundled 104-model preview keeps the original public torrent infohashes. A self-hosted mirror can also verify individual torrent variants against the weekly export.
- [x] Crossposts and replies from the community CLI. An operator can export signed releases and replies from selected Bitsocial communities and rebuild a static catalogue.
- [x] The [public Qwen thread](docs/reference/discussion.md) with signed replies, portable saved reports, local drafts and a browser runner for the signed GGUF.
- [x] A [portable static app](docs/reference/mirrors.md) with searchable file choices across [twenty additional repositories](docs/reference/model-sources.md), exact links to variants and fallback torrent sources.
- [x] A local [Apple Silicon alpha](desktop/README.md) with a bundled transfer engine and runtime. This milestone is a tested local build. The same app also builds for Windows and Linux. GitHub installs it on both and runs a small model, but nobody has run it on a real computer with a graphics card yet (2026-12-31).
- [x] Exact links, local reports, filters and Mac measurement review across 53 curated GGUFs. A catalogue operator can [sign a copy and attach its crosspost](catalogue/README.md#connect-a-curated-file-to-a-signed-discussion), and the site then takes public reports for those files. Qwen remains the bundled public thread.
- [x] [NostrFace source matching](docs/reference/model-sources.md) with signature checks, shared torrents and an extra Qwen source.
- [x] [Model Packing Standard v1.1](cli/interop/README.md) for standalone hybrid torrents alongside signed v0 releases. The Mac app can rebuild missing torrents from complete sets of selected catalogue files. Verified matching infohashes and bidirectional transfers with Pirate Face and NostrFace over loopback.
- [x] [Opt-in Mac cache sharing](desktop/README.md#share-models-you-already-have) with automatic rescans, multiple swarms per file, dated seeder counts and optional capped preservation downloads.
- [x] **Choose and run.** [Install the CLI from a checkout or wheel](cli/README.md#install). Open a public Hub URL, estimate a file and context from a manual budget or local detection, then use llama.cpp, Ollama or LM Studio. The Mac app can reopen verified downloads. The build produces a [local disk image](desktop/PACKAGING.md) with optional Developer ID signing.
- [x] **Recover a file.** [214 pinned GGUFs](catalogue/README.md#check-pinned-download-availability) have memory data, dated header checks and matching torrent identities. Private source-loss tests used real OpenFace and Pirate Face torrents. HTTPS can resume several ranges. New public model links also work outside the bundled set.
- [x] **Repeat a measurement.** Compare the [96 Mac and Linux trials](docs/run-evaluation.md), view settings and speed on the same public sample, then try it on this machine. Inspect a private report or share it with a verified thread. Ask a report author a question in that thread.
- [x] **Sign without a server.** A [portable bundle](cli/RELEASES.md#share-a-portable-release) and file-specific badge work alongside an existing model card. A publisher can also crosspost through a compatible provider without running a profile.

## Next

Use the [30-day product plan](docs/pmf-plan.md) to decide what earns another month after launch. Fix a failed first run before broadening the catalogue. Count returns, independent reports and publisher links separately from archive coverage.

### 1. Make a first run dependable

The first five items are the problems known on 30 December 2026. They come before the announcement.

- [x] Find the runs of any file. The site read only the newest 32 replies of the shared thread, looked for it only in the communities a reader follows, and hid runs behind **Load files from Hugging Face** on links to a model. It now looks through up to 5,000 replies or eight pages of that thread, shows up to 200 runs of a model’s files, and says when it could read only part. With **Live posts** on, a link to a model also loads its file list (2026-12-30). A longer thread is an [open question](open-questions.md). See [any other GGUF](docs/reference/discussion.md#any-other-gguf).
- [x] Make sharing a run easy. [`--share`](cli/README.md#share-a-run) runs any single-file GGUF and opens the site with the result filled in, ready to review and publish (2026-12-31, CLI 0.4.0).
- [x] Make running a model one step. After installing the CLI once, one short command downloads the file, offers [llama.cpp](cli/README.md#llamacpp) if it is missing, and runs the model (2026-12-31, CLI 0.4.0).
- [ ] Publish a run from a phone, and test the site and the hub with launch-day traffic.
- [ ] Test the installed wheel on native Windows and Linux with representative GPU drivers and real installed runtimes. Verify the upgrade path before publishing a package. Track SDK compatibility separately from support for each app.
- [ ] Observe five new users. Can each choose a file, complete a local run, understand the report and recover from an interrupted transfer without coaching?
- [ ] Release the desktop app for Mac, Windows and Linux together with the CLI (decided 30 December 2026). The app builds for all three, and GitHub installs and tests each build. Before a release, install each app on a clean computer and run a model on a Windows and a Linux computer with a graphics card.
- [ ] Test each desktop app on a clean machine without development tools. Verify provenance of every bundled binary, include required notices and corresponding source, and verify a rollback before offering a public download. Sign and notarize the Mac app. Signing is not a condition for release: an unsigned app needs a checksum and plain instructions for the system warning.
- [x] Verify cached CLI inference on the Mac with networking blocked and offline reuse after a restart in the packaged app.
- [ ] Test the public thread with a second host, one provider offline, and two independent readers. Keep signing, sending a report and uploading pieces explicit.
- [ ] Verify the portable site at an independent pin and gateway. Point `modelswarm.eth` at a verified release under owner control, document key recovery and test an upgrade from the previous copy. A name by itself provides no storage.

### 2. Turn real reports into better file choices

- [ ] After launch, bring the Qwen flow to the first five independent quantizers. Have each sign with their own key, link a badge and bundle from a page they control, and confirm their release in a hub. Keep third-party mirrors clearly attributed.
- [ ] Follow actual model requests. Confirm successful single-file delivery across twenty useful models with variants. Repeat the header checks and compare them with completed downloads and real peer availability. Preserve byte-identical mirrors without merging different torrent swarms.
- [ ] Collect successes, out-of-memory failures and slow runs. Match exact file hashes and a voluntary hardware selection locally. Include context, backend, memory, prompt and generation speeds. Keep raw reports visible and label self-reported numbers. Test how a reader handles conflicting or misleading reports.
- [x] Open the site on signed posts from the hubs and people a reader follows, with a file that carries their follows and signing key to another browser or mirror. No paid ranking.
- [ ] Support moderators and recovery from abusive traffic. Let the ModelSwarm hub take votes, and announce it where other Bitsocial clients look.

### 3. Expand only where people return

- [ ] Extend the desktop transfer queue, per-file limits and disk management. Measure real availability from a second network and the age of seeder counts before expanding automatic preservation. Test native clients on Linux and Windows before claiming support.
- [ ] Test hosted profile provisioning separately from portable signing. Keep Forge RPC an optional default for hosted workflows, allow another compatible provider or self-hosting, and test migration with the publisher's key. Add signed sponsor links with the stable release format.
- [ ] Open email sign-up. Sign-up through Forge RPC is [built](docs/reference/accounts.md) but off, because Forge is not public yet. Until it is, a first post creates a key that stays in the browser. Once Forge opens, make it the default again and test sign-up, email codes and the copying of posts to hosted profiles on modelswarm.org. Reading, downloading and private reports never need an account.
- [ ] Suggest hubs to follow. Readers can already add one by address and read it live, with the saved copy as a fallback. Use indexers only for search. Test a mirror hub that indexes existing files, attributes the upstream repository, and reconciles signed records with matching file hashes.

## What blocks what

Reporting across the catalogue needs a verified record for each file and an active discussion in a hub. A publisher's own key and public link come before a follow feed. A general-purpose desktop release needs repeatable, licensed builds and clean-machine tests. Any announcement waits for the launch gates. The web client, portable archive and independent peer reads can ship while installers are being tested.

## Deferred

Dataset-wide indexing, a general BitTorrent client, hosted inference, token incentives and a universal mirror crawler are outside this adoption experiment. Reopen them only against a demonstrated user need. See [open questions](open-questions.md) for the tradeoffs.
