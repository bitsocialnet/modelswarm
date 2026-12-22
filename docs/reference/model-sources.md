# GGUF download sources

The [curated snapshot](../../src/data/openface.json) lets visitors choose a single GGUF on Hugging Face or use BitTorrent. It adds 20 repositories with 53 single-file options to the separate [Pirate Face preview](../../src/data/pirateface-preview.json). The 2026-12-12 snapshot includes a second swarm on Pirate Face for 13 of these repositories and for the signed Qwen release.

The [delivery metadata](../../cli/src/modelswarm/delivery.json) also covers 160 additional GGUFs in those repositories and the Qwen repository. Including the 54 curated files gives **214 distinct files** across 21 revisions. **Find a fit** can open them offline. The [refresh check](../../catalogue/README.md#check-pinned-download-availability) distinguishes a successful header request from a complete transfer. The CLI and Mac app check the selected file before inference. Only opt into peer assistance if you are willing to share pieces and expose your IP address to peers.

The main download points to a pinned Hugging Face revision. The first choice is Q4_K_M or UD-Q4_K_M. Size filters use this file’s size. Other quantizations and the **total** size of each torrent are visible under the download. A full archive can be hundreds of gigabytes. Select the requested GGUF in the torrent client to avoid downloading the entire repository.

## How a match works

1. The importer reads each [OpenFace](https://github.com/openface-ai/openface) manifest and resolves its exact [Hugging Face](https://huggingface.co/) repository and commit. The source must be public, ungated, enabled and marked Apache-2.0 or MIT.
2. It compares archive paths and sizes with upstream metadata. For each GGUF it requires a matching Hugging Face LFS SHA-256 and size. It skips auxiliary files and split shards when selecting direct downloads.
3. It uses libtorrent to parse the actual hybrid torrent metadata and confirms both infohashes, the v1 files and the v2 tree including sizes and pieces roots. The importer rejects unexpected paths and file types.
4. A public [Pirate Face](https://pirateface.co/) torrent is eligible as an alternative only for the same repository and revision. Its listing must include the chosen file and match the upstream digest. Its v2 tree must match the corresponding files in the first archive. The Qwen alternative uses the [signed release manifest](../../public/demo/qwen-signed-manifest.json) as its reference.
5. The website builds a separate trackerless magnet from each pair of infohashes. Different packings can contain identical files while belonging to different swarms. Seeder counts describe each swarm at the time of the observation.

These checks compare metadata. They do not establish model safety, authenticate the original publisher, download weights, confirm active peers or measure inference. Only the ModelSwarm demo release carries a ModelSwarm publisher signature. Browser downloads use the upstream HTTPS address. Anyone can compare the file on disk with the displayed SHA-256.

## NostrFace listings

The [NostrFace snapshot](../../src/data/nostrface.json) records signed archive listings alongside the existing files. On 14 December 2026, each of the 53 curated GGUFs matched the same OpenFace swarm and revision. For [Qwen](https://nostrface.co/model/2ab681c54d698ba1056a86913d802bd988ed09e1), the archive offered a different swarm. Its 5.37 GB total includes the signed demo’s 491 MB GGUF. Select `qwen2.5-0.5b-instruct-q4_k_m.gguf` to download only that file.

The [importer](../../catalogue/nostrface.py) reads the [public catalogue](https://nostrface.co/api/catalog.json) and selects kind 2003 events for the curated repositories and revisions. It pins the [NostrFace indexer's public key](https://github.com/nostrface/nostrface/blob/1c7fd7d1ab94154daf815bfb6b1e02b35a46cd05/apps/web/public/.well-known/nostr.json). The [verifier](../../scripts/verify-nostr.ts) recomputes each [NIP-01 event ID](https://github.com/nostr-protocol/nips/blob/master/01.md) and checks its Schnorr signature. This identifies the indexer. Upstream authorship is separate.

Each match requires the same path, size, SHA-256 and pieces root. Existing torrents must match both infohashes and total size. Pirate Face alternatives are shown only for the primary GGUF checked by the original importer. A separate torrent may include only some files from the pinned revision. If it contains a curated GGUF, the importer checks the entire listed archive against Hugging Face and verifies both hashes and the full file tree using OpenFace torrent metadata. It skips archives with no curated file in common. The importer keeps one record per swarm, discards event-supplied URLs and saves the event ID and signature for reference. To repeat the full check, use the original signed event from the catalogue or a relay. The snapshot alone omits the full event.

The website shows a link for a shared listing and an additional trackerless magnet only for a distinct swarm. It drops a match if the selected file or pinned source changes. It does not contact NostrFace or Nostr relays when you browse.

## Bit Face

On 19 December 2026, the [Bit Face catalogue](https://api.bitface.co/api/v1/models?page=1&page_size=100) listed 82 repositories, each with separate v1 and v2 magnets. Nine matched a repository and revision in the [Pirate Face preview](../../src/data/pirateface-preview.json). None of the 164 infohashes matched a bundled swarm. Our 20 curated GGUF repositories and the Qwen demo’s GGUF repository were absent. ModelSwarm does not import Bit Face listings.

For [SmolLM2-135M](https://huggingface.co/HuggingFaceTB/SmolLM2-135M/tree/93efa2f097d58c2a74874c7e644dbc9b0cee75a2), we compared the v2 torrent from the [Bit Face listing](https://api.bitface.co/api/v1/models/123) with the [Pirate Face hybrid torrent](https://pirateface.co/api/torrents/dfcfe24ac17696e83f0ce8b2cd13fc708484e8db.torrent). All nine shared files had matching sizes and pieces roots, including `model.safetensors`. Bit Face also included `.gitattributes` and used a different root folder and piece size. A torrent client can recheck the existing weights against either torrent. Count seeders separately for each swarm.

## Sharing a local file

The [Mac packager](../../desktop/prepare_models.py) also checks the pinned Pirate Face archive for other curated GGUFs in that repository. A secondary variant can join only when its path, byte length and v2 pieces root match the archive tree. The worker verifies local bytes against the curated SHA-256 and counts the file once toward the storage limit, even when several swarms match. A listing in another index adds no new swarm when the torrent identity is already present. See the [cross-client transfer results](../../cli/interop/README.md).

## Refresh

From the repository root, use the [CLI Python environment](../../cli/README.md) with its pinned libtorrent dependency. NostrFace verification also needs the site's Node dependencies. Run `corepack yarn install --immutable` once. To update just the NostrFace links, keep the current OpenFace snapshot and run only the second import.

```sh
cli/.venv/bin/python catalogue/openface.py
cli/.venv/bin/python catalogue/nostrface.py
cli/.venv/bin/python -m unittest discover -s catalogue -p test_openface.py
cli/.venv/bin/python -m unittest discover -s catalogue -p test_nostrface.py
node --test scripts/__tests__/nostrface.node-test.ts scripts/__tests__/model-sources.node-test.ts scripts/__tests__/catalogue-selection.node-test.ts
```

Edit `PICKS` in [the importer](../../catalogue/openface.py) to change the curated set. A refresh reads public JSON and torrent metadata only. It replaces the snapshot atomically after all required checks pass. A missing or ineligible alternative is omitted. A failed download or mismatched torrent stops the refresh. Review changes to names, licenses, revisions, sizes, digests, descriptions and swarms before distributing the new static site. No archive service is contacted by the website until the reader follows a link.
