import { doc } from './content';

export const topics = {
  availability: 'If the site goes down',
  publishing: 'Publishing',
  downloads: 'Downloads',
  discussion: 'Who serves replies',
  reports: 'Hardware results',
  seeding: 'Sharing a copy',
  verification: 'File checks',
  running: 'Local runs',
};

export type Topic = keyof typeof topics;
export type Rating = 'Strength' | 'Limitation' | 'Neutral';
export type Finding = { rating: Rating; text: string };
type Evidence = Finding & { detail: string; source?: string };
export type Project = {
  id: string;
  name: string;
  guide: string;
  findings: Record<Topic, Evidence>;
};

function strength(text: string, detail: string, source?: string): Evidence {
  return { rating: 'Strength', text, detail, source };
}

function limitation(text: string, detail: string, source?: string): Evidence {
  return { rating: 'Limitation', text, detail, source };
}

function neutral(text: string, detail: string, source?: string): Evidence {
  return { rating: 'Neutral', text, detail, source };
}

export const modelSwarm: Project = {
  id: 'modelswarm',
  name: 'ModelSwarm',
  guide: doc('how-it-could-work.md#compared-with-other-projects'),
  findings: {
    availability: strength(
      'Search and read reports offline',
      'Keep the site archive on your computer or mirror it on IPFS. Your copy includes the catalogue, saved reports and the browser runtime. You can run Qwen with a matching file even if modelswarm.org is gone. New downloads still need a source.',
      doc('docs/reference/mirrors.md'),
    ),
    downloads: strength(
      'Direct links and BitTorrent',
      'Download a single GGUF. The desktop app and CLI can resume an interrupted transfer or use matching OpenFace and Pirate Face torrents alongside HTTPS. You choose whether to contact peers.',
      doc('docs/reference/model-sources.md'),
    ),
    seeding: strength(
      'Opt-in cache sharing on Mac',
      'The Apple Silicon alpha can check files in local caches and seed a matching file across several swarms.',
      doc('desktop/README.md#share-models-you-already-have'),
    ),
    publishing: strength(
      'Sign once. Any community can list it.',
      'Sign weights already hosted on Hugging Face and share a small .modelswarm file with your model card. Signing needs no node. A compatible Bitsocial provider can connect the release to a public discussion.',
      doc('cli/RELEASES.md'),
    ),
    verification: strength(
      'Signed file and piece hashes',
      'The signed manifest binds each file to its SHA-256 and BitTorrent pieces root. Imports identify the source separately. A valid signature identifies a key. It cannot guarantee model safety.',
      doc('how-it-could-work.md#verification'),
    ),
    running: neutral(
      'Browser, desktop app and installed runtimes',
      'Try Qwen in the browser or build the app locally for Mac, Windows or Linux. Only the Mac app has been tested on real hardware. The CLI can pick a GGUF by memory and context, verify the download and start llama.cpp, LM Studio or Ollama. There is no public installer yet.',
      doc('desktop/README.md'),
    ),
    reports: strength(
      'Speed and memory for the exact file',
      'See whether a sample answer matched, compare speed and memory, then try the same settings. File hashes identify the weights. Community runs are self-reported. Project tests and external results are labeled separately.',
      doc('docs/reference/discussion.md'),
    ),
    discussion: strength(
      'Bitsocial readers can share the load',
      'The community node and peers with copies can serve signed replies. As a thread grows, readers who seed it add capacity. Independent mirrors can follow the same Qwen thread. New posts still need the community node.',
      'https://docs.bitsocial.net/comparisons/nostr/#running-the-infrastructure',
    ),
  },
};

