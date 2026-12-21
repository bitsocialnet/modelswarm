import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import smol from '../../src/data/smollm2-runs.json' with { type: 'json' };
import snapshot from '../../src/data/openface.json' with { type: 'json' };
import { encodeRunReport, matchesRunReport, readLocalRun, readRunReport, reportFileFor, threadsForFile, type RunReportInput } from '../../src/lib/run-report.ts';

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

test('every curated GGUF can receive manual or Mac reports while rejecting sibling quantizations', () => {
  for (const entry of snapshot.entries) {
    for (const weight of entry.files) {
      const identity = reportFileFor(weight);
      assert.deepEqual(identity, { path: weight.path, sha256: weight.sha256, pieces_root: weight.piecesRoot, quantization: weight.quantization });
      const local = { file: identity, report: { ...result, prompt: 'Never share' } };
      const encoded = encodeRunReport(result, identity);
      assert.deepEqual(readLocalRun(local, identity), result);
      assert.deepEqual(readRunReport(encoded, identity), result);
      for (const sibling of entry.files.filter((other) => other !== weight)) {
        assert.equal(readLocalRun(local, reportFileFor(sibling)), null);
        assert.equal(readRunReport(encoded, reportFileFor(sibling)), null);
      }
    }
  }
});

test('use only matching exported threads, keeping distinct crossposts for the same file', () => {
  const first = { file, community: 'hub', postCid: 'post' };
  const second = { ...first, community: 'another hub', postCid: 'second', file: { ...file, path: 'another-name.gguf' } };
  const wrong = [{ quantization: 'Q8_0' }, { pieces_root: '0'.repeat(64) }, { sha256: '1'.repeat(64) }].map((change, index) => ({
    ...first,
    file: { ...file, ...change },
    postCid: String(index),
  }));
  const entries = [first, ...wrong, second, first];
  assert.deepEqual(threadsForFile({ version: 1, entries }, file), [first, second]);
  assert.deepEqual(threadsForFile({ version: 1, entries: wrong }, file), []);
  assert.throws(() => threadsForFile({ version: 2, entries }, file));
});

test('hardware, runtime and peak memory filters compose without counting unknown memory as zero', () => {
  assert.equal(matchesRunReport(result, 'runtime CPU', '1'), true);
  assert.equal(matchesRunReport(result, 'GPU', ''), false);
  assert.equal(matchesRunReport(result, 'CPU', '0.4'), false);
  const unknown = { ...result, peak_memory_gib: undefined, verdict: 'slow' as const };
  assert.equal(matchesRunReport(unknown, '', ''), true);
  assert.equal(matchesRunReport(unknown, '', '32'), false);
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

test('each measured SmolLM2 result matches exactly one catalogue file and excludes private content', () => {
  const weights = snapshot.entries.flatMap((row) => row.files).map(reportFileFor);
  for (const run of smol.runs) {
    const matches = weights.filter((file) => readLocalRun(run, file));
    assert.deepEqual(matches, [run.file]);
    assert.ok(run.report.generation_tokens_per_second > 0 && run.report.peak_memory_gib > 0);
    assert.deepEqual(readLocalRun(run, run.file), run.report);
  }
});

test('v1 records only known settings, counters and sample checks, including execution failures', () => {
  const input: RunReportInput = {
    ...result,
    context_tokens: 8192,
    profile: {
      workload: 'inventory-v1',
      sample_match: false,
      gpu_layers: 0,
      cache_type: 'q8_0',
      max_tokens: 128,
      temperature: 0,
      reasoning: 'off',
      prompt_tokens: 2204,
      generation_steps: 12,
    },
  };
  const reply = encodeRunReport(input, file);
  assert.equal(JSON.parse(reply).schema, 'modelswarm.run-report.v1');
  assert.deepEqual(readRunReport(reply, file), input);
  assert.equal(JSON.parse(encodeRunReport(result, file)).schema, 'modelswarm.run-report.v0');
  const wrongSchema = { ...JSON.parse(reply), schema: 'modelswarm.run-report.v0' };
  assert.equal(readRunReport(JSON.stringify(wrongSchema), file), null);
  for (const change of [
    { threads: 0 },
    { offloaded_layers: -1 },
    { effective_context: 0 },
    { backend: 'user-supplied text' },
    { gpu_layers: 999 },
    { gpu_layers: true },
    { cache_type: 'bad' },
    { sample_match: 'yes' },
    { workload: 'custom' },
    { workload: undefined },
    { prompt_tokens: 9000 },
    { generation_steps: 129 },
    { temperature: -1 },
    { reasoning: 'on' },
    { max_tokens: 0 },
    { prompt: 'private' },
    { answer: 'also private' },
  ]) {
    const value = JSON.parse(reply);
    value.profile = { ...value.profile, ...change };
    assert.equal(readRunReport(JSON.stringify(value), file), null, JSON.stringify(change));
    assert.equal(readLocalRun({ file, report: { ...input, profile: value.profile } }, file), null);
  }
  const failed: RunReportInput = {
    hardware: 'test',
    runtime: 'test',
    context_tokens: 512,
    verdict: 'context-limit',
    profile: {
      gpu_layers: 'auto',
      cache_type: 'f16',
      temperature: 0,
      reasoning: 'off',
      prompt_tokens: 2204,
      max_tokens: 128,
    },
  };
  assert.deepEqual(readRunReport(encodeRunReport(failed, file), file), failed);
  assert.doesNotMatch(encodeRunReport(failed, file), /tokens_per_second/);
  const device = { ...input, profile: { ...input.profile!, backend: 'Metal' as const, effective_context: 8192, offloaded_layers: 33, threads: 12 } };
  assert.deepEqual(readRunReport(encodeRunReport(device, file), file), device);
});
