import assert from 'node:assert/strict';
import { test } from 'node:test';
import { makeDiscussionFixture as fixture, reader, publisher, record } from './discussion-client-fixture.ts';
import { CID } from 'multiformats/cid';
import { of as ipfsHash } from 'typestub-ipfs-only-hash';
import { DiscussionError, validateReply, validateTarget, verifyDiscussionReply, verifyDiscussionThread } from '../../src/lib/discussion-client-protocol.ts';

test('browser verifies native PKC crosspost and derives reply identity from its signature', async () => {
  const { thread, target } = await fixture();
  validateTarget(target);
  await verifyDiscussionThread(thread.raw, target);
  const text = '\uFEFFNative signed reply';
  const reply = await record(reader, { content: text, parentCid: target.postCid, postCid: target.postCid }, 1);
  assert.deepEqual(await verifyDiscussionReply(reply.raw, reply.cid, target), {
    cid: reply.cid,
    author: reader.address,
    text,
    timestamp: reply.comment.timestamp,
  });
});

test('equivalent CIDv1 selectors accept a native CIDv0 parent without changing association', async () => {
  const { thread, target } = await fixture();
  const reply = await record(reader, { content: 'Same immutable thread', parentCid: target.postCid, postCid: target.postCid }, 1);
  const equivalent = {
    ...target,
    postCid: CID.parse(target.postCid).toV1().toString(),
    releaseCid: CID.parse(target.releaseCid).toV1().toString(),
  };
  await verifyDiscussionThread(thread.raw, equivalent);
  assert.equal((await verifyDiscussionReply(reply.raw, reply.cid, equivalent)).author, reader.address);
});

test('a valid community signature cannot substitute the selected release or publisher', async () => {
  const { release, thread, target } = await fixture();
  await assert.rejects(verifyDiscussionThread(thread.raw, { ...target, publisher: reader.address }), /different community|publisher/);
  const otherRelease = await record(publisher, { content: 'Different release' }, 0, publisher.address);
  const substituted = await record(reader, { crosspost: { cid: otherRelease.cid, comment: otherRelease.comment } }, 0);
  await assert.rejects(verifyDiscussionThread(substituted.raw, { ...target, postCid: substituted.cid }), /selected release/);
  const modified = { ...release.comment, content: 'Tampered release' };
  const forged = await record(reader, { crosspost: { cid: release.cid, comment: modified } }, 0);
  await assert.rejects(verifyDiscussionThread(forged.raw, { ...target, postCid: forged.cid }), /bytes do not match/);
});

test('wrong-thread signed replies, altered bytes and untrusted runtime author labels fail closed', async () => {
  const { target } = await fixture();
  const foreign = await ipfsHash('another thread');
  for (const parentCid of [foreign, 'invalid-cid']) {
    const wrong = await record(reader, { content: 'Foreign reply', parentCid, postCid: target.postCid }, 1);
    await assert.rejects(verifyDiscussionReply(wrong.raw, wrong.cid, target), (error) => error instanceof DiscussionError && /different thread/.test(error.message));
  }
  const reply = await record(reader, { content: 'Signed reply', parentCid: target.postCid, postCid: target.postCid }, 1);
  await assert.rejects(verifyDiscussionReply(`${reply.raw}\n`, reply.cid, target), /bytes do not match/);
  const forged = { ...reply.comment, author: { address: publisher.address } };
  const raw = JSON.stringify(forged);
  await assert.rejects(verifyDiscussionReply(raw, await ipfsHash(raw), target), /author labels/);
});

test('altered signed text cannot establish identity even with its recalculated CID', async () => {
  const { target } = await fixture();
  const reply = await record(reader, { content: 'Original', parentCid: target.postCid, postCid: target.postCid }, 1);
  const raw = JSON.stringify({ ...reply.comment, content: 'Tampered' });
  await assert.rejects(verifyDiscussionReply(raw, await ipfsHash(raw), target), /signature verification failed/);
});

test('reply limit counts UTF-8 bytes and rejects empty or malformed text', () => {
  validateReply('a'.repeat(4096));
  validateReply('🙂'.repeat(1024));
  for (const text of ['', ' \n ', '\ud800', '🙂'.repeat(1025)]) assert.throws(() => validateReply(text), /UTF-8 bytes/);
});

test('an open thread takes signed reports without a release and never stands in for one', async () => {
  const { thread, target } = await fixture();
  const open = await record(reader, { title: 'Runs of any GGUF', content: 'Reply with a run report.' }, 0);
  const selected = { community: target.community, postCid: open.cid };
  validateTarget(selected);
  await verifyDiscussionThread(open.raw, selected);
  const reply = await record(publisher, { content: 'Signed report', parentCid: open.cid, postCid: open.cid }, 1);
  assert.equal((await verifyDiscussionReply(reply.raw, reply.cid, selected)).author, publisher.address);
  await assert.rejects(verifyDiscussionReply(reply.raw, reply.cid, target), /different thread/);
  await assert.rejects(verifyDiscussionThread(thread.raw, { community: target.community, postCid: target.postCid }), /one release/);
  assert.throws(() => validateTarget({ ...selected, publisher: target.publisher }), DiscussionError);
  assert.throws(() => validateTarget({ ...selected, releaseCid: target.releaseCid }), DiscussionError);
});
