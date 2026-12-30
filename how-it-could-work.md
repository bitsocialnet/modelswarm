# How It Could Work

This is a sketch, not a spec. The conventions would become an Application-category BSIP in `bitsocialnet/BSIPs` once the open questions are settled.

The [README](README.md) covers what ModelSwarm does for the people who use it. This document covers why it is built this way and how the parts fit together.

## Why ModelSwarm

Hugging Face hosts over 3 million models, by Nvidia's count. On 2 September 2026 Nvidia [agreed to buy it for $12.9 billion](https://techcrunch.com/2026/09/03/nvidia-confirms-it-will-buy-hugging-face-for-12-9-billion/), a deal the US Department of Justice has since [asked questions about](https://www.reuters.com/world/us-doj-is-inquiring-about-nvidias-purchase-hugging-face-sources-say-2026-10-28/). Whoever owns it, one company holds the files, the list of what exists and the place where each model is discussed.

That company can remove a model, and others can make it do so:

- Hugging Face restricted access to [GPT-4chan](https://thegradient.pub/gpt-4chan-lessons/) in 2022.
- Meta's [DMCA notice of March 2023](https://github.com/github/dmca/blob/master/2023/03/2023-03-21-meta.md) had GitHub take down repositories for downloading the leaked LLaMA weights.

A BitTorrent swarm can keep a file available while someone seeds it. Finding a release, verifying who signed it and learning whether it runs on your hardware are separate problems. Two catalogues can point to the very same swarm.

ModelSwarm uses [Bitsocial](https://bitsocial.net) for two jobs:

- **Publishing.** Publishers can sign releases in a profile they control. Anyone can index those posts. A catalogue operator decides what appears in their copy.
- **Discussion.** A community can crosspost a release and moderate its own thread. Independent clients can read the same replies. Run reports link a result to a file by SHA-256, BitTorrent pieces root and quantization. The hardware and measurements are self-reported.

## Compared With Other Projects

| | Hugging Face | Pirate Face | Bit Face | OpenFace | NostrFace | ModelSwarm |
|---|---|---|---|---|---|---|
| If the site goes down | Use cached files | Use the cached magnet index | Use saved torrents or magnets | Search the local index or query the DHT | Reach relays from another client | Search the catalogue, read saved reports and run Qwen with local weights |
| Find a model | Hub search and model cards | Torrent directory and a local index | Search by model or creator | Archive mirrors and signed DHT records | Signed listings on Nostr relays | Bundled catalogue, public Hub URLs and signed releases |
| Get the files | Download from the Hub | BitTorrent and web seeds | v1 or v2 torrent files and magnet links | BitTorrent and web seeds | BitTorrent and web seeds | Resumable HTTPS with optional BitTorrent recovery and Mac cache sharing |
| Check the source | Repository owner and commit | Upstream checksums and verified handles | Hugging Face revision and SHA-256 when available | File hashes and signed archive attestations | Nostr signer and published file hashes | Bitsocial signing key on releases. Imports show their source |
| Run locally | Launch a supported local app | Download into the Hugging Face cache | Open the downloaded files in a compatible app | Launch a compatible runtime with openface run | Launch an installed runtime with nf run | Qwen in the browser, GGUFs in the Mac app or installed runtimes via the CLI |
| Hardware results | Memory estimates by quantization | Check model comments | File sizes for planning a download | Memory fit estimates | Check listing comments | Estimate fit at a chosen context and repeat file-specific runs, including failures |
| Who serves replies | Hugging Face | Pirate Face | Upstream repository for model questions | Upstream project for model questions | Nostr relays | Bitsocial community node and peers with copies |

The [interactive comparison](https://modelswarm.org/#/how#compare) groups four torrent catalogues for the overview. Choose a project for a side-by-side comparison with sources. A check marks a strength, a cross marks a limitation and a dash describes a neutral difference. The [Qwen demo](https://modelswarm.org/#/release) has a public thread. The Apple Silicon app is a local build.

On 19 December 2026 we checked [Hugging Face’s hardware estimates](https://huggingface.co/docs/hub/hardware) and [local apps](https://huggingface.co/docs/hub/local-apps), the [Pirate Face client](https://github.com/pirateface/pirateface_cli), [Bit Face](https://bitface.co/), [OpenFace](https://github.com/openface-ai/openface) and [NostrFace](https://github.com/nostrface/nostrface). A memory estimate can narrow down the files worth trying. A run report records what happened on a particular machine. Both depend on the model and the settings.

**What survives a shutdown?** The [Pirate Face client](https://github.com/pirateface/pirateface_cli) can keep a local index of magnets. [OpenFace](https://github.com/openface-ai/openface) can discover archives through the BitTorrent distributed hash table. The [ModelSwarm archive](docs/reference/mirrors.md) gives you a working website, including a searchable catalogue, the signed Qwen manifest, a snapshot of its discussion and saved run reports. Serve it locally or publish a mirror without a ModelSwarm backend. The archive excludes the weights. A new download needs a reachable source.

**Who controls a release?** To [request a Bit Face listing](https://bitface.co/#faq-publish), a creator sends the repository, revision and license to the Bit Face team. The team reviews the version and redistribution rights before creating the torrent. On ModelSwarm, a publisher signs a release in their own profile and each community decides whether to list it. Removing one listing leaves the publisher’s release and other communities’ listings intact.

**Who carries the traffic when a thread gets popular?** [NostrFace](https://github.com/nostrface/nostrface) also has a static client and decentralized discovery. Multiple [Nostr relays](https://github.com/nostr-protocol/nips/blob/master/01.md) can store signed comments and serve them to readers. The relay operators supply that bandwidth. On [Bitsocial](https://docs.bitsocial.net/comparisons/nostr/#running-the-infrastructure), readers who seed a thread can help the community node serve replies. New posts still need a reachable community node. This describes how the two networks distribute reads. We have no comparative throughput measurements.

An archive indexer can sign a NostrFace listing for somebody else’s model. Check the signing key separately from the upstream attribution. See the [adoption plan](docs/pmf-plan.md#what-the-alternatives-do-well) and [file matching rules](docs/reference/model-sources.md).

### Other distribution approaches

- [Academic Torrents](https://academictorrents.com/) indexes models as torrents on its own website.
- [Tensorseed](https://tensorseed.dev/) mirrors Hugging Face models and datasets over BitTorrent v2 with HTTP and S3 mirrors, and checks every file against a signed catalog anchored on the Chia blockchain. Clients pin the key of the catalog's publisher, and the project serves its own catalog (nine entries in November 2026). In ModelSwarm each publisher signs their own releases from their own profile, and no blockchain is involved.
- [Hippius Hub](https://hippius.com/hippius-hub) is a registry for models and containers with a drop-in replacement for `huggingface_hub`. Files are split across independent storage miners on a Bittensor subnet; accounts, namespaces and the search index are run by Hippius.
- [Radicle](https://radicle.xyz/) is peer-to-peer Git in which repositories are signed by their maintainers' keys and no company holds the list. Radworks [said in November 2026](https://x.com/radworks_/status/2122279596402061811) that model weight distribution over Radicle is being worked on; nothing had shipped at the time.

ModelSwarm is not:

- **A tracker site.** There is no website whose removal takes the list of models with it.
- **A replacement for Hugging Face's compute.** No hosted inference, no Spaces.
- **A blockchain.** Releases and discussion are signed Bitsocial records; files are torrents. [Bitsocial Chain](https://chain.bitsocial.net) would only be used for `.bso` publisher names and tips.

## Layers

| Layer | What it is | Built from |
|---|---|---|
| Publisher | An author key, optionally with a `.bso` name | Bitsocial authors ([BSIP-2](https://bsips.bitsocial.net/bsip-2)) and names ([BSIP-10](https://bsips.bitsocial.net/bsip-10), [BSIP-13](https://bsips.bitsocial.net/bsip-13)) |
| Profile | The publisher's own list of releases, which only the publisher can post to | An author community ([BSIP-14](https://bsips.bitsocial.net/bsip-14)) |
| Release | One version of one model: a model card, sponsor links and a manifest | A comment ([BSIP-2](https://bsips.bitsocial.net/bsip-2)) that references a manifest |
| Manifest | The list of files with their sizes, hashes and download sources | A small JSON document covered by the release's signature |
| Files | The weights | BitTorrent v2 ([BEP 52](https://www.bittorrent.org/beps/bep_0052.html)) and HTTP mirrors |
| Hub | A curated board of releases with discussion | An ordinary community ([BSIP-3](https://bsips.bitsocial.net/bsip-3)) carrying crossposts ([BSIP-12](https://bsips.bitsocial.net/bsip-12)) |
| Run report | How a model ran on one machine, tied to the files' pieces roots | A structured reply in a hub |
| Mirror hub | Listings of popular Hugging Face models, posted by a bot | An ordinary community whose posts are listings, not releases |
| Mirror record | A third party's claim that a Hugging Face file has a given pieces root | A signed record published when someone seeds the file |
| Hub list | A curated list of hubs and publishers | A community list ([BSIP-15](https://bsips.bitsocial.net/bsip-15)) |
| Search | Full-text and faceted search over releases and listings | `bitsocial-indexer` instances, remote or local |
| Scan results | A scanner's verdict on a file | Signed records from replaceable scanner services |
| Compatibility | Existing tools downloading through ModelSwarm | A local endpoint that speaks the Hugging Face Hub API, and a hand-off to local runtimes |

Bitsocial carries text, so it holds releases, manifests, listings, reports and discussion. Model files never pass through it.

## Publishers and Profiles

A publisher is a Bitsocial author: an Ed25519 key, optionally with a `.bso` name. A lab, a company and a single person fine-tuning at home are the same kind of thing. So is an AI agent: it is a key, so it has a profile and signs what it publishes like any other author. Whether hubs label agent accounts is an [open question](open-questions.md#agents-as-participants).

Each publisher has a profile: an author community ([BSIP-14](https://bsips.bitsocial.net/bsip-14)) whose address is the publisher's key.

- **Only the publisher posts.** The profile's challenge rejects every other author.
- **The profile is the canonical place for a release.** Hubs can carry it or drop it; the publisher's signed copy stays where the publisher put it.
- **It stays small.** A profile holds one publisher's releases, not a share of the whole catalogue. A catalogue the size of Hugging Face cannot live in one Bitsocial community, and it does not have to: it is the sum of many small profiles and hubs, made searchable by indexers.
- **Keeping a profile reachable requires a host.** Publishers can operate their own node or use a compatible provider. Signing and sharing a portable release works without a profile. Hosted profile provisioning and migration remain separate work.
- **Posting will ask for an account by default.** Once Forge RPC is public, the website asks people to sign up before their first post. An email and password ([BSIP-26](https://bsips.bitsocial.net/bsip-26)) create their profile and restore the same key on another device. The service never sees the key. A profile link then opens for anyone, whichever hubs they follow. Browsing, downloading, running a model and saving a report privately stay open to everyone. People can also continue without email, with a key that stays in the browser, or bring their own key or node. The [account service](docs/reference/accounts.md) is Forge RPC, as in every Bitsocial app. It is not public yet, so for now sign-up is off and a first post on modelswarm.org creates a key in the browser.

A signature proves that the same key published a series of releases. It does not prove who holds the key. A publisher ties the key to their name the way projects publish a GPG key: on their website, their GitHub organization, their Hugging Face model card or a `.bso` name. See [open-questions.md](open-questions.md#names-and-impersonation).

## Releases and the Manifest

The experimental CLI implements [manifest v0](cli/MANIFEST.md) with complete per-file v2 metadata and explicit sources. A local manifest is trusted input. The [signed release prototype](cli/RELEASES.md) authenticates its exact SHA-256 through an owner-signed post in a PKC author profile. Readers independently verify the record CID, native Ed25519 signature, publisher/community identity and manifest name/version before downloading. The richer lineage/schema sketch below remains future design.

There are two ways to carry the same signed announcement. A live profile hosts the post and readers fetch the manifest from HTTPS or IPFS. A portable [`.modelswarm` bundle](cli/RELEASES.md#share-a-portable-release) includes the announcement and canonical manifest. It can be checked offline without operating a node. Neither contains model weights. The hardware badge identifies a release and file. Readers still need the matching bundle to verify the publisher. A shared discussion also needs a reachable community and public manifest location.

A manifest could look like this:

```json
{
  "name": "example-7b-instruct",
  "version": "1.2.0",
  "license": "apache-2.0",
  "base": { "publisher": "<publisher address>", "name": "example-7b", "version": "1.0.0" },
  "tags": ["text-generation", "gguf"],
  "torrent": {
    "infohash_v2": "<sha-256 infohash>",
    "infohash_v1": "<sha-1 infohash, when the torrent is a hybrid>"
  },
  "files": [
    {
      "path": "example-7b-instruct.Q4_K_M.gguf",
      "size": 4368439584,
      "format": "gguf",
      "pieces_root": "<BitTorrent v2 merkle root of this file>",
      "sha256": "<sha-256 of the whole file>"
    }
  ],
  "sources": [
    { "type": "torrent" },
    { "type": "http", "url": "https://huggingface.co/example/example-7b-instruct/resolve/main/" }
  ]
}
```

- **A version is immutable.** A new version is a new release. The latest version is the publisher's most recent release under that name.
- **Two hashes per file.** `pieces_root` verifies the download as it happens. `sha256` is what Hugging Face, Ollama and most model cards already use, so it links a ModelSwarm release to the same file elsewhere.
- **`format` is declared and checked.** The client reads the file's header and refuses a file whose content does not match its declared format.
- **Where the manifest lives is open.** It could be a field of the comment or a separate document referenced by its content identifier. A model split into hundreds of shards makes a long manifest, which argues for the second. See [open-questions.md](open-questions.md#manifest).

## Sponsor Links and Tips

Publishers should be able to get paid for their work without a platform taking a cut or deciding who qualifies.

- **A `funding` field from release format v1.** The v0 prototype has none. From v1, a release can list sponsor links:

  ```json
  "funding": [
    { "type": "github", "url": "https://github.com/sponsors/example" },
    { "type": "opencollective", "url": "https://opencollective.com/example" },
    { "type": "url", "url": "https://example.com/support" }
  ]
  ```

- **Signed with the release.** The links are part of the signed release, so no hub, indexer or website can change where the money goes. Release and publisher pages show each link with its domain.
- **Only the author's links.** Mirror records and mirror-hub listings carry no `funding` field. Someone who mirrors a model cannot collect money for it.
- **Tips later.** Tipping would use Bitsocial Chain, after `.bso` names and payments exist there.
- **Money never ranks.** Clients and indexers never sort, rank or filter models by tip totals or by whether a release has sponsor links.

## Verification

A checksum of a whole file can only be compared when the download is finished. For a 40 GB model that means finding out at the end.

BitTorrent v2 hashes every file separately. Each file gets a SHA-256 hash tree built from 16 KiB blocks, and the root of that tree is the file's pieces root. A torrent also carries the tree layer that matches its piece size, the piece layers, and a client checks those against the root before using them.

Putting the pieces root in the signed manifest gives three properties:

**Pieces are checked as they arrive.** The client gets the piece layer for a file, checks it against the signed root, then checks every piece against the layer. A bad piece is discarded and fetched again from another source. For a 5 GiB file with 4 MiB pieces the layer is 1,280 hashes, about 41 KB.

**HTTP mirrors are checked the same way.** The check depends on the bytes, not on how they arrived. A mirror that serves a modified file fails at the first modified piece, and the client switches source. Hugging Face can be used as a mirror without being trusted as one.

**Match files and distinguish swarms.** A matching SHA-256 and v2 pieces root let us recognize the same file. Peers sharing one infohash can exchange pieces directly. Reusing an identical file from a different torrent needs explicit client support. Only the signed Qwen thread currently shows file-bound reports.

The whole-file `sha256` is computed once the file is complete, as a second check and for tools that expect it.

This is only as strong as the party that signed the root. For a release signed by the model's author it is direct. For records published by third parties it is weaker; see [Models That Are Only on Hugging Face](#models-that-are-only-on-hugging-face).

## Safety

Verification answers "is this the file the publisher released". It does not answer "is this file safe to load". Model files in pickle-based formats can run code when they are loaded, which is why Hugging Face [scans for them](https://huggingface.co/docs/hub/security-pickle). ModelSwarm has no central scanner, so the defaults carry the weight:

- **Data-only formats are the default.** [safetensors](https://huggingface.co/docs/safetensors/index) and GGUF hold tensors and metadata. They are safer, not safe: parsers have had bugs, and metadata such as chat templates is interpreted by the software that loads the model.
- **Pickle-based formats are flagged.** Files such as PyTorch `.bin`, `.pt` and `.ckpt` can run code when loaded. The client marks them, leaves them out of a default download and asks before fetching them.
- **Code is flagged.** A release that ships Python meant to be executed on load is marked the same way.
- **Hubs set posting rules.** A hub can refuse releases with flagged files, the way a community sets any other rule.
- **Scanners are services.** Anyone can run a scanner and publish signed results for a file's hash. The client shows which scanners examined a file and what they found, and the reader chooses which scanners to listen to. A file no scanner has examined is shown as unexamined, not as clean.

## Hubs

A hub is an ordinary Bitsocial community about a topic: a model family, a task, a quantization group, a language.

- **Hubs carry crossposts.** A crosspost ([BSIP-12](https://bsips.bitsocial.net/bsip-12)) embeds the release's signed record, so readers verify the publisher's signature without trusting the hub.
- **Hubs host the discussion.** See [Discussion and Run Reports](#discussion-and-run-reports).
- **A hub's removal is local.** Moderators can remove a release from the hub's board. They cannot remove it from the publisher's profile or from other hubs.
- **Hubs do not host files.** A hub may run a seedbox for the models it lists, as its own choice.
- **The catalogue starts with the mirror hub.** modelswarm.org follows the [mirror hub](#the-mirror-hub) so that it is not empty on the first day. A self-hosted catalogue or client follows whichever hubs and hub lists ([BSIP-15](https://bsips.bitsocial.net/bsip-15)) its operator picks.

Community members can add sources in replies, for example a new HTTP mirror. They need no trust, because every source is checked against the signed manifest.

## Discussion and Run Reports

Discussion is a core feature, not an extra. Every release, crosspost and mirror listing has a thread in each hub that carries it: model cards, benchmarks, fine-tune requests, license debates and "does this run on my machine". Replies are ordinary Bitsocial comments, signed by their authors and posted under the hub's own rules and anti-spam challenge.

The [Qwen thread](docs/reference/discussion.md) opens with two saved project measurements. A reader can request live replies via pkc-js, fall back to a verified read-only gateway or choose a compatible PKC node. The web client checks the signed file's SHA-256 before loading the bundled WebAssembly runtime. The [Mac alpha](desktop/README.md) uses libtorrent and llama.cpp. Either can prefill a report. Publishing requires an explicit user action. Save and publish are separate. The thread stays the same across [static mirrors](docs/reference/mirrors.md), while local storage and drafts are specific to each origin.

Each curated GGUF has a report link and private drafts. Operators can attach a [verified discussion](catalogue/README.md#connect-a-curated-file-to-a-signed-discussion) to matching files. Readers can filter individual reports by hardware, runtime, peak memory and outcome.

A **run report** is a structured reply that says how a model ran on one machine. It is the headline social feature: the question people ask most about a model is whether it runs on what they have.

| Field | Example |
|---|---|
| Hardware | Apple M3 Pro, 36 GB unified memory |
| Runtime | llama.cpp with its version and backend |
| Files | `example-7b-instruct.Q4_K_M.gguf`, by `pieces_root` and `sha256` |
| Quantization | Q4_K_M |
| Context | 8,192 tokens |
| Speed | prompt processing and generation, in tokens per second |
| Peak memory | 6.1 GB |
| Verdict | works, works slowly, does not fit or crashes, with a note |

Clients accept `modelswarm.run-report.v0` and `modelswarm.run-report.v1` comments. Both identify one GGUF by path, SHA-256, BitTorrent v2 pieces root and quantization. To compare results, the client matches the two hashes and quantization. A renamed file can still match. A signature identifies the key that posted a result. The measurements and hardware remain the author's claims.

- **v0** records hardware, runtime and a verdict. Context, prompt speed, generation speed and peak memory are optional. A failure can be useful without timings.
- **v1** supports a validated run profile and additional failure reasons, including a context limit, a timeout, missing output or a runtime error. The profile separates the requested context and GPU layers from the allocation and offload the runtime actually reported. It can carry cache type, generation limits, backend, threads, token counts and a public sample ID. A completed run can miss the expected text. [Sample matches](docs/run-evaluation.md#what-the-answers-mean) and runtime outcomes are separate.
- **Repeat a run.** Use **Run reports** to compare the same sample on the same device. **Use settings** carries the file, compatible settings and an optional public sample. It never supplies a custom prompt or starts a download by itself. Check runtime version and hardware before comparing the numbers.
- **Contribute a result.** The [Mac app](desktop/README.md) and [CLI](cli/README.md#compare-a-local-measurement) can measure a local run. With llama-completion, `modelswarm run … --sample planet-v1 --report result.json` writes a private report. Compare the JSON on another device. The export omits prompt and answer. Check the hardware label and any notes before posting.
- **Ask a question.** **Ask author** prepares a public reply. The client checks the original author, report and thread against the live discussion before sending. Each message requires confirmation and can face a community challenge.

The web app uses memory you enter. The Mac app and CLI can detect hardware on request. Model and file choices use local estimates with [GGUF header data](catalogue/README.md#check-pinned-download-availability) when available. [Cross-device measurement and trust](open-questions.md#run-reports) remain open questions.

## Models That Are Only on Hugging Face

Most models will have no publisher on ModelSwarm for a long time.

**Downloading.** Paste a public repository or file URL into search to select a GGUF. This fetches the listing only. A link opened from elsewhere does the same, because the runs people posted are matched to the files in that list. With **You → Live posts** off, it waits for **Load files from Hugging Face**. The CLI also accepts `modelswarm pull owner/repo` for supported public data files. It pins a revision, checks large files against the published SHA-256 and checks small Git files against their Git blob SHA-1. It skips private and gated repositories. [Supported types and limits](cli/README.md#download-and-run-a-public-model) also apply to repository downloads.

For a large GGUF, the CLI and Mac app can resume up to four HTTPS ranges in parallel. When a pinned file has a matching torrent, the user can opt into peer recovery. Only the selected file is requested. The [dated source checks](catalogue/README.md#check-pinned-download-availability) record what was reachable, and the [recovery trials](docs/run-evaluation.md#transfer-and-recovery) distinguish loopback recovery from public availability. A file on a public website alone carries no Bitsocial publisher signature.

### The Mirror Hub

An empty catalogue is no use to anyone, and most of the models people want are on Hugging Face. A mirror hub fills the catalogue from the first day:

- **A bot lists popular models.** It posts a listing for each popular public model on Hugging Face: the repository, a pinned revision, the license, the files with their sizes and Hugging Face's hashes (SHA-256 for large files, Git blob SHA-1 for small ones), and the model card's metadata. It updates a listing when a new revision appears.
- **Listings are not releases.** A listing states what Hugging Face serves. It is signed by the bot's key, not by the model's author, and the catalogue labels it that way.
- **Only public, ungated models.** The bot skips gated and private repositories and anything that needs a Hugging Face token.
- **Discussion and run reports start on the listing.** When the model's author later publishes a signed release whose files have the same hashes, the client can link the two.
- **It is an ordinary hub.** Anyone can run another mirror hub, with different rules or a different idea of popular, and each catalogue operator chooses which to follow. The project runs the first one so that modelswarm.org starts full, and publishes the bot's code.
- **It is bounded.** "Popular" is a set sized by what one community can serve, thousands of listings and not 3 million. The number waits on the [community-size measurement](roadmap.md).

### Seeding and Mirror Records

A user who has the files can seed them and publish a mirror record: for each file, the upstream repository and revision, the `sha256` and the `pieces_root`. The client links the record to the model's mirror-hub listing. Other clients can now fetch that model from the swarm and verify pieces as they arrive.

A mirror record is a claim by its author that a file with a given `sha256` has a given `pieces_root`. Anyone holding the file can check the claim, and a client that completes a download checks it automatically against the upstream `sha256`. Clients can publish that they confirmed it, so a record collects confirmations over time.

If the model is later removed upstream, the listing, the mirror records, their confirmations and the swarm are what is left. At that point trust rests on who published and confirmed the records, which the client shows.

The mirror hub lists what is popular; pieces roots appear only when someone seeds, so the swarm follows demand. See [open-questions.md](open-questions.md#mirror-records-and-the-mirror-hub).

## Downloading and Seeding

- **Sources are used together.** The client downloads from torrent peers and HTTP mirrors at once and verifies everything against the manifest.
- **Torrents carry web seeds.** A torrent that lists HTTP mirrors as web seeds can be downloaded when it has no peers yet, so a new release is available from its first minute without anyone re-hosting it.
- **Hybrid torrents.** The CLI can [pack an unsigned archive](cli/interop/README.md) following Pirate Face’s Model Packing Standard v1.1. Repository packs include the first 12 digits of the commit ID in the root name. When an original torrent is missing, the Mac app can reconstruct it from a complete selection of verified catalogue files. Both infohashes must match before the app joins the swarm. Signed v0 releases still use one v2 torrent per file.
- **Downloaders seed.** The Mac alpha can [share verified files](desktop/README.md#share-models-you-already-have) across compatible swarms, rescan four local caches and optionally download scarce files under a session budget. Each action requires opt-in. An endangered label describes one swarm at its last observation.
- **Into the tools people use.** After a download, a hand-off makes the verified files usable in Ollama, LM Studio and llama.cpp without copying them by hand.
- **Browsers mostly browse.** A browser cannot join an ordinary BitTorrent swarm. The website is for finding, reading and discussing; large downloads happen in a BitTorrent client or the command line.
- **When there are no seeders and no mirror, the file is gone.** The release, the manifest and the discussion remain, so anyone who still has the file can seed it again and every reader can verify it is the same file.

## The Hugging Face Endpoint

Many people do not download models by visiting a website. They run `transformers`, llama.cpp, Ollama or the `hf` command, which fetch from Hugging Face by name. The `huggingface_hub` library reads its server address from the [`HF_ENDPOINT`](https://huggingface.co/docs/huggingface_hub/package_reference/environment_variables) environment variable.

The CLI implements a [loopback endpoint](cli/ENDPOINT.md), tested with `huggingface_hub` 2.4.0. Other consumers remain future work. In the prototype:

- model information is built from a local manifest or a verified publisher release registered with `--release`;
- a local file is acquired from torrent peers and mirrors, with piece checks and full-file verification before any response body is served;
- unregistered public models fall back to pinned Hugging Face downloads, verified against upstream whole-file metadata;
- uploads and account requests are refused.

With `HF_ENDPOINT` set before importing the SDK, SDK downloads use this endpoint. Cold downloads need a longer client timeout because the prototype waits for whole-file verification. Registered local names take precedence and never silently fall back on a missing file or revision. Broader tool compatibility is still to be tested.

A name such as `example/example-7b` has to resolve to one publisher's release. The prototype requires explicit `pkc://PUBLISHER/example/example-7b@VERSION[#CID]` registration, scoped to a bare publisher key. Human-readable name proofs remain [open](open-questions.md#names-and-impersonation).

## Command Line

The [Python CLI](cli/README.md) supports local manifests and [signed publisher releases](cli/RELEASES.md), with nested files, format checks, checkpoint recovery and verified snapshots. Current command shapes are:

```text
modelswarm fit OWNER/MODEL
modelswarm pull OWNER/MODEL --file FILE
modelswarm run OWNER/MODEL --fit auto --sample planet-v1 --report result.json
modelswarm make DIR -o MANIFEST --name OWNER/MODEL --version VERSION --license LICENSE
modelswarm verify MANIFEST DIR
modelswarm setup-bridge
modelswarm keygen -o KEY
modelswarm sign --hub OWNER/MODEL --revision COMMIT --file FILE --license LICENSE --key KEY -o BUNDLE
modelswarm inspect BUNDLE --publisher PUBLISHER
modelswarm share BUNDLE --community COMMUNITY --key KEY --rpc RPC_URL
modelswarm profile-init --key KEY --rpc RPC_URL
modelswarm profile-start PUBLISHER --rpc RPC_URL
modelswarm profile-renew --key KEY --minter MINTER --rpc RPC_URL
modelswarm publish MANIFEST --key KEY --manifest-url URL --rpc RPC_URL
modelswarm pull MANIFEST
modelswarm pull pkc://PUBLISHER/OWNER/MODEL@VERSION#CID --rpc RPC_URL
modelswarm serve --release pkc://PUBLISHER/OWNER/MODEL@VERSION#CID --rpc RPC_URL
```

Local manifests and portable release signing and inspection need no Bitsocial node. Use a compatible provider for `share` or live profile commands. `publish` posts a signed reference to an already hosted manifest. `profile-start` asks a node to host a profile again and `profile-renew` renews delegation to the same minter. See the [restart and cross-machine evidence](cli/PERSISTENCE-EVALUATION.md).

The [runtime guide](cli/README.md#runtime-options) covers llama.cpp, Ollama and LM Studio. The CLI records reports locally. Direct CLI posting of results, persistent seeding with mirror records and automatic profile hosting are possible additions after the [adoption milestones](roadmap.md).

Bare-name lookup, migration and key revocation remain future work.

## Search and Discovery

- **Indexers.** The client keeps a list of `bitsocial-indexer` instances and queries several at once. An indexer that parses manifests can filter by base model, format, quantization, license and size.
- **An indexer can omit, not forge.** Results are hints. The client fetches the release from its profile and checks the signature.
- **A local indexer is one more entry in the list.** Trusting a third party and trusting only your own machine are the same mechanism.
- **The website is a static app that anyone can host.** It has no server code and uses relative paths, so the same build runs from any domain, from localhost, from an IPFS gateway or under a `.eth` or `.bso` name. Each release ships the built site as a zip, as 5chan and Seedit do, and modelswarm.org is one copy among many. Whoever hosts a copy serves the code that runs it and could change what that copy shows, so a reader trusts the host or checks the files against the signed release manifest. A host cannot change the hubs, releases or discussion themselves, which every other copy reads directly.
- **The website reads the network directly.** A copy loads the hubs it follows with pkc-js in the browser, or through an RPC provider the reader picks, and checks each release's signature itself, so live data does not depend on whoever hosts it. Indexers are optional and add full-text search. When nothing answers, the page renders from a snapshot bundled at build time.
- **Popular and trending.** Catalogue pages sort by signals anyone can observe: seeders, discussion and run-report activity, and Hugging Face downloads for listed models. Never by tips.
- **Following.** A reader follows publishers and hubs; new releases appear in a feed.
- **Derivatives.** `base` links a fine-tune or a quantization to the release it came from, so a model page can list its quantizations and its ancestry.

## RPC Provider Choice

Hosted workflows can default to Forge RPC. The website reads the hubs a reader follows, and the Qwen discussion, directly from peers when it opens. Opening a model also asks Hugging Face for its file list. A reader can turn both off. A reader can select another compatible RPC provider or self-host a node. The CLI takes an explicit `--rpc` or `MODELSWARM_RPC`. The Qwen discussion page takes a WebSocket endpoint supplied by the reader. Forge can host the Qwen discussion hub. The operator keeps the hub anchor key and readers use their chosen PKC node for signed posts and run reports. Publishers retain their signing keys. Forge is a convenience provider, not a required network operator; model files still move through torrents and HTTP mirrors, independently of RPC choice.

Optional paid RPC services, including hosted publisher profiles when supported, are a speculative revenue opportunity. RPC carries metadata and discussion rather than model weights; there is no validated willingness to pay for this hosting, so it is not a strong monetization pitch. Reliable weight seeding, managed distribution and enterprise support would be additional services beyond RPC, not commitments in this design. Provider selection and self-hosting must be available in the client; hosted profiles remain a dependency to implement, not a currently available feature.

## Scope

- Models first. Datasets later, with the same manifest and larger torrents.
- No hosted inference and no Spaces.
- The project publishes the client and tooling. At launch it also runs the mirror hub, the modelswarm.org copy of the website and a seeder for its demo, so that the catalogue starts full. None of them is required: releases live in publishers' profiles, anyone can run another hub or indexer over the same data, and anyone can host the website on their own domain.
