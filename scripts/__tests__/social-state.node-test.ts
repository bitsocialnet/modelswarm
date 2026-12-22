import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultHub, encodeBackup, maxHubs, readBackup, readSocialState, toggled } from '../../src/lib/social-state.ts';

const key = '12D3KooWPScxBcVT3CadVmLrbCKnWg3Ciputo9MYWAz2dU9BEvmJ';
const privateKey = 'A'.repeat(43);

test('a new reader follows the ModelSwarm hub, and damaged storage starts over', () => {
  for (const text of [null, '', 'not json', '[]', '"text"', 'x'.repeat(70_000)]) {
    const state = readSocialState(text);
    assert.deepEqual([state.hubs, state.people, state.live, state.noted], [[defaultHub], [], true, false]);
  }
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

test('a backup carries the key and follows to another browser, and nothing else is accepted', () => {
  const backup = { privateKey, people: [key], hubs: [defaultHub] };
  assert.deepEqual(readBackup(encodeBackup(backup)), backup);
  assert.deepEqual(readBackup(encodeBackup({ people: [], hubs: [] })), { people: [], hubs: [] });
  for (const change of [{ schema: 'other' }, { privateKey: 'short' }, { people: 'none' }, { hubs: undefined }])
    assert.equal(readBackup(JSON.stringify({ ...JSON.parse(encodeBackup(backup)), ...change })), null);
});
