# Public signed demo

The [release page](https://modelswarm.org/release.html) lists the original Qwen weights and license. ModelSwarm's demo publisher signs a release announcement on its own PKC profile. Kubo serves the announcement and its pinned manifest, and a separate BitTorrent v2 seeder serves the model and license. The manifest has no HTTP weight source. For a download without a PKC reader, use the [HTTP quickstart](../../README.md#getting-started).

## Download with qBittorrent

Open the [model catalogue](https://modelswarm.org/catalogue.html), choose Qwen and select **Download torrent**. Open the downloaded file in qBittorrent with libtorrent 2.x and DHT enabled. The public seeder announces through DHT, so qBittorrent can find it automatically. The release page also links to Qwen’s pinned HTTPS download and its Apache-2.0 license.

The public `.torrent` is the decoded metadata for the GGUF file in [the signed manifest](../../public/demo/qwen-signed-manifest.json). When updating the demo entry, export the selected file’s `torrent.metadata` as raw base64-decoded bytes. Compare the client’s BitTorrent v2 infohash and the completed GGUF’s SHA-256 with the manifest.

## Pull from the public seeder

Install the [CLI](../README.md#install-locally) and [Node bridge](../RELEASES.md#install-the-optional-bridge). The public demo runs on a `bitsocial-cli` node, which announces its content on the Bitsocial routers. Kubo doesn't ask them by default. If you already run a compatible PKC reader, run the `Routing.DelegatedRouters` line below on its Kubo, restart it and use the command from the release page. That line replaces the whole list, so include any routers you already added. If your reader is a `bitsocial-cli` node, it already asks these routers. To start your own temporary reader, install [Kubo](https://docs.ipfs.tech/install/command-line/), then run from the checkout root:

```sh
reader="$(mktemp -d)"
export IPFS_PATH="$reader/kubo"
ipfs init --profile=server
ipfs config Addresses.API /ip4/127.0.0.1/tcp/15001
ipfs config Addresses.Gateway /ip4/127.0.0.1/tcp/18081
ipfs config Addresses.Swarm --json '["/ip4/127.0.0.1/tcp/0"]'
ipfs config Pubsub.Enabled --json true
ipfs config Ipns.UsePubsub --json true
ipfs config Routing.DelegatedRouters --json '["auto","https://routing.lol","https://bsotracker.online","https://routerofbitsocial.xyz","https://peers.pleb.bot"]'
ipfs daemon > "$reader/kubo.log" 2>&1 &
kubo_pid=$!

# Wait for `ipfs swarm peers` to succeed before starting the reader.
PKC_DATA_PATH="$reader/pkc" KUBO_API=http://127.0.0.1:15001/api/v0 \
  node cli/demo/node.mjs > "$reader/pkc.log" 2>&1 &
pkc_pid=$!

# Wait for "ModelSwarm PKC node ready" in "$reader/pkc.log".
export MODELSWARM_RPC="ws://127.0.0.1:18666/$(cat "$reader/pkc/rpc-key")"
```

Paste the pull command from the release page in the same shell. It pins the exact announcement and uses the seeder's public address. The CLI saves periodic checkpoints while the peer connection stays open. Interruptions and timeouts also save a checkpoint. On a slower connection, add `--timeout 900` and rerun the pull to resume from the saved checkpoint. On a terminal the pull shows the publisher's signature check and ends with the verified `snapshot` directory. With stdout redirected, the JSON result includes `signed: true`, the release CID and `snapshot`. To shut down the temporary reader afterward, run `kill "$pkc_pid" "$kubo_pid"` and `unset MODELSWARM_RPC IPFS_PATH`.

## Operate the demo

Use this Compose stack to host a demo of your own. The public demo no longer runs on it. Its Kubo announces content on the public IPFS network, so readers of your demo don't need the Bitsocial routers above.

The stack keeps the publisher and Kubo API on its internal Docker network. Publish TCP port 4401 for IPFS swarm traffic, TCP port 51413 for BitTorrent transfers, and UDP port 51413 for DHT discovery. These are the only public listeners in this stack.

Kubo may use up to 1600 MiB and accept 1024 inbound connections. To change that, keep `GOMEMLIMIT` below `mem_limit` in `compose.yaml`, and `Swarm.ResourceMgr.MaxMemory` in `kubo-init.sh` below `GOMEMLIMIT`.

1. On the host, place the [peer-only manifest](../../public/demo/qwen-signed-manifest.json) at `$DEMO_FILES/signed-manifest.json`. Place its two original files under `$DEMO_FILES/model/`, preserving the paths in the manifest. The seeder checks the files against the manifest before listening.
2. Set `DEMO_FILES` to the absolute path of that directory and `DEMO_IPFS_ANNOUNCE` to `/ip4/HOST_PUBLIC_IP/tcp/4401`. Export both or pass an env file to Compose, then run `docker compose -f cli/demo/compose.yaml up -d --build` from the root.
3. Pin the manifest with `docker compose -f cli/demo/compose.yaml exec -T kubo ipfs add -Q /demo/signed-manifest.json`. In the publisher container, set `MODELSWARM_RPC="ws://127.0.0.1:18666/$(cat /data/rpc-key)"` and follow the [signed publishing instructions](../RELEASES.md#create-and-publish) with an `ipfs://` manifest URL. Pin the emitted release CID in Kubo as well. Keep the owner key and PKC data in the publisher volume. When restoring this demo, reuse the existing publisher and Kubo volumes to retain the signing identity and announcement CIDs.
4. Check for `"seeding": true` in the seeder logs. After a restart, test a CID-pinned pull before checking profile version discovery. The [publisher guide](../RELEASES.md#keep-a-profile-hosted) covers recovery after an abrupt restart.

The CLI example finds the public demo's announcement through the Bitsocial routers and uses an explicit BitTorrent peer. The qBittorrent flow uses DHT to discover the seeder. Inbound connections to a reader behind NAT and production capacity remain unverified.
