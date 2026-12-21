# Signed publisher releases

Publishers sign locally with their own Bitsocial key. [Share a portable release](#share-a-portable-release) as one file with no account or node, or [publish to a profile](#create-and-publish) through a compatible PKC provider. Both use the same signed release content and manifest v0. See [profile evaluation](RELEASES-EVALUATION.md) and the [restart and renewal evaluation](PERSISTENCE-EVALUATION.md) for evidence and limits.

## Install the optional bridge

Install the [Python CLI](README.md), Node and Corepack first. Set up the optional signing dependencies once per installation. For a local virtual environment, replace `modelswarm` with `cli/.venv/bin/modelswarm` throughout.

```sh
modelswarm setup-bridge
```

The bridge pins `@pkcprotocol/pkc-js` 0.0.194 and uses Node 22.23.5+ (22.x) or 24.22.3+ (24.x), Corepack Yarn 4.17.1 and the native `better-sqlite3` dependency. The setup command runs `corepack yarn install --immutable` in the installed bridge directory, which must be writable. Use the same Node major version to install and run the bridge. Set `MODELSWARM_NODE` to an absolute Node executable path to select another version. Ordinary local manifest commands and public Hub pulls need no bridge.

## Share a portable release

Create a publisher key once. Keep the private file outside any directory you share and back it up. Publish the **publisher ID** printed by `keygen` on your own website or model card so readers can check it independently.

```sh
modelswarm keygen -o ~/.config/modelswarm/publisher.key.json
```

In this build, select **Sign a release** in the footer and open your public Hugging Face model. Choose the GGUF and enter the license ID to generate a command with the exact commit, path and SHA-256. Check the local file option if you already have the same relative path in your current directory. Only the CLI reads your key.

To write the command yourself, choose an exact repository commit and GGUF. Verify the license label yourself. The CLI checks the file against its published size and SHA-256 before signing. A file URL with a full commit also works as the value of `--hub`, in place of the separate repository, revision and filename.

```sh
modelswarm sign --hub OWNER/MODEL --revision FULL_40_HEX_COMMIT \
  --file model-Q4_K_M.gguf --license apache-2.0 \
  --key ~/.config/modelswarm/publisher.key.json -o model.modelswarm
```

Use `--local-file ./model-Q4_K_M.gguf` to check the weights you already have. This contacts the Hub for metadata only. Otherwise the CLI downloads the requested files into the verified cache and can resume interrupted transfers. You can repeat `--file` to include several variants, or specify `--sha256` for an extra pin on a single variant. The release version defaults to the full commit. Use `--version` to name distinct releases from the same commit.

To sign **entirely offline**, start with a canonical manifest from [modelswarm make](README.md#make-verify-and-pull). Its sources must be public HTTPS or absent for peer-only transfer.

```sh
modelswarm sign ./release.json --key ~/.config/modelswarm/publisher.key.json -o model.modelswarm
```

Review and share **only** the resulting `.modelswarm` file. It contains the signed announcement, the manifest and any optional `--card` text. It contains no model weights. Signing does not publish a profile, upload a file or seed anything. For a supported Hub GGUF, `files[].model_link` points to the exact public revision, filename and digest. Share the `.modelswarm` file alongside the **See hardware results** badge in `files[].badge_markdown`. Readers open the bundle to check its signature locally. The badge from `share` also fills in the community and post. Readers still choose whether to connect. The badge targets modelswarm.org and requires a site build with portable releases and the badge asset.

As a reader, obtain the expected publisher ID through a trusted channel. Inspect the bundle without any network connection, then fetch the selected files if you choose.

```sh
modelswarm inspect ./model.modelswarm --publisher PUBLISHER_ID
modelswarm pull ./model.modelswarm --publisher PUBLISHER_ID --no-discovery
```

`--no-discovery` uses the manifest’s HTTPS sources or a peer you specify. Omitting that flag enables BitTorrent discovery and can expose your IP address to peers. Both commands accept `--manifest-sha256` as an additional pin. The reader can write a copy of the verified manifest with `inspect --manifest-out ./release.json`. Keep using the bundle to authenticate future pulls.

To chat with a downloaded GGUF, install a [supported runtime](README.md#runtime-options) and choose its exact path from `inspect`. Offline mode rechecks the signed bundle and cached file before launching.

```sh
modelswarm run ./model.modelswarm --publisher PUBLISHER_ID --file model-Q4_K_M.gguf --offline
```

The `modelswarm/bundle/v0` JSON envelope carries a native PKC release publication with fixed depth zero, its local CID, the publisher ID and the base64-encoded canonical manifest. The signature binds the manifest SHA-256 and its location, which defaults to the UnixFS CID of those exact bytes. Local CIDs identify content and do not imply that anyone pinned it on IPFS. Preserve the bundle byte for byte. It can hold up to 16 MiB of manifest data in a 24 MiB file.

## Post to a community without hosting a profile

To open a discussion, choose an existing Bitsocial community that accepts ordinary PKC crossposts. You need access to a compatible RPC provider, which can be self-hosted. Keep its private URL in `MODELSWARM_RPC` or pass `--rpc`. There is no default provider. Neither a personal node nor a profile is required.

The community receives the signed announcement and any model card. Other readers need to fetch the manifest separately. Pick one location **before signing**.

- For HTTPS, add `--manifest-url https://YOUR-MIRROR/release.json` to `sign`. Use a direct public URL with no credentials, query parameters or fragment. Export the bytes with `inspect` and host the file unchanged at that URL.
- For IPFS, keep the default and pin the exported bytes with the default Kubo `add` layout. Confirm the CID matches the `manifest_url` printed by `inspect`. The pinned RPC supports IPFS manifests up to 1 MiB. Use HTTPS for larger files.

```sh
modelswarm inspect model.modelswarm --publisher PUBLISHER_ID --manifest-out release.json

# Only after hosting or pinning release.json, with MODELSWARM_RPC set
modelswarm share model.modelswarm --community COMMUNITY_ID \
  --key ~/.config/modelswarm/publisher.key.json
```

`share` is a public write. It requires the original publisher key, checks the hosted bytes against the signed SHA-256 and submits a locally signed crosspost. It verifies the resulting post before reporting `post_cid` and `release_cid`. It does not upload the manifest, host a profile or seed weights. The hub and other readers can retain copies. If publication times out, check the community for the release CID before trying again to avoid a duplicate. Interactive challenges are unsupported. A hub owner can use [the community exporter](../catalogue/community.py) to sync verified releases and replies.

## Create and publish

For a discoverable profile, use an operator-controlled PKC node capable of creating and hosting delegated publisher profiles. Set `MODELSWARM_RPC` or pass `--rpc`. Remote connections require `wss://`, while loopback accepts `ws://`. RPC URL paths can contain private capabilities. No hosted Forge endpoint is assumed. Skip the key generation step if you already have a publisher key.

```sh
export MODELSWARM_RPC='wss://YOUR-PKC-NODE/PRIVATE-RPC-CAPABILITY'
cli/.venv/bin/modelswarm keygen -o ~/.config/modelswarm/publisher.key.json
cli/.venv/bin/modelswarm profile-init --key ~/.config/modelswarm/publisher.key.json

cli/.venv/bin/modelswarm make ./model -o ./release.json \
  --name example/model --version v1 --license apache-2.0 \
  --http-base https://YOUR-MIRROR/model/

# First host these exact manifest bytes at the URL below, or pin them in IPFS.
cli/.venv/bin/modelswarm publish ./release.json --key ~/.config/modelswarm/publisher.key.json \
  --manifest-url https://YOUR-MIRROR/release.json --card ./MODEL_CARD.md
```

Back up your key privately. ModelSwarm refuses to overwrite it and uses mode 0600 on POSIX systems. On Windows choose a private user folder and check its permissions. `keygen` resolves the explicitly selected output directory, including `~` and path aliases such as `/tmp`. An existing file or symlink at the output filename is still refused. The publisher identity is its `12D3KooW…` Peer ID. The owner key stays in the CLI process and passes to the bridge over stdin. RPC receives signed records and public identity. `profile-init` creates a distinct node-held minter, signs its initial delegation locally and starts hosting. It leaves that profile running when the command exits. It is an initial setup command, not profile migration or delegation renewal.

## Keep a profile hosted

```sh
# If a profile is not hosted after a restart: ask the node to host it. No key is needed.
cli/.venv/bin/modelswarm profile-start PUBLISHER

# Sign a newer delegation to the same node-held minter.
cli/.venv/bin/modelswarm profile-renew --key ~/.config/modelswarm/publisher.key.json --minter MINTER
```

A node that restarts on the same data directory hosts its profiles again with no client involved: same publisher, minter, delegation sequence and release CIDs. This holds for a node killed without cleanup (SIGKILL, power loss) and restarted at once, because the pinned SDK's start lock is released when its process dies. In the loopback tests the profile was hosted again within about a second of the restart, and a release published right after it was found by version within two seconds. Timing on a public network is untested. If a profile is not hosted after a restart, `profile-start` asks the node to host it; it is safe to repeat on a running profile and refuses publishers the node does not host.

`profile-renew` asks the node which sequence beats every delegation it knows (the SDK answers the highest known plus five), signs that record locally with the owner key, and has the node verify and publish it. `MINTER` is the minter Peer ID that `profile-init` printed: the CLI signs only for that minter and refuses a sequence more than 1,000 above the node's current one, because the node supplies both values and a signed delegation cannot be withdrawn. Keep the minter ID with the key backup. The node refuses records that roll the sequence back or repeat it, point at another minter, or carry another key's signature. The minter, publisher identity and existing release CIDs do not change. The SDK signs delegations with a fixed lifetime of about 100 years, so renewal re-asserts the current delegation; it is not needed to prevent expiry. Moving a profile to a new node or minter, and revoking a leaked minter, are not implemented.

`publish` fetches the manifest from the supplied HTTPS or `ipfs://CID` location and checks its exact SHA-256 against the local file before posting. IPFS manifests are limited to **1 MiB** by the pinned PKC RPC API; use HTTPS for larger manifests, up to the manifest format's 16 MiB limit. IPFS verification supports the default UnixFS layout from Kubo `add`; alternative chunking/raw-object layouts are unsupported. It does not upload/pin the manifest or seed model weights. The optional UTF-8 model card is limited to 24 KiB, and the complete signed publication must fit PKC's 40,000-byte limit. JSON escaping adds overhead, so some cards below 24 KiB need shortening; the CLI checks the encoded publication before sending it. Successful output includes `publisher`, `release_cid` and a pinned `release_uri`. The CLI reads the post back and verifies it locally before reporting success. An identical observed release is reused; an observed different announcement for the same version is refused. Concurrent publishers or incomplete feeds can still create conflicting records.

## Read a publisher release

```sh
# Paste the exact publisher identity and CID returned by publish.
cli/.venv/bin/modelswarm pull 'pkc://PUBLISHER/example/model@v1#RELEASE_CID'

# Alternatively discover an explicit version from the publisher's profile.
cli/.venv/bin/modelswarm pull 'pkc://PUBLISHER/example/model@v1'

cli/.venv/bin/modelswarm serve \
  --release 'pkc://PUBLISHER/example/model@v1#RELEASE_CID' --port 7861
```

`PUBLISHER` must be the actual canonical Ed25519 Peer ID, obtained through a trusted channel. Bare names and implicit `latest` are unsupported. A version lookup scans up to 32 pages/1,024 candidates and rejects differing valid announcements it observes. An RPC can omit or replay pages: this scan cannot prove completeness, freshness or global uniqueness. Retain the pinned URI for reproducibility. A CID pull verifies the exact record without requiring the current profile feed; withdrawal and deletion status are not checked.

For the endpoint, set `HF_ENDPOINT=http://127.0.0.1:7861` before importing `huggingface_hub`, use a separate SDK cache, and request `example/model`. See [SDK setup](ENDPOINT.md). Registration resolves once at startup and owns the whole model name; missing local files/revisions never fall back upstream. File responses include `X-Modelswarm-Publisher` and `X-Modelswarm-Release`. Unregistered names retain verified public Hugging Face fallback. Two registrations with the same model name are refused even if they have different publisher keys.

All existing file selection, format restrictions, checkpoint recovery and verified cache rules apply. Signed sources require public HTTPS by default, and native IP filters block nonpublic peer/webseed connections. A signed `pull` with a blocked explicit `--peer` fails before staging, names the peer and points to `--allow-local-sources`. That flag explicitly permits local fixture/LAN sources and peers; it is needed for loopback manifest URLs too. A signature alone never grants local network access. `--allow-unsafe` remains a separate explicit opt-in for code/pickle/unknown files, and never executes them.

## Wire format and verification

The native PKC post's signed `content` is canonical JSON:

```json
{
  "schema": "modelswarm/release/v0",
  "name": "example/model",
  "version": "v1",
  "manifest": {"url": "https://YOUR-MIRROR/release.json", "sha256": "64-lowercase-hex-characters"},
  "modelCard": "# Example model\n"
}
```

This is a prototype convention, not a BSIP. The standalone [manifest v0](MANIFEST.md) is unchanged and unsigned by itself. Its exact digest is authenticated by the release. Readers independently verify:

1. Exact raw PKC record bytes match the requested IPFS CID; the record is within 40 KiB.
2. Native Ed25519 signature over the CBOR-encoded signed properties, including content, timestamp, protocol version and community key.
3. The signer's derived Peer ID equals both the requested publisher and the signed community key. RPC-supplied author/profile fields cannot authorize a release.
4. The release matches the requested name/version; the fetched manifest matches the signed digest and repeats that name/version.
5. Manifest metadata/paths/sources pass validation; downloaded pieces, complete SHA-256 and format checks pass before cache publication or serving.

The protocol rejects malformed signatures, altered properties and unsupported envelopes. Transport failures fail the operation instead of silently turning an incomplete scan into an empty feed. A signature identifies a key, not a legal person, upstream organization, license grant or safe model. Key/name proofs, rotation/recovery, revocation/withdrawal, lineage and mirror attestations remain unimplemented.

The default RPC deadline is 120 seconds (`--rpc-timeout`, maximum 3,600). Cancellation terminates the child bridge. A timeout or interruption during publication can leave a successfully accepted record; resolve the explicit version before retrying. Hosting, supervised restarts and public network availability remain operator responsibilities.

## Reproduce the tests

```sh
cd cli/src/modelswarm/bridge
corepack yarn test
cd ../../../..
MODELSWARM_KUBO_BIN=/absolute/path/to/kubo-0.43.1/ipfs \
  cli/.venv/bin/python -m unittest discover -s cli/tests -v
```

Install [test dependencies](README.md#tests) first. `test_portable.py` covers local signing, pinned Hub metadata, offline inspection, tampering and a verified peer transfer. `test_community_catalogue.py` also posts a portable release from a key with no hosted profile, syncs it on an independent node and verifies the reply on the first node.

The real profile tests start a fresh private Kubo swarm and a loopback PKC RPC node, then stop them and remove their disposable repositories. They do not publish public releases. `test_persistence.py` stops, kills and resumes that node on one data directory and takes about a minute. `test_two_nodes.py` adds a second node in the same private swarm that reads the publisher without using its RPC. Without Kubo 0.43.1 those integration tests explicitly skip.