const hub = 'https://huggingface.co/docs/hub/';
export const competitors: Project[] = [
  {
    id: 'hugging-face',
    name: 'Hugging Face',
    guide: hub + 'models-downloading',
    findings: {
      availability: limitation(
        'Cached files work. Hub search stops.',
        'You can load models you already downloaded from the local cache. Searching the live catalogue and opening discussions on the Hub require a connection to Hugging Face.',
        'https://huggingface.co/docs/huggingface_hub/guides/manage-cache',
      ),
      downloads: strength(
        'Direct downloads and Hub tools',
        'Download individual files or a whole repository. Pin a revision to fetch a specific version with the Hub client.',
      ),
      seeding: limitation(
        'No peer seeding in the Hub client',
        'The client caches downloaded files for local reuse. To share those bytes with BitTorrent peers, use a separate tool.',
        hub + 'local-cache',
      ),
      publishing: neutral(
        'Publish under a Hub account',
        'A user or organization controls the repository. The Hub manages access, visibility and the account namespace.',
        hub + 'repositories-getting-started',
      ),
      verification: strength(
        'Pinned revisions and signed commits',
        'You can pin a Git commit and check its signature when the author has signed it. Large files have separate content hashes.',
        hub + 'security-gpg',
      ),
      running: strength(
        'Launch with local apps',
        'Supported model pages provide commands or links for compatible local tools. The app and model format determine what runs.',
        hub + 'local-apps',
      ),
      reports: neutral(
        'Memory estimates by quantization',
        'Hardware estimates help narrow the choice of file. Check the model card or community benchmarks for measured speed and memory use.',
        hub + 'hardware',
      ),
      discussion: limitation(
        'The Hub hosts the whole thread',
        'Hugging Face serves the Community tab for each repository. A local clone of the model files does not include that discussion.',
        hub + 'repositories-pull-requests-discussions',
      ),
    },
  },
  {
    id: 'pirate-face',
    name: 'Pirate Face',
    guide: 'https://pirateface.co/how-it-works',
    findings: {
      availability: strength(
        'Search a saved magnet index',
        'The pf client can keep a local copy of the magnet index. With that copy and reachable peers, you can still download a listed model during a site outage. The index covers torrents, not the model discussion.',
        'https://github.com/pirateface/pirateface_cli',
      ),
      downloads: strength(
        'Torrents with web seeds',
        'Search the torrent directory or a local index. Where a web seed is available, the torrent client can also fetch pieces over HTTP.',
      ),
      seeding: strength(
        'Seed from the Hugging Face cache',
        'The pf client can match existing files to torrents and share them without downloading another copy.',
        'https://github.com/pirateface/pirateface_cli',
      ),
      publishing: neutral(
        'Index an upstream repository',
        'A listing points to a repository and revision. A particular quantization can have its own torrent, so keep the exact magnet link.',
      ),
      verification: strength(
        'Upstream checksums and handles',
        'Check the original repository, revision and available verification marks. A torrent hash identifies the archive and a file checksum identifies one file inside it.',
      ),
      running: neutral(
        'Use the cache in a local app',
        'The command-line client can populate the Hugging Face cache so compatible tools can load the files.',
        'https://github.com/pirateface/pirateface_cli',
      ),
      reports: neutral(
        'Check the model discussion',
        'Look for a comment naming your quantization, hardware and settings. A result for a different file in the same repository may differ.',
      ),
      discussion: limitation(
        'Pirate Face hosts the comments',
        'People who seed the torrent help distribute the model files. Readers still visit Pirate Face for the comments on its model page.',
        'https://pirateface.co/',
      ),
    },
  },
  {
    id: 'bit-face',
    name: 'Bit Face',
    guide: 'https://bitface.co/',
    findings: {
      availability: neutral(
        'Saved magnets still work',
        'If you kept a torrent file or magnet link, you can use it in a compatible client without reopening the listing. You still need peers with the pieces.',
        'https://bitface.co/#faq-download',
      ),
      downloads: limitation(
        'Torrent downloads need peers',
        'Open a v1 or v2 magnet or torrent file in a compatible client. Bit Face does not serve a direct copy if the swarm goes offline.',
        'https://bitface.co/#faq-download',
      ),
      seeding: strength(
        'Recheck an existing copy',
        'Point the torrent client to your files, force a recheck and resume once the full copy verifies. Match the version and folder layout.',
      ),
      publishing: neutral(
        'Submit a repository for review',
        'The Bit Face team checks the release version and redistribution rights before creating and listing a torrent.',
        'https://bitface.co/#faq-publish',
      ),
      verification: strength(
        'Revision and file checksums',
        'Compare the listed revision with Hugging Face and check each downloaded file against its SHA-256 when available.',
        'https://api.bitface.co/api/v1/models/123',
      ),
      running: neutral('Use a separate runtime', 'The download opens in a torrent client. Choose a runtime that supports the files listed for that revision.'),
      reports: neutral('Archive and file sizes', 'The file list tells you how much to download. Disk size alone cannot predict peak memory or generation speed.'),
      discussion: neutral(
        'The upstream model repository',
        'The site helps readers keep copies online. Follow the source repository link for questions about using the model.',
      ),
    },
  },
  {
    id: 'openface',
    name: 'OpenFace',
    guide: 'https://github.com/openface-ai/openface',
    findings: {
      availability: strength(
        'Search offline or use peer discovery',
        'The CLI searches a local catalogue and can find signed archive records through the BitTorrent distributed hash table even if the main website and its mirrors are down.',
      ),
      downloads: strength('Hybrid torrents and web seeds', 'Use the CLI or a local Hugging Face endpoint to fetch files from peers and HTTP sources.'),
      seeding: strength(
        'Cache sharing with storage limits',
        'Cross-seed matching files and set a storage budget for replication. Archive health helps identify models that need copies.',
      ),
      publishing: neutral(
        'Publish an archive record',
        'Mirrors and signed records in the distributed hash table help clients discover archives beyond a single directory.',
      ),
      verification: strength(
        'Signed archive attestations',
        'The client can check a manifest and file hashes. Check who signed the archive, since the archiver and model author can be different people.',
      ),
      running: strength('Launch with openface run', 'The launcher selects a suitable quantization using available memory and can start a compatible local runtime.'),
      reports: neutral(
        'Memory fit estimates',
        'Use the hardware recommendation to choose a quantization. Real throughput also depends on the runtime, context size and offload settings.',
      ),
      discussion: neutral(
        'The upstream project for model help',
        'The archive tracks where copies are available and which models need more replicas. For questions about model behavior, check the upstream project.',
      ),
    },
  },
  {
    id: 'nostrface',
    name: 'NostrFace',
    guide: 'https://github.com/nostrface/nostrface',
    findings: {
      availability: strength(
        'Other clients can query relays',
        'NostrFace also offers a static web client. Its CLI and compatible clients can find signed listings through available Nostr relays without visiting nostrface.co.',
      ),
      downloads: strength(
        'BitTorrent and web seeds',
        'Listings on Nostr relays can point to the same torrents as other indexes. Compatible clients can also use HTTP web seeds.',
      ),
      seeding: strength('Cross-seed local caches', 'The nf client can match an existing cache to torrents. Its pledge feature can automatically help preserve models.'),
      publishing: strength(
        'Signed listings on Nostr relays',
        'Nostr clients can publish and discover signed listings on relays. An archive indexer can sign listings for models created by others.',
      ),
      verification: strength(
        'Nostr signatures and file hashes',
        'Check the public key that signed the event and the hashes it lists. A valid indexer signature does not establish that the model author signed it.',
        doc('docs/reference/model-sources.md#nostrface-listings'),
      ),
      running: strength('Launch with nf run', 'The CLI can select a file and hand it to an installed local runtime. Check that the runtime supports your chosen model.'),
      reports: neutral(
        'Results in listing comments',
        'Comments refer to the listing. For an archive with several GGUFs, check which file and settings the commenter used.',
      ),
      discussion: neutral(
        'Nostr relays serve the comments',
        'Several relays can keep the same signed comments. More readers mean more requests to the relays that store them. To help serve comments yourself, you can run a relay. Seeding the model torrent only shares the files.',
      ),
    },
  },
];
