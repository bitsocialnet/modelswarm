# From file choice to a checked answer

Local evaluation on 21 December 2026. On the same 48 GiB M3 Max, a 4-bit Qwen3.5-4B file produced the expected text on both samples and generated faster than the two larger variants we tested. Several much faster models missed the longer lookup. Try the **Run reports** page in this checkout to inspect one machine and one prompt at a time.

## What the answers mean

The [96 trials](../src/data/benchmarks.json) cover 10 files on an Apple M3 Max running macOS 27.0.1 and six of those files in a Debian 12 ARM64 guest on the same Mac. The guest had 2 vCPUs and 3.8 GiB RAM. It used the Linux ARM64 build with a newer userspace loader and libraries in a temporary directory. The two environments share physical hardware. All trials are project tests.

We verified each file against its SHA-256 and BitTorrent v2 pieces root. Each measurement used a fresh llama.cpp b13171 process, temperature zero, reasoning off, F16 key and value caches and a limit of 128 generated tokens. GPU layers were automatic on macOS and zero on Linux. Qwen3-VL received text only.

| [Public prompt](../cli/src/modelswarm/test-prompts.json) | Configured context | Actual prompt tokens | Expected text | Mac | Linux guest |
| --- | ---: | ---: | --- | ---: | ---: |
| Planet question (`planet-v1`) | 2,048 | 23–27 | Jupiter | 30/30 | 18/18 |
| Inventory lookup (`inventory-v1`) | 8,192 | 2,039–2,204 | 34 copper rings | 12/30 | 3/18 |

The app now asks `planet-v2` first: "What is the largest planet in our solar system? Answer in one sentence." With the older wording, Qwen2.5 0.5B is nearly tied between a right and a wrong start, so its answer depended on the processor and cache type. On two Linux and two Windows machines, with each processor library llama.cpp b13171 includes that runs there, it was right in 10 of 61 runs, against 61 of 61 with the new wording. On one Mac it was right with three of six settings, against five of six. SmolLM2 360M was right every time with both. Compare results only within one ID.

Each cell counts final answers containing the expected words, case-insensitively. A model can mention them and still be wrong. A different phrasing can miss the check. Qwen3-VL 2B, for example, returned 32 copper rings on a repeat of the lookup. The process completed successfully. Keep runtime failures, text matches and judgments about answer quality separate.

### Inventory results

Each speed is the middle of three trials by generated tokens per second. Peak memory is the process's maximum resident size in GiB from that same trial. It excludes other processes and can miss device memory. The interface shows individual trials when settings, outcomes or execution counters differ. A dash means we did not measure the combination.

| File | Mac tok/s | Mac peak | Linux tok/s | Linux peak | Expected text in all trials |
| --- | ---: | ---: | ---: | ---: | --- |
| Qwen3.5-4B Q4_K_M | 84.96 | 3.047 | 14.27 | 3.647 | Yes |
| Qwen3.5-4B Q6_K | 67.38 | 3.781 | — | — | Yes |
| Qwen3.5-4B Q8_0 | 61.39 | 4.668 | — | — | Yes |
| Gemma 4 E2B IT Q4_K_M | 123.65 | 3.216 | — | — | Yes |
| Qwen3-VL 2B Instruct Q4_K_M | 165.08 | 2.068 | 18.94 | 3.060 | No |
| Qwen2.5-0.5B Q4_K_M | 289.99 | 0.710 | — | — | No |
| SmolLM2-360M Q4_K_M | 321.23 | 0.695 | 47.11 | 0.731 | No |
| SmolLM2-360M Q5_K_M | 328.99 | 0.710 | 46.52 | 0.754 | No |
| SmolLM2-360M Q6_K | 291.97 | 0.781 | 52.77 | 1.057 | No |
| SmolLM2-360M Q8_0 | 313.53 | 0.803 | 55.22 | 1.095 | No |

Before the [text template fix](../cli/src/modelswarm/completion.py), all six Gemma attempts crashed in llama-completion's default template handling. The model uses [Gemma turn boundaries](https://github.com/google-gemma/docs/blob/main/docs/get-started/best-practices.md). All six retries with the fixed client matched. The table uses the fixed client. On Linux we explicitly selected Qwen3.5-4B despite its tight memory margin. A successful run under those conditions cannot guarantee room for the OS and other apps.

