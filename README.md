<h1 align="center">
  <a href="https://modelswarm.org/">
    <picture>
      <source media="(prefers-reduced-motion: no-preference)" srcset="docs/readme/modelswarm.svg#assemble">
      <img src="docs/readme/modelswarm.svg" alt="ModelSwarm" width="100%">
    </picture>
  </a>
</h1>

<p align="center"><em>noun</em> &nbsp; Open-weight AI models, distributed by a swarm of peers as in a BitTorrent swarm.</p>

<p align="center">
  <strong><a href="https://modelswarm.org/#/release#try">Try Qwen</a></strong> ·
  <a href="https://modelswarm.org/">Feed</a> ·
  <a href="https://modelswarm.org/#/models">Models</a> ·
  <a href="https://modelswarm.org/#/how">How it works</a> ·
  <a href="#download-and-verify-qwen-from-the-command-line">CLI</a>
</p>

**Will this model run on my machine?** Compare results for the exact file, pick a quantization and context that fit your memory, then run it locally. Get the weights over HTTPS or from peers. Keep a private report or share it with the publisher.

**Who signed it, and who has run it?** Publishers sign releases with their own Bitsocial keys. People sign their run reports and replies the same way. The home page puts them in one feed. No single site owns the conversation: anyone can host a copy and show the same posts.

