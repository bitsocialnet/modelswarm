import assert from 'node:assert/strict';
import { test } from 'node:test';
import { schnorr } from '@noble/curves/secp256k1.js';
import curated from '../../src/data/openface.json' with { type: 'json' };
import snapshot from '../../src/data/nostrface.json' with { type: 'json' };
import { curatedImport, nostrFaceListings } from '../../src/lib/model-sources.ts';

test('all pinned event IDs were signed by the same indexer, and each swarm is listed once', () => {
  const publicKey = Buffer.from(snapshot.indexer, 'hex');
  const swarms = new Set();
  for (const archive of snapshot.entries) {
    assert.ok(schnorr.verify(Buffer.from(archive.signature, 'hex'), Buffer.from(archive.eventId, 'hex'), publicKey));
    swarms.add([archive.infohash, archive.infohashV2].join('/'));
  }
  assert.equal(swarms.size, snapshot.entries.length);
});

test('each curated GGUF links to its NostrFace evidence without duplicating an OpenFace swarm', () => {
  for (const archive of curated.entries) {
    const model = curatedImport(archive, curated.observedAt);
    for (const file of [model.file, ...model.otherFiles]) {
      const links = nostrFaceListings(file, { openFace: model.magnet });
      const existing = links.find((link) => link.url === `https://nostrface.co/model/${model.infohash}`);
      assert.equal(existing?.shared, 'OpenFace');
      assert.equal(existing?.magnet, undefined);
    }
  }
});

test('a different archive can serve the same Qwen file without introducing a tracker or a stale link', () => {
  const { demo } = curated;
  const file = { ...demo, https: `https://huggingface.co/${demo.name}/resolve/${demo.revision}/${demo.path}` };
  const [extra] = nostrFaceListings(file, {});
  assert.match(extra.magnet ?? '', /^magnet:\?xt=urn:btih:[0-9a-f]{40}&xt=urn:btmh:1220[0-9a-f]{64}$/);
  assert.ok(extra.bytes > file.bytes);
  assert.equal(nostrFaceListings(file, { pirateFace: extra.magnet })[0].magnet, undefined);
  for (const change of [{ path: 'stale' }, { bytes: 0 }, { sha256: 'stale' }, { piecesRoot: 'stale' }, { https: 'https://example.invalid' }]) {
    assert.deepEqual(nostrFaceListings({ ...file, ...change }, {}), []);
  }
  const hostile = { ...snapshot, entries: snapshot.entries.map((entry) => ({ ...entry, infohash: entry.infohash + '&tr=https://example.invalid' })) };
  assert.deepEqual(nostrFaceListings(file, {}, hostile), []);
});
