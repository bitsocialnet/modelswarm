import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { maxDiscussionReplies, prependPublishedReply, readDiscussionReplies } from '../../src/lib/discussion-snapshot.ts';

const reply = (timestamp: number) => ({ cid: String(timestamp), author: 'publisher', text: 'Reply', timestamp });

test('a newly published reply appears first and keeps the existing new-page order', () => {
  const snapshot = { replies: [reply(3), reply(2), reply(1)], truncated: false };
  assert.deepEqual(prependPublishedReply(snapshot, reply(4)), { replies: [reply(4), ...snapshot.replies], truncated: false });
});

test('publishing at the reply limit displaces the oldest reply only for a new CID', () => {
  const replies = Array.from({ length: maxDiscussionReplies }, (_, i) => reply(maxDiscussionReplies - i));
  const snapshot = { replies, truncated: false };
  const newest = reply(maxDiscussionReplies + 1);
  assert.deepEqual(prependPublishedReply(snapshot, newest), { replies: [newest, ...replies.slice(0, -1)], truncated: true });

  const duplicate = { ...replies[1] };
  const expected = [duplicate, replies[0], ...replies.slice(2)];
  assert.deepEqual(prependPublishedReply(snapshot, duplicate), { replies: expected, truncated: false });
  assert.deepEqual(prependPublishedReply({ replies, truncated: true }, duplicate), { replies: expected, truncated: true });
});

const page = (...cids: string[]) => ({ comments: cids.map((cid) => ({ cid })) });
// Real pages repeat each signed record.
const full = (from: number, to: number, content = (n: number) => `Reply ${n}`) => ({
  comments: Array.from({ length: from - to + 1 }, (_, i) => ({ cid: String(from - i), raw: { comment: { n: from - i, content: content(from - i) } } })),
});
const verifyRecord = async (raw: string) => {
  const { n, content } = JSON.parse(raw);
  return { ...reply(n), text: content };
};
const noFetch = async (cid: string): Promise<string> => assert.fail(`unexpected request for ${cid}`);
const scan = {
  pages: {},
  pageCids: {},
  getPage: async (cid: string): Promise<ReturnType<typeof page>> => assert.fail(`unexpected page ${cid}`),
  fetchRecord: async (cid: string) => cid,
  verifyReply: async (raw: string) => reply(Number(raw)),
  signal: new AbortController().signal,
  timeoutMs: 45_000,
};

test('best-only preloaded and linked pages return verified replies newest first', async () => {
  const pages = { best: { ...page('1', '3'), nextCid: 'next' } };
  const getPage = async (cid: string) => {
    assert.equal(cid, 'next');
    return page('3', '2');
  };
  const result = await readDiscussionReplies({ ...scan, pages, getPage, childCount: 3 });
  assert.deepEqual(result, { replies: [reply(3), reply(2), reply(1)], truncated: false });
});

test('prefer an advertised new page CID over a preloaded best page', async () => {
  const getPage = async (cid: string) => {
    assert.equal(cid, 'new-page');
    return page('4', '2');
  };
  const result = await readDiscussionReplies({ ...scan, pages: { best: page('1') }, pageCids: { new: 'new-page' }, getPage });
  assert.deepEqual(result, { replies: [reply(4), reply(2)], truncated: false });
});

test('an unreadable reply preserves verified replies on both sides and marks the list partial', async () => {
  const fetchRecord = async (cid: string) => {
    if (cid === '2') throw new Error('CID unavailable');
    return cid;
  };
  const pages = { new: { ...page('3', '2'), nextCid: 'more' } };
  const getPage = async () => page('1');
  const result = await readDiscussionReplies({ ...scan, pages, getPage, fetchRecord });
  assert.deepEqual(result, { replies: [reply(3), reply(1)], truncated: true });
});

test('three invalid records do not exhaust the transport failure budget or hide a later valid reply', async () => {
  const verifyReply = async (raw: string) => {
    if (raw !== '4') throw new Error('Invalid signature');
    return reply(4);
  };
  const result = await readDiscussionReplies({ ...scan, pages: { new: page('1', '2', '3', '4') }, verifyReply });
  assert.deepEqual(result, { replies: [reply(4)], truncated: true });
});

test('a failed next page preserves verified replies and failed CID reads are bounded', async () => {
  const pages = { new: { ...page('1'), nextCid: 'missing' } };
  const getPage = async () => {
    throw new Error('page unavailable');
  };
  assert.deepEqual(await readDiscussionReplies({ ...scan, pages, getPage }), { replies: [reply(1)], truncated: true });

  let attempts = 0;
  const fetchRecord = async () => {
    attempts++;
    throw new Error('timed out');
  };
  const failures = await readDiscussionReplies({ ...scan, pages: { best: page('1', '2', '3', '4') }, fetchRecord });
  assert.deepEqual(failures, { replies: [], truncated: true });
  assert.equal(attempts, 3);
});

