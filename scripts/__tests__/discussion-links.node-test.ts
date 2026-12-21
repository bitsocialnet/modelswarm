import assert from 'node:assert/strict';
import { test } from 'node:test';
import { initialThread, threadLink } from '../../src/lib/discussion-links.ts';
import { hubPage, readHubSelection } from '../../src/lib/hub.ts';
import { settingsPage } from '../../src/lib/model-fit.ts';

const first = { community: '12D3KooW' + 'a'.repeat(44), postCid: 'Qm' + 'b'.repeat(44) };
const second = { community: first.community, postCid: 'Qm' + 'c'.repeat(44) };
const requested = { community: second.community, post: second.postCid };
const file = { repo: 'publisher/model', revision: 'a'.repeat(40), path: 'weights/Q4_K_M.gguf', file: 'b'.repeat(64) };
const signed = { ...file, release: 'Qm' + 'd'.repeat(44), thread: requested };

test('a signed badge selects its exact saved post, never the first unrelated discussion', () => {
  assert.equal(initialThread(null, requested), 'custom');
  assert.equal(initialThread([first, second], requested), '1');
  assert.equal(initialThread([first], requested), 'custom');
  assert.equal(initialThread([{ ...second, community: '12D3KooW' + 'e'.repeat(44) }], requested), 'custom');
  assert.equal(initialThread([first, second]), '0');
  assert.equal(initialThread([]), 'custom');
});

test('a checked alternative updates public report and setup links, retaining the exact signed file', () => {
  const target = { ...first, rpc: 'wss://node.example/private', draft: 'private draft' };
  const link = threadLink(signed, target);
  assert.ok(link);
  assert.equal(link.origin, hubPage(signed));
  const expected = { ...signed, thread: { community: first.community, post: first.postCid } };
  assert.equal(link.page, hubPage(expected));
  const setup = settingsPage(link.page, { context: 8192, gpuLayers: 0, cacheType: 'f16' }, 'inventory-v1');
  assert.deepEqual(readHubSelection(new URLSearchParams(setup.split('?')[1])), expected);
  assert.notEqual(link.origin, hubPage({ ...signed, file: 'd'.repeat(64) }));
  assert.notEqual(link.origin, hubPage({ ...signed, release: first.postCid }));
});

test('keep the original link for unsigned pages, unknown targets and the requested post', () => {
  assert.equal(threadLink(file, first), undefined);
  assert.equal(threadLink(signed), undefined);
  assert.equal(threadLink(signed, second), undefined);
  assert.equal(threadLink(signed, { ...first, postCid: 'incomplete' }), undefined);
});
