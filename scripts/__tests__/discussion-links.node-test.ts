import assert from 'node:assert/strict';
import { test } from 'node:test';
import { initialThread, prepareReply, threadLink } from '../../src/lib/discussion-links.ts';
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

test('public questions bind a verified report and author and count their citation in the byte limit', () => {
  const reference = { author: first.community, cid: second.postCid };
  const question = '  How many GPU layers? ';
  const citation = '@' + reference.author + ' about your run ' + reference.cid;
  for (const rows of [[], [{ cid: reference.cid }], [{ ...reference, author: 'another' }], [{ ...reference, cid: first.postCid }]]) {
    const draft = prepareReply(question, reference, rows);
    assert.equal(draft.citation, citation);
    assert.equal(draft.confirmed, false);
    assert.equal(draft.content, '');
  }
  const send = (text: string) => prepareReply(text, reference, [reference]);
  assert.equal(send(question).content, citation + '\n\nHow many GPU layers?');
  assert.match(send('  ').error, /Write a question/);
  const full = 'a'.repeat(4096 - citation.length - 2);
  assert.equal(send(full).error, '');
  assert.match(send(full.slice(1) + 'é').error, /4,096/);
  assert.equal(prepareReply(question).content, question.trim());
  assert.equal(prepareReply('   ').content, '');
});
