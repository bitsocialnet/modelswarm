<img src="public/logo.svg" alt="ModelSwarm logo" width="72" height="72">

# ModelSwarm

**Find, discuss and download open-weight AI models, peer to peer.** Publish a model without a Hugging Face account and without anyone's permission. No company owns ModelSwarm or can shut it down.

The name comes from BitTorrent swarms: people downloading a model can share its pieces with each other, and a model stays available for as long as someone seeds it.

> **Status.** Early and experimental. Today you can browse a [catalogue](https://modelswarm.org/catalogue.html) of model torrents, download them in any BitTorrent client, and verify a signed demo release with the [command-line tool](cli/README.md). Much of what follows is planned, and each item says so. See the [roadmap](roadmap.md).

## What You Can Do

- **Find models.** Search by name, format and size. The bundled preview includes 104 public model torrents and one signed release. You can [build a local catalogue](catalogue/README.md#refresh-the-pirate-face-mirror) from a Pirate Face export and browse it offline. *Planned:* a mirror hub where a bot lists popular Hugging Face models, so the catalogue starts full, and a live catalogue that shows new releases as they are posted.
- **Download them from the swarm.** Open a magnet or a `.torrent` in any BitTorrent client, or use `modelswarm pull`, which checks every piece against the publisher's signed release as it arrives. Torrents keep the same infohashes as [Pirate Face](https://pirateface.co/), so you share seeders with its users. *Planned:* `modelswarm pull owner/repo` for any public model on Hugging Face, and a hand-off to Ollama, LM Studio and llama.cpp.
- **Talk about them.** Every model gets a discussion: model cards, benchmarks, fine-tune requests, license debates and "does this run on my machine". Discussion happens in hubs, communities that anyone can start, each with its own rules. On the signed Qwen demo page, connect to your Bitsocial node to read a hub’s thread and post a signed reply. Other releases support replies through the [community CLI](catalogue/README.md#publish-and-discuss-in-a-community).
- **Share run reports.** In a hub thread for the signed Qwen demo, report your hardware, runtime and verdict. You can include context length, speed and peak memory. Your key signs the report, and the page matches it to the exact GGUF by both file hashes. Hardware matching and reports on other model pages are planned.
- **Publish a model.** Sign releases with a key you hold, from your own profile. You need no Hugging Face account and nobody's approval. A hub can choose not to feature your release, but nobody can delete it from your profile. Today publishing needs your own Bitsocial node. *Planned:* hosted profiles, and `modelswarm publish --from-hf owner/repo` to publish a model you already uploaded to Hugging Face.
- **Get paid for your models.** *Planned.* Releases carry sponsor links, such as GitHub Sponsors or Open Collective, from the first stable release format. Tips come later. Tip totals are never used to rank models.
- **Keep models alive.** Seed what you download. A model with seeders stays available even if every website that listed it goes away.

## Getting Started

1. Open the [catalogue](https://modelswarm.org/catalogue.html) and search for a model. Choose **Open in torrent client** or **Download .torrent**, then open it in a BitTorrent client such as qBittorrent or Transmission. The [signed Qwen demo](https://modelswarm.org/release.html) is a BitTorrent v2 torrent, which Transmission cannot open: use qBittorrent with libtorrent 2.x, or its direct HTTPS download.
2. Leave the client seeding when the download finishes. If you already seed a model from Pirate Face, keep it running: the same infohash puts you in the same swarm.
3. Load the file in the tool you run models with. For Qwen, follow the [tested offline llama.cpp command and run report](https://modelswarm.org/release.html#run). For LM Studio or Ollama, see their instructions for importing a local GGUF.

### Verify a Signed Release From the Command Line

The CLI is not on PyPI yet; a one-line install is the next item on the [roadmap](roadmap.md). Until then, install it from source. This downloads and verifies Qwen2.5-0.5B-Instruct in Q4_K_M GGUF format (491 MB, Apache-2.0) from a pinned Hugging Face mirror, and needs Git, [uv](https://docs.astral.sh/uv/getting-started/installation/) and at least 2 GB of free disk space. It needs no account or RPC connection.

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

### Run Your Own Catalogue

The website is a static app with no server, and modelswarm.org is only one copy of it. You can serve it from your own domain, from localhost or from an IPFS gateway, with the Bitsocial communities you choose. See the [self-hosting guide](catalogue/README.md). *Planned:* every release ships the built site as a zip, also published on IPFS under a `.eth` or `.bso` name.

## FAQ

### Do I need an account?

No. Downloading needs only a BitTorrent client. Publishing uses a local CLI key. The Qwen discussion also supports signing replies in your browser.

### Is it free? Is there a token?

ModelSwarm is free software and has no token. Finding, downloading, discussing and publishing models need no wallet and no cryptocurrency. Optional `.bso` names for publishers and tips would use [Bitsocial Chain](https://chain.bitsocial.net) later.

### How do model authors get paid?

Releases will carry sponsor links in a `funding` field, starting with the first stable release format. Model and publisher pages show them. The links are covered by the publisher's signature, so a hub or website cannot swap them for its own, and someone who only mirrors a model cannot add links to it. Tips come later. Clients and indexers never rank or sort models by tips, so a model cannot buy its way up the list.

### What about spam and fake models?

- Each hub has its own moderators, rules and anti-spam challenge, and you choose which hubs you follow. A moderator can remove anything from their hub.
- Only the publisher can post in their own profile.
- Every release is signed. Anyone can publish a model called `llama-5`, but only the real publisher's key signs releases in the real publisher's profile. Check the key against the publisher's website or model card. Readable `.bso` names come later.

### Is it legal?

ModelSwarm is software, like a BitTorrent client. Whether you may share a particular model depends on its license and on where you live. Many open-weight licenses allow redistribution, some only under conditions, and some forbid it. Check the license on the model page before you seed. Apart from seeding its own demo release, the project hosts no model files. Each hub decides what it accepts and handles requests to remove posts from its own board.

### What if nobody is seeding a model?

`modelswarm pull` falls back to the HTTP mirrors listed in the release, Hugging Face included, and checks every piece the same way. If a file has no seeders and no working mirror, it is unavailable until someone who has it seeds it again. The release and its discussion stay, so anyone can check that a re-seeded file is the original.

### Can a model be taken down?

Not across the network. A release is a signed post in its publisher's own profile, and its files are held by whoever seeds them. A hub can remove a release from its own board, but not from the publisher's profile or from other hubs. This website is one way in, and anyone can run another catalogue over the same data.

### Why not just use Hugging Face?

Use it: ModelSwarm can download from it. But one company holds the files, the list of what exists and the discussion, and it can remove a model or be made to. Hugging Face restricted [GPT-4chan](https://thegradient.pub/gpt-4chan-lessons/) in 2022, and a [DMCA notice from Meta](https://github.com/github/dmca/blob/master/2023/03/2023-03-21-meta.md) had GitHub take down repositories for downloading the leaked LLaMA weights in 2023. In September 2026 Nvidia [agreed to buy Hugging Face](https://techcrunch.com/2026/09/03/nvidia-confirms-it-will-buy-hugging-face-for-12-9-billion/). In ModelSwarm, Hugging Face is one mirror among many.

### How is it different from Pirate Face?

Pirate Face mirrors Hugging Face models as torrents, and it runs the list and the discussion on its own website. ModelSwarm keeps the same infohashes, so both share seeders, but nobody runs the list: publishers post releases in their own profiles, and discussion lives in communities that anyone can start. See the [comparison](how-it-could-work.md#compared-with-other-projects).

### Is a signed model safe to run?

A signature proves who published a file and that it arrived unchanged, not that it is harmless. Safetensors and GGUF download normally. Pickle-based files and repositories that ship code are flagged and need an explicit confirmation. See [safety](how-it-could-work.md#safety).

### Does it work with my tools?

Today the CLI runs a local endpoint for the Hugging Face Python library: set `HF_ENDPOINT` and download as usual (see the [endpoint guide](cli/ENDPOINT.md)). A hand-off to Ollama, LM Studio and llama.cpp is planned. GGUF files you download can already be loaded into those tools by hand.

### Does it run models for me?

No. ModelSwarm finds and delivers the files, and you run them with your own tools. There is no hosted inference.

### Is it a blockchain?

No. Releases and discussion are signed [Bitsocial](https://bitsocial.net) posts, and the files are torrents.

## Learn More

- [how-it-could-work.md](how-it-could-work.md): why ModelSwarm exists, how it compares with other projects, how downloads are verified, safety defaults, hubs, the mirror hub, run reports, sponsor links and the local Hugging Face endpoint
- [roadmap.md](roadmap.md): what gets built next, in order
- [open-questions.md](open-questions.md): design decisions not yet made
- [cli/README.md](cli/README.md): the command-line tool
- [catalogue/README.md](catalogue/README.md): running your own catalogue

## Developing the Site

[src/](src/) is the site for modelswarm.org, a React and Vite app on the stack of 5chan and WeTube. The app, Vite config, Node tooling and tests use strict TypeScript; `corepack yarn type-check` checks both the app and scripts. Use Node 22.18+ (22.x) or 24+. Run `corepack yarn install`, then `corepack yarn start` to open it at `https://modelswarm.localhost`; `corepack yarn build` writes static files to `build/`, and Vercel deploys every push to `master`.

## License

[GPL-3.0-or-later](LICENSE) for this repository. Models keep whatever license their publisher gave them; see [open-questions.md](open-questions.md#licenses-and-takedowns).

## Ecosystem Context

- Bitsocial protocol docs: https://bitsocial.net
- Bitsocial Improvement Proposals: `bitsocialnet/BSIPs` and https://bsips.bitsocial.net
- Indexer: `bitsocialnet/bitsocial-indexer`
- Bitsocial Chain (names, payments): `bitsocialnet/bitsocial-chain` and https://chain.bitsocial.net
- Sibling idea-stage repos: [WeTube](https://github.com/bitsocialnet/wetube) (YouTube alternative), [GitCommons](https://github.com/bitsocialnet/gitcommons) (GitHub alternative), [Infinipedia](https://github.com/bitsocialnet/infinipedia) (encyclopedia), [Hopium](https://github.com/bitsocialnet/hopium) (social trading)
