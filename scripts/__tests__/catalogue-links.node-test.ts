import assert from 'node:assert/strict';
import { test } from 'node:test';
import { findImport, importedModelPage } from '../../src/data/catalogue-links.ts';

const name = 'publisher/model + GGUF';
const first = { kind: 'import', name, infohash: 'a'.repeat(40) };
const second = { kind: 'import', name, infohash: 'b'.repeat(40) };

test('variant URLs round-trip to the exact torrent, independently of catalogue order', () => {
  for (const model of [first, second]) {
    const page = new URL(importedModelPage(model), 'https://example.com/nested/');
    assert.equal(page.pathname, '/nested/model.html');
    assert.equal(page.searchParams.get('m'), name);
    assert.equal(page.searchParams.get('hash'), model.infohash);
    assert.equal(findImport([second, first], page.searchParams.get('m')!, page.searchParams.get('hash')), model);
  }
});

test('name-only links preserve legacy behavior and exclude signed releases', () => {
  const signed = { ...first, kind: 'community' };
  assert.equal(importedModelPage({ name }), `./model.html?m=${encodeURIComponent(name)}`);
  assert.equal(findImport([signed, second, first], name), second);
  assert.equal(findImport([signed, first], name, null), first);
});

test('an exact variant never falls back to a different torrent with the same repository name', () => {
  assert.equal(findImport([first, second], name, 'c'.repeat(40)), undefined);
  assert.equal(findImport([first, second], name, ''), undefined);
  assert.equal(findImport([first], 'another/model', first.infohash), undefined);
  assert.equal(findImport([first], name, first.infohash.toUpperCase()), first);
});
