import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { encodeRunReport, readLocalRun, readRunReport, type RunReportInput } from '../../src/lib/run-report.ts';

const manifest = JSON.parse(readFileSync(new URL('../../public/demo/qwen-signed-manifest.json', import.meta.url), 'utf8'));
const weights = manifest.files.find((file: { format: string }) => file.format === 'gguf');
const file = { path: weights.path, sha256: weights.sha256, pieces_root: weights.pieces_root, quantization: 'Q4_K_M' };
const result: RunReportInput = {
  hardware: 'Fixture CPU',
  runtime: 'Fixture runtime 1.0 (CPU)',
  verdict: 'works',
  context_tokens: 512,
  generation_tokens_per_second: 2.25,
  peak_memory_gib: 0.5,
};

test('reports identify the exact GGUF with both manifest digests and explicit units', () => {
  const reply = encodeRunReport(result, file);
  assert.deepEqual(readRunReport(reply, file), result);
  const padded = { ...file, quantization: ' Q4_K_M ' };
  assert.deepEqual(readRunReport(encodeRunReport(result, padded), padded), result);
  assert.deepEqual(readRunReport(reply, { ...file, path: 'renamed.gguf' }), result);
  for (const alternate of [{ sha256: '0'.repeat(64) }, { pieces_root: '1'.repeat(64) }, { quantization: 'Q8_0' }]) {
    assert.equal(readRunReport(reply, { ...file, ...alternate }), null);
  }
});

test('a failed run needs no invented benchmark numbers', () => {
  const failed = { hardware: 'Fixture GPU', runtime: 'Runtime 1.0', verdict: 'out-of-memory' as const, note: 'Allocation failed.' };
  assert.deepEqual(readRunReport(encodeRunReport(failed, file), file), failed);
});

test('unrecognised or malformed reports stay ordinary replies', () => {
  const source = JSON.parse(encodeRunReport(result, file));
  for (const change of [
    { schema: 'modelswarm.run-report.v1' },
    { files: [] },
    { files: [source.files[0], source.files[0]] },
    { files: [{ ...source.files[0], path: null }] },
    { verdict: 'certified' },
    { runtime: '' },
    { context_tokens: 2.5 },
    { prompt_tokens_per_second: -3 },
    { peak_memory_gib: '2' },
    { extra: 'unknown' },
  ]) {
    assert.equal(readRunReport(JSON.stringify({ ...source, ...change }), file), null);
  }
  assert.equal(readRunReport('This worked on my laptop.', file), null);
  assert.equal(readRunReport('{"schema":', file), null);
  assert.throws(() => encodeRunReport({ ...result, hardware: String.fromCharCode(0xd800) }, file));
  assert.throws(() => encodeRunReport({ ...result, peak_memory_gib: Infinity }, file));
  assert.throws(() => encodeRunReport({ ...result, note: 'a'.repeat(501) }, file));
});

test('a local runner can only prefill reports for matching weights, with no prompt or extra fields', () => {
  const detail = { file, report: { ...result, prompt: 'private', completion: 'also private' } };
  assert.deepEqual(readLocalRun(detail, file), result);
  assert.deepEqual(readLocalRun({ ...detail, file: { ...file, path: 'local.gguf' } }, file), result);
  for (const override of [{ sha256: 'a'.repeat(64) }, { pieces_root: 'b'.repeat(64) }, { quantization: 'Q8_0' }, { path: undefined }]) {
    assert.equal(readLocalRun({ ...detail, file: { ...file, ...override } }, file), null);
  }
  assert.equal(readLocalRun({ ...detail, report: { ...result, peak_memory_gib: NaN } }, file), null);
  assert.equal(readLocalRun({ ...detail, report: { ...result, verdict: 'private' } }, file), null);
  assert.equal(readLocalRun(undefined, file), null);
});
