# Shared BitTorrent swarms

Use the original torrent when an archive already has peers. Different roots, file sets, piece sizes or padding can give the same GGUF different swarm identities. For a new independent archive, use [`modelswarm pack`](../README.md#pack-and-exchange-a-hybrid-torrent) with the [Model Packing Standard v1.1](https://github.com/pirateface/pirateface_cli/blob/d4980a4763055fb79f530416c53fe79fa1e5b620/docs/PACKING_SPEC.md). The signed v0 manifest still identifies each file through its existing v2 torrent, SHA-256 and pieces root. Hybrid metadata has no authority over a publisher or a Bitsocial identity.

## Reproduce the peer test

The adapters use separate upstream installs. From the repository root, with the [ModelSwarm CLI environment](../README.md) set up, use two disposable checkouts outside the tracked tree. The tested versions were Python 3.11 for ModelSwarm, Python 3.12 for [Pirate Face 0.3.6](https://github.com/pirateface/pirateface_cli/tree/d4980a4763055fb79f530416c53fe79fa1e5b620) and Node 26.12.1 with pnpm 10.33.2 for [NostrFace CLI 0.2.0](https://github.com/nostrface/nostrface/tree/c523d3961190550c092aed18aec6dcf8c4f84ee6/apps/cli). The NostrFace dependency tree needs a working native `node-datachannel` binding even with WebRTC disabled.

```sh
mkdir -p .tmp/clients
git clone https://github.com/pirateface/pirateface_cli.git .tmp/clients/pf
git -C .tmp/clients/pf checkout --detach d4980a4763055fb79f530416c53fe79fa1e5b620
(cd .tmp/clients/pf && uv sync --frozen --no-dev --python 3.12)

git clone https://github.com/nostrface/nostrface.git .tmp/clients/nf
git -C .tmp/clients/nf checkout --detach c523d3961190550c092aed18aec6dcf8c4f84ee6
(cd .tmp/clients/nf && export COREPACK_ENABLE_PROJECT_SPEC=0 && corepack pnpm@10.33.2 --filter @nostrface/cli... install --frozen-lockfile && \
  corepack pnpm@10.33.2 -r --filter @nostrface/cli... build)

set -- --pf-python .tmp/clients/pf/.venv/bin/python --nf-dist .tmp/clients/nf/apps/cli/dist
cli/.venv/bin/python -B cli/interop/check.py "$@"
cli/.venv/bin/python -B cli/interop/check.py "$@" --repo-pack
cli/.venv/bin/python -B cli/interop/check.py "$@" --repo-pack --gguf /path/to/SmolLM2-360M-Instruct-Q4_K_M.gguf
```

Use a trusted local GGUF. The test creates temporary copies and needs several times the file size in available space. Add `--pack-only` to skip peer transfers.

1. ModelSwarm, Pirate Face and NostrFace’s `matchTorrent` rebuild an archive from the same files. In `--repo-pack` mode, Pirate Face uses its own `packing_name` and `build_torrent`. ModelSwarm and Pirate Face must both omit a dummy `id_ed25519` from the staged set. NostrFace receives a local test listing with the expected hashes and no torrent. A rebuild must match. The raw info sections must be byte-identical and match both hashes.
2. ModelSwarm seeds to Pirate Face's Smart Seeding `fetch_model` and NostrFace's WebTorrent engine. Each client then seeds back to ModelSwarm using its own independently generated archive. ModelSwarm receives that client’s original torrent metadata and strips external transport hints before joining. Every receiver starts with an empty destination. The test compares file lengths and SHA-256 after each direction.
3. All peer addresses are on loopback. The adapters supply local metadata and peer addresses directly, bypassing public discovery, APIs, relays, trackers and web seeds. WebTorrent 3.0.21 uses the hybrid's v1 wire identity. The test checks both hashes independently of that connection. It does not measure public reachability.

## Results on 19 December 2026

All three packers agreed and all four directions passed for **each** input. The local folder used `interop`. Both repository tests used `test--interop@0123456789ab`.

| Input | Unpadded bytes | v1 infohash | v2 infohash |
| --- | ---: | --- | --- |
| Local two-file tree | 1,852,661 | `5446d3636be829fa4c3f74aec06b71a0e98c8f72` | `092be4d45d00222c2f5faf887d431365563abb1d9a9d6af8ead117ffb9f09366` |
| Repository two-file tree | 1,852,661 | `c55d9e71468626a3c82251e2fa19a131678004a4` | `e2c82581e90e46b4a0ceb911267904c73eba8306fb7539381d918921f5bc5582` |
| Repository SmolLM2-360M-Instruct-Q4_K_M.gguf | 270,590,560 | `2921b8f0732ffb7f1be99d081d7ee1558f74c2e5` | `884b92d75c0cb135c79227b5da30b43edc1c42ecc3c433c73d147fe4cb104790` |

## Existing archive tests on Apple Silicon

[Build the Mac app](../../desktop/README.md#build-locally) with the optional Pirate Face metadata for SmolLM2 available. Use the same shell arguments as above.

```sh
native=desktop/build/ModelSwarm-darwin-arm64/ModelSwarm.app/Contents/Resources/native
"$native/python/bin/python3.11" -IBS cli/interop/desktop.py "$@" --gguf /path/to/SmolLM2-360M-Instruct-Q4_K_M.gguf
# This second run downloads 270,590,560 bytes from the pinned Hugging Face revision.
"$native/python/bin/python3.11" -IBS cli/interop/desktop.py "$@" --fetch
```

The test uses a temporary home and restricts the packaged worker to local peers and one eligible GGUF. The first run discovered a renamed OpenAgents file without a model download. The second downloaded and verified the missing file through the preservation path. Both served the GGUF from one staged copy on two existing archives. NostrFace received it on the OpenFace swarm `97c357fa92dee9e563475c0b396194e02e3ac98f`. Pirate Face received it on `d93ed0ae85f8519cbf7541018f9d38526dde5d0c`. Both outputs matched SHA-256 `16c7f1667fea34bacad196a57b548effcb37614db4ab5677a20c8c7b823b9e63`. Wire byte counts include padding.

**Partial-file limitation.** Selecting only the GGUF in the tested NostrFace engine stalled after 268,435,456 bytes. Deselecting the following virtual pad also removed the final shared piece. The adapter explicitly selects that BEP-47 pad with the GGUF. No extra model file is needed. Whole-archive transfers use the stock selection. The test does not establish that every version of the upstream CLI handles partial selections automatically.

## Backwards compatibility with signed Qwen

With both optional Qwen torrents present, supply the existing demo GGUF.

```sh
"$native/python/bin/python3.11" -IBS cli/interop/desktop.py "$@" --qwen /path/to/qwen2.5-0.5b-instruct-q4_k_m.gguf
```

Add `--rebuild` to give the worker just the signed v0 metadata, the NostrFace torrent and the packaged catalogue pins. The Pirate Face receiver keeps its original torrent. The worker must recover the older `Qwen__Qwen2.5-0.5B-Instruct-GGUF` root and match both pinned hashes without downloading anything.

A single cached file served three live torrent handles. Each receiver obtained all 491,400,032 bytes with SHA-256 `74a4da8c9fdbcd15bd1f6d01d621410d31c6fc00986f5eb687824e7b93d7a9db`.

| Receiver | Original torrent identity |
| --- | --- |
| Existing ModelSwarm v0 reader, HTTP sources disabled | v2 `7b4f89a237cdde7d2db1e65e2dcb82c04d34653b9e57200713f40bc38236ddaf` |
| NostrFace | v1 `2ab681c54d698ba1056a86913d802bd988ed09e1` |
| Pirate Face | v1 `b33eecf6649839b267bc32e04ea2f4a9a9f7156a` |

The original [signed manifest](../../public/demo/qwen-signed-manifest.json) and [GGUF metadata](../../public/demo/qwen-q4-k-m.json) remain byte-for-byte unchanged. The [packing tests](../tests/test_packing.py) pin both files and check that a v0 manifest still rejects hybrid metadata.
