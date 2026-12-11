import assert from 'node:assert/strict';
import { test } from 'node:test';
import { generateKeyPairSync, sign } from 'node:crypto';
import { publicKeyFromRaw } from '@libp2p/crypto/keys';
import { peerIdFromPublicKey } from '@libp2p/peer-id';
import { encode } from 'cborg';
import { CID } from 'multiformats/cid';
import { of as ipfsHash } from 'typestub-ipfs-only-hash';
import {
  DiscussionError,
  validateReply,
  validateTarget,
  verifyDiscussionReply,
  verifyDiscussionThread,
  type DiscussionTarget,
} from '../../src/lib/discussion-client-protocol.ts';

// Sign fixtures independently with Node's native Ed25519 implementation. This uses PKC's
// CBOR-listed-properties wire format without requiring its optional SQLite Node runtime.
function identity() {
  const pair = generateKeyPairSync('ed25519');
  const publicKey = pair.publicKey.export({ format: 'der', type: 'spki' }).subarray(-32);
  return { ...pair, publicKeyBytes: publicKey, address: peerIdFromPublicKey(publicKeyFromRaw(publicKey)).toString() };
}
type Signer = ReturnType<typeof identity>;
const publisher = identity();
const reader = identity();
const community = identity();

async function record(signer: Signer, fields: Record<string, unknown>, depth: number, hub = community.address) {
  const publication = { communityPublicKey: hub, timestamp: 1730000000, protocolVersion: '1.0.0', ...fields };
  const comment = {
    ...publication,
    signature: {
      type: 'ed25519',
      publicKey: signer.publicKeyBytes.toString('base64').replace(/=+$/, ''),
      signature: sign(null, encode(publication), signer.privateKey).toString('base64').replace(/=+$/, ''),
      signedPropertyNames: Object.keys(publication),
    },
    depth,
  };
  const raw = JSON.stringify(comment);
  return { comment, raw, cid: await ipfsHash(raw) };
}

async function fixture() {
  const release = await record(
    publisher,
    {
      content: JSON.stringify({ schema: 'modelswarm/release/v0', name: 'fixture/qwen', version: 'v1' }),
    },
    0,
    publisher.address,
  );
  const thread = await record(reader, { crosspost: { cid: release.cid, comment: release.comment } }, 0);
  const target: DiscussionTarget = {
    community: community.address,
    postCid: thread.cid,
    releaseCid: release.cid,
    publisher: publisher.address,
  };
  return { release, thread, target };
}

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