[![ModelSwarm’s home page. Two signed run reports of Qwen2.5-0.5B-Instruct show who ran it, on which hardware, how fast, and that they used the same file.](docs/readme/home.png)](https://modelswarm.org/)

## Getting Started

**[Run Qwen in your browser](https://modelswarm.org/#/release#try).** In a recent desktop browser, choose **Download & run** (491 MB) or **Use a local GGUF**. Your browser checks the file's SHA-256 and runs Qwen on your CPU. Your prompt and answer stay on your device.

[![Qwen running locally in Chrome answers “A large group of bees flying together is called a swarm.”](docs/readme/qwen.png)](https://modelswarm.org/#/release#try)

**Choose a file in this build.** In **Find a fit**, enter your memory budget and context length to see one pick per model. For a different model, paste a public Hugging Face model or GGUF URL into search. Opening a model asks Hugging Face for its file list. With **You → Live posts** off, a link to a model waits until you press **Load files from Hugging Face**. An address you enter in search still loads. Check the file size, license and runtime support before downloading.

**Compare run reports.** Pick a machine and a sample under **Run reports**. Select **Use settings** to repeat a run. In our [96 project trials](docs/run-evaluation.md), every tested file answered a short planet question. Only four of ten files on the Mac returned the expected text for the longer inventory lookup. The fastest file missed it. Try the model on your own task too.

[![Qwen Q4_K_M run reports with filters for hardware, app, peak memory, context, prompt and outcome. Each of the four rows starts with who ran it and whether they signed it. One missed the sample answer.](docs/readme/run-reports.png)](https://modelswarm.org/#/release#run-reports)

Use **Your runs** to compare saved results and CLI reports across catalogue files. Save your own result privately or review it before posting to a verified Bitsocial thread. The [Qwen reports](https://modelswarm.org/#/release#run-reports) include results from llama.cpp and a browser. **Ask author** prepares a public reply. Review it before sending.

**Follow people and communities.** [Home](https://modelswarm.org/) shows signed releases, runs and replies from the [communities](https://modelswarm.org/#/hubs) you follow. Each is a Bitsocial community with its own moderators, and you can add any by its address. **Share a run** posts how a model did on your machine. Open someone's profile to check their key and follow them. Your own signing key and follows stay on this device. [You](https://modelswarm.org/#/you) saves them to a file you can open in another browser or mirror.

New posts load when you open the site. That connects to peers and public services, which can see your IP address. You can turn it off on the first visit or later under **You**.

<details>
<summary>What does “same file” mean?</summary>

A [run report](docs/reference/discussion.md) must match the file's SHA-256, BitTorrent pieces root and quantization. Hardware and performance are self-reported. Compare the runtime version, settings and actual prompt length. The [external RTX 2080 measurement](docs/run-evaluation.md#inventory-results) matches a Qwen3.5 file by hash, size and format. It is labeled separately because the source did not include a pieces root.

</details>

**[Find another model](https://modelswarm.org/#/models).** Start with [models up to 1 GB](https://modelswarm.org/#/models?size=1000000000) or filter by file format. Download one GGUF or open a torrent in a compatible client. The signed Qwen torrent needs BitTorrent v2 support, such as qBittorrent with libtorrent 2.x.

<details>
<summary>What's in the catalogue?</summary>

The bundled catalogue includes one signed Qwen release, 53 single-file options from 20 curated OpenFace repositories and 104 imported Pirate Face torrent records. Some entries share a model family. **Find a fit** covers 214 pinned GGUFs across the same 21 repositories, including the 54 files with curated pages. The [dated HTTPS checks](catalogue/README.md#check-pinned-download-availability) cover file headers. Current full downloads and live peers may vary.

Verified NostrFace listings point to the same 20 swarms and one additional Qwen torrent. [Source matching](docs/reference/model-sources.md) preserves upstream authorship, revision and distinct swarms.

</details>

## What You Can Do

- **[Run offline in the desktop app](desktop/README.md).** Build the alpha for Mac, Windows or Linux, or [make an installer](desktop/PACKAGING.md), locally. Only the Mac app has been tested on real hardware. Choose **Detect my hardware** to read chip and memory on this device. **Download & run** checks the selected weights and runs llama.cpp. Reopen verified downloads under **On this computer**. There is no public installer yet.
- **[Use an installed runtime](cli/README.md#runtime-options).** Run a public GGUF with llama.cpp, Ollama or LM Studio. The CLI looks for existing files first. For a supported pin, `--swarm` lets peers help HTTPS and can recover a file when the origin is unavailable. Peers can see your IP address and receive pieces.
- **[Seed models you already have](desktop/README.md#share-models-you-already-have).** The Mac app can share verified files from local caches. Automatic sharing and capped preservation downloads are opt-in. Check the license before sharing.
- **[Share a torrent](cli/interop/README.md).** Reuse an existing torrent to keep its peers together. For a new archive, pack a hybrid torrent that works with BitTorrent v1 and v2 clients.
- **[Sign a release](cli/RELEASES.md#share-a-portable-release).** Select **Sign a release** in the footer to prepare a local CLI command. Share the signed `.modelswarm` file, your public publisher ID and the **See hardware results** badge on your model card. Signing requires no account or running node. You can also [post to a community](cli/RELEASES.md#post-to-a-community-without-hosting-a-profile) through a compatible provider.

## Download and Verify Qwen From the Command Line

The experimental CLI downloads Qwen2.5-0.5B-Instruct in Q4_K_M GGUF format (491 MB, Apache-2.0) from Hugging Face and verifies it against the [pinned manifest](public/demo/qwen-q4-k-m.json). Install it with [uv](https://docs.astral.sh/uv/getting-started/installation/), then run the pull from a checkout of this repository with at least 2 GB of free disk space. No account or RPC connection is required. The `modelswarm` package on PyPI is a different project.

```sh
uv tool install --python 3.11 "https://github.com/bitsocialnet/modelswarm/archive/refs/tags/v0.4.0.zip#subdirectory=cli"

modelswarm pull public/demo/qwen-q4-k-m.json \
  --manifest-sha256 3f68e711527da88dd2fac91b32b5bb22218f69590c46d3dfef41b17bd3ee8ac1 \
  --no-discovery --timeout 900
```

The CLI draws each piece as it verifies it, then prints the `snapshot` directory containing the GGUF and its license. Redirecting stdout gives you a JSON result with a `snapshot` field. Rerun the same pull to resume an interrupted download.

To verify a publisher's signature, [pull a signed release](cli/RELEASES.md#read-a-publisher-release) using its `pkc://` address. For a public model, try `modelswarm fit unsloth/SmolLM2-360M-Instruct-GGUF`. `modelswarm run unsloth/SmolLM2-360M-Instruct-GGUF --fit auto --sample planet-v2` chooses a file, verifies it and checks the answer. If llama.cpp is missing, the command offers to download it. Add `--share` to review the result on modelswarm.org and publish it. See the [CLI guide](cli/README.md) for cache controls and the [upstream Qwen model card](https://huggingface.co/Qwen/Qwen2.5-0.5B-Instruct-GGUF/tree/9217f5db79a29953eb74d5343926648285ec7e67) for model details.

## Run Your Own Catalogue

**If modelswarm.org disappears, your copy still works.** Download the [static site archive](https://modelswarm.org/modelswarm.zip) and [checksum](https://modelswarm.org/modelswarm.zip.sha256), then [serve a copy locally, on a static host or through IPFS](docs/reference/mirrors.md). You can search the catalogue, read saved reports and run Qwen with your own copy of the weights without contacting modelswarm.org.

Independent mirrors can follow the same Bitsocial thread. Peers who keep copies can help serve replies as readership grows. New replies need a reachable community, and new downloads need peers or an HTTP source.

To change the communities or catalogue data, follow the [self-hosting guide](catalogue/README.md) before rebuilding.

## FAQ

### Do I need an account?

No account is needed to browse, download or run Qwen. Your first post creates a signing key in this browser. Email sign-up, with one account for every Bitsocial app, opens once [Forge RPC](https://bitsocialforge.com) is public. Browser storage is separate for every origin, including mirrors, so save the key under **You** before you switch. Clearing the browser deletes it, and nobody can restore it for you.

### Is it free? Is there a token?

ModelSwarm is free software and has no token. Finding, downloading, discussing and publishing models need no wallet and no cryptocurrency. Optional `.bso` names for publishers and tips would use [Bitsocial Chain](https://chain.bitsocial.net) later.

### How do model authors get paid?

Releases will carry sponsor links in a `funding` field, starting with the first stable release format. Model and publisher pages show them. The links are covered by the publisher's signature, so a community or website cannot swap them for its own, and someone who only mirrors a model cannot add links to it. Tips come later. Clients and indexers never rank or sort models by tips, so a model cannot buy its way up the list.

### What about spam and fake models?

- Each community has its own moderators, rules and anti-spam challenge, and you choose which ones you follow. A moderator can remove anything from their community.
- Only the publisher can post in their own profile.
- ModelSwarm releases are signed. Imported listings may instead identify a third-party indexer. Anyone can publish a model called `llama-5`, but only the real publisher's key signs releases in the real publisher's profile. Check the key against the publisher's website or model card. Readable `.bso` names come later.

### Is it legal?

ModelSwarm is software, like a BitTorrent client. Whether you may share a particular model depends on its license and on where you live. Many open-weight licenses allow redistribution, some only under conditions, and some forbid it. Check the license on the model page before you seed. Apart from seeding its own demo release, the project hosts no model files. Each hub decides what it accepts and handles requests to remove posts from its own board.

### What if nobody is seeding a model?

Try a working HTTPS mirror or import a verified local copy. A supported `--swarm` download can also use the same file from matching torrents. If no source has the missing bytes, a new download has to wait. Keep the signed release so you can check the file when a source returns.

### Can a model be taken down?

A host can remove a file and a community can remove a post. Other copies, including a publisher's signed bundle, can survive independently. Keeping the weights available requires someone to retain and serve them.

### Why not just use Hugging Face?

You can keep hosting on Hugging Face and paste its URLs into ModelSwarm. A signed release gives readers a way to verify the same bytes from another source. Availability matters when the upstream repository changes or becomes restricted. Hugging Face restricted [GPT-4chan](https://thegradient.pub/gpt-4chan-lessons/) in 2022, and a [DMCA notice from Meta](https://github.com/github/dmca/blob/master/2023/03/2023-03-21-meta.md) had GitHub take down repositories for downloading the leaked LLaMA weights in 2023. In September 2026 Nvidia [agreed to buy Hugging Face](https://techcrunch.com/2026/09/03/nvidia-confirms-it-will-buy-hugging-face-for-12-9-billion/). Availability still depends on who holds a copy of each file.

### How does ModelSwarm compare with other catalogues?

[Pirate Face](https://pirateface.co/) and [OpenFace](https://github.com/openface-ai/openface) list torrents that ModelSwarm can reuse. [Bit Face](https://bitface.co/) lists model revisions and shows you how to seed files you already have. [NostrFace](https://github.com/nostrface/nostrface) supports signed listings and discussion through Nostr relays.

ModelSwarm uses Bitsocial communities to collect results for the exact file you want to run. [Compare all six projects](https://modelswarm.org/#/how#compare) or [see the Qwen reports](https://modelswarm.org/#/release#run-reports).

### Is a signed model safe to run?

A signature connects a release to a key. A checksum tells you whether bytes match. Neither guarantees safety, and a third-party listing may carry no publisher signature. Verify the publisher, license and runtime. The [CLI](cli/README.md) restricts file types by default.

### Does it work with my tools?

Set `HF_ENDPOINT` to use the [local endpoint](cli/ENDPOINT.md) with the Hugging Face Python library. Each GGUF page shows a `modelswarm run` command pinned to the selected file. [Runtime setup and supported settings](cli/README.md#runtime-options) vary by app.

### Does it run models for me?

Qwen runs in the browser. The desktop alpha also runs supported GGUF files locally. There is no hosted inference.

### Is it a blockchain?

No. Publishers and commenters sign [Bitsocial](https://bitsocial.net) records. Files can travel over HTTPS or BitTorrent.

## Learn More

- [Product and adoption plan](docs/pmf-plan.md)
- [Model results, client comparisons and recovery tests](docs/run-evaluation.md)
- [how-it-could-work.md](how-it-could-work.md): why ModelSwarm exists, how it compares with other projects, how downloads are verified, safety defaults, hubs, the mirror hub, run reports, sponsor links and the local Hugging Face endpoint
- [roadmap.md](roadmap.md): what gets built next, in order
- [open-questions.md](open-questions.md): design decisions not yet made
- [cli/README.md](cli/README.md): the command-line tool
- [catalogue/README.md](catalogue/README.md): running your own catalogue

## Developing the Site

[src/](src/) is the site for modelswarm.org, a React and Vite app on the stack of 5chan and WeTube. The app, Vite config, Node tooling and tests use strict TypeScript; `corepack yarn type-check` checks both the app and scripts. Use Node 22.23.5+ (22.x) or 24.22.3+ (24.x). Run `corepack yarn install`, then `corepack yarn start` to open it at `https://modelswarm.localhost`; `corepack yarn build` writes static files to `build/`, and Vercel deploys every push to `master`.

## License

[GPL-3.0-or-later](LICENSE) for this repository. Models keep whatever license their publisher gave them; see [open-questions.md](open-questions.md#licenses-and-takedowns).

## Ecosystem Context

- Bitsocial protocol docs: https://bitsocial.net
- Bitsocial Improvement Proposals: `bitsocialnet/BSIPs` and https://bsips.bitsocial.net
- Indexer: `bitsocialnet/bitsocial-indexer`
- Bitsocial Chain (names, payments): `bitsocialnet/bitsocial-chain` and https://chain.bitsocial.net
- Sibling idea-stage repos: [WeTube](https://github.com/bitsocialnet/wetube) (YouTube alternative), [GitCommons](https://github.com/bitsocialnet/gitcommons) (GitHub alternative), [Infinipedia](https://github.com/bitsocialnet/infinipedia) (encyclopedia)
