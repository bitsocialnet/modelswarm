import assert from 'node:assert/strict';
import { test } from 'node:test';
import { maxDiscussionReplies, prependPublishedReply } from '../../src/lib/discussion-snapshot.ts';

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
