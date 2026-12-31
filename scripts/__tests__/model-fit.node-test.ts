import assert from 'node:assert/strict';
import { test } from 'node:test';
import { defaults, estimate, memoryBudget, recommend, sampleFromLink, settingsPage, settingsFromLink } from '../../src/lib/model-fit.ts';
import { hubFile } from '../../src/lib/hub.ts';
import catalogue from '../../src/data/openface.json' with { type: 'json' };
import prompts from '../../cli/src/modelswarm/test-prompts.json' with { type: 'json' };
import { samples } from '../../src/lib/samples.ts';

const repo = catalogue.entries.find((entry) => entry.name === 'Qwen/Qwen3-14B-GGUF')!;
const files = repo.files.map((f) => hubFile(repo.name, repo.revision, f.path, f.sha256, f.bytes));
const gpu = { kind: 'gpu', gib: 16 } as const;

test('16 GiB Qwen3-14B choice changes with context, memory type, cache precision and maximum context', () => {
  const short = { ...defaults, context: 4096 };
  const long = { ...defaults, context: 32768 };
  assert.equal(estimate(files[1], short).kv, 0.625);
  assert.equal(estimate(files[1], long).kv, 5);
  assert.equal(recommend(files, gpu, short).file?.quantization, 'Q6_K');
  assert.equal(recommend(files, gpu, long).file?.quantization, 'Q4_K_M');
  assert.equal(recommend(files, gpu, { ...long, cacheType: 'q4_0' }).file?.quantization, 'Q6_K');
  assert.equal(recommend(files, { ...gpu, kind: 'unified' }, short).file?.quantization, 'Q4_K_M');
  assert.equal(recommend(files, { ...gpu, gib: 64 }, { ...defaults, context: 65536 }).context, 32768);
  assert.equal(recommend(files, { ...gpu, gib: 2 }, defaults).file, undefined);
  assert.equal(estimate({ ...files[0], sha256: 'f'.repeat(64) }, defaults).rough, true);
});

test('a unified memory budget stays within what macOS lets the GPU use', () => {
  // Same shares as cli/src/modelswarm/fit.py. A 48 GiB Mac measures 37.44 GiB.
  for (const [gib, budget] of [
    [16, 16 * (2 / 3)],
    [36, 24],
    [48, 36],
    [128, 96],
  ])
    assert.ok(Math.abs(memoryBudget({ kind: 'unified', gib }) - budget) < 1e-9);
});

test('a full Hub listing includes exact cache costs for variants outside the shortlist', () => {
  const q5 = hubFile(repo.name, repo.revision, 'Qwen3-14B-Q5_K_M.gguf', 'e7c9aba1129ca2936be9eca01419d9f86af40e08caa01230d5574b34d08e3e31', 10514569568);
  const long = { ...defaults, context: 32768 };
  const choices = [...files, q5];
  assert.equal(recommend(choices, gpu, long).file?.quantization, 'Q4_K_M');
  assert.equal(estimate(q5, long).kv, 5);
  assert.equal(estimate({ ...q5, bytes: q5.bytes + 1 }, long).rough, true);
  assert.equal(estimate({ ...q5, https: q5.https.replace(repo.revision, '1'.repeat(40)) }, long).rough, true);
});

test('a repository alias keeps context limits while a different file or revision gets a rough estimate', () => {
  const file = repo.files[0];
  const lower = hubFile(repo.name.toLowerCase(), repo.revision, file.path, file.sha256, file.bytes);
  assert.deepEqual(estimate(lower, defaults), estimate(files[0], defaults));
  assert.equal(estimate({ ...lower, https: lower.https.replace(file.path, file.path.toLowerCase()) }, defaults).rough, true);
  assert.equal(estimate({ ...lower, https: lower.https.replace(repo.revision, '1'.repeat(40)) }, defaults).rough, true);
});

