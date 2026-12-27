# Run a ModelSwarm catalogue

The website is a static build. You can serve it from localhost, your own domain or an IPFS gateway path. The catalogue combines the signed Qwen release, [curated GGUF downloads](../docs/reference/model-sources.md), a Pirate Face snapshot and optional Bitsocial community snapshots. Pages open with the bundled data. The home page and the Qwen release then check the public hub for new posts, unless the reader turns that off under **You**. Build with `VITE_DISCUSSION_OFFLINE=1` for a copy that never does. Direct downloads need the upstream file and torrents need peers with a copy.

## Serve the website

From a checkout of ModelSwarm with Node and Corepack installed:

```sh
corepack yarn install --immutable
corepack yarn build
python3 -m http.server 8080 --bind 127.0.0.1 --directory build
```

Open [the model catalogue](http://127.0.0.1:8080/#/models). To publish your instance, serve the contents of `build/` from any static host.

## Refresh the Pirate Face mirror

The default build contains a curated preview of 104 public torrents. You can replace it on your own site with a snapshot from [Pirate Face’s weekly magnet index](https://pirateface.co/pirateface/magnet-index). The export is MIT-licensed and includes entries subject to [license gates](https://pirateface.co/policy). Each model retains its own license.

Run [`pf index --sync`](https://github.com/pirateface/pirateface_cli#when-pirate-face-is-down) to obtain the export. Point `--index-cache` at its `index/` directory containing `state.json` and `shards/`. Collect public metadata in bounded batches, repeating the command with the same evidence file to resume. Use one writer per file. Keep the cache and evidence together to rebuild offline. To recheck access after a policy change, start a fresh evidence file.

```sh
mkdir -p .tmp
python3 catalogue/mirror_pirateface.py --index-cache /path/to/pf-cache/index \
  --evidence .tmp/pirateface-evidence.jsonl --sync --max-requests 250
```

The importer checks shard digests and removals. For each public link it matches the exported v1 and any v2 infohash against the anonymous torrent listing and the swarm’s repository and revision. It also checks the swarm license, repository policy and model card against Pirate Face’s license registry. Terms-first and blocked entries are excluded. Missing or contradictory evidence cannot produce a download link. A repository may have several torrent variants. To check particular repositories first, pass `--priority-repos FILE` with one name per line.

Generate the snapshot, then build the site.

```sh
python3 catalogue/mirror_pirateface.py --index-cache /path/to/pf-cache/index \
  --evidence .tmp/pirateface-evidence.jsonl \
  --metadata src/data/pirateface-preview.json --output src/data/pirateface-index.json
corepack yarn build
```

An incomplete run leaves the previous snapshot in place. Add `--allow-partial` to publish a verified subset on your instance. The catalogue displays the export date, the number of classified hashes and the number unresolved. The local `src/data/pirateface-index.json` takes precedence over the bundled data.

Mirror downloads use the original infohashes and DHT for peer discovery. A separate link offers Pirate Face’s public tracker when available. Both omit web seeds. Anyone hosting the static build can browse, search and open exact variant links while the upstream site is offline. Downloads require peers with the files. Seeder counts reflect the observation date. Missing sizes appear as unknown.

For a small hand-picked snapshot with pinned Hugging Face license and size checks, run `python3 catalogue/import_pirateface.py --repos my-repos.txt --output src/data/pirateface-index.json`. Add `--index-cache /path/to/pf-cache/index` to check the selected torrents against a completed export. Use `--evidence FILE` instead of `--repos` to build from saved listing and upstream responses.

## Publish and discuss in a community

Install the [CLI and optional bridge](../cli/RELEASES.md#install-the-optional-bridge). Connect to your own compatible Bitsocial node using `MODELSWARM_RPC`. See the [demo setup](../cli/demo/README.md) for an example of running Kubo and the PKC node. For discussion, start the node with `PKC_ENABLE_PUBSUB=1` and enable Kubo pubsub (`ipfs config Pubsub.Enabled --json true` before starting the daemon). The feed-only demo uses its existing settings. RPC credentials and signing keys stay outside the static build.

Create a key and host a community. The default community allows submissions and replies without a challenge. Pick which communities you follow on each instance.

```sh
cli/.venv/bin/modelswarm keygen -o contributor.key.json
cli/.venv/bin/python catalogue/community.py init --key contributor.key.json
```

For a Forge-hosted discussion hub, pass the Forge service's base WebSocket URL and a path for a separate hub anchor key. Keep both keys outside the checkout in a private directory. The CLI caches its Forge credential beside the account key and reuses the same hub when you repeat the command with the same anchor. ModelSwarm signs the account challenge and the hub delegation locally. Forge runs the hub and publishes the `new` pages for posts and replies.

```sh
cli/.venv/bin/python catalogue/community.py init --forge ws://127.0.0.1:9876 \
  --key contributor.key.json --anchor-key qwen-hub.key.json --title 'Qwen release discussion'
```

If Forge rejects a cached credential with HTTP 401, the CLI requests a replacement once before opening the hub. If the service requires a Turnstile token for issuing credentials, supply it in `MODELSWARM_FORGE_TURNSTILE_TOKEN`.

Set `MODELSWARM_RPC` to a regular PKC node on the same network for sharing releases, replying and reading. The Forge address above is for hosting.

Use the returned community key and a [published release URI with its CID](../cli/RELEASES.md#create-and-publish). Sharing creates a native Bitsocial crosspost. The underlying release keeps its original publisher signature. A reply goes to the crosspost in that community.

```sh
cli/.venv/bin/python catalogue/community.py share COMMUNITY 'pkc://PUBLISHER/owner/model@v1#RELEASE_CID' --key contributor.key.json
cli/.venv/bin/python catalogue/community.py reply COMMUNITY POST_CID --key contributor.key.json --text 'I verified this release.'
```

On the catalogue machine, sync one snapshot per followed community. Set `MODELSWARM_RPC` there to your reader node.

```sh
cli/.venv/bin/python catalogue/community.py sync COMMUNITY --output src/data/community-my-hub.json
corepack yarn build
```

Sync verifies the original release, fetches the manifest by its signed digest and exports torrent files for downloads the CLI allows by default. Flagged files are shown with their hashes and require the CLI's explicit override. The catalogue reads the resulting files and discussion offline. On the signed Qwen release page, the reader can also open a live thread. Run sync and rebuild to pick up new releases and replies. The exporter reads a bounded set of recent posts and direct replies. If the scan reaches its limit or cannot fetch a post, sync preserves the previous snapshot and reports the failure. Use `--max-posts 200` to raise the default scan limits for busy communities. When a manifest fails to refresh, sync keeps the last verified copy for the same crosspost and signed release CID. Use `--torrent-dir public/hub-torrents` for a different public subdirectory. Generated links use its path under `public/`. The node keeps the community available and publishers or peers keep the manifest and torrent payloads available.

### Open the Qwen discussion in the browser

Open [Qwen run reports](http://127.0.0.1:8080/#/release#run-reports) on your local site. The default build includes a public Bitsocial thread. You can read the saved replies and save a local report without connecting to peers. The page then checks for signed updates by itself, which contacts public peers who can see your IP address. Turn that off under **You** and use **Check live replies** when you want to read or post. The default connection needs no server address. If peers are unreachable, a read-only IPFS gateway can still serve replies. Saving a draft and publishing a report are separate actions. On shared `/ipfs/` or `/ipns/` gateway paths, the app permits live reads and temporary drafts. Use a trusted dedicated origin or an isolated subdomain for signing and persistent drafts.

To follow a different hub, share the `release_uri` in [demo-release.json](../src/data/demo-release.json) there. Use the community address and the `postCid` returned by `share`. Preview the thread privately with the following commands.

```sh
cli/.venv/bin/python catalogue/community.py wire-qwen COMMUNITY POST_CID
corepack yarn start
```

The preview file `src/data/qwen-thread.local.json` takes precedence during development. Production builds exclude it. Private previews, other bundled threads and manually entered crossposts require a compatible PKC node for live access. Supply credentials only in **Discussion settings**. Use `wss://` for remote nodes or `ws://127.0.0.1:PORT/KEY` for a local node.

For an **already public** thread, export the verified snapshot intended for every copy of the site. Review the public addresses and reply text before distributing it.

```sh
cli/.venv/bin/python catalogue/community.py wire-qwen COMMUNITY POST_CID --public
corepack yarn build
```

This updates `src/data/qwen-thread.json`. Rerun the export to refresh the saved replies. Use `VITE_DISCUSSION_OFFLINE=1 corepack yarn build` to omit the one-click public peer and gateway connection. Manual node connections remain available under **Discussion settings**. See [Bitsocial discussion and run reports](../docs/reference/discussion.md) for hosting requirements, verification and privacy.

### Connect a curated file to a signed discussion

You can save a local run for any curated GGUF. To enable signed replies, first share a signed release in a Bitsocial community as above. A catalogue operator can then link that specific crosspost to each matching file.

If the original publisher has not signed a release, you can sign a copy. Write its manifest from the pinned files first. This needs no key.

```sh
cli/.venv/bin/python catalogue/curated_manifest.py OWNER/REPO --output release.json
```

The command downloads each curated file of the repository from its pinned revision, checks its size, SHA-256 and BitTorrent pieces root against the catalogue, and deletes it before the next one. The largest file needs 37 GB of free space; `--work-dir` picks the disk. If a download fails or takes longer than an hour, run the same command again and it continues. It raises the piece size where needed, so the manifest stays within the 1 MiB that a node reads from an `ipfs://` address. Add the manifest to IPFS, then [publish and share it](../cli/RELEASES.md). Keep the repository’s own name: the site uses it, with the signing key, to say that the project signed a copy and did not make the model. Say the same in the model card, and keep the card short, because every reader of the hub downloads it.

```sh
cli/.venv/bin/python catalogue/community.py wire-curated COMMUNITY POST_CID
```

The exporter verifies the crosspost and signed announcement, fetches the manifest by its signed digest and checks its name and version. Only GGUFs with the exact path, size, SHA-256 and BitTorrent pieces root in the curated catalogue qualify. The catalogue supplies the quantization. A third party can sign a copy, so check the signing key separately from the upstream repository. Each refresh replaces only that crosspost and preserves other threads.

The default export writes an ignored development preview in `src/data/curated-threads.local.json`. To include an **already public** thread in static builds, run the command again with `--public`. This updates `src/data/curated-threads.json` after a complete scan. It is empty until a public thread is linked. Review the identifiers and reply text before distributing a build. No RPC credentials or signing keys belong in snapshots.

## Check pinned download availability

From the repository root, use the [CLI environment](../cli/README.md) to refresh the dated observations used by the website and CLI.

```sh
cli/.venv/bin/python catalogue/check_delivery.py --output cli/src/modelswarm/delivery.json
cli/.venv/bin/python -m unittest discover -s catalogue -p 'test_*.py'
```

The probe requests the first 16 KiB of each pinned GGUF over HTTPS. It checks the linked revision, digest, size, response range and GGUF magic. This shows that a particular source served a prefix at the stated time. A full transfer still requires verification. A failed probe leaves availability unconfirmed. It says nothing about peers or other mirrors.

The 54 curated files remain the starting choices. For a full listing, the generator also matches standalone GGUFs at the same 21 revisions against the original hybrid archives. It checks file paths and lengths against the pinned public metadata, takes SHA-256 from the Hub and requires agreement on the BitTorrent pieces root across matching archives. This gives 214 exact files for memory estimates, offline imports and opt-in CLI recovery. The same generator records both infohashes for matching hybrid archives from OpenFace, Pirate Face and the matched NostrFace listings. It makes no peer connections. A matching archive may have no reachable seeders. The CLI uses these pins to verify first-use offline imports for full commit URLs. On a cache miss, [opt-in swarm delivery](../cli/README.md#download-from-peers-and-https-together) checks the public repository before fetching any weights. A missing or unreachable origin permits a peer-only attempt for that exact pin. Access denials and metadata conflicts stop the transfer.

The reader stops at the end of the prefix, after 128 fields or at an unsupported array. It accepts flat arrays with up to 512 entries, including per-layer head counts and attention patterns. F16 keys and values cost two bytes each. The estimates assume one text sequence and the defaults in the bundled llama.cpp b13171.

- Full-attention layers use the KV head count and key and value widths. [Nanbeige](https://github.com/ggml-org/llama.cpp/blob/b13171/src/models/nanbeige.cpp) repeats the physical layers for each loop.
- [Qwen3.5](https://github.com/ggml-org/llama.cpp/blob/b13171/src/models/qwen35.cpp) separates full attention from [fixed recurrent state](https://github.com/ggml-org/llama.cpp/blob/b13171/src/llama-hparams.cpp). Quantizing the KV cache leaves that state in F32.
- [Gemma 4](https://github.com/ggml-org/llama.cpp/blob/b13171/src/models/gemma4.cpp) can share earlier layers’ caches. Local attention uses the smaller of the context limit and the [window plus one 512-token micro-batch](https://github.com/ggml-org/llama.cpp/blob/b13171/src/llama-kv-cache-iswa.cpp). The runtime [rounds cache lengths](https://github.com/ggml-org/llama.cpp/blob/b13171/src/llama-context.cpp) up to a multiple of 256.

The CLI and site use a labelled rough allowance for unsupported architectures, missing fields or unknown pins. Cache estimates exclude model weights, which are counted separately. The runtime overhead and headroom are planning allowances. Actual peak memory depends on the machine, runtime and workload.
