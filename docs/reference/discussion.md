# Bitsocial discussion and run reports

Open the signed Qwen release at `#/release`. **Conversation** shows every signed reply with its author, and **Run reports** compares the ones that name this file. The [bundled discussion](../../src/data/qwen-thread.json) gives every mirror an initial copy. The page shows that copy first, then checks for updates by itself. Public peers can see your IP address when it connects. Turn this off under **You → Live posts**, and the page disconnects and waits for you to choose **Check live replies**. Anyone serving the same release and hub crosspost can show the same conversation.

Choose **Write a reply** to post to the thread, or **Ask author** on a signed report. You can write while the page connects. ModelSwarm allows publication only when the live discussion contains the same report CID and author for that file. **Publish question** signs a public reply to the release with the author’s address and the report CID. The author may see it when reading the thread. There is no private messaging or notification service. Each question draft stays in memory until you leave the file.

## Follow communities and people

The home page collects signed posts from the communities you follow. New copies follow the ModelSwarm community. Add up to eight on **Communities** by pasting an address. Any Bitsocial community works. The code and the pages for contributors call a community a hub. The [reader](../../src/lib/hub-client.ts) checks the CID and signature of each post and leaves out what it cannot verify. It reads the 200 newest replies and up to 60 threads per hub, most recently active first. The hub’s page says when some are missing.

Follow a person from their profile, then open **Following** in the feed. Follows are saved on this device and nobody else sees them. **You** shows replies that cite your posts and counts new ones in the menu. An **Upvote** button appears where a hub accepts votes. Votes never change the order. The ModelSwarm hub does not accept them yet.

### Curated GGUFs

On a curated model page, choose a file or follow a quantization link under **Run reports**. **Copy report link** identifies the torrent and exact GGUF by hash. Private drafts stay on this device. You can filter by hardware, runtime, peak memory and outcome. A peak memory limit excludes results without a measurement. It does not predict how much RAM your computer needs.

The three [SmolLM2 project runs](../../src/data/smollm2-runs.json) used the Mac worker on 14 December 2026. Each file was checked against its pinned SHA-256. We ran each once with the same short explanation prompt, a 2,048-token context, a 128-token output limit and temperature zero. Memory is peak process resident size. These observations are a starting point for comparison. They are separate from signed community reports.

