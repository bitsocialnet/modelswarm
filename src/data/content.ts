export const REPO = 'https://github.com/bitsocialnet/modelswarm';
export const NEW_ISSUE = `${REPO}/issues/new`;
export const doc = (path: string) => `${REPO}/blob/master/${path}`;
// The released CLI. PyPI's `modelswarm` is somebody else's project, so this installs our tag from GitHub.
// Change the tag here and in both READMEs once a new release is out.
export const cliInstall = `uv tool install --python 3.11 "${REPO}/archive/refs/tags/v0.3.0.zip#subdirectory=cli"`;
// The short test question in our commands. 0.3.0 only knows this one; use planet-v2 once the release above includes it.
export const cliSample = 'planet-v1';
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
    a: import.meta.env.VITE_ACCOUNT_SERVICE
      ? 'Not to browse, download, run or compare models. You sign up with an email and password when you first post. Your browser makes your signing key and locks it with your password, so nobody can reset a forgotten one. Save a copy of your key. You can also post with your own key or through your own node, without an account.'
      : 'Browse and download without signing up. To post, ModelSwarm creates a signing key on this device. Treat your private key like a password. Each website has separate browser storage.',
  },
  {
    q: 'Which file should I download?',
    a: 'Enter your memory and context length for a file suggestion. Leave room for other apps. Check that your runtime supports the model. For a first browser run, try the signed Qwen file.',
    more: { label: 'Find a fit', href: '#/runs?view=fit' },
  },
  {
    q: 'Do I need a torrent client?',
    a: 'You can download directly in your browser. The desktop app and CLI have built-in peer support for selected files. To open a magnet or .torrent yourself, use a compatible client. The signed Qwen torrent needs BitTorrent v2 support.',
  },
  {
    q: 'Why are some torrents so large?',
    a: 'A torrent can include many versions of one model. Choose a single GGUF before starting the torrent, or use the direct link for the size you want.',
  },
  {
    q: 'What is a run report?',
    a: 'A person records their hardware, app, settings and result. The signature identifies the key that shared the observation. It cannot guarantee the numbers or that your computer will perform the same way.',
    more: { label: 'Compare runs', href: '#/runs' },
  },
  {
    q: 'Can I sign a model I already host?',
    a: 'Yes. Choose a public Hugging Face file and sign it on your computer with the CLI. Share the .modelswarm file, your publisher ID and the results badge on your model card. You can keep hosting the weights where they are.',
    more: { label: 'Sign a release', href: '#/hub#publish' },
  },
  {
    q: 'What does a signature prove?',
    a: 'A valid signature connects a release to a particular key. Check that key against a source you trust. Signing a file does not guarantee it is safe. Avoid running code from unknown sources.',
  },
  {
    q: 'What can others see?',
    a: 'Public replies and reports can be copied by anyone. BitTorrent peers can see your IP address. A direct download contacts the file host. New posts load when you open the site, which connects to peers and network services. They can see your IP address too. Turn this off under “You”. Read the license before sharing files.',
  },
  {
    q: 'What if a site goes offline?',
    a: 'Another copy of ModelSwarm can follow the same communities. A cached catalogue still shows the files it knows about. A download needs someone with a copy, and a conversation needs a reachable community to receive new posts.',
    more: { label: 'About mirrors', href: '#/how#mirrors' },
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
    title: 'Choose a file',
    body: 'Paste a public Hugging Face URL or pick a bundled GGUF for your memory and context length.',
    estimate: 'Web, Mac and CLI',
    complete: true,
  },
  {
    title: 'Run verified weights',
    body: 'Use the local Mac build or hand a GGUF to llama.cpp, Ollama or LM Studio from the CLI.',
    estimate: 'Local builds',
    complete: true,
  },
  {
    title: 'Compare and share',
    body: 'Repeat measured settings. Review a private report before posting to a verified discussion. Sign a release and share a hardware results badge.',
    estimate: 'Available locally',
    complete: true,
  },
  {
    title: 'Test first runs',
    body: 'Check installation on clean machines, test recovery from a second network and observe people choosing files on their own hardware.',
    estimate: 'Next',
  },
  {
    title: 'Follow up with publishers',
    body: 'Test whether users return for a second model and whether reports lead independent publishers to change their builds.',
    estimate: 'After launch',
  },
];

// The step after which the tool is useful to one person with no publishers and no hubs.
export const USEFUL_ALONE_AFTER = 2;

export const QUESTIONS = [
  { text: 'Who publishes first?', anchor: 'who-publishes-first' },
  { text: 'How do run reports stay honest and comparable?', anchor: 'run-reports' },
  { text: 'Which models should the mirror community list?', anchor: 'mirror-records-and-the-mirror-hub' },
];
