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

export const COMPARE_COLUMNS = ['Hugging Face', 'Pirate Face', 'ModelSwarm'] as const;

// Pirate Face as its own site describes it (pirateface.co, and its CLI README, checked 2026-11-17).
export const COMPARE_SOURCE = 'Pirate Face as described on pirateface.co and in its CLI README on 17 November 2026.';

export const COMPARE_ROWS: { label: string; cells: [string, string, string] }[] = [
  {
    label: 'Where the files are',
    cells: ["Hugging Face's servers", 'Seeders, with Hugging Face as a web seed', 'Seeders, plus any HTTP mirror, including Hugging Face'],
  },
  {
    label: 'Who can delist a model',
    cells: [
      'Hugging Face',
      'Pirate Face, which runs the list. A copy of its index synced earlier still finds the model',
      'Nobody across the network. A hub can only drop it from its own board',
    ],
  },
  {
    label: 'Who published this file',
    cells: [
      'A Hugging Face account',
      'A Pirate Face handle, verified through the matching Hugging Face account',
      'A signing key, the same across every release by that publisher',
    ],
  },
  {
    label: 'When a swapped file is caught',
    cells: [
      'The host is trusted',
      "Each piece against the listed torrent's hashes, then each whole file against Hugging Face's SHA-256",
      'During the download, piece by piece, against the release its publisher signed',
    ],
  },
  { label: 'Where discussion happens', cells: ['Hugging Face', 'On Pirate Face', 'Peer-to-peer communities, each with its own rules'] },
  {
    label: 'Works with existing tools',
    cells: ['Yes', 'Yes, through its pip package for Python tools', 'Hugging Face SDK through a local endpoint; Ollama, LM Studio and llama.cpp planned'],
  },
];

// What no project that only moves files can add (how-it-could-work.md#why-modelswarm).
export const ONLY_HERE: { title: string; body: string }[] = [
  {
    title: 'Nobody runs the list',
    body: "A release is a signed post in its publisher's own profile. No hub, indexer or company can remove it from there, and anyone can run an indexer over the same public data.",
  },
  {
    title: 'Nobody owns the communities',
    body: 'Hubs are Bitsocial communities. Anyone can create one, each sets its own rules, and the discussion about a model does not depend on one website staying online.',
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
    body: 'Bring the Qwen demo’s discussions and file-matched run reports to other releases. Find reports from hardware like yours.',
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
