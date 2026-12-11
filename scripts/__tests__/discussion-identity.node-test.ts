import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { test } from 'node:test';
import { browserStorage, connectMockDiscussion, makeDiscussionFixture } from './discussion-client-fixture.ts';

const storageKey = 'modelswarm.discussion.identity.v1';
const firstKey = Buffer.alloc(32, 1).toString('base64').replace(/=+$/, '');
const secondKey = Buffer.alloc(32, 2).toString('base64').replace(/=+$/, '');

const createSigner = ({ privateKey } = { privateKey: firstKey }) => ({ privateKey, address: privateKey === firstKey ? 'first' : 'second' });
const makePkc = () => Object.assign(new EventEmitter(), { createSigner, destroy: async () => {} });

test('another tab forgetting or replacing an identity disables sending with the old signer', async (t) => {
  const { storage, signalChange } = browserStorage(t);
  const { target } = await makeDiscussionFixture();
  const otherTab = await connectMockDiscussion(makePkc(), target);
  let invalidations = 0;
  const client = await connectMockDiscussion(makePkc(), target, () => invalidations++);
  try {
    assert.equal(await otherTab.identity(), 'first');
    assert.equal(await client.identity(), 'first');
    await otherTab.forgetIdentity();
    signalChange(storageKey);
    assert.equal(invalidations, 1);
    await assert.rejects(client.reply('draft'), /load a saved browser identity/);
    await otherTab.identity();
    await client.identity();
    await otherTab.importIdentity(secondKey);
    // A click can arrive before the receiving tab processes the storage event.
    await assert.rejects(client.reply('draft'), /load a saved browser identity/);
    assert.equal(invalidations, 2);
    signalChange(storageKey);
    assert.equal(await client.identity(), 'second');
    storage.removeItem(storageKey);
    signalChange(null);
    assert.equal(invalidations, 3);
  } finally {
    await client.close();
    await otherTab.close();
  }
});

test('loading an identity cannot write it back after another tab forgets it', async (t) => {
  const { storage } = browserStorage(t);
  const { target } = await makeDiscussionFixture();
  storage.setItem(storageKey, firstKey);
  let finish = () => {};
  const waiting = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const pkc = Object.assign(makePkc(), {
    createSigner: async (options: { privateKey: string }) => {
      await waiting;
      return createSigner(options);
    },
  });
  const client = await connectMockDiscussion(pkc, target);
  try {
    const loading = client.identity();
    storage.removeItem(storageKey);
    finish();
    await assert.rejects(loading, /saved identity changed/);
    assert.equal(storage.getItem(storageKey), null);
  } finally {
    await client.close();
  }
});

test('reply failures tell readers to check for a publication only after publish was attempted', async (t) => {
  browserStorage(t);
  const { target, thread } = await makeDiscussionFixture();
  let preflightFails = true;
  let attempts = 0;
  const failure = new Error('private SDK diagnostic');
  const observed = Object.assign(new EventEmitter(), {
    updatedAt: 100,
    update: (): void => {
      observed.emit('update');
    },
    stop: async () => {},
  });
  const publication = Object.assign(new EventEmitter(), {
    publish: () => {
      throw failure;
    },
    stop: async () => {},
  });
  const pkc = Object.assign(makePkc(), {
    fetchCid: async () => {
      if (preflightFails) throw failure;
      return { content: thread.raw };
    },
    createComment: async (options: { cid?: string }) => (options.cid ? observed : publication),
  });
  const client = await connectMockDiscussion(pkc, target);
  try {
    await client.identity();
    const send = () => client.reply('draft', { onPublishAttempt: () => attempts++ });
    await assert.rejects(send(), /^Error: Reply was not sent\. Check the RPC endpoint and thread\.$/);
    assert.equal(attempts, 0);
    preflightFails = false;
    await assert.rejects(send(), /^Error: Reply failed\. It may have reached the community\. Refresh before retrying\.$/);
    assert.equal(attempts, 1);
  } finally {
    await client.close();
  }
});
