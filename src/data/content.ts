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

// Every answer restates the README FAQ or the design docs; change it when they change.
export const FAQ: Question[] = [
  {
    q: 'What is ModelSwarm?',
    a: 'A place to find, discuss and download open-weight AI models, peer to peer. The files move over BitTorrent, publishers sign releases from their own profiles, and discussion lives in communities that anyone can start, so no company holds the list or the conversation.',
    more: { label: 'README.md', href: REPO },
  },
  {
    q: 'Can I use it today?',
    a: 'Partly. You can browse a catalogue of model torrents, download them in any BitTorrent client and verify the signed Qwen demo with the CLI. Downloading any Hugging Face model, the mirror hub, run reports and publishing without a node come next.',
    more: { label: 'roadmap.md', href: doc('roadmap.md') },
  },
  {
    q: 'Do I need an account?',
    a: 'No. Downloading needs only a BitTorrent client. Publishing and posting use a key that the CLI creates on your machine. There is no sign-up and no email.',
  },
  {
    q: 'Is it free? Is there a token?',
    a: 'ModelSwarm is free software and has no token. Finding, downloading, discussing and publishing models need no wallet and no cryptocurrency. Optional .bso names for publishers and tips would use Bitsocial Chain later.',
  },
  {
    q: 'How do model authors get paid?',
    a: "Releases will carry sponsor links, starting with the first stable release format. The links are covered by the publisher's signature, so no hub or website can swap them. Tips come later, and models are never ranked by tips.",
    more: { label: 'how-it-could-work.md', href: doc('how-it-could-work.md#sponsor-links-and-tips') },
  },
  {
    q: 'What about spam and fake models?',
    a: "Each hub has its own moderators, rules and anti-spam challenge, and you choose which hubs you follow. Only the publisher can post in their own profile, and every release is signed, so check the key against the publisher's website or model card.",
    more: { label: 'README.md', href: doc('README.md#what-about-spam-and-fake-models') },
  },
  {
    q: 'Is it legal?',
    a: 'ModelSwarm is software, like a BitTorrent client. Whether you may share a model depends on its license and where you live, so check the license before you seed. Apart from seeding its demo, the project hosts no model files, and each hub decides what it accepts.',
    more: { label: 'README.md', href: doc('README.md#is-it-legal') },
  },
  {
    q: 'What if nobody is seeding a model?',
    a: '`modelswarm pull` falls back to the HTTP mirrors listed in the release, Hugging Face included, and checks every piece the same way. With no seeders and no mirror, a file is unavailable until someone who has it seeds it again.',
  },
  {
    q: 'Can I keep seeding torrents I already have?',
    a: 'Yes. Imported magnets keep their original infohashes, so leave your client seeding. Anyone who opens the same magnet, from any catalogue, joins the same swarm.',
  },
  {
    q: 'Can a model be taken down?',
    a: "Not across the network. A release is a signed post in its publisher's own profile, and its files are held by whoever seeds them. A hub can drop it from its own board, but not from the profile or from other hubs.",
    more: { label: 'how-it-could-work.md', href: doc('how-it-could-work.md#why-modelswarm') },
  },
  {
    q: 'Is a signed model safe to run?',
    a: 'A signature proves who published a file and that it arrived unchanged, not that it is harmless. Safetensors and GGUF download normally; pickle-based files and repositories that ship code are flagged and need an explicit confirmation.',
    more: { label: 'how-it-could-work.md', href: doc('how-it-could-work.md#safety') },
  },
  {
    q: 'Does it work with my tools?',
    a: 'The CLI runs a local endpoint for the Hugging Face SDK: set `HF_ENDPOINT` and download as usual. A hand-off to Ollama, LM Studio and llama.cpp is planned; GGUF files already load into them by hand.',
    more: { label: 'cli/ENDPOINT.md', href: doc('cli/ENDPOINT.md') },
  },
  {
    q: 'How is it different from Pirate Face?',
    a: 'Pirate Face mirrors Hugging Face models as torrents and runs the list and the discussion on its own website. ModelSwarm keeps the same infohashes, so both share seeders, but publishers post in their own profiles and communities host the discussion.',
    more: { label: 'Compared', href: '#compare' },
  },
  {
    q: 'Can I run my own catalogue?',
    a: 'Yes. Host the static site and build your own index from public torrent snapshots and the Bitsocial communities you choose.',
    more: { label: 'Self-hosting guide', href: doc('catalogue/README.md') },
  },
  {
    q: 'Is it a blockchain?',
    a: 'No. Releases and discussion are signed Bitsocial posts, and the files are torrents.',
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
  { title: 'Measurements', body: 'The engine and a direct public peer transfer are verified. Community scale and broader network tests remain.', estimate: '~1 week' },
  {
    title: 'Manifest and command line',
    body: 'Implemented: make, verify and pull unsigned manifests into a verified local cache.',
    estimate: 'Prototype complete',
    complete: true,
  },
  {
    title: 'The Hugging Face endpoint',
    body: 'Implemented for the SDK: local releases and verified public fallback. Other consumers remain.',
    estimate: 'SDK prototype complete',
  },
  {
    title: 'Publishing and reading releases',
    body: 'The signed Qwen demo has a public BitTorrent seeder and pinned HTTPS fallback. Hosted onboarding and general publisher pages remain.',
    estimate: 'CLI prototype complete',
  },
  {
    title: 'Hubs and search',
    body: 'The self-hosted catalogue searches imported torrents and signed community snapshots. Post crossposts and replies from the CLI. Browser posting and live search across indexers remain.',
    estimate: '2–3 weeks',
  },
  { title: 'Desktop client', body: 'One app with a node, a torrent engine and the local endpoint.', estimate: '3–4 weeks' },
];

// The step after which the tool is useful to one person with no network of publishers.
export const USEFUL_ALONE_AFTER = 3;

export const QUESTIONS = [
  { text: 'Who publishes first?', anchor: 'who-publishes-first' },
  { text: 'Who seeds a model nobody downloaded this month?', anchor: 'seeding' },
  { text: 'How does a reader tell a real publisher from an imitator?', anchor: 'names-and-impersonation' },
];
