import { EventEmitter } from 'node:events';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { of as ipfsHash } from 'typestub-ipfs-only-hash';
import type { ProfilePost } from '../../src/lib/discussion-client-protocol.ts';
import {
  browserStorage,
  callMockProfile,
  community,
  lastPkcOptions,
  makeDiscussionFixture,
  publisher,
  reader,
  record,
  signedReply,
} from './discussion-client-fixture.ts';

const owner = reader.address;
const key = reader.privateKey.export({ format: 'der', type: 'pkcs8' }).subarray(-32).toString('base64').replace(/=+$/, '');
const token = 'session-token-that-stays-private';
const signal = () => AbortSignal.timeout(5000);
const author = { uiType: 'author' };
type Signed = Awaited<ReturnType<typeof record>>;

const copyOf = ({ cid, comment }: Pick<Signed, 'cid' | 'comment'>, signer = reader) => record(signer, { crosspost: { cid, comment } }, 0, owner);
const listed = (entries: readonly Signed[]) => entries.map((entry) => ({ ...entry, raw: { comment: entry.comment } }));

function communityWith(entries: readonly Signed[], fields: object = {}) {
  const loaded = Object.assign(new EventEmitter(), {
    updatedAt: 1,
    posts: { pages: { new: { comments: listed(entries) } }, pageCids: {}, getPage: async () => assert.fail('The page is already here') },
    update: async () => void loaded.emit('update'),
    stop: async () => {},
    ...fields,
  });
  return loaded;
}
const pkcWith = (fields: object) => Object.assign(new EventEmitter(), { destroy: async () => {}, ...fields });

// The service's node: what it has, what it is asked to create, and what it is told.
function serviceNode({ hosted, prepare }: { hosted?: object; prepare?: () => Promise<object> } = {}) {
  const calls: string[] = [];
  const records: { sequence: string; minterIpnsName: string }[] = [];
  const created: Record<string, unknown>[] = [];
  const profile = (fields: object = {}) => ({
    address: owner,
    anchor: { publicKey: owner },
    roles: { [owner]: { role: 'owner' } },
    suggested: author,
    signer: { address: community.address },
    started: false,
    prepareAnchorPublish: async () => (calls.push('prepare'), prepare ? prepare() : assert.fail('No lookup expected')),
    publishAnchorRecord: async (sent: (typeof records)[number]) => void (calls.push('publish'), records.push(sent)),
    start: async () => void calls.push('start'),
    delete: async () => void calls.push('delete'),
    ...fields,
  });
  const pkc = pkcWith({
    clients: { pkcRpcClients: { node: { settings: {} } } },
    createCommunity: async (options: Record<string, unknown>) => {
      if (!options.anchor) return hosted ? profile(hosted) : { address: owner };
      calls.push('create');
      created.push(options);
      return profile();
    },
  });
  const host = (create?: 'new-key' | 'known-key'): Promise<string> =>
    callMockProfile(pkc, 'hostProfile', { node: 'wss://accounts.example', token, key, signal: signal(), create });
  return { pkc, host, calls, records, created };
}
const nothingPublished = async () => {
  throw Object.assign(new Error('Unknown sequence'), { data: { nodeError: 'ERR_UNABLE_TO_DETERMINE_ANCHOR_SEQUENCE' } });
};

test('a new account gets a profile that only its key can post to, without giving the node the key', async (t) => {
  browserStorage(t);
  const { host, calls, records, created } = serviceNode();
  assert.equal(await host('new-key'), 'here');
  assert.deepEqual(calls, ['create', 'publish', 'start']);
  assert.deepEqual(records, [{ anchorSigner: { privateKey: key }, minterIpnsName: community.address, sequence: '0' }]);
  const [options] = created;
  assert.deepEqual([options.anchor, options.roles, options.suggested], [{ publicKey: owner }, { [owner]: { role: 'owner' } }, author]);
  assert.deepEqual((options.settings as { challenges: { exclude: object }[] }).challenges[0].exclude, [{ roles: ['owner'] }]);
  assert.ok(!JSON.stringify([options, lastPkcOptions]).includes(key));
});

test('a key that was used before is looked up first, and a profile on another node is left there', async (t) => {
  browserStorage(t);
  const unknown = serviceNode({ prepare: nothingPublished });
  assert.equal(await unknown.host('known-key'), 'here');
  assert.deepEqual(unknown.calls, ['create', 'prepare', 'publish', 'start']);
  assert.equal(unknown.records[0].sequence, '0');
  const moved = serviceNode({ prepare: async () => ({ nextSequence: '12', hasPersistedAnchorRecord: false }) });
  assert.equal(await moved.host('known-key'), 'elsewhere');
  assert.deepEqual(moved.calls, ['create', 'prepare', 'delete']);
});

