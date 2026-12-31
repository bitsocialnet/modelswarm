# Product

<!-- impeccable:product-schema 1 -->

Reviewed 12 December 2026. See the [product plan](docs/pmf-plan.md) for the audience, evidence and adoption targets.

## Platform

web and desktop alpha for Mac, Windows and Linux

## Users

People who run open-weight AI models on their own hardware: local-AI hobbyists and developers who use llama.cpp, LM Studio, Ollama or the Hugging Face libraries. They arrive looking for a model to run, want to know whether it runs on their machine, and want the download to be fast, resumable and correct.

A second group is publishers: fine-tuners, quantizers and labs who release models and want to do so without a Hugging Face account or anyone's permission, and to get paid.

## Product Purpose

Help people choose a specific model file using real observations from similar machines. Make it easy to run locally and send a useful result to the publisher. Success means a person returns for another file or report and publishers link their own signed releases.

## Positioning

Use existing sources, including OpenFace, Pirate Face, NostrFace and Hugging Face. A file can occur in several distinct torrents. Check identities before associating a result. A publisher signs a release under their own key and communities can carry the same conversation across independently hosted clients.

## Operating Context

People have limited disk, RAM, bandwidth and time. Start with a small working GGUF, an honest size, source options and a known run. Failed runs are useful. Large transfers need pause, recovery and clear upload consent. A portable site opens without the main origin. A new file still needs a source.

## Capabilities and Constraints

- A static React and Vite app uses strict TypeScript and hash routes. It bundles 214 pinned GGUFs, the Qwen discussion and [file-specific measurements](docs/run-evaluation.md). Readers can open a public Hub URL or a signed release locally. The home feed and the open discussion load signed posts through browser peers when a page opens, with a switch to turn that off, a read-only gateway fallback and optional compatible RPC settings. Local keys and drafts belong to the current origin.
- The browser runs the signed Qwen GGUF through WebAssembly. The local desktop build bundles llama.cpp. The CLI supports installed runtimes. Both offer resumable HTTPS and opt-in peer recovery for matching public files. The Mac alpha can share verified files from local caches on request. General archive magnets require an external client.
- Publishers can sign an existing file locally, share the bundle and link to hardware reports from their model card. A live thread also requires a verified community crosspost.
- Separate signed releases from imports, self-reported numbers from verified file identity, and a local build from a distributable app. Never infer demand from the number of files or project tests. See the [roadmap](roadmap.md).
- Money never affects ranking. Forge RPC is an optional default for hosted workflows. Preserve compatible provider choice and self-hosting.

## Brand Commitments

- The name is ModelSwarm, with a capital S; identifiers stay lowercase. The name means models shared by a swarm of peers, as in a BitTorrent swarm, and How it works says so.
- Say "open-weight" models, never "open AI" models.
- Keep the acid theme (lime #c8ff2e on graphite #0d0e0a, Oxanium headings and wordmark, Geist body text, Red Hat Mono for data) and the four-piece hexagon logo. The accent marks a verified piece. [DESIGN.md](DESIGN.md) has the components and layout rules.
- Do not mention HuggingSocial or Rinse12 in the README or the site.

## Evidence on Hand

- The signed Qwen2.5-0.5B-Instruct demo release, its publisher key, files and seeder (`src/data/demo-release.json`, `public/demo/`).
- The 104-model Pirate Face preview with seeder counts at its snapshot date (`src/data/pirateface-preview.json`).
- [Curated single-file choices](src/data/openface.json) and [project measurements for Qwen](src/data/qwen-thread.json). No external user counts or testimonials are established by these fixtures.

## Product Principles

- Users first: lead with what people can do, put engineering detail one click away.
- Say plainly what works today and what is planned.
- Nobody runs the list: the design must never imply that modelswarm.org is the only way in.
- Money never ranks a model.
