export const REPO = 'https://github.com/bitsocialnet/modelswarm';
export const NEW_ISSUE = `${REPO}/issues/new`;
export const doc = (path: string) => `${REPO}/blob/master/${path}`;
export const BSIP = (number: number) => `https://bsips.bitsocial.net/bsip-${number}`;

export type Question = {
  q: string;
  a: string;
  // The repository document (or page anchor) with the full answer.
  more?: { label: string; href: string };
};

export const FAQ: Question[] = [
  {
    q: 'Do I need an account?',
    a: 'Browse and download without signing up. To post, ModelSwarm creates a signing key on this device. Treat your private key like a password. Each website has separate browser storage.',
  },
  {
    q: 'Which file should I download?',
    a: 'Start with the signed Qwen file. It runs here on your device. Q4_K_M is a compact four-bit version. Other versions trade size, speed and quality. Check that your app supports the model.',
    more: { label: 'Try Qwen · 491 MB', href: '#/release' },
  },
  {
    q: 'Do I need a torrent client?',
    a: 'Direct downloads work in your browser. For a magnet or a .torrent file, use a compatible BitTorrent client. The signed Qwen torrent needs BitTorrent v2 support, such as qBittorrent with libtorrent 2.x.',
  },
  {
    q: 'Why are some torrents so large?',
    a: 'A torrent can include many versions of one model. Choose a single GGUF before starting the torrent, or use the direct link for the size you want.',
  },
  {
    q: 'What is a run report?',
    a: 'A person records their hardware, app, settings and result. The signature identifies the key that shared the observation. It cannot guarantee the numbers or that your computer will perform the same way.',
    more: { label: 'Read Qwen reports', href: '#/release#run-reports' },
  },
  {
    q: 'What does a signature prove?',
    a: 'A valid signature connects a release to a particular key. Check that key against a source you trust. Signing a file does not guarantee it is safe. Avoid running code from unknown sources.',
  },
  {
    q: 'What can others see?',
    a: 'Public replies and reports can be copied by anyone. BitTorrent peers can see your IP address. A direct download contacts the file host. Choosing “Check live replies” connects to peers and network services. They can see your IP address. Read the license before sharing files.',
  },
  {
    q: 'What if a site goes offline?',
    a: 'Another copy of ModelSwarm can follow the same communities. A cached catalogue still shows the files it knows about. A download needs someone with a copy, and a conversation needs a reachable hub to receive new posts.',
    more: { label: 'About mirrors', href: '#/how#mirrors' },
  },
];

export const COMPARE_COLUMNS = ['Hugging Face', 'Pirate Face', 'Bit Face', 'OpenFace', 'NostrFace', 'ModelSwarm'] as const;

export const COMPARE_ROWS: { label: string; cells: [string, string, string, string, string, string] }[] = [
  {
    label: 'Find a model',
    cells: [
      'Hub search and model cards',
      'Torrent directory and a local index',
      'Search by model or creator',
      'Archive mirrors and signed DHT records',
      'Signed listings on Nostr relays',
      'Bundled catalogue and Bitsocial communities',
    ],
  },
  {
    label: 'Get the files',
    cells: [
      'Download from the Hub',
      'BitTorrent and web seeds',
      'v1 or v2 torrent files and magnet links',
      'BitTorrent and web seeds',
      'BitTorrent and web seeds',
      'Direct download or BitTorrent. The Mac alpha can share cached files across swarms.',
    ],
  },
  {
    label: 'Check the source',
    cells: [
      'Repository owner and commit',
      'Upstream checksums and verified handles',
      'Hugging Face revision and SHA-256 when available',
      'File hashes and signed archive attestations',
      'Nostr signer and published file hashes',
      'Bitsocial signing key on releases. Imports show their source',
    ],
  },
  {
    label: 'Run locally',
    cells: [
      'Use a compatible library or app',
      'Download into the Hugging Face cache',
      'Open the downloaded files in a compatible app',
      'Pick a quantization or use the local Hub endpoint',
      'Launch an installed runtime with nf run',
      'Try Qwen in the browser or run selected GGUFs in the Mac alpha',
    ],
  },
  {
    label: 'Community activity',
    cells: [
      'Repository discussions',
      'Model discussions',
      'Recheck and seed an existing copy',
      'Archive health and replication data',
      'Comments on signed listings',
      'Signed reports for an exact file in a Bitsocial thread',
    ],
  },
];

export type Step = {
  title: string;
  body: string;
  estimate: string;
  complete?: boolean;
};

export const STEPS: Step[] = [
  {
    title: 'One-line install',
    body: 'The CLI on PyPI with prebuilt wheels, so one command installs it on macOS, Linux and Windows.',
    estimate: '~1 week',
  },
  {
    title: 'Any Hugging Face model, in your tools',
    body: 'Pull any public Hugging Face model by name, verified and resumable, then hand it to Ollama, LM Studio or llama.cpp.',
    estimate: '1–2 weeks',
  },
  {
    title: 'Mirror hub and live catalogue',
    body: 'A bot lists popular Hugging Face models so the catalogue starts full. Seeders add mirror records. Search and model pages go live, read straight from the hubs, and each release ships the site for anyone to host.',
    estimate: '3–4 weeks',
  },
  {
    title: 'Run reports and discussion',
    body: 'Connect more verified releases to public threads and collect results from people using different hardware.',
    estimate: '2–3 weeks',
  },
  {
    title: 'Publishing without a node',
    body: 'Hosted publisher profiles, publishing a model already on Hugging Face with one command, and sponsor links in every release.',
    estimate: '2–3 weeks',
  },
];

// The step after which the tool is useful to one person with no publishers and no hubs.
export const USEFUL_ALONE_AFTER = 2;

export const QUESTIONS = [
  { text: 'Who publishes first?', anchor: 'who-publishes-first' },
  { text: 'How do run reports stay honest and comparable?', anchor: 'run-reports' },
  { text: 'Which models should the mirror hub list?', anchor: 'mirror-records-and-the-mirror-hub' },
];
