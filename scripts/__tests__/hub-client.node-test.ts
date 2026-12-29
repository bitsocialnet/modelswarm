import { EventEmitter } from 'node:events';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { HubSnapshot } from '../../src/lib/hub-feed.ts';
import { addressForKey } from '../../src/lib/discussion-client-protocol.ts';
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
  assert.deepEqual([missing.threads, missing.skipped], [[], [question.cid]]);
});

test('a thread says when the hub has more replies than were read', async (t) => {
  browserStorage(t);
  const { thread, target } = await makeDiscussionFixture();
  const reply = await signedReply('Works here', target);
  const comments = [{ cid: reply.cid, raw: { comment: reply.comment } }];
  const partial = async (replies: object | undefined) => {
    const [hub] = await read(mockPkc(() => hubWith({ new: { comments: [{ cid: thread.cid, raw: { comment: thread.comment }, replies }] } })));
    assert.equal(hub.complete, !hub.threads[0].partial);
    return [hub.threads[0].replies.length, hub.threads[0].partial];
  };
  assert.deepEqual(await partial(undefined), [0, undefined]);
  assert.deepEqual(await partial({ pages: { new: { comments } } }), [1, undefined]);
  assert.deepEqual(await partial({ pages: { new: { comments, nextCid: 'older' } } }), [1, true]);
  assert.deepEqual(await partial({ pages: {}, pageCids: { new: 'not carried' } }), [0, true]);
  assert.deepEqual(await partial({ pages: { new: { comments: Array.from({ length: 201 }, () => ({ ...comments[0] })) } } }), [200, true]);
});

test('a new run of an old release is read before older posts, however many threads the hub has', async (t) => {
  browserStorage(t);
  const { thread, target } = await makeDiscussionFixture();
  const old = await signedReply('An early reply', target);
  const run = await signedReply('Ran it today', target, { timestamp: 1730009999 });
  const busy = { pages: { new: { comments: [old, run].map(({ cid, comment }) => ({ cid, raw: { comment } })) } } };
  const questions = await Promise.all(Array.from({ length: 60 }, (_, index) => record(reader, { content: `Question ${index}`, timestamp: 1730000001 + index }, 0)));
  const comments = [
    ...questions.toReversed().map(({ cid, comment }) => ({ cid, raw: { comment } })),
    { cid: thread.cid, raw: { comment: thread.comment }, replies: busy },
  ];
  const [hub] = await read(mockPkc(() => hubWith({ new: { comments } })));
  assert.equal(hub.threads.length, 60);
  assert.deepEqual([hub.threads[0].cid, hub.threads[0].replies.map(({ text }) => text)], [thread.cid, ['Ran it today', 'An early reply']]);
  assert.deepEqual(hub.skipped, [questions[0].cid]);
});

test('replies that cannot be shown leave room for the ones that can', async (t) => {
  browserStorage(t);
  const { thread, target } = await makeDiscussionFixture();
  const report = await signedReply('Works here', target);
  const elsewhere = await signedReply('About another post', { ...target, postCid: target.releaseCid }, { timestamp: 1730009999 });
  const picture = await record(reader, { link: 'https://example.com/a.png', timestamp: 1730000001 }, 0);
  const many = Array.from({ length: 200 }, () => ({ cid: elsewhere.cid, raw: { comment: elsewhere.comment } }));
  const comments = [
    { cid: picture.cid, raw: { comment: picture.comment }, replies: { pages: { new: { comments: many } } } },
    { cid: thread.cid, raw: { comment: thread.comment }, replies: { pages: { new: { comments: [...many, { cid: report.cid, raw: { comment: report.comment } }] } } } },
  ];
  const [hub] = await read(
    mockPkc(
      () => hubWith({ new: { comments } }),
      async () => ({ content: '{}' }),
    ),
  );
  assert.deepEqual(
    hub.threads.map(({ cid, replies, partial }) => [cid, replies.map(({ text }) => text), partial]),
    [[thread.cid, ['Works here'], undefined]],
  );
});

test('the newest posts are read, whatever order the hub carries them in', async (t) => {
  browserStorage(t);
  const [older, newer] = [await record(reader, { content: 'Older' }, 0), await record(reader, { content: 'Newer', timestamp: 1730000001 }, 0)];
  const item = ({ cid, comment }: typeof older) => ({ cid, raw: { comment } });
  const hot = { comments: [item(older), item(newer)] };
  const texts = async (hub: object) => (await read(mockPkc(() => hub)))[0].threads.map(({ text }) => text);
  assert.deepEqual(await texts(hubWith({ hot })), ['Newer', 'Older']);

  // The hot page is partial, so the hub's own list of new posts decides what is on screen.
  const asked: string[] = [];
  const listed = (getPage: () => Promise<Page>) =>
    hubWith(
      { hot: { ...hot, nextCid: 'more' } },
      { posts: { pages: { hot: { ...hot, nextCid: 'more' } }, pageCids: { new: 'newest' }, getPage: async ({ cid }: { cid: string }) => (asked.push(cid), getPage()) } },
    );
  assert.deepEqual(await texts(listed(async () => ({ comments: [item(newer)] }))), ['Newer']);
  assert.deepEqual(asked, ['newest']);
  assert.deepEqual(await texts(listed(async () => Promise.reject(new Error('Not found')))), ['Newer', 'Older']);
});

test('a post dated in the future is left out, so it cannot stay on top of the feed', async (t) => {
  browserStorage(t);
  const { thread, target } = await makeDiscussionFixture();
  const tomorrow = Math.floor(Date.now() / 1000) + 86_400;
  const question = await record(reader, { content: 'From tomorrow', timestamp: tomorrow }, 0);
  const reply = await signedReply('Also from tomorrow', target, { timestamp: tomorrow });
  const replies = { pages: { new: { comments: [{ cid: reply.cid, raw: { comment: reply.comment } }] } } };
  const comments = [
    { cid: question.cid, raw: { comment: question.comment } },
    { cid: thread.cid, raw: { comment: thread.comment }, replies },
  ];
  const [hub] = await read(mockPkc(() => hubWith({ new: { comments } })));
  assert.deepEqual([hub.threads.map(({ cid, replies }) => [cid, replies.length]), new Set(hub.skipped)], [[[thread.cid, 0]], new Set([question.cid, reply.cid])]);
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

test('one unreachable hub does not hide the others', async (t) => {
  browserStorage(t);
  const pkc = mockPkc(({ publicKey }) => {
    if (publicKey === reader.address) throw new Error('Not found');
    return hubWith({});
  });
  assert.deepEqual(
    (await read(pkc, [reader.address, community.address])).map(({ address }) => address),
    [community.address],
  );
});

test('the ModelSwarm hub is looked up on the public IPFS router and on the Bitsocial routers', async (t) => {
  browserStorage(t);
  await read(
    mockPkc(() => hubWith({})),
    [defaultHub],
  );
  assert.deepEqual(lastPkcOptions?.httpRoutersOptions, [
    'https://delegated-ipfs.dev',
    'https://peers.pleb.bot',
    'https://routing.lol',
    'https://peers.forumindex.com',
    'https://peers.plebpubsub.xyz',
    'https://routerofbitsocial.xyz',
    'https://bsotracker.online',
  ]);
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
  const voter = await sendMockVote(pkc, target.community, target.postCid, 1, signal());
  const key = storage.getItem('modelswarm.discussion.identity.v1');
  assert.equal(key, 'A'.repeat(43));
  assert.equal(voter, addressForKey(key));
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
