import assert from 'node:assert/strict';
import { test } from 'node:test';
import { browserReport, ModelFileError, verifiedWeights } from '../../src/lib/browser-run.ts';
import { readLocalRun } from '../../src/lib/run-report.ts';

const file = { size: 3, sha256: 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad' };
const url = 'https://huggingface.co/example/file.gguf';
const ignore = () => {};

test('local weights are checked against the pinned digest without network access', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', () => assert.fail('Unexpected network call'));
  const { signal } = new AbortController();
  const progress: number[] = [];
  const blob = await verifiedWeights(new Blob(['abc']), file, signal, (n) => progress.push(n));
  assert.equal(await blob.text(), 'abc');
  assert.equal(progress.at(-1), 100);
  for (const value of ['ab', 'abcd', 'abd']) {
    await assert.rejects(verifiedWeights(new Blob([value]), file, signal, ignore), ModelFileError);
  }
  assert.equal(fetch.mock.callCount(), 0);
});

test('the HTTPS flow omits cookies, referrers and persistent cache and verifies streamed bytes', async (t) => {
  const { signal } = new AbortController();
  t.mock.method(globalThis, 'fetch', (input: string, request: unknown) => {
    assert.equal(input, url);
    assert.deepEqual(request, { signal, credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store' });
    return new Response(
      new ReadableStream({
        start(controller) {
          for (const byte of 'abc') controller.enqueue(new TextEncoder().encode(byte));
          controller.close();
        },
      }),
    );
  });
  const progress: number[] = [];
  const blob = await verifiedWeights(url, file, signal, (n) => progress.push(n));
  assert.equal(await blob.text(), 'abc');
  assert.deepEqual(progress, [33, 66, 100]);
});

test('HTTP errors, partial files, truncation, corruption and excess bytes never reach inference', async (t) => {
  const { signal } = new AbortController();
  const responses = [new Response('abc', { status: 503 }), new Response('abc', { status: 206 }), new Response('ab'), new Response('xyz'), new Response('abcd')];
  t.mock.method(globalThis, 'fetch', () => responses.shift());
  while (responses.length) await assert.rejects(verifiedWeights(url, file, signal, ignore), ModelFileError);
});

test('cancel halts the source mid-stream and prevents a retry with a stale signal', async (t) => {
  const abort = new AbortController();
  let cancelled = false;
  const fetch = t.mock.method(
    globalThis,
    'fetch',
    () =>
      new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(new Uint8Array([97]));
          },
          cancel() {
            cancelled = true;
          },
        }),
      ),
  );
  await assert.rejects(
    verifiedWeights(url, file, abort.signal, () => abort.abort()),
    { name: 'AbortError' },
  );
  assert.ok(cancelled);
  await assert.rejects(verifiedWeights(url, file, abort.signal, ignore), { name: 'AbortError' });
  assert.equal(fetch.mock.callCount(), 1);
});

test('a large single chunk still yields progress and accepts cancellation before the last block', async (t) => {
  const source = new Uint8Array(9 * 1024 * 1024);
  const abort = new AbortController();
  const progress: number[] = [];
  t.mock.method(
    globalThis,
    'fetch',
    () =>
      new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(source);
            controller.close();
          },
        }),
      ),
  );
  const result = verifiedWeights(url, { size: source.length, sha256: file.sha256 }, abort.signal, (percent) => {
    progress.push(percent);
    setTimeout(() => abort.abort(), 0);
  });
  await assert.rejects(result, { name: 'AbortError' });
  assert.ok(progress[0] > 0 && progress[0] < 100);
  assert.equal(progress.length, 1);
});

test('a valid run report includes only available measurements and round trips through the review gate', () => {
  const report = browserReport('b123', 1024, { prompt_per_second: 12.2356, predicted_per_second: 9.1 });
  const expected = { path: 'qwen.gguf', sha256: file.sha256, pieces_root: '1'.repeat(64), quantization: 'Q4_K_M' };
  assert.deepEqual(report, {
    hardware: 'CPU (1 thread)',
    runtime: 'wllama / llama.cpp b123',
    context_tokens: 1024,
    verdict: 'works',
    prompt_tokens_per_second: 12.24,
    generation_tokens_per_second: 9.1,
  });
  assert.deepEqual(readLocalRun({ report, file: expected }, expected), report);
  assert.equal(readLocalRun({ report, file: expected }, { ...expected, sha256: 'a'.repeat(64) }), null);
  assert.deepEqual(browserReport('b123', 1024, { prompt_per_second: NaN, predicted_per_second: 0 }), browserReport('b123', 1024));
});
