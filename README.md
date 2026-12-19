<img src="public/logo.svg" alt="ModelSwarm logo" width="72" height="72">

# ModelSwarm

**Find open-weight AI models, run them locally and share what worked.** ModelSwarm takes its name from BitTorrent swarms. People who have a model can share its pieces with one another. Publishers can sign releases using a key they control, and different websites can show the same conversation.

## Getting Started

1. [Try Qwen](https://modelswarm.org/#/release). Choose **Download & run** for the 491 MB GGUF, or select an existing copy. The browser verifies its SHA-256 and runs it locally on the CPU. A recent desktop browser with free memory works best. Your prompt and answer stay on your device.
2. [Compare run reports](https://modelswarm.org/#/release#run-reports). Start with the saved results. Choose **Check live replies** for the public Bitsocial thread. Peers and network services may see your IP address. You can review your measurements and choose whether to publish. Qwen has a public thread. Each curated GGUF supports private reports and can use a [verified discussion](catalogue/README.md#connect-a-curated-file-to-a-signed-discussion).
3. [Find another model](https://modelswarm.org/#/models). Filter by download size and format. Choose one GGUF file or open a torrent with a compatible client. Check the license before sharing. The signed Qwen torrent requires BitTorrent v2 support, such as qBittorrent with libtorrent 2.x.

## What You Can Do

- **Select a file.** The bundled catalogue contains one signed Qwen release, twenty curated repositories with 53 single-file options, and 104 imported torrent records. Verified NostrFace listings link to the same twenty swarms and one additional Qwen torrent. Some entries share a model family. [Source matching](docs/reference/model-sources.md) preserves upstream authorship, revision and distinct swarms.
- **Compare the same bytes.** A report names the file's SHA-256, BitTorrent pieces root and quantization. A verified signature identifies the key that made a claim. Check its hardware and settings before relying on the numbers. Qwen and the three [SmolLM2 variants](src/data/smollm2-runs.json) have project measurements. Use the hardware, runtime and peak memory filters to compare results. See [discussion](docs/reference/discussion.md).
- **Keep a local copy.** The [Apple Silicon desktop alpha](desktop/README.md) bundles the site, libtorrent and llama.cpp. It supports resume, local inference and optional seeding. It can also [share existing files](desktop/README.md#share-models-you-already-have) from Hugging Face, LM Studio, Ollama and OpenAgents caches. Automatic sharing and capped preservation downloads require opt-in. The additional curated GGUF downloads use HTTPS. This is a source build. Public installers are pending.
- **Share a swarm.** [Pack a hybrid torrent](cli/interop/README.md) for use across compatible clients. Keep an existing torrent when the archive already has peers. A shared infohash identifies an archive independently of its social listing.
- **Sign a release.** The [CLI](cli/RELEASES.md) currently requires a publisher-operated Bitsocial node. A hub can crosspost the signed release and moderate its own thread. Readers and other hubs can choose different listings.
- **Host a mirror.** Download the [static site archive](https://modelswarm.org/modelswarm.zip) and [checksum](https://modelswarm.org/modelswarm.zip.sha256). See [hosting and IPFS](docs/reference/mirrors.md). A copy includes saved reports. New replies require a reachable community and new downloads need peers or an HTTP source.

## Verify a Signed Release From the Command Line

Install the experimental CLI from source. This downloads and verifies Qwen2.5-0.5B-Instruct in Q4_K_M GGUF format (491 MB, Apache-2.0) from a pinned Hugging Face mirror, and needs Git, [uv](https://docs.astral.sh/uv/getting-started/installation/) and at least 2 GB of free disk space. It needs no account or RPC connection.

```sh
git clone https://github.com/bitsocialnet/modelswarm.git
cd modelswarm
uv venv --python 3.11 cli/.venv
uv pip install --python cli/.venv/bin/python -e cli

cli/.venv/bin/modelswarm pull public/demo/qwen-q4-k-m.json \
  --manifest-sha256 3f68e711527da88dd2fac91b32b5bb22218f69590c46d3dfef41b17bd3ee8ac1 \
  --no-discovery --timeout 900
```

On a terminal the CLI draws each piece as it is verified and ends with the verified `snapshot` directory; with stdout redirected it prints a JSON result containing `snapshot` instead. The GGUF file and its license are inside that directory. Rerun the same pull to resume an interrupted download.

Source installation has been verified on Apple Silicon macOS. See the [CLI guide](cli/README.md) for cache controls and [signed releases](cli/RELEASES.md) for publisher verification. [Upstream Qwen model card](https://huggingface.co/Qwen/Qwen2.5-0.5B-Instruct-GGUF/tree/9217f5db79a29953eb74d5343926648285ec7e67).

## Run Your Own Catalogue

**If modelswarm.org disappears, your copy still works.** Serve the [site archive](docs/reference/mirrors.md) locally, on any static host or through IPFS. You can search the catalogue, read saved reports and run Qwen with your own copy of the weights without contacting modelswarm.org. Independent mirrors can follow the same Bitsocial thread. Peers who keep copies can help serve replies as readership grows.

To change the communities or catalogue data, follow the [self-hosting guide](catalogue/README.md) before rebuilding.

## FAQ

### Do I need an account?

No account is needed to browse, download or run Qwen. Posting uses a local signing key. Browser storage is separate for every origin, including mirrors.

### Is it free? Is there a token?

ModelSwarm is free software and has no token. Finding, downloading, discussing and publishing models need no wallet and no cryptocurrency. Optional `.bso` names for publishers and tips would use [Bitsocial Chain](https://chain.bitsocial.net) later.

### How do model authors get paid?

Releases will carry sponsor links in a `funding` field, starting with the first stable release format. Model and publisher pages show them. The links are covered by the publisher's signature, so a hub or website cannot swap them for its own, and someone who only mirrors a model cannot add links to it. Tips come later. Clients and indexers never rank or sort models by tips, so a model cannot buy its way up the list.

### What about spam and fake models?

- Each hub has its own moderators, rules and anti-spam challenge, and you choose which hubs you follow. A moderator can remove anything from their hub.
- Only the publisher can post in their own profile.
- ModelSwarm releases are signed. Imported listings may instead identify a third-party indexer. Anyone can publish a model called `llama-5`, but only the real publisher's key signs releases in the real publisher's profile. Check the key against the publisher's website or model card. Readable `.bso` names come later.

### Is it legal?

ModelSwarm is software, like a BitTorrent client. Whether you may share a particular model depends on its license and on where you live. Many open-weight licenses allow redistribution, some only under conditions, and some forbid it. Check the license on the model page before you seed. Apart from seeding its own demo release, the project hosts no model files. Each hub decides what it accepts and handles requests to remove posts from its own board.

### What if nobody is seeding a model?

`modelswarm pull` falls back to the HTTP mirrors listed in the release, Hugging Face included, and checks every piece the same way. If a file has no seeders and no working mirror, it is unavailable until someone who has it seeds it again. The release and its discussion stay, so anyone can check that a re-seeded file is the original.

### Can a model be taken down?

Not across the network. A release is a signed post in its publisher's own profile, and its files are held by whoever seeds them. A hub can remove a release from its own board, but not from the publisher's profile or from other hubs. This website is one way in, and anyone can run another catalogue over the same data.

### Why not just use Hugging Face?

Use it: ModelSwarm can download from it. But one company holds the files, the list of what exists and the discussion, and it can remove a model or be made to. Hugging Face restricted [GPT-4chan](https://thegradient.pub/gpt-4chan-lessons/) in 2022, and a [DMCA notice from Meta](https://github.com/github/dmca/blob/master/2023/03/2023-03-21-meta.md) had GitHub take down repositories for downloading the leaked LLaMA weights in 2023. In September 2026 Nvidia [agreed to buy Hugging Face](https://techcrunch.com/2026/09/03/nvidia-confirms-it-will-buy-hugging-face-for-12-9-billion/). In ModelSwarm, Hugging Face is one mirror among many.

### How does ModelSwarm compare with other catalogues?

[Pirate Face](https://pirateface.co/) and [OpenFace](https://github.com/openface-ai/openface) list torrents that ModelSwarm can reuse. [Bit Face](https://bitface.co/) lists model revisions and shows you how to seed files you already have. [NostrFace](https://github.com/nostrface/nostrface) supports signed listings and discussion through Nostr relays.

ModelSwarm uses Bitsocial communities to collect results for the exact file you want to run. [Compare all six projects](https://modelswarm.org/#/how#compare) or [see the Qwen reports](https://modelswarm.org/#/release#run-reports).

### Is a signed model safe to run?

A signature connects a release to a key. A checksum tells you whether bytes match. Neither guarantees safety, and a third-party listing may carry no publisher signature. Verify the publisher, license and runtime. The [CLI](cli/README.md) restricts file types by default.

### Does it work with my tools?

Today the CLI runs a local endpoint for the Hugging Face Python library: set `HF_ENDPOINT` and download as usual (see the [endpoint guide](cli/ENDPOINT.md)). The Mac alpha can share matching files from local caches. Direct hand-off to another app is planned. GGUF files you download can already be loaded into those tools by hand.

### Does it run models for me?

Qwen runs in the browser. The Mac alpha also runs supported GGUF files locally. There is no hosted inference.

### Is it a blockchain?

No. Releases and discussion are signed [Bitsocial](https://bitsocial.net) posts, and the files are torrents.

## Learn More

- [Product and adoption plan](docs/pmf-plan.md)

- [how-it-could-work.md](how-it-could-work.md): why ModelSwarm exists, how it compares with other projects, how downloads are verified, safety defaults, hubs, the mirror hub, run reports, sponsor links and the local Hugging Face endpoint
- [roadmap.md](roadmap.md): what gets built next, in order
- [open-questions.md](open-questions.md): design decisions not yet made
- [cli/README.md](cli/README.md): the command-line tool
- [catalogue/README.md](catalogue/README.md): running your own catalogue

## Developing the Site

[src/](src/) is the site for modelswarm.org, a React and Vite app on the stack of 5chan and WeTube. The app, Vite config, Node tooling and tests use strict TypeScript; `corepack yarn type-check` checks both the app and scripts. Use Node 22.23.5+ (22.x), 24.22.3+ (24.x) or 26.15.1+. Run `corepack yarn install`, then `corepack yarn start` to open it at `https://modelswarm.localhost`; `corepack yarn build` writes static files to `build/`, and Vercel deploys every push to `master`.

## License

[GPL-3.0-or-later](LICENSE) for this repository. Models keep whatever license their publisher gave them; see [open-questions.md](open-questions.md#licenses-and-takedowns).

## Ecosystem Context

- Bitsocial protocol docs: https://bitsocial.net
- Bitsocial Improvement Proposals: `bitsocialnet/BSIPs` and https://bsips.bitsocial.net
- Indexer: `bitsocialnet/bitsocial-indexer`
- Bitsocial Chain (names, payments): `bitsocialnet/bitsocial-chain` and https://chain.bitsocial.net
- Sibling idea-stage repos: [WeTube](https://github.com/bitsocialnet/wetube) (YouTube alternative), [GitCommons](https://github.com/bitsocialnet/gitcommons) (GitHub alternative), [Infinipedia](https://github.com/bitsocialnet/infinipedia) (encyclopedia)
