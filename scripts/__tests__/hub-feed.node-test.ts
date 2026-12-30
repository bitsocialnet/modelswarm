import { test } from 'node:test';
import assert from 'node:assert/strict';
import { curatedThreads } from '../../src/data/curated-threads.ts';
import { savedHubs } from '../../src/data/hubs.ts';
import { projectCopy, reportedFile } from '../../src/lib/bundled-hub.ts';
import {
  accepts,
  allReplies,
  feedItems,
  ranOn,
  repliesTo,
  runsOf,
  tally,
  threadHub,
  unlisted,
  upvotesAfter,
  withReplies,
  withSaved,
  type HubSnapshot,
} from '../../src/lib/hub-feed.ts';

const author = '12D3KooWAnQ5KXPm4KsJznawGTHHSoB2p8rUb1wGR8N3uQa8jyHG';
const you = '12D3KooWPScxBcVT3CadVmLrbCKnWg3Ciputo9MYWAz2dU9BEvmJ';
// The Qwen thread alone, so that connecting curated files to the hub does not change these tests.
const saved: HubSnapshot = { ...savedHubs[0], threads: savedHubs[0].threads.slice(0, 1) };
const reply = (cid: string, text: string, by = author, timestamp = 1800000000) => ({ cid, author: by, text, timestamp, upvotes: 0 });

test('the saved hub fills the feed with its release and both signed runs, newest first', () => {
  const items = feedItems([saved]);
  assert.deepEqual(
    items.map(({ kind }) => kind),
    ['run', 'run', 'release'],
  );
  assert.ok(items.every((item, index) => !index || items[index - 1].timestamp >= item.timestamp));
  // The release belongs to the key that signed it, not to the moderator who listed it.
  assert.equal(items[2].author, saved.threads[0].release?.publisher);
  assert.notEqual(items[2].author, saved.threads[0].author);
});

test('runs of one file come from every read, once each and newest first', () => {
  const { cid, replies } = saved.threads[0];
  const [run] = feedItems([saved]).filter((item) => item.kind === 'run');
  const older = { ...reply('older', run.thread.replies[0].text), timestamp: 1 };
  const other = reply('other', run.thread.replies[0].text.replaceAll(run.file.sha256, 'a'.repeat(64)));
  const thread = threadHub(saved.address, cid, [other, older, ...replies]);
  const runs = runsOf([saved, thread], new Set([run.file.sha256]));
  assert.deepEqual(
    runs.map(({ id }) => id),
    [...replies.toSorted((x, y) => y.timestamp - x.timestamp).map((item) => item.cid), 'older'],
  );
  assert.equal(runsOf([thread], new Set(['a'.repeat(64)]))[0].id, 'other');
  assert.deepEqual(runsOf([saved, thread], new Set()), []);
});

test('only the project’s own key marks a release as its copy of a catalogue model', () => {
  const { release } = saved.threads[0];
  assert.ok(release);
  const name = 'unsloth/SmolLM2-360M-Instruct-GGUF';
  assert.equal(projectCopy({ publisher: release.publisher, name })?.repo, name);
  assert.equal(projectCopy({ publisher: author, name }), undefined);
  // The Qwen release carries the project's name and stays news.
  assert.equal(projectCopy(release), undefined);
});

test('every curated thread names bundled files and appears once in the saved hub', () => {
  for (const { file } of curatedThreads) assert.ok(reportedFile(file)?.file.curated, file.path);
  const wired = curatedThreads.filter(({ community }) => community === saved.address).map(({ postCid }) => postCid);
  assert.deepEqual(new Set(savedHubs[0].threads.slice(1).map(({ cid }) => cid)), new Set(wired));
  assert.equal(new Set(savedHubs[0].threads.map(({ cid }) => cid)).size, savedHubs[0].threads.length);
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

test('starting a thread is not counted as a reply', () => {
  const asked: HubSnapshot = {
    ...saved,
    threads: [...saved.threads, { cid: 'mine', hub: saved.address, author: you, timestamp: 1, title: 'A question', upvotes: 0, replies: [reply('d', 'Thanks', you)] }],
  };
  const by = (address: string) => tally(feedItems([asked]).filter(({ author }) => author === address));
  assert.deepEqual(tally(feedItems([asked])), { release: 1, run: 2, thread: 1, reply: 1 });
  assert.deepEqual([by(you).thread, by(you).reply], [1, 1]);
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

test('a partial read keeps the saved replies it did not reach, and a full read drops what the hub removed', () => {
  const [thread] = saved.threads;
  const [older, other] = thread.replies;
  const fresh = reply('new', 'Works here');
  const ids = (replies: readonly { cid: string }[]) => replies.map(({ cid }) => cid);
  const read = { ...thread, replies: [fresh, older] };
  assert.deepEqual(ids(allReplies({ ...read, partial: true }, thread.replies)), ['new', older.cid, other.cid]);
  assert.deepEqual(ids(allReplies(read, thread.replies)), ['new', older.cid]);
  assert.deepEqual(ids(allReplies({ replies: [], partial: true }, thread.replies)), ids(thread.replies));
  // The feed does the same, and shows a reply once when the hub also reports it as skipped.
  const merged = withSaved({ ...saved, threads: [{ ...read, partial: true }], skipped: [other.cid] }, saved);
  assert.deepEqual([ids(merged.threads[0].replies), merged.skipped], [['new', older.cid, other.cid], []]);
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

test('a reply the hub has listed and then removed does not come back', () => {
  const thread = saved.threads[0].cid;
  const { upvotes: _, ...mine } = reply('new', 'Works here', you);
  const posted = [{ thread, reply: mine }];
  assert.deepEqual(unlisted(posted, saved), posted);
  assert.deepEqual(unlisted(posted, { ...saved, threads: [{ ...saved.threads[0], cid: 'another thread', replies: [{ ...mine, upvotes: 0 }] }] }), posted);
  const listed = withReplies(saved, posted);
  assert.deepEqual(unlisted(posted, listed), []);
  assert.equal(withReplies(saved, unlisted(posted, listed)), saved);
});