test('a small model defaults to a fitting quantization over a larger full precision download', () => {
  const q8 = hubFile(repo.name, repo.revision, 'model-Q8_0.gguf', 'a'.repeat(64), 386404960);
  const full = hubFile(repo.name, repo.revision, 'model-F16.gguf', 'b'.repeat(64), 725553760);
  assert.equal(recommend([full, q8], gpu, defaults).file?.path, q8.path);
  assert.equal(recommend([full], gpu, defaults).file?.path, full.path);
  const xl = hubFile(repo.name, repo.revision, 'model-UD-Q8_K_XL.gguf', 'c'.repeat(64), 470000000);
  const q6 = hubFile(repo.name, repo.revision, 'model-Q6_K.gguf', 'd'.repeat(64), 310000000);
  assert.equal(recommend([xl, q8, q6], gpu, defaults).file, q8);
  assert.equal(recommend([xl, q6], gpu, defaults).file, xl);
  // An MTP marker after the quantization does not hide it.
  for (const name of ['model-Q8_0-mtp.gguf', 'model-Q8_0-MTP-00001-of-00002.gguf']) {
    const mtp = hubFile(repo.name, repo.revision, name, 'e'.repeat(64), 386404960);
    assert.equal(recommend([q6, mtp], gpu, defaults).file, mtp);
  }
  // At the same quantization the plain file wins, though the extra head makes the other larger.
  for (const name of ['model-Q8_0-mtp.gguf', 'model-MTP-Q8_0.gguf', 'model-Q8_0-MTP-00001-of-00002.gguf']) {
    const mtp = hubFile(repo.name, repo.revision, name, 'e'.repeat(64), 400000000);
    assert.equal(recommend([mtp, q8], gpu, defaults).file, q8);
  }
});

test('settings links accept only bounded structured values and known sample prompts', () => {
  const config = { ...defaults, gpuLayers: 0, context: 8192 };
  const page = settingsPage('#/model?file=hash#run-reports', config, 'inventory-v1');
  const params = new URLSearchParams(page.split('?')[1]);
  assert.equal(params.get('file'), 'hash');
  assert.deepEqual(settingsFromLink(params), config);
  assert.equal(sampleFromLink(params), 'inventory-v1');
  for (const id of Object.keys(prompts)) assert.equal(sampleFromLink(new URLSearchParams({ sample: id })), id);
  assert.deepEqual(Object.keys(samples).sort(), Object.keys(prompts).sort());
  for (const [key, value] of [
    ['ctx', '2e3'],
    ['gpu', '$(id)'],
    ['gpu', '-1'],
    ['kv', 'q8'],
    ['ctx', '131073'],
    ['gpu', '257'],
  ]) {
    const bad = new URLSearchParams(params);
    bad.set(key, value);
    assert.equal(settingsFromLink(bad), undefined);
  }
  params.append('ctx', '1024');
  params.append('sample', 'malicious');
  assert.equal(settingsFromLink(params), undefined);
  assert.equal(sampleFromLink(params), undefined);
});

test('hybrid and sliding-window estimates match the bundled b13171 cache allocations', () => {
  for (const [name, f16, q4, q8, recurrent] of [
    ['unsloth/Qwen3.5-4B-GGUF', [64, 256, 1024], 6.75, 136, 50.25],
    ['unsloth/gemma-4-E2B-it-GGUF', [24, 60, 204], 3.796875, 31.875, 0],
  ] as const) {
    const model = catalogue.entries.find((row) => row.name === name)!;
    const f = model.files[0];
    const file = hubFile(model.name, model.revision, f.path, f.sha256, f.bytes);
    const plans = [
      ...[2048, 8192, 32768].map((context) => estimate(file, { ...defaults, context })),
      estimate(file, { ...defaults, context: 513, cacheType: 'q4_0' }),
      estimate(file, { ...defaults, context: 8192, cacheType: 'q8_0' }),
    ];
    assert.deepEqual(
      plans.map((p) => p.kv * 1024),
      [...f16, q4, q8],
    );
    for (const plan of plans) {
      assert.equal(plan.recurrent * 1024, recurrent);
      assert.equal(plan.required, file.bytes / 2 ** 30 + plan.kv + plan.recurrent + 0.5);
    }
  }
});
