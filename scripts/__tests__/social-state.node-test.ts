import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  changedServices,
  defaultHub,
  defaultNetwork,
  encodeBackup,
  maxHubs,
  noticeVersion,
  readBackup,
  readNetwork,
  readSocialState,
  toggled,
  withUpvote,
} from '../../src/lib/social-state.ts';

const key = '12D3KooWPScxBcVT3CadVmLrbCKnWg3Ciputo9MYWAz2dU9BEvmJ';
const privateKey = 'A'.repeat(43);

test('a new reader follows the ModelSwarm hub, and damaged storage starts over', () => {
  for (const text of [null, '', 'not json', '[]', '"text"', 'x'.repeat(70_000)]) {
    const state = readSocialState(text);
    assert.deepEqual([state.hubs, state.people, state.live, state.noted], [[defaultHub], [], true, 0]);
  }
});

test('a reader who answered an older notice sees the new one once, and keeps their choice about live posts', () => {
  for (const live of [true, false]) {
    const before = readSocialState(JSON.stringify({ live, noted: true }));
    assert.deepEqual([before.live, before.noted < noticeVersion], [live, true]);
    const after = readSocialState(JSON.stringify({ ...before, noted: noticeVersion }));
    assert.deepEqual([after.live, after.noted < noticeVersion], [live, false]);
  }
  for (const noted of ['2', -1, 1.5, null]) assert.equal(readSocialState(JSON.stringify({ noted })).noted, 0);
});

test('saved follows keep valid keys once, and a reader can follow no hub', () => {
  const state = readSocialState(JSON.stringify({ people: [key, key, 'javascript:alert(1)', 7], hubs: [], live: false, seen: -1, machine: 'constructor' }));
  assert.deepEqual([state.people, state.hubs, state.live, state.seen, state.machine], [[key], [], false, 0, undefined]);
  assert.equal(
    readSocialState(JSON.stringify({ hubs: Array.from({ length: 20 }, (_, index) => key.slice(0, -1) + 'ABCDEFGHJKLMNPQRSTUV'[index]) })).hubs.length,
    maxHubs,
  );
  assert.deepEqual(toggled([key], key), []);
  assert.deepEqual(toggled([], key), [key]);
});

test('upvotes are remembered for the key that cast them', () => {
  const [first, second] = ['QmfCM7dZKEoNfsPzrANDKnzvNQ1BPrtMEH7bzeVJnwnY46', 'QmfCM7dZKEoNfsPzrANDKnzvNQ1BPrtMEH7bzeVJnwnY47'];
  const upvoted = withUpvote(withUpvote(undefined, key, first, true), key, second, true);
  assert.deepEqual(upvoted, { address: key, posts: [first, second] });
  assert.deepEqual(readSocialState(JSON.stringify({ upvoted })).upvoted, upvoted);
  assert.deepEqual(withUpvote(upvoted, key, first, false).posts, [second]);
  assert.deepEqual(withUpvote(upvoted, defaultHub, first, true), { address: defaultHub, posts: [first] });
  assert.deepEqual(readSocialState(JSON.stringify({ upvoted: { address: key, posts: [first, first, 7, '<b>'] } })).upvoted?.posts, [first]);
  assert.equal(readSocialState(JSON.stringify({ upvoted: { address: 'me', posts: [first] } })).upvoted, undefined);
});

test('a backup carries the key and follows to another browser, and nothing else is accepted', () => {
  const backup = { privateKey, people: [key], hubs: [defaultHub] };
  assert.deepEqual(readBackup(encodeBackup(backup)), backup);
  assert.deepEqual(readBackup(encodeBackup({ people: [], hubs: [] })), { people: [], hubs: [] });
  for (const change of [{ schema: 'other' }, { privateKey: 'short' }, { people: 'none' }, { hubs: undefined }])
    assert.equal(readBackup(JSON.stringify({ ...JSON.parse(encodeBackup(backup)), ...change })), null);
});

test('a reader can replace the routers and gateways, and only with addresses a page can call', () => {
  const network = { routers: ['https://router.example', 'https://router.example/v1'], gateways: ['https://gateway.example'] };
  assert.deepEqual(
    readNetwork({ routers: ['https://router.example/', ' https://router.example/v1 ', 'https://router.example'], gateways: ['https://gateway.example/'] }),
    network,
  );
  assert.deepEqual(readSocialState(JSON.stringify({ network })).network, network);
  assert.equal(readSocialState('{}').network, undefined);
  // Untouched services are not saved, so they follow the defaults of a later version.
  assert.equal(changedServices(defaultNetwork), undefined);
  assert.deepEqual(changedServices({ ...defaultNetwork, gateways: network.gateways }), { gateways: network.gateways });
  assert.deepEqual(readSocialState(JSON.stringify({ network: { gateways: network.gateways } })).network, { gateways: network.gateways });
  // The first version saved one gateway under another name. Keep that choice.
  assert.deepEqual(readSocialState(JSON.stringify({ network: { gateway: 'https://gateway.example' } })).network, { gateways: network.gateways });
  assert.equal(readSocialState(JSON.stringify({ network: { gateway: 'http://gateway.example' } })).network, undefined);
  for (const router of [
    'http://router.example',
    'https://user:pass@router.example',
    'https://router.example?key=1',
    'https://router.example/?',
    'https://router.example/#',
    'router.example',
    'javascript:alert(1)',
  ])
    assert.equal(readNetwork({ ...network, routers: [router] }), undefined);
  assert.equal(readNetwork({ ...network, routers: [] }), undefined);
  // The saved address is the encoded one, so that is the one a reload has to accept.
  assert.equal(readNetwork({ ...network, gateways: ['https://gateway.example/' + 'é'.repeat(90)] }), undefined);
  assert.equal(readNetwork({ ...network, gateways: [''] }), undefined);
});
