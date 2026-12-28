import type { TestContext } from 'node:test';
import { registerHooks } from 'node:module';
import { generateKeyPairSync, sign } from 'node:crypto';
import { publicKeyFromRaw } from '@libp2p/crypto/keys';
import { peerIdFromPublicKey } from '@libp2p/peer-id';
import { encode } from 'cborg';
import { of as ipfsHash } from 'typestub-ipfs-only-hash';
import type { DiscussionTarget } from '../../src/lib/discussion-client-protocol.ts';

// Sign fixtures independently with Node's native Ed25519 implementation. This uses PKC's
// CBOR-listed-properties wire format without requiring its optional SQLite Node runtime.
function identity() {
  const pair = generateKeyPairSync('ed25519');
  const publicKey = pair.publicKey.export({ format: 'der', type: 'spki' }).subarray(-32);
  return { ...pair, publicKeyBytes: publicKey, address: peerIdFromPublicKey(publicKeyFromRaw(publicKey)).toString() };
}
type Signer = ReturnType<typeof identity>;
export const publisher = identity();
export const reader = identity();
export const community = identity();

export async function record(signer: Signer, fields: Record<string, unknown>, depth: number, hub = community.address) {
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

export async function makeDiscussionFixture() {
  const release = await record(
    publisher,
    {
      content: JSON.stringify({ schema: 'modelswarm/release/v0', name: 'fixture/qwen', version: 'v1' }),
    },
    0,
    publisher.address,
  );
  const thread = await record(reader, { crosspost: { cid: release.cid, comment: release.comment } }, 0);
  const target: Required<DiscussionTarget> = {
    community: community.address,
    postCid: thread.cid,
    releaseCid: release.cid,
    publisher: publisher.address,
  };
  return { release, thread, target };
}

export const signedReply = (content: string, target: DiscussionTarget, fields: Record<string, unknown> = {}) =>
  record(reader, { content, parentCid: target.postCid, postCid: target.postCid, ...fields }, 1);

export function browserStorage(t: TestContext, pathname = '/') {
  const win = Object.assign(new EventTarget(), { location: { pathname } });
  const values = new Map<string, string>();
  const storage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
  };
  for (const [name, value] of Object.entries({ window: win, localStorage: storage })) {
    const original = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, value });
    t.after(() => {
      if (original) Object.defineProperty(globalThis, name, original);
      else Reflect.deleteProperty(globalThis, name);
    });
  }
  return { storage, signalChange: (key: string | null) => win.dispatchEvent(Object.assign(new Event('storage'), { key })) };
}

// Browser modules use DOM types, which the scripts' TypeScript project leaves out, so tests load them by address.
export const browserModule = (name: string) => import(new URL('../../src/lib/' + name, import.meta.url).href);

const clientURL = new URL('../../src/lib/discussion-client.ts', import.meta.url).href;
let nextPkc: object | undefined;
export let lastPkcOptions: Record<string, unknown> | undefined;

// The browser SDK factory is the only mock. The client and signature checks run as shipped.
export default async function mockPkc(options: Record<string, unknown>) {
  lastPkcOptions = options;
  if (!nextPkc) throw new Error('Missing mock PKC instance');
  return nextPkc;
}

// Stands in for the SDK's own signing of the record that says which node runs a profile.
export const createAnchorIpnsRecord = async (options: object) => options;

export function connectMockDiscussion(
  pkc: object,
  target: DiscussionTarget,
  onIdentityInvalidated?: () => void,
  endpoint: string | null = 'ws://127.0.0.1',
  signal?: AbortSignal,
) {
  return invokeMockClient(pkc, 'connectDiscussion', endpoint, target, onIdentityInvalidated, signal);
}

export function readMockGateway(pkc: object, target: DiscussionTarget, signal: AbortSignal) {
  return invokeMockClient(pkc, 'readPublicGateway', target, signal);
}

const hubURL = new URL('../../src/lib/hub-client.ts', import.meta.url).href;
export const readMockHubs = (pkc: object, ...args: unknown[]) => invokeMock(hubURL, pkc, 'readHubs', ...args);
export const sendMockVote = (pkc: object, ...args: unknown[]) => invokeMock(hubURL, pkc, 'sendVote', ...args);

const profileURL = new URL('../../src/lib/profile-client.ts', import.meta.url).href;
export const callMockProfile = (pkc: object, method: 'hostProfile' | 'hasProfile' | 'readProfile' | 'copyPosts', ...args: unknown[]) =>
  invokeMock(profileURL, pkc, method, ...args);

const invokeMockClient = (pkc: object, method: 'connectDiscussion' | 'readPublicGateway', ...args: unknown[]) => invokeMock(clientURL, pkc, method, ...args);

async function invokeMock(module: string, pkc: object, method: string, ...args: unknown[]) {
  const hooks = registerHooks({
    resolve(specifier, context, nextResolve) {
      if (context.parentURL === clientURL || context.parentURL === profileURL) {
        if (specifier === '@pkcprotocol/pkc-js') return { url: import.meta.url, shortCircuit: true };
        if (specifier.startsWith('./') && !specifier.endsWith('.ts')) return nextResolve(specifier + '.ts', context);
      }
      return nextResolve(specifier, context);
    },
  });
  try {
    const client = await import(module);
    nextPkc = pkc;
    lastPkcOptions = undefined;
    return client[method](...args);
  } finally {
    nextPkc = undefined;
    hooks.deregister();
  }
}
