import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { test } from 'node:test';
import { browserStorage, connectMockDiscussion, makeDiscussionFixture, reader, signedReply } from './discussion-client-fixture.ts';

for (const method of ['load', 'reply'] as const) {
  for (const cancel of ['caller', 'client'] as const) {
    test(`${method} rejects when the ${cancel} cancels during SDK cleanup`, async (t) => {
      browserStorage(t);
      const { target, thread } = await makeDiscussionFixture();
      const text = 'Cleanup test reply';
      const reply = await signedReply(text, target);
      const controller = new AbortController();
      let startCleanup!: () => void;
      let finishCleanup!: () => void;
      const cleanupStarted = new Promise<void>((resolve) => {
        startCleanup = resolve;
      });
      const cleanupFinished = new Promise<void>((resolve) => {
        finishCleanup = resolve;
      });
      const stop = () => {
        startCleanup();
        return cleanupFinished;
      };
      const pkc = Object.assign(new EventEmitter(), {
        fetchCid: async ({ cid }: { cid: string }) => ({ content: cid === target.postCid ? thread.raw : reply.raw }),
        createSigner: async ({ privateKey }: { privateKey: string }) => ({ privateKey, address: reader.address }),
        destroy: async () => {},
        createComment: async ({ cid }: { cid?: string }) => {
          const comment = new EventEmitter();
          if (cid)
            return Object.assign(comment, {
              updatedAt: 1,
              childCount: 0,
              replies: { pages: {}, pageCids: {} },
              update: async () => comment.emit('update'),
              stop,
            });
          return Object.assign(comment, {
            cid: reply.cid,
            raw: { pubsubMessageToPublish: { signature: reply.comment.signature } },
            publish: async () => comment.emit('challengeverification', { challengeSuccess: true }),
            stop,
          });
        },
      });
      const client = await connectMockDiscussion(pkc, target);
      if (method === 'reply') await client.importIdentity(Buffer.alloc(32, 1).toString('base64'));
      const options = { signal: controller.signal, expectedAuthor: reader.address };
      const result = method === 'load' ? client.load(options) : client.reply(text, options);
      await Promise.race([cleanupStarted, result.then(() => assert.fail('operation succeeded before cleanup'))]);
      const closing = cancel === 'client' ? client.close() : controller.abort();
      finishCleanup();
      await assert.rejects(result, /canceled/i);
      await closing;
      await client.close();
    });
  }
}

for (const found of [true, false]) {
  test(`the limit for finding a thread ${found ? 'leaves a longer read of its replies alone' : 'ends the search for it'}`, async (t) => {
    browserStorage(t);
    const { target, thread } = await makeDiscussionFixture();
    const reply = await signedReply('A run that took a while to read', target);
    const finding = new AbortController();
    const comment = Object.assign(new EventEmitter(), {
      updatedAt: 1,
      childCount: 1,
      replies: { pages: { new: { comments: [{ cid: reply.cid }] } }, pageCids: {} },
      update: async () => (found ? comment.emit('update') : finding.abort()),
      stop: async () => {},
    });
    const pkc = Object.assign(new EventEmitter(), {
      fetchCid: async ({ cid }: { cid: string }) => {
        if (cid === target.postCid) return { content: thread.raw };
        finding.abort();
        return { content: reply.raw };
      },
      destroy: async () => {},
      createComment: async () => comment,
    });
    const client = await connectMockDiscussion(pkc, target);
    const result = client.load({ finding: finding.signal });
    if (found) assert.deepEqual([(await result).replies.map((item: { cid: string }) => item.cid), finding.signal.aborted], [[reply.cid], true]);
    else await assert.rejects(result, /canceled/i);
    await client.close();
  });
}
