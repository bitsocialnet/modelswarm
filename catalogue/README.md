# Run a ModelSwarm catalogue

The website is a static build. You can serve it from localhost, your own domain or an IPFS gateway path. A catalogue combines the bundled signed Qwen demo with an optional Pirate Face snapshot and an optional Bitsocial community snapshot. Opening the site reads those local build files. Downloads go from the torrent client to the swarm, and the indexed websites can be offline.

## Serve the website

From a checkout of ModelSwarm with Node and Corepack installed:

```sh
corepack yarn install --immutable
corepack yarn build
python3 -m http.server 8080 --bind 127.0.0.1 --directory build
```

Open [the model catalogue](http://127.0.0.1:8080/catalogue.html). To publish your instance, serve the contents of `build/` from any static host.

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

Use the `release_uri` in [demo-release.json](../src/data/demo-release.json) when sharing the Qwen release. Wire its verified crosspost into this copy of the site with the community address and the `postCid` returned by `share`:

```sh
cli/.venv/bin/python catalogue/community.py wire-qwen COMMUNITY POST_CID
corepack yarn build
```

The command checks the release CID and publisher and exports the thread to `src/data/qwen-thread.local.json` in this worktree. Rerun it to refresh the offline replies. Open `release.html` on HTTPS or localhost. **Qwen release thread** is preselected. You can also select another bundled thread or enter a custom hub and crosspost. Enter your compatible node’s WebSocket RPC endpoint and connect. A remote node needs `wss://`. For a node on the same machine, you can use `ws://127.0.0.1:PORT/KEY`. Supply credentials only in the connection form.

The page checks that the crosspost embeds the pinned Qwen release before enabling replies. Readers sign their replies locally and can answer plain-text hub challenges. The browser checks the CID, signature and parent of each displayed live reply. The selected RPC still controls which replies it returns and reports their moderation state. A copy with a community snapshot can still display its exported replies when disconnected. Each copy controls which hub it follows.

To publish a run report, enter the hardware and runtime you used and choose a verdict. The form attaches the signed demo’s GGUF hashes and quantization. You can add context length, prompt and generation speeds, peak memory in GiB, and a short note. Each report is a signed reply in the same hub thread. The signature identifies the reporter. Measurements describe what that person observed.
