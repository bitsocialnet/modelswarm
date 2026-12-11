# Product

<!-- impeccable:product-schema 1 -->

Recorded 2026-12-07 from Tom's brief that refocused ModelSwarm on users, and from the README, how-it-could-work.md and roadmap.md written that day.

## Platform

web

## Users

People who run open-weight AI models on their own hardware: local-AI hobbyists and developers who use llama.cpp, LM Studio, Ollama or the Hugging Face libraries. They arrive looking for a model to run, want to know whether it runs on their machine, and want the download to be fast, resumable and correct.

A second group is publishers: fine-tuners, quantizers and labs who release models and want to do so without a Hugging Face account or anyone's permission, and to get paid.

## Product Purpose

Find, discuss and download open-weight AI models, peer to peer. Publish without a Hugging Face account and without anyone's permission. No company owns ModelSwarm or can shut it down. Success is a visitor finding a model, seeing from real run reports whether it fits their hardware, and downloading it from the swarm into the tool they already use.

## Positioning

Pirate Face and similar sites move model files over torrents but run the list and the discussion themselves. In ModelSwarm, releases are signed posts in each publisher's own profile, hubs are communities anyone can start, and every piece is checked against the publisher's signature as it arrives. It shares swarms with Pirate Face through the same infohashes.

## Operating Context

- Downloads happen in a BitTorrent client or the `modelswarm` CLI; the browser finds, reads and discusses.
- Models are large (hundreds of MB to hundreds of GB), in GGUF and safetensors, often in many quantizations of one base model.
- The question people ask most is whether a model runs on their hardware, and how fast.

## Capabilities and Constraints

- Today: a catalogue of 104 imported public torrents plus one signed Qwen release, torrent and HTTPS downloads, a CLI that verifies pieces, a local Hugging Face endpoint, CLI replies in hubs, and signed browser replies and hardware run reports on a hub’s crosspost of the signed Qwen release.
- Planned, in order: one-line install; `pull owner/repo` for any Hugging Face model with a hand-off to Ollama, LM Studio and llama.cpp; a mirror hub where a bot lists popular Hugging Face models, and a live catalogue; run reports and browser discussion across the catalogue, with hardware matching; publishing without a node, with sponsor links.
- Discussion is a core feature: model cards, benchmarks, fine-tune requests, license debates and "does this run on my machine". Run reports (hardware, runtime, quantization, tokens per second, memory, verdict; signed and tied to pieces roots) are the headline social feature, shown hardware-matched on model pages.
- Tip totals are never used for ranking.
- The site is a static app that anyone can host, and modelswarm.org is one copy. It will read hubs directly with pkc-js or an RPC provider the reader picks, use indexers only for search, and fall back to a bundled snapshot (decided 2026-12-11; see open-questions.md, Live Catalogue). The catalogue starts from bundled data. Qwen discussion can connect to a node on request.

## Brand Commitments

- The name is ModelSwarm, with a capital S; identifiers stay lowercase. The name means models shared by a swarm of peers, as in a BitTorrent swarm, and the site hero says so.
- Say "open-weight" models, never "open AI" models.
- Keep the acid theme (lime #c8ff2e on graphite #0d0e0a, Oxanium headings and wordmark, Red Hat Mono text) and the four-piece hexagon logo. The accent marks a verified piece.
- Do not mention HuggingSocial or Rinse12 in the README or the site.

## Evidence on Hand

- The signed Qwen2.5-0.5B-Instruct demo release, its publisher key, files and seeder (`src/data/demo-release.json`, `public/demo/`).
- The 104-model Pirate Face preview with seeder counts at its snapshot date (`src/data/pirateface-preview.json`).
- No run reports, users, publishers, download counts or testimonials exist yet. Mock-ups may show illustrative ones, labelled as such; shipped pages must not present them as real.

## Product Principles

- Users first: lead with what people can do, put engineering detail one click away.
- Say plainly what works today and what is planned.
- Nobody runs the list: the design must never imply that modelswarm.org is the only way in.
- Money never ranks a model.