The [external RTX 2080 result](../src/data/external-results.json) is a separate observation adapted from [trap5's Local LLM Benchmark History 2026](https://huggingface.co/datasets/trap5/local-llm-bench-history-2026/blob/8209fbffd4913a851f14bace772f6978b8873383/series.jsonl), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). We retained the author's reported 79.75 tok/s, summarized the settings and matched SHA-256, byte length and quantization. The source lacks the pieces root and raw logs. Its runtime, prompts and device differ. It stays out of the project comparison and signed report counts.

## Repeat the tests

With the [CLI](../cli/README.md) and llama-completion b13171 on PATH, use **Use settings** on a result, then copy the terminal command from the file's page. For example, to reproduce the CPU inventory test and keep a private report, run

```sh
modelswarm run unsloth/SmolLM2-360M-Instruct-GGUF \
  --revision 391ed11137586e383b1be0fab9acf01d282c2e11 \
  --file SmolLM2-360M-Instruct-Q4_K_M.gguf \
  --sha256 16c7f1667fea34bacad196a57b548effcb37614db4ab5677a20c8c7b823b9e63 \
  --context 8192 --gpu-layers 0 --sample inventory-v1 --report inventory.json
```

Use a new report path each time. Choose `planet-v1` and 2,048 tokens for the other test. Use `--offline` with verified cached files. For the Mac batch, [build the desktop app](../desktop/README.md#build-locally) and run the following from the repository root with the editable CLI environment.

```sh
cli/.venv/bin/python desktop/tests/measure.py \
  --native desktop/build/ModelSwarm-darwin-arm64/ModelSwarm.app/Contents/Resources/native \
  /path/to/verified.gguf > local-trials.json
```

The batch accepts the 214 pinned files and runs each prompt three times. Keep individual outcomes, including failures. Never merge results from different devices or count a copied report twice.

## Time to a first answer

The [comparison script](../cli/tests/compare_clients.py) used the same Mac, the same [270,590,560-byte SmolLM2 Q4_K_M](https://huggingface.co/unsloth/SmolLM2-360M-Instruct-GGUF/tree/391ed11137586e383b1be0fab9acf01d282c2e11), the planet prompt and llama-completion b13171. The tools were already installed. Each client started with an empty temporary home and cache. The starting client rotated each round. Across two pilots, all 18 first attempts produced Jupiter and matched the pinned file digest.

### Updated client with resumable ranges

The [second pilot](reference/client-ranges.jsonl) used the local wheel built from `c14bd0b`. It requests four ranges on a fresh HTTPS download of this size when the server supports it. ModelSwarm sat between the other two clients on median first-answer time. Its median was 19.3% lower than in our earlier pilot. These are small, sequential samples on one connection. They cannot isolate the code change from network variation or predict the winner on another file.

| Client | Round 1 (s) | Round 2 (s) | Round 3 (s) | Median (s) | Immediate offline replay | Median offline (s) |
| --- | ---: | ---: | ---: | ---: | --- | ---: |
| Hugging Face CLI 2.4.0 | 32.885 | 33.141 | 31.632 | 32.885 | 3/3 | 0.320 |
| OpenFace 0.5.0 | 29.178 | 30.890 | 46.348 | 30.890 | 0/3 | — |
| ModelSwarm CLI 0.1.0 | 35.553 | 31.713 | 30.651 | 31.713 | 3/3 | 0.353 |

### Earlier client with one HTTPS stream

The [first pilot](reference/client-pilot.jsonl) used a local wheel with the same version number built from `0023e2d`. Each table has its own Hugging Face and OpenFace controls.

| Client | Round 1 (s) | Round 2 (s) | Round 3 (s) | Median (s) | Immediate offline replay | Median offline (s) |
| --- | ---: | ---: | ---: | ---: | --- | ---: |
| Hugging Face CLI 2.4.0 | 34.630 | 31.391 | 29.942 | 31.391 | 3/3 | 0.322 |
| OpenFace 0.5.0 | 31.567 | 30.156 | 47.515 | 31.567 | 0/3 | — |
| ModelSwarm CLI 0.1.0, local wheel | 39.281 | 39.399 | 34.593 | 39.281 | 3/3 | 0.349 |

### Measurement method

Timings include time from command launch to process exit after the answer, including verification performed by the tool. For Hugging Face and OpenFace we timed the download and runtime commands separately and added them. For ModelSwarm we timed `run`. The harness's independent SHA-256 check is excluded for all three. No public peer discovery or seeding was used.

OpenFace's offline pull initially lacked a cached catalogue snapshot. An online `search --refresh` took a median 2.977 s in the second pilot and 4.362 s in the first. Offline replays then succeeded 3/3 in both pilots, with respective medians of 0.520 and 0.512 s. The Mac sandbox denied network access during every offline attempt.

To reproduce one pilot on macOS, install those clients and `llama-completion` on PATH. Run from the root with Python 3.11. This transfers about 2.44 GB plus metadata, uses fresh profiles and removes the temporary downloads when each trial ends.

```sh
python3.11 cli/tests/compare_clients.py --download --rounds 3 > client-pilot.jsonl
```

## File choice with the same memory budget

On [Qwen3-14B at commit 530227a7](https://huggingface.co/Qwen/Qwen3-14B-GGUF/tree/530227a7d994db8eca5ab5ced2fb692b614357fd), changing the context affected the ModelSwarm recommendation. OpenFace 0.5.0 kept its pick in this test. Both clients used their own units and estimation policies. We did not run this model on a 16 GiB GPU.

| Requested tokens | ModelSwarm `fit --memory gpu:16` | OpenFace `run --dry-run --vram 16` |
| ---: | --- | --- |
| 4,096 | Q6_K, 13.04 GiB | Q5_K_M, 12.41 GB |
| 32,768 | Q4_K_M, 14.22 GiB | Q5_K_M, 12.41 GB |

The [pinned header](../cli/src/modelswarm/delivery.json) gives an F16 cache cost of 163,840 bytes per token. At 32,768 tokens the cache alone takes 5 GiB. With runtime overhead, Q5_K_M would need an estimated 15.77 GiB, over ModelSwarm's 15.2 GiB budget. This estimate cannot establish whether Q5_K_M would run out of memory. To repeat the dry runs, use the same revision and check the revision in the OpenFace output.

```sh
for n in 4096 32768
do
  modelswarm fit Qwen/Qwen3-14B-GGUF --memory gpu:16 --context "$n" \
    --revision 530227a7d994db8eca5ab5ced2fb692b614357fd --offline
  openface run --dry-run --no-seed --runner llama-cli --repo Qwen/Qwen3-14B-GGUF --vram 16 --context "$n"
done
```

## Transfer and recovery

- With the range-capable wheel, we abruptly exited a separate process at the first saved block beyond 192 MiB. In four loopback trials, a new process requested only the outstanding ranges (68,725,192 bytes once, 69,234,992 bytes three times). Each final SHA-256 matched. This compares bytes requested after restart with bytes saved. It excludes data in flight at exit and does not test power loss. [Range tests](../cli/tests/test_hub_ranges.py) cover dropped replies, changed files and a crash between a write and checkpoint.
- In the earlier single-stream build a local HTTP fixture broke the 270,590,560-byte SmolLM2 Q4_K_M transfer after 201,326,592 bytes. In four attempts the client requested only the remaining 69,263,968 bytes and verified the SHA-256. Median listing and download time was 0.510 s with interruption, including a 250 ms retry delay, and 0.192 s in four uninterrupted attempts. Those are loopback timings.
- With the Hub returning a simulated 404, one private peer in each of the actual OpenFace and Pirate Face archives supplied the same Q4_K_M file in separate trials on Mac and Linux. The CLI verified it and the local runtime answered Jupiter. These initial trials used cached torrent metadata.
- With the [new recovery path](../cli/src/modelswarm/peer_delivery.py) in `41aa8a7`, we also simulated 404s for the torrent sites and started with an empty client cache. The CLI retrieved the metadata from the peer, checked both archive identities, then downloaded and verified the file. All four trials (two archives × two environments) returned Jupiter. The seed sent zero model bytes during the metadata step. Both sets of trials used a direct loopback peer, no DHT and no public seeding. They test recovery with an available peer. Public peer discovery and current availability remain unmeasured.
- The [Mac integration check](../desktop/README.md) recovered SmolLM2 Q5_K_M from a loopback peer with only the packaged metadata. After restarting, **On this computer** opened the 289,944,160-byte download, verified it again and answered with no saved link. A separate live 105,454,432-byte Hub download outside the bundled set worked after a restart via a saved link.
- On 21 December the first 16 KiB were retrieved over HTTPS for each of the 214 pinned files. The [check](../catalogue/README.md#check-pinned-download-availability) pairs identity and size with 235 archive matches. It does not establish that 214 complete transfers will succeed.

The automated coverage includes [HTTP interruption](../cli/tests/test_upstream.py), [corrupt pieces, origin loss and cache reuse](../cli/tests/test_hub_swarm.py) and the [Mac worker](../desktop/tests/delivery_test.py). Keep these results separate from independent first-run success and return use in the [adoption scorecard](pmf-plan.md#scorecard).
