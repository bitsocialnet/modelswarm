# GGUF download sources

The [curated snapshot](../../src/data/openface.json) lets visitors choose a single GGUF on Hugging Face or use BitTorrent. It adds 20 repositories with 53 single-file options to the separate [Pirate Face preview](../../src/data/pirateface-preview.json). The 2026-12-12 snapshot includes a second swarm on Pirate Face for 13 of these repositories and for the signed Qwen release.

The main download points to a pinned Hugging Face revision. The first choice is Q4_K_M or UD-Q4_K_M. Size filters use this file’s size. Other quantizations and the **total** size of each torrent are visible under the download. A full archive can be hundreds of gigabytes. Select the requested GGUF in the torrent client to avoid downloading the entire repository.

## How a match works

1. The importer reads each [OpenFace](https://github.com/openface-ai/openface) manifest and resolves its exact [Hugging Face](https://huggingface.co/) repository and commit. The source must be public, ungated, enabled and marked Apache-2.0 or MIT.
2. It compares archive paths and sizes with upstream metadata. For each GGUF it requires a matching Hugging Face LFS SHA-256 and size. It skips auxiliary files and split shards when selecting direct downloads.
3. It uses libtorrent to parse the actual hybrid torrent metadata and confirms both infohashes, the v1 files and the v2 tree including sizes and pieces roots. The importer rejects unexpected paths and file types.
4. A public [Pirate Face](https://pirateface.co/) torrent is eligible as an alternative only for the same repository and revision. Its listing must include the chosen file and match the upstream digest. Its v2 tree must match the corresponding files in the first archive. The Qwen alternative uses the [signed release manifest](../../public/demo/qwen-signed-manifest.json) as its reference.
5. The website builds a separate trackerless magnet from each pair of infohashes. Different packings can contain identical files while belonging to different swarms. Seeder counts describe each swarm at the time of the observation.

These checks compare metadata. They do not establish model safety, authenticate the original publisher, download weights, confirm active peers or measure inference. Only the ModelSwarm demo release carries a ModelSwarm publisher signature. Browser downloads use the upstream HTTPS address. Anyone can compare the file on disk with the displayed SHA-256.

## Refresh

From the repository root, use the [CLI Python environment](../../cli/README.md) with its pinned libtorrent dependency.

```sh
cli/.venv/bin/python catalogue/openface.py
cli/.venv/bin/python -m unittest discover -s catalogue -p test_openface.py
node --test scripts/__tests__/model-sources.node-test.ts scripts/__tests__/catalogue-selection.node-test.ts
```

Edit `PICKS` in [the importer](../../catalogue/openface.py) to change the curated set. A refresh reads public JSON and torrent metadata only. It replaces the snapshot atomically after all required checks pass. A missing or ineligible alternative is omitted. A failed download or mismatched torrent stops the refresh. Review changes to names, licenses, revisions, sizes, digests, descriptions and swarms before distributing the new static site. No archive service is contacted by the website until the reader follows a link.