A curated page takes public reports once a hub lists a signed release of its files. An operator can [link that verified discussion](../../catalogue/README.md#connect-a-curated-file-to-a-signed-discussion) to each matching file. One release can hold several quantizations, so its thread also shows runs of the other files, each with its file name. The release signer may be a mirror. The page names the signer and says the original publisher has not signed. The home page lists the project’s copies under **Releases** and leaves them out of **Everything**.

### Compare and replay measurements

In **Run reports**, compare [the project trials](../run-evaluation.md) for one device and public sample. **Use settings** opens the matching file. Review the context and runtime options before starting. The sample check only looks for expected text. A file can run successfully and miss the check.

Open the same file and choose **Compare reports from another device** to inspect a [local CLI report](../../cli/README.md#compare-a-local-measurement). The app accepts the original v0 reports and [v1 with settings or additional failure types](../../how-it-could-work.md#discussion-and-run-reports). Imported JSON has no verified author. The settings link excludes your private text.

For a [portable release](../../cli/RELEASES.md#share-a-portable-release), open the matching `.modelswarm` file to verify the signature on this device. Compare the public key with the publisher’s own page. A badge can include the community and crosspost. Connecting verifies the discussion before a report can be published. Signing a bundle by itself creates no public thread.

### Any other GGUF

A hub accepts new threads only from its moderators, so most files have none. The hub can offer one open thread for them. Its moderator posts a text thread, and a copy of the site names it in `src/data/open-thread.json` as `{"community": "...", "postCid": "..."}`. Every file without a thread of its own then shows the signed runs in that thread that match its hash, and readers can add theirs. Without that file, those pages save runs on this device only. The site looks through the thread’s pages and keeps the replies that name the model’s files. It stops after 200 matching replies, 5,000 listed replies or eight pages, and says so when it could read only part of the thread. A page about one model also shows runs of its other files. In a private test, 600 runs took about 1 MB. When the communities a reader follows do not bring the whole thread, the page reads it directly.

In development, `src/data/open-thread.local.json` replaces the setting and Git ignores it. Use it with a private hub to test publishing.

## Share a result

To share a run from the terminal, [add `--share`](../../cli/README.md#share-a-run) to `modelswarm run`. **Share a run** opens with the form filled in. To use a report saved with `--report`, choose **Open report file** there. In the app:

1. Run Qwen in the browser or a supported GGUF in the desktop app and choose to review the result. You can also choose **Add your run** and enter observations from another runtime.
2. Check the hardware, runtime and outcome. Add any context length, speeds, peak memory or notes you want to share. Leave unknown values blank. A failure report needs no benchmark numbers.
3. **Save on this device** keeps one report for this file in local storage. You can save offline.
4. To share the report, wait until the page says **Each reply is signed by its author**. With live posts off, choose **Check live replies** first. If you have a saved identity, check the full public address shown above the form. **Publish run report** signs the report locally and sends it to the public thread. The runner leaves your prompt and answer out of the report.

Choosing Publish creates a signing key if this site has none. If another tab changes the key, publishing stops. Reopen the form to check the address before trying again. The key and saved run are specific to the app or browser profile and site origin. Opening another mirror can show the same public replies while using a different local identity. Clearing site data can remove the only copy of your key. **You → Save key and follows** writes both to a file that you can open in another browser or mirror. The file is not encrypted, so keep it private. Forgetting a key or deleting a saved run leaves public posts in place.

### IPFS and IPNS mirrors

A path such as `gateway.example/ipfs/CID/` or `gateway.example/ipns/name/` can share browser storage with other sites on that gateway. You can run Qwen, review results and read live replies there. The app keeps drafts in memory until you leave the page and disables signing, key access and key imports. To publish, use a trusted dedicated origin, the desktop app or a gateway with an isolated subdomain such as `CID.ipfs.gateway.example`.

## What gets checked

The hub hosts a crosspost of the publisher's signed release. The [client](../../src/lib/discussion-client.ts) checks that it contains the selected release CID and publisher. It verifies the bytes, CID, Ed25519 signature, author and parent of each live reply. A run report must also match the file’s SHA-256, BitTorrent v2 pieces root and quantization. Unrecognized text stays a regular reply. A signature identifies the author’s key. Measurements and hardware claims remain self-reported.

The client reads up to eight pages of a thread and returns at most 200 direct replies. When it looks for runs of given files, only the replies that name them count toward the 200, and it goes through at most 5,000 listed replies. A thread’s pages carry the signed records, so checking them takes no request per reply. A partial scan is labelled. **Refresh** checks again. A hub can moderate posts and a node can return an incomplete view. A saved copy reflects the last export. If a publication times out after sending, refresh before retrying to avoid a duplicate.

## Mirror or host a thread

Follow the [catalogue instructions](../../catalogue/README.md#open-the-qwen-discussion-in-the-browser) to export a public thread or preview a private one. The exporter verifies the release and crosspost and refuses an incomplete public scan. It writes the public selectors, observation time and verified replies. It never needs an RPC URL or signing key in the static site.

The default connection uses PKC’s browser libp2p client. It asks the routers listed in the [defaults](../../src/lib/social-state.ts) for public peer addresses and retrieves records over IPFS. The list covers the public IPFS router, `delegated-ipfs.dev`, and the public Bitsocial routers, where most communities announce, so a hub can be found on either. **You → Connection settings** can replace these services. Only a changed list is saved, so changing the gateways alone keeps the default routers. A mirror’s content security policy has to allow any HTTPS host for that choice to work. Router and gateway operators can see the connecting IP address and what it asks for. Direct peers can see the IP address too. If direct connections fail, a gateway read can still verify signatures. It asks every gateway on the list. The default list has two because `ipfs.filebase.io` finds only hubs announced on the public IPFS network, and `ipfsgateway.xyz` only hubs on the Bitsocial routers. Publishing requires a peer connection or a compatible PKC node selected in **Discussion settings**. A custom node replaces public discovery for that connection.

For direct browser posting, keep a peer online that serves the release crosspost and replies, participates in the hub’s pubsub topic and publishes IPNS updates over pubsub. Advertise browser-compatible WebTransport or secure WebSocket addresses through the public router. The web client checks current certificate hashes from the peer addresses. When you change WebTransport hosts or ports, update the [dial filter](../../src/lib/discussion-client.ts) and the [transport test](../../scripts/__tests__/discussion-identity.node-test.ts) together. Keep Kubo administration and write credentials private.

## Check a mirror without posting

Open the release in a fresh browser profile over HTTPS or localhost. The saved reports appear first, then the page connects by itself. A successful live connection shows **Each reply is signed by its author** with **Reply** and **Refresh**. A read-only gateway result identifies the gateway mode and offers another attempt. To check that nothing connects without permission, turn off **You → Live posts**, reload and verify that no peer or gateway requests appear until you choose **Check live replies**. To test the bundled copy, block external connections while serving the build from localhost. Save a local report, reload the site from the same origin and confirm that **Review saved run** restores it. Neither reading nor saving a local run creates a signing key.

Run the focused checks from the repository root with the [CLI environment](../../cli/README.md) installed.

```sh
node --test --test-concurrency=1 scripts/__tests__/discussion*.node-test.ts scripts/__tests__/run-report.node-test.ts
PYTHONPATH=.:cli/src:cli/tests cli/.venv/bin/python -m unittest test_community_catalogue.CommunityExportTests
```
