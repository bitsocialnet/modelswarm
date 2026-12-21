import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bundledModels, bundledSnapshot } from '../../src/lib/bundled-hub.ts';
import catalogue from '../../src/data/openface.json' with { type: 'json' };
import profiles from '../../cli/src/modelswarm/delivery.json' with { type: 'json' };
import { readHubSelection } from '../../src/lib/hub.ts';
import { compareFit, compareTests, machines, tests } from '../../src/lib/compare-models.ts';
import { contexts, deliveryFor, memoryBudget, sampleFromLink, settingsFromLink } from '../../src/lib/model-fit.ts';

function replay(setup: string) {
  const [raw, anchor] = setup.slice(1).split('#');
  const url = new URL(raw, 'https://localhost');
  assert.equal(anchor, 'setup');
  return url.searchParams;
}

test('measurements keep prompt, device, offload, result and both file pins together', () => {
  assert.ok(machines.length >= 2);
  for (const machine of machines) {
    for (const test of ['inventory-v1', 'planet-v1'] as const) {
      const rows = compareTests(machine.key, test, 'answer');
      assert.ok(rows.length > 0);
      const firstMiss = rows.findIndex((r) => !r.matched);
      for (const [index, row] of rows.entries()) {
        const params = replay(row.setup);
        assert.equal(row.report.hardware, machine.hardware);
        assert.equal(row.report.runtime, machine.runtime);
        assert.equal(row.report.profile?.workload, test);
        assert.equal(row.matched, firstMiss < 0 || index < firstMiss);
        assert.deepEqual(settingsFromLink(params), { gpuLayers: machine.gpuLayers, cacheType: machine.cacheType, context: tests[test].context });
        assert.equal(sampleFromLink(params), test);
        if (row.file.page !== '#/release') {
          assert.equal(params.get('file'), row.file.sha256);
          if (row.file.curated) assert.match(params.get('hash')!, /^[a-f0-9]{40}$/);
          else {
            const pin = readHubSelection(params);
            assert.ok(pin && bundledSnapshot(pin)?.files.includes(row.file));
          }
        }
      }
      const small = compareTests(machine.key, test, 'size');
      assert.equal(small.length, rows.length);
      assert.ok(small.every((row, i) => !i || row.file.bytes >= small[i - 1].file.bytes));
    }
  }
  const mac = machines.find((m) => m.hardware.startsWith('Apple M3 Max'))!;
  const long = compareTests(mac.key, 'inventory-v1', 'answer');
  assert.ok(long.some((row) => !row.matched && row.report.generation_tokens_per_second! > long[0].report.generation_tokens_per_second!));
  assert.deepEqual(compareTests('unknown machine', 'planet-v1', 'peak'), []);
});

test('every suggested file fits its stated budget and explicit context, including labelled shorter alternatives', () => {
  const all = compareFit(8192);
  assert.equal(all.length, profiles.length);
  assert.equal(new Set(all.map((row) => row.file.page)).size, all.length);
  assert.ok(all.every((row) => !row.selected && row.fits === undefined));
  for (const kind of ['cpu', 'gpu', 'unified'] as const) {
    for (const context of contexts) {
      const memory = { kind, gib: 8 };
      const picks = compareFit(context, memory, 'picks');
      assert.ok(picks.length > 0);
      assert.equal(new Set(picks.map((r) => r.name)).size, picks.length);
      for (const row of picks) {
        assert.ok(row.selected && row.fits && row.cost.required <= memoryBudget(memory));
        assert.ok(row.limit <= context && row.limit <= (row.cost.maxContext ?? Infinity));
        const params = replay(row.setup);
        assert.deepEqual(settingsFromLink(params), { gpuLayers: kind === 'cpu' ? 0 : 'auto', cacheType: 'f16', context: row.limit });
        assert.equal(params.has('memory'), false);
        assert.equal(sampleFromLink(params), undefined);
      }
    }
  }
  assert.equal(compareFit(8192, { kind: 'cpu', gib: 1 }, 'picks').length, 0);
  assert.ok(compareFit(8192, { kind: 'cpu', gib: 8 }, 'picks').some((r) => r.limit < 8192));
  const exact = compareFit(8192, { kind: 'cpu', gib: 24 });
  assert.equal(exact.length, all.length);
  assert.ok(exact.every((r) => r.limit === 8192));
  const qwen = exact.filter((r) => r.name === 'Qwen/Qwen3-32B-GGUF');
  assert.ok(qwen.length && qwen.every((r) => !r.fits && !r.selected));
});

test('every bundled file opens offline with its own revision and identity and only curated files point to a release or torrent', () => {
  const rows = compareFit(32768);
  assert.equal(rows.filter(({ file }) => file.curated).length, 1 + catalogue.entries.flatMap((m) => m.files).length);
  assert.equal(rows.filter(({ file }) => file.page === '#/release').length, 1);
  assert.equal(new Set(rows.map(({ file }) => file.https)).size, profiles.length);
  for (const { name, file, setup } of rows) {
    const profile = deliveryFor(file);
    assert.ok(profile);
    assert.equal(profile.piecesRoot, file.piecesRoot);
    if (file.curated) continue;
    const selection = readHubSelection(replay(setup));
    assert.ok(selection);
    assert.equal(selection.repo, name);
    assert.equal(selection.file, file.sha256);
    assert.equal(selection.path, file.path);
    const snapshot = bundledSnapshot(selection);
    assert.ok(snapshot?.files.includes(file));
    assert.equal(bundledSnapshot({ ...selection, repo: name.toLowerCase() }), snapshot);
    assert.equal(bundledSnapshot({ ...selection, revision: 'main' }), undefined);
    assert.equal(bundledSnapshot({ ...selection, file: '0'.repeat(64) }), undefined);
    assert.equal(bundledSnapshot({ ...selection, path: file.path + '.other' }), undefined);
    assert.equal(bundledSnapshot({ ...selection, release: 'Qm' + '1'.repeat(44) }), undefined);
  }
  assert.ok(bundledModels.every((m) => m.files.length && Number.isFinite(Date.parse(m.observedAt))));
});

test('tested choices use the selected prompt and exclude oversize and unmeasured files without hiding misses', () => {
  const memory = { kind: 'cpu', gib: 8 } as const;
  const files = compareFit(8192, memory, 'tested');
  assert.equal(files[0].result, 'Matched');
  assert.ok(files.some((row) => row.result === 'Missed'));
  assert.ok(files.every((row) => row.fits && row.result && row.limit === 8192 && sampleFromLink(replay(row.setup)) === 'inventory-v1'));
  assert.equal(compareFit(4096, memory, 'tested').length, 0);
  assert.ok(
    compareFit(8192, memory, 'picks')
      .filter((r) => r.limit < 8192)
      .every((r) => !r.result),
  );
  assert.ok(compareFit(2048, memory, 'tested').every((row) => sampleFromLink(replay(row.setup)) === 'planet-v1'));
});
