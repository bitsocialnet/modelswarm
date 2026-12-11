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
