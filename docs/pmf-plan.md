# Finding repeat users for ModelSwarm

Started 12 December 2026. Updated 30 December 2026. Use the first thirty days after launch to test the following goals, then review them. The launch waits for the [launch gates](#launch-gates), not for a date. These are targets. The catalogue size, project tests and pull request activity are not evidence of adoption.

## The decision we want to improve

A person with a laptop wants to know which file will run well before spending bandwidth on several gigabytes. A quantizer wants to publish a new build once, receive reproducible feedback and take their audience with them. Start with people who run GGUF files in llama.cpp or LM Studio and the people who produce those files. A small enough download, a specific hardware result and a useful answer to a question can make the same page valuable to both.

Our bet is that a reader chooses a file because of someone else's result, then contributes a result or comes back for another model. A publisher returns because that feedback changes a release decision. Bitsocial makes the signatures and conversation portable across hosts. It cannot supply the people, data quality or trust by itself.

## What the alternatives do well

- [BitTorrent and B.AI announced Bit Face](https://x.com/BitTorrent/status/2133915138793324996) on 18 December 2026. Its [seeding guide](https://bitface.co/) helps someone who already has the weights check and share them in a torrent client. [Nine revisions](reference/model-sources.md#bit-face) also appeared in our Pirate Face preview, each in a different swarm. A useful test for ModelSwarm is whether someone who got the file elsewhere can find a matching run report without downloading it again.
- [NostrFace](https://github.com/nostrface/nostrface) supports signed listings, relay-based comments, cache seeding and a [local inference launcher](https://github.com/nostrface/nostrface/blob/1c7fd7d1ab94154daf815bfb6b1e02b35a46cd05/apps/cli/src/run.ts). On 14 December 2026 at 08:05 UTC, all 1,540 listing signatures in its [catalogue](https://nostrface.co/api/catalog.json) verified. The [indexer key](https://github.com/nostrface/nostrface/blob/1c7fd7d1ab94154daf815bfb6b1e02b35a46cd05/apps/web/public/.well-known/nostr.json) signed 1,538. All twenty curated OpenFace torrents matched both infohashes and the upstream revision. All 53 selected GGUFs matched by path, size, SHA-256 and pieces root. Those matches let us reuse swarms. They tell us little about how many original authors participate or how many users return.
- Test whether a report changes a download decision. Ask a reader to compare two quantizations on their hardware, then ask the publisher whether the result helps them answer other users. Signed distribution and a local runner alone are already available elsewhere.

- [OpenFace](https://github.com/openface-ai/openface) is ahead in archival distribution. Its CLI, Hugging Face endpoint, cache seeding, storage budgets, hybrid torrents, web seeds and replication policy solve real problems. Its [Show HN thread](https://news.ycombinator.com/item?id=50850418) attracted over 950 points. That measures attention. We have no comparable retention data for either product.
- The 12 December [statistics](https://openface.co/api/v1/stats) and [model listings](https://openface.co/api/v1/repos?type=model&limit=500&slim=1) showed 495 models and 77 datasets, with zero seeders recorded for 335 models. These are changing counters. HTTP may still work and swarm counts can miss peers. Check [mirror health](https://openface.co/api/v1/mirrors) before drawing availability conclusions.
- [Pirate Face](https://pirateface.co/) puts search and downloads first. Preserve its exact magnets where possible. Hugging Face is a useful upstream source and an existing audience for publishers. Let them keep that audience and link out to a complementary page.
- Six repository revisions in the original Pirate Face preview overlapped with the OpenFace sample. All six used different torrent identities. One concrete match was the SmolLM2-135M safetensors pieces root. The Qwen GGUF also occurs in more than one swarm. Compare file hashes, preserve upstream credit, and keep the swarms distinct. See [source checks](reference/model-sources.md).
- A speed table alone is easy to reproduce. Compare [existing local inference results](https://huggingface.co/datasets/llmspeed/llm-speed-benchmarks/blob/main/README.md). A more useful result names the exact bytes, settings, memory, failure or success, and someone who can answer follow-up questions.

## Compare the same task

The [local evaluation](run-evaluation.md) records two small three-client pilots, paired model runs and controlled failure tests. Project measurements count toward none of the adoption targets. Use them to choose realistic tasks and a reliable baseline.

For a first-use study, rotate the order of the clients. Start with clean profiles on the same machine and network. Keep the repository revision, runtime, public task, output limit and success criterion fixed. Include a task where participants choose a file and a separate transfer test with one exact file. Record failed attempts and timeouts.

| Question | Record with consent |
| --- | --- |
| How long to a useful answer? | Time from starting each installed client to the first complete correct answer. Time installation separately. Record the denominator, including anyone who stopped. |
| Was the first choice suitable? | First file and context that loaded and met the task criterion, divided by everyone who attempted the choice. Record whether a report changed the decision. |
| How much did the download waste? | Payload bytes fetched for rejected files and repeated byte ranges. Track separately any partial data that could still resume. Count uploads separately. |
| Can the reader recover? | After the same interruption, with origin unavailable, then offline with a verified file. Record bytes fetched, peer availability, time to a verified answer and whether manual intervention was needed. |
| Did they return? | A second action on another day using the rules below. |
| Did the publisher link back? | With permission, confirm a voluntary working link on a publisher-controlled page. Check the release ID, bundle, file and discussion destination from a fresh profile. |

## First month after launch

The days count from the announcement. Until then, contact nobody to promote ModelSwarm.

| When | Work | Evidence to collect |
| --- | --- | --- |
| Days 1–3 | Observe five local-model users starting at the homepage with no instructions. Ask them to pick a file, run it and find the matching thread. | Record where they get stuck, time to first output and whether they can explain why the report applies. Fix the most common blocker first. |
| Days 4–10 | Identify independent quantizers from active GGUF releases. Offer help signing one real release and adding its badge to an existing model card. A public discussion can follow. Ask permission to observe the first submission. | Look for publishers who link a page from their own model card, release notes or community. Record refusals and reasons. |
| Days 11–20 | Cover twenty useful models with variants chosen from actual requests. Ask for missing hardware, slow runs and failures. Check one report on a second mirror and repeat a run with the same settings. | Record how often reports change file choice. Separate Apple unified memory, discrete GPU, CPU and browser runs. Avoid averaging incompatible benchmarks. |
| Days 21–30 | Revisit the first two groups. Ask what model they chose next and what changed as a result of feedback. Remove the main site from one test and retry the core flow. | Count completed second actions and publishers who voluntarily return. Decide where to invest next. |

After launch, start with opt-in conversations in existing local AI and quantization communities. Ask about the last file they chose, a download they gave up on, and what they had to check elsewhere. Observe behavior before explaining the product. A useful publisher invitation is “Can I help you publish one signed GGUF release and collect reports on the exact files you already distribute?” Respect community rules and individual consent. No automated outreach or manufactured votes.

## Scorecard

| Target, 30 days after launch | Counting rule |
| --- | --- |
| 5 independent publishers | Five unaffiliated publishers control their keys and each signs at least one real release. Curated imports and project keys do not count. |
| 20 useful models | A person can select an appropriate variant and obtain the exact file. Confirm demand and successful delivery. Listing twenty repositories only supplies candidates. |
| 100 genuine reports | Count unique, file-bound observations with a runtime, hardware and verdict, including failures. Exclude staff tests, copied records and duplicates across mirrors. |
| 50 people who ran a model | Count distinct consenting participants who confirm a successful local answer. Separate installations, keys, devices and people. |

Measure return use separately. Among people who have had at least seven days to return, record how many return on another day to try another file, publish a result, follow a publisher when supported, or release again. Record the denominator and the elapsed time. Keep the research log private and minimal, with a consented participant code, first outcome, next action and date. Track the public report CID only with permission. Avoid fingerprinting, collecting prompts, silently joining keys across sites or treating a page view as a run.

**Continue** if the groups are returning for a second action and feedback is changing release or file choices. A working threshold for another month is ten independent returners among fifty successful users and two publishers who return to release or respond. Show the raw counts alongside the four targets. These are planning thresholds, not proof of product-market fit.

**Narrow the product** if downloads work but discussion stays empty. Test whether a single cross-host hardware report link is worth sharing, and whether supporting existing distribution clients is enough. If most runs fail, fix the transfer or runtime before drawing a retention conclusion. If too few people try it, the experiment is inconclusive.

**Stop or fold the work into another client** if two properly recruited cohorts complete first runs yet almost nobody returns, publishers decline links after seeing real results, and interviews show the same need is already met. A competing archive gaining adoption alone is no reason to stop.

## Launch gates

Decided 30 December 2026. **No outreach and no advertising until ModelSwarm is ready.** That covers Show HN, Twitter, posts in other communities and messages to publishers. Someone who tries it while it is awkward is unlikely to come back. Ready means a very good experience for the person using it. The definition and its checks will be listed here once they are agreed.

The command-line tool and the desktop app launch together, with the app on Mac, Windows and Linux. There is no deadline.

Launching with no users is fine if the announcement says so plainly. Reports from outside the project, releases signed by independent publishers and repeat use are goals for after launch. The [scorecard](#scorecard) counts them, and none of them is a condition for announcing.

These hold for any announcement:

- A stranger can reach a real result without an account, a tutorial or copying RPC settings.
- The announcement names the platforms that work, the known limits and how many people use it.
- A fallback mirror works, and a failed download has been shown to recover.
- It follows the [Show HN guidelines](https://news.ycombinator.com/showhn.html).

Wait for clean-machine-tested installers and repeat use before a Product Hunt launch. The [roadmap](../roadmap.md) tracks engineering priorities.