test('logging in finds a profile and never creates one', async (t) => {
  browserStorage(t);
  const none = serviceNode();
  assert.equal(await none.host(), 'none');
  const ready = serviceNode({ hosted: { started: true, anchorRecordSequence: '0' } });
  assert.equal(await ready.host(), 'here');
  const unfinished = serviceNode({ hosted: {}, prepare: nothingPublished });
  assert.equal(await unfinished.host(), 'none');
  assert.deepEqual([none.calls, ready.calls, unfinished.calls], [[], [], ['prepare']]);
  assert.equal(await unfinished.host('known-key'), 'here');
  assert.deepEqual(unfinished.calls, ['prepare', 'prepare', 'publish', 'start']);
});

test('a profile on another node is found on the network, and only when it says it is one', async (t) => {
  browserStorage(t);
  const has = (found: object): Promise<boolean> => callMockProfile(pkcWith({ createCommunity: async () => found }), 'hasProfile', owner, signal());
  assert.equal(await has(communityWith([], { suggested: author })), true);
  assert.equal(await has(communityWith([])), false);
  await assert.rejects(has(communityWith([], { update: async () => Promise.reject(new Error('No peers')) })));
});

test('a node that returns someone else as owner is refused, and errors never repeat the session token', async (t) => {
  browserStorage(t);
  const { host, calls } = serviceNode({
    hosted: { started: true, anchorRecordSequence: '0', roles: { [owner]: { role: 'owner' }, [publisher.address]: { role: 'owner' } } },
  });
  await assert.rejects(host(), /something other than your profile/);
  assert.deepEqual(calls, []);
  const failing = serviceNode({ prepare: () => Promise.reject(new Error(`wss://accounts.example/${token} is down`)) });
  await assert.rejects(failing.host('known-key'), (error: Error) => !error.message.includes(token) && /did not set up/.test(error.message));
});

test('a node that gave out its free profiles for the day says when to try again', async (t) => {
  browserStorage(t);
  const retryAt = Date.UTC(2027, 0, 15, 5) / 1000;
  const { pkc, host } = serviceNode();
  const { createCommunity } = pkc as unknown as { createCommunity: (options: Record<string, unknown>) => Promise<object> };
  const refuse = (data: object) =>
    Object.assign(pkc, {
      createCommunity: async (options: Record<string, unknown>) => {
        if (options.anchor) throw Object.assign(new Error('Conflict'), { code: -32004, data });
        return createCommunity(options);
      },
    });
  refuse({ reason: token, limit: 'newFreeCommunitiesPerDay', retryAt });
  const time = new Date(retryAt * 1000).toLocaleString(undefined, { dateStyle: 'long', timeStyle: 'short' });
  await assert.rejects(host('new-key'), { message: `The daily limit of new free profiles has been reached. Try again after ${time}.` });
  for (const data of [{ limit: 'maxHostedCommunities' }, { limit: 'newFreeCommunitiesPerDay', retryAt: 8_640_000_000_001 }]) {
    refuse({ reason: token, ...data });
    await assert.rejects(host('new-key'), { message: 'The service did not set up your profile.' });
  }
});

test('a profile shows only what its owner signed, in the hub they posted it to', async (t) => {
  browserStorage(t);
  const { thread, release, target } = await makeDiscussionFixture();
  const question = await record(reader, { title: 'Which file?', content: 'I have 8 GB.', timestamp: 1730000500 }, 0);
  const reply = await signedReply('Works here', target);
  const theirs = await record(publisher, { content: 'Not mine' }, 0);
  const direct = await record(reader, { content: 'Hello from my profile' }, 0, owner);
  const ownRelease = await record(reader, { content: JSON.stringify({ schema: 'modelswarm/release/v0', name: 'me/model', version: 'v1' }) }, 0, owner);
  const hidden = await record(reader, { content: 'Posted anonymously' }, 0);
  const marked = { ...hidden.comment, pseudonymityMode: 'per-post' };
  const anonymous = { comment: marked, cid: await ipfsHash(JSON.stringify(marked)) };
  const entries = [
    await copyOf(question),
    await copyOf(reply),
    await copyOf(theirs),
    await copyOf(anonymous),
    await copyOf(thread),
    await copyOf(question),
    direct,
    ownRelease,
    await record(publisher, { content: 'I am not the owner' }, 0, owner),
  ];
  const load = (profile: object): Promise<ProfilePost[] | null> =>
    callMockProfile(
      pkcWith({ createCommunity: async () => profile, fetchCid: async () => Promise.reject(new Error('Not found')) }),
      'readProfile',
      owner,
      'gateway',
      signal(),
    );
  const at = { hub: community.address, author: owner, timestamp: 1730000000 };
  assert.deepEqual(await load(communityWith(entries, { suggested: author })), [
    { ...at, cid: question.cid, timestamp: 1730000500, title: 'Which file?', text: 'I have 8 GB.' },
    { ...at, cid: reply.cid, text: 'Works here', thread: target.postCid },
    { ...at, cid: direct.cid, hub: owner, text: 'Hello from my profile' },
    { ...at, cid: ownRelease.cid, hub: owner, release: { cid: ownRelease.cid, publisher: owner, name: 'me/model', version: 'v1', timestamp: 1730000000 } },
  ]);
  assert.ok(release.cid);
  assert.equal(await load(communityWith(entries)), null, 'A community at a key is not a profile unless it says so');
});

