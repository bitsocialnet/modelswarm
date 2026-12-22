import { EventEmitter } from 'node:events';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { HubSnapshot } from '../../src/lib/hub-feed.ts';
import { defaultHub } from '../../src/lib/social-state.ts';
import {
  browserStorage,
  community,
  lastPkcOptions,
  makeDiscussionFixture,
  publisher,
  reader,
  readMockHubs,
  record,
  sendMockVote,
  signedReply,
} from './discussion-client-fixture.ts';

type Page = { comments: object[]; nextCid?: string };
const signal = () => AbortSignal.timeout(5000);

function hubWith(pages: Record<string, Page>, fields: object = {}) {
  const hub = Object.assign(new EventEmitter(), {
    updatedAt: 1,
    title: ' Local models ',
    challenges: [],
    posts: { pages, pageCids: {}, getPage: async () => assert.fail('The page is already here') },
    update: async () => void hub.emit('update'),
    stop: async () => {},
    ...fields,
  });
  return hub;
}

const mockPkc = (
  createCommunity: (options: { publicKey: string }) => object,
  fetchCid = async (_options: { cid: string }): Promise<{ content: string }> => assert.fail('Nothing to fetch'),
) => Object.assign(new EventEmitter(), { createCommunity: async (options: { publicKey: string }) => createCommunity(options), fetchCid, destroy: async () => {} });

async function read(pkc: object, addresses = [community.address]) {
  const hubs: HubSnapshot[] = [];
  await readMockHubs(pkc, addresses, 'peers', signal(), (hub: HubSnapshot) => hubs.push(hub));
  return hubs;
}

test('a hub is read with its releases, posts and replies, each checked against its CID and signature', async (t) => {
  browserStorage(t);
  const { thread, release, target } = await makeDiscussionFixture();
  const reply = await signedReply('Works here', target);
  const forged = { ...reply.comment, content: 'Changed by the hub' };
  const question = await record(reader, { title: 'Which file?', content: 'I have 8 GB.' }, 0);
  const hub = hubWith({
    new: {
      comments: [
        {
          cid: thread.cid,
          raw: { comment: thread.comment },
          upvoteCount: 3,
          replies: {
            pages: {
              new: {
                comments: [
                  { cid: reply.cid, raw: { comment: reply.comment }, upvoteCount: 1 },
                  { cid: reply.cid, raw: { comment: forged }, removed: true },
                ],
              },
            },
          },
        },
        { cid: question.cid, raw: { comment: question.comment }, upvoteCount: -4 },
      ],
    },
  });
  const [snapshot] = await read(mockPkc(() => hub));
  assert.equal(snapshot.title, 'Local models');
  assert.equal(snapshot.complete, true);
  assert.deepEqual(snapshot.threads, [
    {
      cid: thread.cid,
      hub: community.address,
      author: reader.address,
      timestamp: 1730000000,
      release: { cid: release.cid, publisher: publisher.address, name: 'fixture/qwen', version: 'v1', timestamp: 1730000000 },
      upvotes: 3,
      replies: [{ cid: reply.cid, author: reader.address, text: 'Works here', timestamp: 1730000000, upvotes: 1 }],
    },
    { cid: question.cid, hub: community.address, author: reader.address, timestamp: 1730000000, title: 'Which file?', text: 'I have 8 GB.', upvotes: 0, replies: [] },
  ]);
});

test('text a hub changed is replaced by the signed record or left out', async (t) => {
  browserStorage(t);
  const question = await record(reader, { content: 'What I wrote' }, 0);
  const page = { new: { comments: [{ cid: question.cid, raw: { comment: { ...question.comment, content: 'What the hub says I wrote' } } }] } };
  const [fetched] = await read(
    mockPkc(
      () => hubWith(page),
      async () => ({ content: question.raw }),
    ),
  );
  assert.equal(fetched.threads[0].text, 'What I wrote');
  const [missing] = await read(
    mockPkc(
      () => hubWith(page),
      async () => {
        throw new Error('Not found');
      },
    ),
  );
  assert.deepEqual([missing.threads, missing.complete], [[], false]);
});

test('a release listed from a profile its signer does not own is not shown as theirs', async (t) => {
  browserStorage(t);
  const content = JSON.stringify({ schema: 'modelswarm/release/v0', name: 'fixture/qwen', version: 'v1' });
  const release = await record(reader, { content }, 0, publisher.address);
  const thread = await record(reader, { crosspost: { cid: release.cid, comment: release.comment } }, 0);
  const pkc = mockPkc(
    () => hubWith({ new: { comments: [{ cid: thread.cid, raw: { comment: thread.comment } }] } }),
    async () => ({ content: thread.raw }),
  );
  const [snapshot] = await read(pkc);
  assert.deepEqual(snapshot.threads, []);
});

test('one unreachable hub does not hide the others, and only added hubs ask the Bitsocial routers', async (t) => {
  browserStorage(t);
  const pkc = mockPkc(({ publicKey }) => {
    if (publicKey === reader.address) throw new Error('Not found');
    return hubWith({});
  });
  assert.deepEqual(
    (await read(pkc, [reader.address, community.address])).map(({ address }) => address),
    [community.address],
  );
  const routers = lastPkcOptions?.httpRoutersOptions;
  assert.ok(Array.isArray(routers) && routers.includes('https://peers.forumindex.com'));
  await read(pkc, [defaultHub]);
  assert.deepEqual(lastPkcOptions?.httpRoutersOptions, ['https://delegated-ipfs.dev']);
});

function voting(outcome: { challengeSuccess: boolean }) {
  const sent: object[] = [];
  const pkc = Object.assign(new EventEmitter(), {
    createSigner: async (key?: { privateKey: string }) => ({ privateKey: key?.privateKey ?? 'A'.repeat(43), address: reader.address }),
    createVote: async (options: object) => {
      sent.push(options);
      const vote = Object.assign(new EventEmitter(), { publish: async () => void vote.emit('challengeverification', outcome), stop: async () => {} });
      return vote;
    },
    destroy: async () => {},
  });
  return { pkc, sent };
}

test('an upvote is signed with the saved key and reports what the hub decided', async (t) => {
  const { storage } = browserStorage(t);
  const { target } = await makeDiscussionFixture();
  const { pkc, sent } = voting({ challengeSuccess: true });
  await sendMockVote(pkc, target.community, target.postCid, 1, signal());
  const key = storage.getItem('modelswarm.discussion.identity.v1');
  assert.equal(key, 'A'.repeat(43));
  await sendMockVote(pkc, target.community, target.postCid, 0, signal());
  assert.deepEqual(
    sent.map((vote) => ({ ...vote, signer: undefined })),
    [1, 0].map((vote) => ({ signer: undefined, communityPublicKey: target.community, commentCid: target.postCid, vote })),
  );
  assert.equal(storage.getItem('modelswarm.discussion.identity.v1'), key);
  await assert.rejects(sendMockVote(voting({ challengeSuccess: false }).pkc, target.community, target.postCid, 1, signal()), /The hub rejected this vote/);
});

test('a shared gateway never signs a vote', async (t) => {
  browserStorage(t, '/ipfs/bafy/');
  const { target } = await makeDiscussionFixture();
  const { pkc, sent } = voting({ challengeSuccess: true });
  await assert.rejects(sendMockVote(pkc, target.community, target.postCid, 1, signal()));
  assert.deepEqual(sent, []);
});
