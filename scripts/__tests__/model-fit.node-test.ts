import assert from 'node:assert/strict';
import { test } from 'node:test';
import { defaults, estimate, recommend, sampleFromLink, settingsPage, settingsFromLink } from '../../src/lib/model-fit.ts';
import { hubFile } from '../../src/lib/hub.ts';
import catalogue from '../../src/data/openface.json' with { type: 'json' };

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
});

test('settings links accept only bounded structured values and the two sample prompts', () => {
  const config = { ...defaults, gpuLayers: 0, context: 8192 };
  const page = settingsPage('#/model?file=hash#run-reports', config, 'inventory-v1');
  const params = new URLSearchParams(page.split('?')[1]);
  assert.equal(params.get('file'), 'hash');
  assert.deepEqual(settingsFromLink(params), config);
  assert.equal(sampleFromLink(params), 'inventory-v1');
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
