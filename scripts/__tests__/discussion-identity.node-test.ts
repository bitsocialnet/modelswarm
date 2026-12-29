import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { isSharedGatewayPath } from '../../src/lib/discussion-origin.ts';
import { defaultNetwork } from '../../src/lib/social-state.ts';
import { browserStorage, connectMockDiscussion, lastPkcOptions, makeDiscussionFixture, readMockGateway } from './discussion-client-fixture.ts';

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
    assert.equal(await otherTab.identity('create'), 'first');
    assert.equal(await client.identity('preview'), 'first');
    await otherTab.forgetIdentity();
    signalChange(storageKey);
    assert.equal(invalidations, 1);
    await assert.rejects(client.reply('draft', { expectedAuthor: 'first' }), /load a saved browser identity/);
    await otherTab.identity('create');
    await client.identity('preview');
    await otherTab.importIdentity(secondKey);
    // A click can arrive before the receiving tab processes the storage event.
    await assert.rejects(client.reply('draft', { expectedAuthor: 'first' }), /load a saved browser identity/);
    assert.equal(invalidations, 2);
    signalChange(storageKey);
    assert.equal(await client.identity('preview'), 'second');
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
    const loading = client.identity('preview');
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
    const author = await client.identity('create');
    const send = () => client.reply('draft', { expectedAuthor: author, onPublishAttempt: () => attempts++ });
    await assert.rejects(send(), /^Error: Reply was not sent\. Check the RPC endpoint and thread\.$/);
    assert.equal(attempts, 0);
    preflightFails = false;
    await assert.rejects(send(), /^Error: Reply failed\. It may have reached the community\. Refresh before retrying\.$/);
    assert.equal(attempts, 1);
  } finally {
    await client.close();
  }
});

test('public readers use peer discovery without a saved signing identity or a remote RPC server', async (t) => {
  const { storage } = browserStorage(t);
  const { target, thread } = await makeDiscussionFixture();
  const observed = Object.assign(new EventEmitter(), {
    updatedAt: 100,
    childCount: 0,
    replies: { pages: {}, pageCids: {} },
    update: () => {
      observed.emit('update');
    },
    stop: async () => {},
  });
  const pkc = Object.assign(makePkc(), {
    fetchCid: async () => ({ content: thread.raw }),
    createComment: async () => observed,
  });
  const client = await connectMockDiscussion(pkc, target, undefined, null);
  try {
    const clients = lastPkcOptions?.libp2pJsClientsOptions;
    assert.ok(Array.isArray(clients));
    assert.deepEqual(
      clients.map((entry) => entry.key),
      ['libp2pjs'],
    );
    assert.deepEqual(lastPkcOptions?.httpRoutersOptions, defaultNetwork.routers);
    assert.deepEqual(lastPkcOptions?.pubsubKuboRpcClientsOptions, []);
    assert.equal(lastPkcOptions?.pkcRpcClientsOptions, undefined);
    assert.deepEqual(lastPkcOptions?.ipfsGatewayUrls, []);
    assert.equal(lastPkcOptions?.validatePages, true);
    assert.deepEqual(await client.load(), { replies: [], truncated: false });
    assert.equal(storage.getItem(storageKey), null);
  } finally {
    await client.close();
  }
});

test('peer discovery skips transient WebTransport ports and keeps the SDK WebRTC restrictions', async (t) => {
  browserStorage(t);
  const { target } = await makeDiscussionFixture();
  const client = await connectMockDiscussion(makePkc(), target, undefined, null);
  try {
    const clients = lastPkcOptions?.libp2pJsClientsOptions;
    assert.ok(Array.isArray(clients));
    const denied = (path: string) => clients[0].libp2pOptions.connectionGater.denyDialMultiaddr({ toString: () => path });
    const policy = readFileSync(new URL('../../vercel.json', import.meta.url), 'utf8');
    assert.match(policy, /connect-src 'self' https: wss:/);
    const transport = '/ip4/159.195.210.230/udp/4402/quic-v1/webtransport/certhash/rotating';
    assert.equal(denied(transport), false);
    assert.equal(denied(transport.replace('/4402/', '/7182/')), true);
    assert.equal(denied(transport.replace('159.195.210.230', '192.0.2.1')), true);
    assert.equal(denied('/dns4/peer.example/tcp/443/tls/ws'), false);
    assert.equal(denied('/ip4/127.0.0.1/tcp/4402'), false);
    assert.equal(denied('/ip4/127.0.0.1/udp/4402/webrtc-direct/certhash/rotating'), true);
    assert.equal(denied('/ip4/127.0.0.1/udp/4402/webrtc'), true);
  } finally {
    await client.close();
  }
});

test('custom RPC readers never send their private selectors to public routers or gateways', async (t) => {
  browserStorage(t);
  const { target } = await makeDiscussionFixture();
  const client = await connectMockDiscussion(makePkc(), target);
  try {
    assert.deepEqual(lastPkcOptions?.pkcRpcClientsOptions, ['ws://127.0.0.1/']);
    assert.equal(lastPkcOptions?.libp2pJsClientsOptions, undefined);
    assert.deepEqual(lastPkcOptions?.ipfsGatewayUrls, []);
    assert.deepEqual(lastPkcOptions?.httpRoutersOptions, []);
    assert.deepEqual(lastPkcOptions?.pubsubKuboRpcClientsOptions, []);
  } finally {
    await client.close();
  }
  for (const invalid of ['', ' ', 'http://example.org', 'ws://example.org']) {
    await assert.rejects(connectMockDiscussion(makePkc(), target, undefined, invalid), /RPC/);
    assert.equal(lastPkcOptions, undefined);
  }
});

