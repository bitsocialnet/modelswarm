# Open Questions

The [adoption plan](docs/pmf-plan.md) defines the first group of users, the evidence to gather and when to reconsider. The questions below remain open unless marked decided.

## Launch

Outreach and advertising [wait until ModelSwarm is ready](docs/pmf-plan.md#launch-gates) (decided 30 December 2026).

The CLI and the desktop app launch together, with the app on Mac, Windows and Linux (decided 30 December 2026). There is no deadline. The work is in the [roadmap](roadmap.md#1-make-a-first-run-dependable).

- Does the desktop app support Intel Macs? The llama.cpp b13171 release that the app bundles has an Intel Mac build. The b13837 release does not.
- Do the Windows and Linux apps also need the CUDA builds of llama.cpp? They include the Vulkan builds, which are about 30 MB and work with most graphics cards. The CUDA builds are over 200 MB and only for NVIDIA.
- What is the simplest way to share a run without saving a file and opening it on the site?
- What is the simplest way to run a model without installing the CLI and llama.cpp separately?
- Which question should a first run ask? With the planet question, Qwen 0.5B is nearly tied between a right and a wrong start. In tests with llama.cpp b13171, it named Earth on an Intel and an Apple processor and Jupiter on Apple's graphics chip. "What is the largest planet in our solar system? Answer in one sentence." gave Jupiter both ways on the Mac. A new question needs a new sample ID, because saved reports compare the same prompt.

## Who Publishes First

The hardest question is not technical. Publishers already have their audience on Hugging Face, and its tools are the default everywhere.

The [current client](cli/README.md) can choose and run a public GGUF without any ModelSwarm publisher. [Portable releases](cli/RELEASES.md#share-a-portable-release) let a quantizer sign weights hosted on Hugging Face and share a hardware results badge. After launch, the [adoption plan](docs/pmf-plan.md) starts with independent quantizers.

- Will publishers put a badge and bundle on their own model cards? How often do reported failures influence the next quantization or default settings?
- Which publishers come first: the quantizers who publish most of the GGUF files people run, fine-tuners whose models hosts are likeliest to restrict, or labs? Which have had models removed or gated?
- Would projects that train models on decentralized networks, such as Bittensor subnets, publish here first? They already release open weights and have an audience used to peer-to-peer tools.
- Does a model author ever publish here, or is the network mostly mirror records by third parties? The design has to be useful in both cases.

## Scale

- How many posts does a Bitsocial community serve comfortably today? `pkc-js-benchmarks` measures seeded boards of 300 posts with about 16,000 comments and 2,000 posts with about 113,000 comments. Nothing larger is measured.
- How large does a busy publisher's profile get? A quantization group can publish thousands of releases.
- How large does a popular hub get, counting crossposts and replies, and what does that cost its operator?
- How many listings can the mirror hub hold before readers wait too long? That number decides how many models the bot lists.
- How many profiles can one indexer follow, and how fresh are its results?
- If a size limit shows up, is the answer sharding a profile, or a different record for releases than a comment?

## Manifest

The CLI implements [manifest v0](cli/MANIFEST.md): a separate portable JSON file, required name/version/license/files, one embedded v2 torrent per nonempty file, and explicit per-file HTTP sources. Nested files/shards work. The [release prototype](cli/RELEASES.md) authenticates its digest in native owner-signed PKC profile posts; manifests live separately at HTTPS/IPFS locations. This is a tested prototype convention, not a finalized BSIP. The following richer release semantics remain undecided.

- Is the manifest a field of the comment, or a separate document referenced by its content identifier? Which fields may a comment carry beyond those in BSIP-2?
- Which fields are required?
- How are very large repositories handled, with hundreds of shards?
- How are quantizations expressed: one release with many files, or one release per quantization linked by `base`?
- Is the model card the comment's text, a file in the torrent, or both?
- How does a publisher withdraw a release, and what does a client show for a withdrawn release whose files are still seeded?

## Torrents

The [download-engine prototype](prototypes/download-engine/EVALUATION.md) established libtorrent 2.1.1 as a viable candidate on macOS arm64. The [CLI](cli/EVALUATION.md) now implements releases containing several files using one embedded v2-only torrent per file, 1 MiB pieces by default (configurable), and complete piece layers for HTTP-only startup. Standalone manifests remain unsigned; profile releases now authenticate their exact digest. Cross-platform packaging, production-scale shard counts and WAN operation remain untested; this is a provisional engine choice.

[Standalone hybrid packing](cli/interop/README.md) follows the Model Packing Standard v1.1. The v0 manifest and its signatures stay unchanged.

- Should a future signed release carry a separate authenticated hybrid archive reference?
- Which piece size, given that the piece layer has to be fetched before the first piece can be checked?
- One torrent per release, or one per file? Per-file torrents let a reader fetch a single quantization without the rest; a v2 client can also select files inside one torrent.
- Which torrent library for the command line, and later a desktop client, and does it support v2, web seeds and hash requests well enough? The [CLI stack assessment](docs/reference/cli-stack-assessment.md) records the Python/libtorrent rationale, TypeScript tradeoffs and evidence needed for the production language and packaging choice.
- How does the HTTP path get a file's piece layer when no torrent peer is online? Candidates: a `.torrent` file among the sources, or the layer stored next to the manifest.
- Can a browser client download anything useful, and if so from whom?

## Mirror Records and the Mirror Hub

The design is in [how-it-could-work.md](how-it-could-work.md#models-that-are-only-on-hugging-face): a bot lists popular Hugging Face models in a mirror hub, and pieces roots arrive as mirror records when people seed.

- What counts as popular: downloads, likes, Hugging Face's trending list, or a fixed top N? How often does the bot refresh, and does it remove listings that fall out?
- Does reading Hugging Face metadata at that scale fit its API terms and rate limits?
- Who runs the mirror hub after launch? The project runs the first one; should modelswarm.org follow more than one by default?
- Is a mirror record a signed reply on the model's listing, so a seeder needs no profile, or a release in the seeder's own profile, so no hub moderator can remove it?
- How are confirmations published and counted, and how does a client stop one party from confirming its own record under many keys?
- If the upstream repository changes a file, how do records for the old and new revisions coexist?
- If the upstream is removed, which records does a client trust by default: those with the most confirmations, those from followed publishers, those listed by a followed hub?
- When the real author later publishes the same files, how are the listing, its discussion and its mirror records linked to the author's release? The matching `pieces_root` and `sha256` make this checkable.
- Should the client offer to publish a mirror record automatically when a user seeds, or only on request?

## Run Reports

Updated 30 December 2026. Share only after review and an explicit publish action. A native report matches the SHA-256, pieces root and quantization. A public key identifies an assertion. Keep project trials, outside benchmarks and signed user reports separate. [Local comparisons](docs/run-evaluation.md) use fixed prompts, output limits and runtime settings. Compare answers as well as speed. Memory budgets come from the user or optional local detection.

The design is in [how-it-could-work.md](how-it-could-work.md#discussion-and-run-reports).

- Which additional workloads predict real use? How much do runtime version, prompt caching, warm-up and power settings affect comparisons?
- When are two devices similar enough for one person's result to help another? Test exact hardware and memory groups separately.
- Keys are free. How does a reader tell honest reports from fake ones: the hub's challenge, the reporter's history, the number of reports that agree?
- A report reveals its author's hardware. Should the CLI offer a separate key for reports?
- Can a hub require the structured format, or reject reports without numbers?
- Reports for any GGUF share one open thread in the hub, and a reader downloads all of it to find one file's runs. That is about 1.7 KB per run, and the site stops at 5,000 replies, eight pages or 200 runs of one model. Before a thread gets that long, should the hub open a thread per month, or should an index name the runs of each file? A copy of the site names only one thread, so it would also need a list of earlier ones.

## Sponsor Links

The design is in [how-it-could-work.md](how-it-could-work.md#sponsor-links-and-tips).

- Which link types does the client recognise and label, and which does it show as plain URLs?
- An imitator can sign a release with its own links. How does a reader know a sponsor link belongs to the real author before `.bso` names exist? This is the [impersonation](#names-and-impersonation) question with money attached.
- Should a page show anything about funding beyond the links, such as tip totals? Totals are never used for ranking, but showing them is still a signal.

## Live Catalogue

Decided on 2026-12-07 and revised on 2026-12-11: the website is a static app that anyone can host, as 5chan and Seedit are, and modelswarm.org is one copy. It reads live data from the hubs directly, with pkc-js in the browser or through an RPC provider the reader picks, uses indexers only for full-text search, and falls back to a snapshot bundled at build time. See [Search and Discovery](how-it-could-work.md#search-and-discovery). Snapshots alone go stale and cannot carry discussion, run reports or posting. Fetching everything from indexers would make every copy depend on someone's server.

- Decided on 2026-12-22: a copy follows the ModelSwarm hub by default. A reader changes the list, up to eight hubs, on the Hubs page. The app shows saved posts first, then reads the followed hubs from peers, or from a read-only gateway if peers do not answer. This happens on opening unless the reader turns it off. A compatible RPC stays optional for the release thread. Which approach works best for longer hub lists?
- The ModelSwarm hub is announced only on the public IPFS router, while most Bitsocial communities use the Bitsocial routers. So other Bitsocial clients cannot open the hub yet. Since 2026-12-29 the site asks both, so the hub’s host can move to the Bitsocial routers without cutting off readers. A mirror running an older copy would show only its saved posts for this hub until it updates.
- The hub accepts replies from new readers but not votes. Which rate limit would let upvotes in without inviting abuse? A test hub on 2026-12-27 limited votes and replies separately. The limit counts each key, and a new key is free, so it slows one voter and does not stop someone with many keys. Upvotes should not decide the order of posts until voting costs something.
- Decided on 2026-12-28: a reader can replace the routers and the fallback gateways under You. Each copy ships defaults, and nobody has to use them.
- Without an indexer, search means filtering the followed hubs' listings on the reader's machine. How large can a hub get before that is too slow? When a copy does use indexers, an indexer sees what readers search for.
- How old may the bundled snapshot get before the page says it is showing old data?
- The intended ENS name is `modelswarm.eth`. How should independent operators share pinning and prove an upgrade or recovery? Only list the name as live after checking its contenthash and opening the site through it.

## Names and Impersonation

A `pkc://` link requires a full publisher Peer ID and explicit version, with optional immutable CID pinning. Portable bundles carry their own signed record. Readers still need a trusted source for the expected publisher ID. It checks that the requested key signed the release in its own profile; this prevents another key from claiming that namespace but does not prove ownership of a human-readable name. Version scans can detect observed conflicts, not feed completeness/freshness.

- Existing tools ask for `organization/model`. What does that resolve to: a publisher's `.bso` name, a name in a list the reader chose, or a mapping kept by each hub?
- Anyone can publish a release called `llama-4`. How does a reader tell the real publisher from an imitator before `.bso` names are common?
- How does a publisher prove that a Hugging Face organization and a Bitsocial key belong to the same party? Candidates: the key posted in the organization's Hugging Face profile or model card, on its website, or in its GitHub organization.
- What happens to a publisher's releases when the key is lost or stolen?

## Safety

The [CLI policy](cli/README.md#select-files-and-formats) implements conservative header/content classification, flags code/pickle/unknown files, checks risky suffixes independently of declarations, and rejects a mismatched format before cache publication. This is not complete format parsing or malware scanning; scanner services and the remaining policy questions below are still open.

- Which formats are data-only by default, and who maintains that list as formats appear?
- How does the client detect a file whose content does not match its declared format?
- What is the record format for scan results, and how does a reader choose scanners?
- Should hubs be able to require a scan from a scanner they name before accepting a release?
- How are flagged files shown without training readers to click through every warning?
- Repositories that require `trust_remote_code`: flagged, or refused by the local endpoint unless the user allows them per publisher?

## The Hugging Face Endpoint

The [SDK endpoint prototype](cli/ENDPOINT.md) answers model info/tree and HEAD/GET/range requests. Explicitly registered local names own their entire namespace; missing local files/revisions never fall back upstream. Fallback is public-only and never forwards client credentials. Complete bytes are verified before serving. These provisional choices leave the broader product questions below open.

- Which requests do `huggingface_hub`, `transformers`, llama.cpp and Ollama actually make, and how stable are they between versions?
- The CLI creates a local Ollama model from a verified GGUF. Does that fit how people manage their library, or would they benefit from a registry route?
- When a name exists both on ModelSwarm and on Hugging Face with different files, which one does the endpoint serve, and how is the user told?
- Gated and private models need a Hugging Face token. Does the endpoint pass requests through for those, or refuse them?

## RPC Hosting

Forge RPC as the optional default is settled: users must be able to switch compatible providers or self-host. It does not settle default hubs or indexers, and RPC revenue remains speculative.

- How do users select a provider or a self-hosted node, and what happens when their chosen provider is unavailable?
- How do publishers migrate hosted profiles between providers while retaining their keys and releases?
- Would publishers pay for metadata hosting, and what customer evidence would justify paid tiers? Model weight seeding is a separate service, not supplied by the RPC connection.
- Should a signed release be able to list endpoints that sell inference for it, such as x402 services on [Agentic Market](https://agentic.market/)? Agents could find the weights and a paid way to run them through one publisher signature, and publishers could earn from inference rather than metadata hosting. The client could not verify that an endpoint actually runs those weights.

## Seeding

- Who seeds a model nobody has downloaded this month?
- Does seeding by default with a ratio cap keep rarely used models alive, or do they need sponsors?
- Could hubs or publishers fund seedboxes through tips on Bitsocial Chain, and should the client show who is seeding what?
- Could an outside incentive network, such as a Bittensor subnet or Filecoin, pay for seeding rarely used models? How would it prove independent storage and public availability, instead of bytes fetched on demand when challenged? Someone other than the project would have to run it.
- How much disk and upload does default seeding cost a typical user, and what should the default cap be?

## Agents as Participants

ModelSwarm is designed for people who publish and download models. AI agents could use the same command line and take on work the network is short of. This is an idea, not a plan: agents and a treasury are [deferred](roadmap.md#deferred), and no milestone depends on them.

- Which jobs can an agent do that anyone can check? Candidates: seeding, confirming mirror records and publishing scan results. A post in a hub cannot be checked the same way.
- Could a treasury pay agents for those jobs? It would have to be a contract with fixed payout rules and no key that can withdraw the funds, on Ethereum or Bitsocial Chain, and the project could not hold it. Where its money would come from is not known.
- One operator can run thousands of agents. What stops them collecting rewards many times for the same bytes, or for bytes fetched only when challenged? This is the proof problem of paid [seeding](#seeding), with more reason to cheat.
- Do hubs want agents posting? Each hub sets its own rules and can refuse them. Should agent accounts be labelled, and can a label be enforced when an agent is only a key?
- Model cards and hub discussion are untrusted text to an agent that reads them. How does the tooling keep a post from instructing an agent that seeds or holds funds?
- An agent that runs on open weights pulled from the swarm does not depend on one model provider. It still rents compute from someone. Does that change who can shut it down?
- The README says ModelSwarm is not a blockchain. Can a treasury stay optional, so that releases, discussion and downloads work the same without it?
- Is this part of ModelSwarm, or a separate Bitsocial client for agents that uses ModelSwarm for its models and its paid work?

## Licenses and Takedowns

- Many model licenses restrict redistribution, and some models are gated. Does the client warn before seeding a model whose license forbids it?
- What does a hub operator do with a takedown request, and what does the project say to one, given that it hosts nothing?
- Leaked weights will be published by someone. Is that left entirely to each hub's rules?
- modelswarm.org follows the project's mirror hub at launch. Does a hub followed by default change the project's legal position, and what does the project answer when a takedown request names it?
- Should the mirror hub list models whose license forbids redistribution, given that a listing invites people to seed?

## Datasets

- Same manifest, or different fields?
- Datasets are often many small files or very large ones. Does that change the torrent layout?
- Datasets raise privacy and copyright problems models mostly do not. Is that left to hubs as well?
