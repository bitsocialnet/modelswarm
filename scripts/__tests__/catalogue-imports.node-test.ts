import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { importModel, isTrackerlessMagnet, type ImportedModel } from '../../src/data/catalogue-imports.ts';
import { findImport, importedModelPage } from '../../src/data/catalogue-links.ts';

const preview = JSON.parse(readFileSync(new URL('../../src/data/pirateface-preview.json', import.meta.url), 'utf8')) as { entries: ImportedModel[] };

test('bundled preview imports get exact hash identities without changing tracked downloads', () => {
  for (const entry of preview.entries) {
    assert.equal(entry.infohash, undefined);
    const model = importModel(entry);
    const expectedHash = new URLSearchParams(entry.magnet.slice(8))
      .getAll('xt')
      .find((topic) => topic.startsWith('urn:btih:'))!
      .slice(9);
    assert.equal(model.infohash, expectedHash);
    assert.equal(model.id, `import-${entry.name}#${expectedHash}`);
    assert.equal(model.download, entry.trackedMagnet ?? entry.magnet);
    assert.equal(model.peerOnly, entry.trackedMagnet ? entry.magnet : undefined);
    assert.equal(model.trackedMagnet, undefined);
    assert.equal(isTrackerlessMagnet(model.download), !entry.trackedMagnet);
    const link = new URL(importedModelPage(model).slice(1), 'https://example.com/');
    assert.equal(link.searchParams.get('hash'), expectedHash);
    assert.equal(findImport([model], entry.name, expectedHash), model);
    assert.equal(findImport([model], entry.name), model);
  }
});

test('old-format torrents sharing a repository get distinct IDs and exact links with normalized hashes', () => {
  const entry = preview.entries[0];
  const firstMagnet = `magnet:?xt=urn:btih:${'A'.repeat(40)}`;
  const secondMagnet = `magnet:?xt=urn:btih:${'B'.repeat(40)}`;
  const tracker = '&tr=udp%3A%2F%2Ftracker.example';
  const first = importModel({ ...entry, magnet: firstMagnet, trackedMagnet: firstMagnet + tracker });
  const second = importModel({ ...entry, magnet: secondMagnet, trackedMagnet: secondMagnet + tracker });
  assert.equal(first.infohash, 'a'.repeat(40));
  assert.equal(second.infohash, 'b'.repeat(40));
  assert.notEqual(first.id, second.id);
  assert.notEqual(importedModelPage(first), importedModelPage(second));
  for (const model of [first, second]) {
    const link = new URL(importedModelPage(model).slice(1), 'https://example.com/');
    assert.equal(findImport([second, first], entry.name, link.searchParams.get('hash')), model);
  }
});

test('explicit hash imports still prefer their peer magnet and retain their tracker alternative', () => {
  const entry = preview.entries[0];
  const hash = 'a'.repeat(40);
  const magnet = `magnet:?xt=urn:btih:${hash}`;
  const trackedMagnet = `${magnet}&tr=udp%3A%2F%2Ftracker.example`;
  const model = importModel({ ...entry, magnet, trackedMagnet, infohash: hash.toUpperCase() });
  assert.equal(model.infohash, hash);
  assert.equal(model.download, magnet);
  assert.equal(model.peerOnly, undefined);
  assert.equal(model.trackedMagnet, trackedMagnet);
  assert.equal(isTrackerlessMagnet(model.download), true);
});

test('legacy entries without a usable v1 hash keep name-only links and download preference', () => {
  const entry = preview.entries[0];
  for (const magnet of ['invalid', 'magnet:?xt=urn:btmh:1220' + 'a'.repeat(64), 'magnet:?xt=urn:btih:invalid']) {
    const model = importModel({ ...entry, magnet });
    assert.equal(model.infohash, undefined);
    assert.equal(model.id, `import-${entry.name}`);
    assert.equal(model.download, entry.trackedMagnet);
    assert.equal(importedModelPage(model), `#/model?m=${encodeURIComponent(entry.name)}`);
    assert.equal(findImport([model], entry.name), model);
    assert.equal(findImport([model], entry.name, 'a'.repeat(40)), undefined);
  }
});

test('conflicting v1 topics cannot create an exact identity for an ambiguous magnet', () => {
  const entry = preview.entries[0];
  const magnet = `magnet:?xt=urn:btih:${'a'.repeat(40)}&xt=urn:btih:${'b'.repeat(40)}`;
  assert.equal(importModel({ ...entry, magnet }).infohash, undefined);
});

test('trackerless copy follows the actual primary magnet rather than its hash identity', () => {
  const magnet = `magnet:?xt=urn:btih:${'a'.repeat(40)}`;
  assert.equal(isTrackerlessMagnet(magnet), true);
  assert.equal(isTrackerlessMagnet(`${magnet}&tr=udp%3A%2F%2Ftracker.example`), false);
  assert.equal(isTrackerlessMagnet(null), false);
  assert.equal(isTrackerlessMagnet('./weights.torrent'), false);
});