test('only a thread known to have no children reports a complete empty list without reply pages', async () => {
  assert.deepEqual(await readDiscussionReplies({ ...scan, childCount: 0 }), { replies: [], truncated: false });
  for (const childCount of [2, undefined]) {
    assert.deepEqual(await readDiscussionReplies({ ...scan, childCount }), { replies: [], truncated: true });
  }
  assert.deepEqual(await readDiscussionReplies({ ...scan, pages: { best: page('1') }, childCount: 2 }), { replies: [reply(1)], truncated: true });
});

test('a long thread is read across its pages without a request for each reply', async () => {
  const linked: Record<string, object> = { second: { ...full(100, 51), nextCid: 'third' }, third: full(50, 1) };
  const getPage = async (cid: string) => linked[cid] as ReturnType<typeof full>;
  const pages = { new: { ...full(150, 101), nextCid: 'second' } };
  const result = await readDiscussionReplies({ ...scan, pages, getPage, fetchRecord: noFetch, verifyReply: verifyRecord, childCount: 150 });
  assert.equal(result.truncated, false);
  assert.deepEqual(
    result.replies.map(({ timestamp }) => timestamp),
    Array.from({ length: 150 }, (_, i) => 150 - i),
  );
});

test('runs of one file are found behind any number of runs of other files', async () => {
  const content = (n: number) => (n % 500 === 1 ? 'ours' : 'another file');
  const pages = { new: { ...full(3000, 1501, content), nextCid: 'older' } };
  const getPage = async () => full(1500, 1, content);
  let checked = 0;
  const verifyReply = async (raw: string) => {
    checked++;
    return verifyRecord(raw);
  };
  const wanted = (text: string) => text === 'ours';
  const result = await readDiscussionReplies({ ...scan, pages, getPage, fetchRecord: noFetch, verifyReply, wanted, childCount: 3000 });
  assert.deepEqual([result.replies.map(({ timestamp }) => timestamp), result.truncated], [[2501, 2001, 1501, 1001, 501, 1], false]);
  assert.equal(checked, 6);
  // A page without the records still works, and what does not match is not counted as missing.
  const bare = await readDiscussionReplies({
    ...scan,
    pages: { new: page('2', '1') },
    fetchRecord: async (cid) => JSON.stringify({ n: Number(cid), content: content(Number(cid)) }),
    verifyReply: verifyRecord,
    wanted,
    childCount: 2,
  });
  assert.deepEqual([bare.replies.length, bare.truncated], [1, false]);
});

test('a record the hub changed is fetched again before it is left out', async () => {
  const verifyReply = async (raw: string) => {
    if (raw.includes('changed')) throw new Error('CID mismatch');
    return verifyRecord(raw);
  };
  const pages = { new: full(1, 1, () => 'changed') };
  const fetchRecord = async () => JSON.stringify({ n: 1, content: 'signed' });
  assert.deepEqual(await readDiscussionReplies({ ...scan, pages, fetchRecord, verifyReply }), { replies: [{ ...reply(1), text: 'signed' }], truncated: false });
});

test('the replies a thread carries are used when its newest page cannot be read', async () => {
  const getPage = async (cid: string) => {
    if (cid === 'newest') throw new Error('page unavailable');
    return page('1');
  };
  const pages = { best: { ...page('2', '3'), nextCid: 'more' } };
  assert.deepEqual(await readDiscussionReplies({ ...scan, pages, pageCids: { new: 'newest' }, getPage }), { replies: [reply(3), reply(2), reply(1)], truncated: true });
});

test('cancellation during a page or reply read rejects the entire load', async () => {
  for (const stage of ['page', 'reply']) {
    const controller = new AbortController();
    const abort = async () => {
      controller.abort();
      throw new Error('SDK read stopped');
    };
    const source = stage === 'page' ? { pageCids: { new: 'page' }, getPage: abort } : { pages: { new: page('1') }, fetchRecord: abort };
    await assert.rejects(readDiscussionReplies({ ...scan, ...source, signal: controller.signal }), { name: 'AbortError' });
  }
});

test('the shared scan deadline interrupts the pending read and retains previously verified replies', async () => {
  const stages: string[] = [];
  const fetchRecord = async (cid: string, signal: AbortSignal) => {
    stages.push('fetch ' + cid);
    if (cid === '2') await delay(250, undefined, { signal });
    return cid;
  };
  const verifyReply = async (raw: string) => {
    stages.push('verify ' + raw);
    return reply(Number(raw));
  };
  const result = await readDiscussionReplies({ ...scan, pages: { new: page('3', '2', '1') }, timeoutMs: 10, fetchRecord, verifyReply });
  assert.deepEqual(stages, ['fetch 3', 'verify 3', 'fetch 2']);
  assert.deepEqual(result, { replies: [reply(3)], truncated: true });
});
