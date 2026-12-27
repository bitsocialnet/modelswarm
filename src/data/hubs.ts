import type { HubSnapshot } from '../lib/hub-feed.ts';
import { defaultHub } from '../lib/social-state.ts';
import { curatedThreads } from './curated-threads.ts';
import thread from './qwen-thread.json' with { type: 'json' };
import release from './demo-release.json' with { type: 'json' };

// A release of several files has one thread and one entry for each file.
const curated = new Map(curatedThreads.filter(({ community }) => community === defaultHub).map((entry) => [entry.postCid, entry]));

// What the bundled hub held when its threads were saved. It shows at once and stays readable while the hub is
// unreachable. Every field was read from the hub's signed records. The oldest copy dates them all.
export const savedAt = [thread, ...curated.values()].map(({ observedAt }) => observedAt).toSorted()[0];
export const savedHubs: HubSnapshot[] = [
  {
    address: defaultHub,
    title: 'ModelSwarm • Run reports',
    description: 'Share how a release ran on your hardware. Include your runtime, memory and settings. Never post credentials or private data.',
    rules: ['Only maintainers can list releases. You can reply to a release up to 12 times an hour.'],
    votes: false,
    posts: false,
    complete: true,
    skipped: [],
    threads: [
      {
        cid: thread.postCid,
        hub: thread.community,
        author: '12D3KooWAnQ5KXPm4KsJznawGTHHSoB2p8rUb1wGR8N3uQa8jyHG',
        timestamp: 1797076399,
        release: { cid: thread.releaseCid, publisher: thread.publisher, name: 'modelswarm/qwen2.5-0.5b-instruct-gguf', version: release.version, timestamp: 1795699670 },
        upvotes: 0,
        replies: thread.replies.map((reply) => ({ ...reply, upvotes: 0 })),
      },
      ...Array.from(curated.values(), ({ postCid, community, author, timestamp, releaseCid, publisher, release: { name, version, timestamp: signedAt }, replies }) => ({
        cid: postCid,
        hub: community,
        author,
        timestamp,
        release: { cid: releaseCid, publisher, name, version, timestamp: signedAt },
        upvotes: 0,
        replies: replies.map((reply) => ({ ...reply, upvotes: 0 })),
      })),
    ],
  },
];
