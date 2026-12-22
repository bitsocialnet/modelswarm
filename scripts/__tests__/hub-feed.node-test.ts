import { test } from 'node:test';
import assert from 'node:assert/strict';
import { savedHubs } from '../../src/data/hubs.ts';
import { accepts, feedItems, ranOn, repliesTo, upvotesAfter, withReplies, withSaved, type HubSnapshot } from '../../src/lib/hub-feed.ts';

const author = '12D3KooWAnQ5KXPm4KsJznawGTHHSoB2p8rUb1wGR8N3uQa8jyHG';
const you = '12D3KooWPScxBcVT3CadVmLrbCKnWg3Ciputo9MYWAz2dU9BEvmJ';
const [saved] = savedHubs;
const reply = (cid: string, text: string, by = author, timestamp = 1800000000) => ({ cid, author: by, text, timestamp, upvotes: 0 });

test('the saved hub fills the feed with its release and both signed runs, newest first', () => {
  const items = feedItems(savedHubs);
  assert.deepEqual(
    items.map(({ kind }) => kind),
    ['run', 'run', 'release'],
  );
  assert.ok(items.every((item, index) => !index || items[index - 1].timestamp >= item.timestamp));
  // The release belongs to the key that signed it, not to the moderator who listed it.
  assert.equal(items[2].author, saved.threads[0].release?.publisher);
  assert.notEqual(items[2].author, saved.threads[0].author);
});

test('a hub accepts a kind of post only when every challenge lets a new reader skip it', () => {
  const open = { exclude: [{ role: ['owner'] }, { publicationType: { reply: true }, rateLimit: 12 }] };
  assert.deepEqual(
    (['post', 'reply', 'vote'] as const).map((kind) => accepts([open], kind)),
    [false, true, false],
  );
  assert.equal(accepts([open, { exclude: [{ publicationType: { reply: true }, postScore: 10 }] }], 'reply'), false);
  assert.equal(accepts([{ exclude: [{ publicationType: { vote: true }, rateLimit: 60 }] }], 'vote'), true);
  assert.equal(accepts([{}], 'vote'), false);
  assert.equal(accepts([], 'vote'), true);
});

test('runs match the hardware that did the work', () => {
  assert.equal(ranOn({ hardware: 'Apple M3 Max · 48 GiB unified memory' }, 'apple'), true);
  assert.equal(ranOn({ hardware: 'Apple M3 Max · CPU (1 thread)' }, 'apple'), false);
  assert.equal(ranOn({ hardware: 'Apple M3 Max · CPU (1 thread)' }, 'cpu'), true);
  assert.equal(ranOn({ hardware: 'GeForce RTX 4090' }, 'nvidia'), true);
  assert.equal(ranOn({ hardware: 'Radeon RX 7900 XTX' }, 'nvidia'), false);
  assert.equal(ranOn({ hardware: 'Radeon RX 7900 XTX' }, 'amd'), true);
});

test('replies to a reader are the ones that cite their key or answer their thread', () => {
  const asked: HubSnapshot = {
    ...saved,
    threads: [
      { ...saved.threads[0], replies: [reply('a', `@${you} about your run QmX\n\nWhich settings?`), reply('b', 'Unrelated'), reply('c', 'My own', you)] },
      { cid: 'mine', hub: saved.address, author: you, timestamp: 1, title: 'A question', upvotes: 0, replies: [reply('d', 'An answer')] },
    ],
  };
  assert.deepEqual(
    repliesTo(feedItems([asked]), you).map(({ id }) => id),
    ['a', 'd'],
  );
});

test('saved copies stand in only for posts the hub still lists', () => {
  const [thread] = saved.threads;
  const [lost, removed] = thread.replies;
  const cids = (hub: HubSnapshot) => hub.threads.map(({ cid, replies }) => [cid, replies.map((reply) => reply.cid)]);
  const read = { ...saved, threads: [{ ...thread, replies: [] }], skipped: [lost.cid, 'never saved'] };
  const merged = withSaved(read, saved);
  assert.deepEqual([cids(merged), merged.skipped], [[[thread.cid, [lost.cid]]], ['never saved']]);
  assert.ok(!cids(merged).flat(2).includes(removed.cid));
  assert.deepEqual(cids(withSaved({ ...saved, threads: [], skipped: [thread.cid] }, saved)), cids(saved));
  assert.equal(withSaved(read, undefined), read);
});

test('a vote is counted once, whether or not the hub has counted it yet', () => {
  const vote = { on: true, before: 3, after: 4 };
  assert.deepEqual(
    [3, 4, 6].map((listed) => upvotesAfter(listed, vote)),
    [4, 4, 6],
  );
  assert.equal(upvotesAfter(4, { on: false, before: 4, after: 3 }), 3);
  assert.equal(upvotesAfter(2, undefined), 2);
});

test('a reply sent from this page stays in the feed until the hub lists it, then shows once', () => {
  const thread = saved.threads[0].cid;
  const { upvotes: _, ...mine } = reply('new', 'Works here', you);
  const posted = [{ thread, reply: mine }];
  const count = (hub: HubSnapshot) => withReplies(hub, posted).threads[0].replies.filter(({ cid }) => cid === 'new').length;
  assert.equal(count(saved), 1);
  assert.equal(count(withReplies(saved, posted)), 1);
});
