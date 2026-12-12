import assert from 'node:assert/strict';
import { test } from 'node:test';
import { importModel } from '../../src/data/catalogue-imports.ts';
import { selectModels } from '../../src/data/catalogue-selection.ts';
import release from '../../src/data/demo-release.json' with { type: 'json' };
import snapshot from '../../src/data/openface.json' with { type: 'json' };
import { curatedImport, demoMirror, openFaceListing } from '../../src/lib/model-sources.ts';

const curated = snapshot.entries.map((row) => importModel(curatedImport(row, snapshot.observedAt)));

test('curated single-file links use the checked revision and preserve original torrent identities', () => {
  assert.ok(curated.length > 0);
  assert.equal(new Set(curated.map((model) => model.id)).size, curated.length);
  for (const [index, model] of curated.entries()) {
    const archive = snapshot.entries[index];
    assert.equal(model.source, 'OpenFace');
    assert.equal(model.infohash, archive.infohash);
    assert.equal(model.download, `magnet:?xt=urn:btih:${archive.infohash}&xt=urn:btmh:1220${archive.infohashV2}`);
    assert.equal(new URL(openFaceListing(model.name)).searchParams.get('repo'), `model/${archive.name}`);
    assert.match(archive.revision, /^[0-9a-f]{40}$/);
    assert.match(archive.infohash, /^[0-9a-f]{40}$/);
    assert.match(archive.infohashV2, /^[0-9a-f]{64}$/);
    for (const file of [model.file, ...model.otherFiles]) {
      assert.match(file.path, /^[A-Za-z0-9_.-]+\.gguf$/);
      assert.equal(file.https, `https://huggingface.co/${archive.name}/resolve/${archive.revision}/${file.path}`);
      assert.match(file.piecesRoot, /^[0-9a-f]{64}$/);
      assert.match(file.sha256, /^[0-9a-f]{64}$/);
      assert.ok(file.bytes > 0 && file.bytes <= archive.bytes);
    }
    if (archive.pirateFace) {
      assert.equal(model.pirateFace?.magnet, `magnet:?xt=urn:btih:${archive.pirateFace.infohash}&xt=urn:btmh:1220${archive.pirateFace.infohashV2}`);
      assert.notEqual(model.pirateFace?.magnet, model.download);
    }
  }
});

test('discards a stale Pirate Face alternative if the signed GGUF or pinned source changes', () => {
  const entry = snapshot.demo;
  const demo = { piecesRoot: entry.piecesRoot, https: `https://huggingface.co/${entry.name}/resolve/${entry.revision}/${entry.path}` };
  assert.equal(demoMirror(entry, release.weights, demo)?.infohash, entry.pirateFace?.infohash);
  for (const change of [{ path: 'stale' }, { bytes: 0 }, { piecesRoot: 'stale' }, { sha256: 'stale' }, { revision: 'stale' }, { pirateFace: null }]) {
    assert.equal(demoMirror({ ...entry, ...change }, release.weights, demo), undefined);
  }
});

test('size filters and sorting use the primary GGUF, independent of full torrent size', () => {
  const [sample] = curated;
  const small = { ...sample, file: { ...sample.file, bytes: 100 }, bytes: 5000 };
  const large = { ...sample, file: { ...sample.file, bytes: 200 }, bytes: 4000 };
  const filters = { query: `openface ${sample.file.quantization}`, format: 'GGUF', limit: '', order: 'size' };
  assert.deepEqual(selectModels([large, small], filters), [small, large]);
  assert.deepEqual(selectModels([large, small], { ...filters, limit: '100' }), [small]);
});
