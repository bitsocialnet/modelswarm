# Running a ModelSwarm mirror

The web client is a static React app. Vite emits relative assets and React Router keeps the route after `#`. Any HTTPS static host or localhost can serve the same extracted directory. A service on modelswarm.org is unnecessary for search, the saved catalogue, the included reports or running a matching local GGUF. Initial page loads still need the site files. An HTTP source or peers must supply new weights. Live discussion requires a reachable Bitsocial community.

## Copy the released client

Download [modelswarm.zip](https://modelswarm.org/modelswarm.zip) and its [SHA-256 file](https://modelswarm.org/modelswarm.zip.sha256). Verify against a trusted release or compare a second copy. A checksum from the same compromised origin cannot authenticate a release. Use an empty directory for extraction.

```sh
shasum -a 256 -c modelswarm.zip.sha256
unzip modelswarm.zip -d site
python3 -m http.server 8088 --bind 127.0.0.1 --directory site
```

Open [the local copy](http://127.0.0.1:8088/#/models). Reload a model page and try [the saved reports](http://127.0.0.1:8088/#/release#run-reports). No rewrite rule, wallet, API token, RPC subscription or model download is required to browse. Serve WebAssembly as `application/wasm`, modules as JavaScript, the site root as `index.html` and enforce an HTTPS origin in production. Use the security headers in [vercel.json](../../vercel.json) where supported. The built HTML carries its own policy for static hosts. Cache the content-hashed assets, revalidate HTML and avoid deleting old assets while clients still load them.

The portable archive omits Vercel's analytics script. It contains the static files, signed Qwen metadata, torrent and public report snapshot. It excludes model weights, node software and signing keys. The archive link in the interface points at the current upstream build. Serve your own copy of the ZIP alongside it if you want to distribute a specific revision.

## Build with your own sources

Use Node 22.23.5+ (22.x), 24.22.3+ (24.x) or 26.15.1+, and Corepack. From a trusted clean checkout run `corepack yarn install --immutable` and `corepack yarn build`. Use `build/modelswarm.zip` for a portable distribution. Set `VITE_DISCUSSION_OFFLINE=1` to disable the public thread connection in a snapshot-only build. Review all local files that can enter the build, including `public/`, imported indexes and community exports. See [catalogue instructions](../../catalogue/README.md), [source checks](model-sources.md) and [discussion setup](discussion.md). Keep private fixtures and exports outside the publication checkout.

## Pin on IPFS

Use [Kubo](https://docs.ipfs.tech/install/command-line/) from the directory above. Keep the administration API private. Add the extracted directory and record its root CID.

```sh
ipfs add -r -Q --cid-version=1 --raw-leaves=true site
```

Open the root through a second node and check that its index, modules, fonts, WASM file and torrent load. Pin the exact same CID on independently operated nodes. An [IPFS pin](https://docs.ipfs.tech/concepts/persistence/) protects a local copy from garbage collection. It cannot guarantee that any particular gateway or machine stays online.

Use an isolated [subdomain gateway](https://docs.ipfs.tech/how-to/gateway-best-practices/) or a dedicated domain for posting. Shared paths such as `/ipfs/<cid>/` and `/ipns/<name>/` can share origin storage with unrelated applications. The client restricts signing and local drafts on these paths. Changing a host or CID subdomain also changes browser storage. Never paste a private key into a mirror you do not trust.

## Upgrade and rollback

A CID identifies one immutable build. The project reserves [IPNS](https://docs.ipfs.tech/concepts/ipns/) name `k51qzi5uqu5diaghj51ms8885al5zwcrut0v4tx8zoayfss8s8lcu2klhaqkui` for a moving release pointer. Check what it resolves to before relying on it. Independent hosts should use their own signing keys. Retain the last working CID and its pins. Publish a replacement record only after an independent check. A rollback points the same name back at the retained build. Keep IPNS records renewed and protect and back up the publishing key separately from hub and personal keys.

The intended ENS name is `modelswarm.eth`. Its owner must set the [contenthash](https://docs.ens.domains/dweb/intro/) to a verified IPFS CID or a maintained IPNS name. An immutable CID needs another owner update at each release. An IPNS name delegates future updates to its signing key. Verify the resolver record, the resolved CID and an actual page load before listing the ENS address as active.