test('gateway fallback closes after an integrity failure and has no pubsub or RPC route', async (t) => {
  const { storage } = browserStorage(t);
  const { target, thread } = await makeDiscussionFixture();
  let closed = false;
  const pkc = Object.assign(makePkc(), {
    fetchCid: async () => ({ content: thread.raw + ' ' }),
    destroy: async () => {
      closed = true;
    },
  });
  await assert.rejects(readMockGateway(pkc, target, new AbortController().signal), /do not match their CID/);
  assert.deepEqual(lastPkcOptions?.ipfsGatewayUrls, defaultNetwork.gateways);
  assert.deepEqual(lastPkcOptions?.httpRoutersOptions, []);
  assert.deepEqual(lastPkcOptions?.pubsubKuboRpcClientsOptions, []);
  assert.equal(lastPkcOptions?.pkcRpcClientsOptions, undefined);
  assert.equal(lastPkcOptions?.libp2pJsClientsOptions, undefined);
  assert.equal(storage.getItem(storageKey), null);
  assert.ok(closed);
});

test('cancelling before peer initialization does not start network discovery', async (t) => {
  browserStorage(t);
  const { target } = await makeDiscussionFixture();
  await assert.rejects(connectMockDiscussion(makePkc(), target, undefined, null, AbortSignal.abort()), /canceled/);
  assert.equal(lastPkcOptions, undefined);
});

test('preview never creates an identity and a saved key that appears before Publish cannot sign silently', async (t) => {
  const { storage } = browserStorage(t);
  const { target } = await makeDiscussionFixture();
  let calls = 0;
  const pkc = Object.assign(makePkc(), {
    createSigner: (options: { privateKey: string }) => {
      calls++;
      return createSigner(options);
    },
  });
  const client = await connectMockDiscussion(pkc, target);
  try {
    assert.equal(await client.identity('preview'), '');
    assert.equal(storage.getItem(storageKey), null);
    assert.equal(calls, 0);
    storage.setItem(storageKey, firstKey);
    await assert.rejects(client.identity('create'), /review its address/);
    assert.equal(calls, 0);
    assert.equal(storage.getItem(storageKey), firstKey);
    assert.equal(await client.identity('preview'), 'first');
    assert.equal(calls, 1);
    assert.equal(await client.identity('preview'), 'first');
    assert.equal(calls, 1);
  } finally {
    await client.close();
  }
});

test('a stale submit cannot sign with a different key even if the replacement is loaded', async (t) => {
  const { storage } = browserStorage(t);
  const { target } = await makeDiscussionFixture();
  let requests = 0;
  const pkc = Object.assign(makePkc(), {
    fetchCid: async () => {
      requests++;
      throw new Error('Unexpected network request');
    },
  });
  storage.setItem(storageKey, firstKey);
  const client = await connectMockDiscussion(pkc, target);
  try {
    const reviewed = await client.identity('preview');
    assert.equal(reviewed, 'first');
    storage.setItem(storageKey, secondKey);
    await assert.rejects(client.reply('draft', { expectedAuthor: reviewed }), /load a saved browser identity/);
    assert.equal(await client.identity('preview'), 'second');
    await assert.rejects(client.reply('draft', { expectedAuthor: reviewed }), /review its address/);
    assert.equal(requests, 0);
  } finally {
    await client.close();
  }
});

test('IPFS and IPNS path gateways are distinguished from isolated site paths', () => {
  for (const path of ['/ipfs/bafy123/', '/ipns/modelswarm.eth/', '/api/ipfs/QmKey/index.html', '/IPFS/bafy/', '/%69pns/name/', '/ipfs%2Fcid/', '/%invalid']) {
    assert.equal(isSharedGatewayPath(path), true, path);
  }
  for (const path of ['/', '/index.html', '/modelswarm/', '/myipfs/cid/', '/ipfs-client/']) {
    assert.equal(isSharedGatewayPath(path), false, path);
  }
});

for (const pathname of ['/ipfs/bafy123/', '/ipns/modelswarm.eth/']) {
  test(`shared gateway ${pathname} permits signed reads but never touches saved keys or signs`, async (t) => {
    const { storage } = browserStorage(t, pathname);
    storage.setItem(storageKey, firstKey);
    let touches = 0;
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      get() {
        touches++;
        throw new Error('Shared storage');
      },
    });
    const { target, thread } = await makeDiscussionFixture();
    const observed = Object.assign(new EventEmitter(), {
      updatedAt: 100,
      childCount: 0,
      replies: { pages: {}, pageCids: {} },
      update: () => {
        observed.emit('update');
      },
      stop: async () => {},
    });
    let signerCalls = 0;
    const pkc = Object.assign(makePkc(), {
      createSigner: () => {
        signerCalls++;
        throw new Error('Must never create or import a key');
      },
      fetchCid: async () => ({ content: thread.raw }),
      createComment: async () => observed,
    });
    const client = await connectMockDiscussion(pkc, target, undefined, null);
    try {
      assert.deepEqual(await client.load(), { replies: [], truncated: false });
      await assert.rejects(client.identity('preview'), /shared gateway/);
      await assert.rejects(client.identity('create'), /shared gateway/);
      await assert.rejects(client.importIdentity(secondKey), /shared gateway/);
      await assert.rejects(client.forgetIdentity(), /shared gateway/);
      await assert.rejects(client.reply('draft', { expectedAuthor: 'first' }), /shared gateway/);
      assert.equal(storage.getItem(storageKey), firstKey);
      assert.equal(signerCalls, 0);
      assert.equal(touches, 0);
    } finally {
      await client.close();
    }
  });
}