// A profile that takes every copy, and hubs to copy from.
async function copy(posts: readonly Signed[], { hub = {}, entries = [], from }: { hub?: object; entries?: readonly Signed[]; from?: () => object } = {}) {
  const sent: { crosspost: { cid: string }; communityPublicKey: string }[] = [];
  const settled: [string, boolean][] = [];
  const records = new Map(posts.map(({ cid, raw }) => [cid, raw]));
  const pkc = pkcWith({
    createSigner: async ({ privateKey }: { privateKey: string }) => ({ privateKey }),
    createCommunity: async ({ publicKey }: { publicKey: string }) =>
      publicKey === owner ? communityWith(entries, { suggested: author }) : (from?.() ?? communityWith([], hub)),
    fetchCid: async ({ cid }: { cid: string }) => ({ content: records.get(cid) }),
    createComment: async (options: (typeof sent)[number]) => {
      sent.push(options);
      const comment = Object.assign(new EventEmitter(), {
        publish: async () => void comment.emit('challengeverification', { challengeSuccess: true }),
        stop: async () => {},
      });
      return comment;
    },
  });
  await callMockProfile(pkc, 'copyPosts', {
    key,
    posts: posts.map(({ cid }) => ({ cid, hub: community.address })),
    signal: signal(),
    onSettled: (cid: string, copied: boolean) => settled.push([cid, copied]),
  });
  return { sent, settled };
}

test('a first miss is not taken for a missing profile, and a final error ends the lookup', async (t) => {
  browserStorage(t);
  const post = await record(reader, { title: 'Found on the second try', content: 'Here.' }, 0);
  const answers = [Object.assign(new Error('Nobody had it yet'), { details: { retriableError: true } })];
  const profile = communityWith([await copyOf(post)], {
    suggested: author,
    update: async () => void (answers.length ? profile.emit('error', answers.shift()) : profile.emit('update')),
  });
  const read = (): Promise<ProfilePost[]> => callMockProfile(pkcWith({ createCommunity: async () => profile }), 'readProfile', owner, 'peers', signal());
  assert.deepEqual(
    (await read()).map(({ cid }) => cid),
    [post.cid],
  );
  answers.push(
    Object.assign(new Error('Forged'), { details: { retriableError: false } }),
    Object.assign(new Error('Never read'), { details: { retriableError: false } }),
  );
  await assert.rejects(read());
  assert.equal(answers.length, 1);
});

test('posts are copied once, with the exact record the hub published', async (t) => {
  browserStorage(t);
  const { target } = await makeDiscussionFixture();
  const question = await record(reader, { content: 'What I wrote' }, 0);
  const reply = await signedReply('Works here', target);
  const { sent, settled } = await copy([question, reply], { entries: [await copyOf(question)] });
  assert.deepEqual(settled, [
    [question.cid, true],
    [reply.cid, true],
  ]);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].communityPublicKey, owner);
  assert.deepEqual(sent[0].crosspost, { cid: reply.cid, comment: reply.comment });
});

test('a copy far down a long profile is not made again, and neither is one its owner took down', async (t) => {
  browserStorage(t);
  const old = await record(reader, { content: 'My first post' }, 0);
  const deleted = await record(reader, { content: 'I took this copy down' }, 0);
  const newer = await Promise.all(Array.from({ length: 70 }, async (_, i) => copyOf(await record(reader, { content: `Post ${i}` }, 0))));
  const { sent, settled } = await copy([old, deleted], { entries: [...newer, { ...(await copyOf(deleted)), deleted: true } as Signed, await copyOf(old)] });
  assert.deepEqual(settled, [
    [old.cid, true],
    [deleted.cid, true],
  ]);
  assert.deepEqual(sent, []);
});

test('nothing is copied from a hub that hides who posts, or that somebody else signed', async (t) => {
  browserStorage(t);
  const question = await record(reader, { content: 'What I wrote' }, 0);
  const theirs = await record(publisher, { content: 'Not mine' }, 0);
  for (const pseudonymityMode of ['per-post', 'per-reply', 'per-author', 'a-later-mode']) {
    const hidden = await copy([question], { hub: { features: { pseudonymityMode } } });
    assert.deepEqual([hidden.sent, hidden.settled], [[], [[question.cid, false]]]);
  }
  const wrong = await copy([theirs]);
  assert.deepEqual([wrong.sent, wrong.settled], [[], [[theirs.cid, false]]]);
});

test('posts wait when their hub cannot say whether it hides who posts', async (t) => {
  browserStorage(t);
  const question = await record(reader, { content: 'What I wrote' }, 0);
  const unreachable = () => {
    const hub = communityWith([]);
    return Object.assign(hub, { update: async () => Promise.reject(new Error('No peers')) });
  };
  const { sent, settled } = await copy([question], { from: unreachable });
  assert.deepEqual([sent, settled], [[], []]);
});
