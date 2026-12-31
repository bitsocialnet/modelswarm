import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readRunLink, takeRunLink } from '../../src/lib/run-link.ts';

const report = {
  schema: 'modelswarm.run-report.v0',
  files: [{ path: 'model-Q4_K_M.gguf', sha256: 'a'.repeat(64), pieces_root: 'b'.repeat(64) }],
  quantization: 'Q4_K_M',
  hardware: 'NVIDIA GeForce RTX 4070 · x86_64 · 32 GiB RAM',
  runtime: 'llama.cpp b13171 · Linux 6.8',
  verdict: 'works',
  generation_tokens_per_second: 47.5,
};
const encode = (value: unknown) => Buffer.from(typeof value === 'string' ? value : JSON.stringify(value)).toString('base64url');

function open(href: string, state: unknown = null) {
  const entry = { location: new URL(href), history: { state } };
  const history = {
    replaceState(next: unknown, _title: string, url: string) {
      entry.location = new URL(url, entry.location);
      entry.history.state = next;
    },
  };
  takeRunLink({ location: entry.location, history });
  return { href: entry.location.href, state: entry.history.state as { usr: unknown } | null };
}

test('a shared run leaves the address and arrives whole', () => {
  const { href, state } = open('https://modelswarm.org/#/share?run=' + encode(report));
  assert.equal(href, 'https://modelswarm.org/#/share#share-run');
  const run = readRunLink(state?.usr);
  assert.equal(run?.report.hardware, report.hardware);
  assert.equal(run?.report.generation_tokens_per_second, 47.5);
  assert.deepEqual([run?.file.path, run?.file.sha256, run?.file.quantization], ['model-Q4_K_M.gguf', 'a'.repeat(64), 'Q4_K_M']);
});

test('a cut or changed link is reported and never shown as a run', () => {
  const link = encode(report);
  for (const run of ['', link.slice(0, -9), link + '!', '%7B%7D', encode('text'), encode({ ...report, extra: 1 }), encode({ ...report, note: 'x'.repeat(5000) }), '_w']) {
    const { href, state } = open('https://modelswarm.org/#/share?run=' + run);
    assert.equal(href, 'https://modelswarm.org/#/share#share-run', run);
    assert.equal(readRunLink(state?.usr), null, run);
  }
});

test('other pages and ordinary visits keep their address', () => {
  for (const hash of ['#/share', '#/share?query=1', '#/hub?run=abc', '#/share#setup'])
    assert.equal(open('https://modelswarm.org/' + hash).href, 'https://modelswarm.org/' + hash);
  for (const state of [null, undefined, 'text', {}, { run: 1 }]) assert.equal(readRunLink(state), undefined);
});
