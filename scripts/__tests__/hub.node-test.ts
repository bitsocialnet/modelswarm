import assert from 'node:assert/strict';
import { test } from 'node:test';
import { splitPaths } from '../../desktop/target.mts';
import { hubFile, hubPage, hubQuery, hubSnapshot, readHubSelection, runCommand, runnablePath, inspectHub, signCommand } from '../../src/lib/hub.ts';
import { readPins, pinPage } from '../../src/lib/saved-models.ts';

const repo = 'example/Model-GGUF';
const revision = '1'.repeat(40);
const sha256 = 'a'.repeat(64);
const path = 'small/test-Q4_K_M.gguf';
const observed = '2026-12-20T21:00:00.000Z';
const selected = { repo, revision, path };

test('report labels identify full precision and mixed-precision filenames from the pinned revisions', () => {
  for (const format of ['fp16', 'MXFP4_MOE', 'MXFP4', 'BF16', 'UD-IQ4_XS']) {
    assert.equal(hubFile(repo, revision, 'model-' + format + '.gguf', sha256, 2048).quantization, format.toUpperCase());
  }
});

const sibling = { rfilename: path, size: 2048, lfs: { sha256, size: 2048 } };
const metadata = { id: repo, sha: revision, siblings: [sibling] };
const snapshot = hubSnapshot(metadata, selected, observed);
const [file] = snapshot.files;

test('parse public Hub addresses locally and pin a specific file or commit', () => {
  assert.equal(hubQuery(repo), hubPage({ repo, revision: 'main' }));
  assert.equal(hubQuery('https://hf.co/' + repo + '/tree/' + revision + '/'), hubPage({ repo, revision }));
  for (const action of ['resolve', 'blob']) {
    const url = 'https://huggingface.co/' + repo + '/' + action + '/' + revision + '/' + path + '?download=true';
    assert.equal(hubQuery(url), hubPage(selected));
    assert.equal(hubQuery(url.replace(revision, 'refs%2Fpr%2F12')), hubPage({ ...selected, revision: 'refs/pr/12' }));
  }
  assert.equal(hubQuery('https://huggingface.co/gpt2'), hubPage({ repo: 'gpt2', revision: 'main' }));
  assert.equal(hubQuery('gpt2'), undefined);
  assert.equal(hubQuery('https://huggingface.co/' + repo + '#usage'), hubPage({ repo, revision: 'main' }));
  const release = 'Qm' + 'a'.repeat(44);
  const page = hubPage({ ...selected, file: sha256, release });
  const params = new URLSearchParams(page.split('?')[1]);
  assert.deepEqual(readHubSelection(params), { ...selected, file: sha256, release });
  const thread = { community: '12D3KooW' + 'a'.repeat(44), post: 'Qm' + 'd'.repeat(44) };
  const badge = hubPage({ ...selected, file: sha256, release, thread });
  const sharing = new URLSearchParams(badge.split('?')[1]);
  assert.deepEqual(readHubSelection(sharing), { ...selected, file: sha256, release, thread });
  sharing.delete('release');
  assert.equal(readHubSelection(sharing), null);
  sharing.set('release', release);
  sharing.append('post', thread.post);
  assert.equal(readHubSelection(sharing), null);
  sharing.delete('post');
  assert.equal(readHubSelection(sharing), null);
  params.append('file', sha256);
  assert.equal(readHubSelection(params), null);
});

test('do not forward credentials, fragments, arbitrary paths, repositories or URL schemes', () => {
  for (const bad of [
    'user@hf.co/owner/name',
    'http://hf.co/a/b',
    'https://alice:pw@huggingface.co/a/b',
    'https://huggingface.co.evil.test/a/b',
    'https://hf.co/a/b?token=secret',
    'https://hf.co/datasets/a/b',
    'https://hf.co/api/models',
    'https://hf.co/a/b/tree/main/subfolder',
    'https://hf.co/a/b/blob/main/%2e%2e/file.gguf',
    'https://hf.co/a/b/resolve/main/%00',
    'https://hf.co/a/b/blob/main/%ZZ',
    'https://hf.co/a/b/blob/main',
    '../foo',
    'repo/a--b',
    'foo/bar/extra',
  ]) {
    assert.equal(hubQuery(bad), undefined, bad);
  }
  for (const bad of [
    'x/$()foo.gguf',
    'a;echo.gguf',
    '../test.gguf',
    '/etc/file.gguf',
    'mmproj.gguf',
    'MTP/dflash-a-Q8_0.gguf',
    'mtp-a-Q4_0.gguf',
    'LoRA/x.gguf',
    'foo-00001-of-00002.gguf',
    'foo.imatrix.gguf',
    'test.gguf\n',
    '-h.gguf',
    'nested//file.gguf',
  ]) {
    assert.equal(runnablePath(bad), false, bad);
    assert.equal(signCommand(repo, revision, { ...file, path: bad }, 'mit', true), undefined);
    assert.equal(runCommand(repo, revision, { ...file, path: bad }, { context: 2048, cacheType: 'f16', gpuLayers: 'auto' }, 'llama.cpp'), undefined);
  }
});

test('models with an MTP head are listed and draft files are not', () => {
  // Same names as cli/tests/test_formats.py, taken from popular repositories.
  for (const [name, quantization] of [
    ['Contour-C2-Lite-95B-A7B-MTP.gguf', 'GGUF'],
    ['Qwopus3.8-27B-Flash-V2-MTP-Q4_K_M.gguf', 'Q4_K_M'],
    ['Qwen3.8-27B-GSQ-RCO-IQ3_S-mtp.gguf', 'IQ3_S'],
  ]) {
    assert.equal(runnablePath(name), true, name);
    assert.equal(hubFile(repo, revision, name, sha256, 24).quantization, quantization);
  }
});

test('a split model is listed only when a link to its first part can be opened', () => {
  const folders = 'a'.repeat(200) + '/' + 'b'.repeat(200) + '/';
  const first = (length: number) => folders + 'c'.repeat(length - folders.length - 20) + '-00001-of-00002.gguf';
  assert.equal(splitPaths(first(512))?.length, 2);
  assert.equal(splitPaths(first(513)), undefined);
});

test('publisher commands sign the exact selected GGUF and take a local path only on request', () => {
  const pin = 'modelswarm sign --hub https://huggingface.co/' + repo + '/blob/' + revision + '/' + path + ' --sha256 ' + sha256;
  const output = ' --key ~/.config/modelswarm/publisher.key.json -o release-aaaaaaaaaaaa.modelswarm';
  assert.equal(signCommand(repo, revision, file, 'apache-2.0', false), pin + ' --license apache-2.0' + output);
  assert.equal(signCommand(repo, revision, file, 'CC-BY-4.0', true), pin + ' --license CC-BY-4.0 --local-file ./' + path + output);
  for (const label of ['', 'a'.repeat(129), 'bad\n', 'a & b', '-o', '$PATH', 'x; echo', 'x`date`', 'a/../b', 'two words']) {
    assert.equal(signCommand(repo, revision, file, label, false), undefined);
  }
  assert.equal(signCommand('owner', revision, file, 'mit', true), undefined);
  assert.equal(signCommand('demo/$(date)', revision, file, 'mit', true), undefined);
  assert.equal(signCommand(repo, 'main', file, 'mit', true), undefined);
  assert.equal(signCommand(repo, revision, { ...file, sha256: 'wrong' }, 'mit', true), undefined);
});

test('a listing must agree on model, revision, file size and digest before exposing a command', () => {
  assert.equal(file.quantization, 'Q4_K_M');
  assert.equal(file.https, 'https://huggingface.co/' + repo + '/resolve/' + revision + '/' + path);
  assert.equal(
    runCommand(repo, revision, file, { context: 8192, cacheType: 'q4_0', gpuLayers: 0 }, 'llama.cpp'),
    `modelswarm run https://huggingface.co/${repo}/blob/${revision}/${path} --context 8192 --cache-type q4_0 --gpu-layers 0`,
  );
  // The CLI's own defaults stay out of the command.
  assert.equal(
    runCommand(repo, revision, file, { context: 4096, cacheType: 'f16', gpuLayers: 'auto' }, 'llama.cpp'),
    `modelswarm run https://huggingface.co/${repo}/blob/${revision}/${path}`,
  );
  assert.doesNotMatch(runCommand(repo, revision, file, { context: 8192, cacheType: 'f16', gpuLayers: 4 }, 'lmstudio')!, /--gpu-layers|--cache-type/);
  const command = runCommand('example/demo.json', revision, file, { context: 8192, cacheType: 'f16', gpuLayers: 0 }, 'llama.cpp', 'inventory-v1')!;
  assert.ok(command.startsWith('modelswarm run https://huggingface.co/example/demo.json/blob/'));
  // The CLI gives this sample 8,192 tokens unless told otherwise, so any other choice must be in the command.
  assert.ok(command.endsWith('demo.json/blob/' + revision + '/' + path + ' --gpu-layers 0 --sample inventory-v1'));
  assert.match(
    runCommand(repo, revision, file, { context: 4096, cacheType: 'f16', gpuLayers: 'auto' }, 'llama.cpp', 'inventory-v1')!,
    / --context 4096 --sample inventory-v1$/,
  );
  assert.doesNotMatch(runCommand(repo, revision, file, { context: 8192, cacheType: 'f16', gpuLayers: 0 }, 'ollama', 'private' as 'planet-v1')!, /private|--sample/);
  assert.throws(() => hubSnapshot({ ...metadata, id: 'other/name' }, selected, observed));
  assert.throws(() => hubSnapshot({ ...metadata, sha: '2'.repeat(40) }, selected, observed));
  assert.throws(() => hubSnapshot({ ...metadata, siblings: [sibling, sibling] }, selected, observed));
  assert.deepEqual(hubSnapshot({ ...metadata, siblings: [{ ...sibling, rfilename: 'README.md' }] }, selected, observed).files, []);
  for (const change of [{ size: 2047 }, { lfs: { size: 2048, sha256: 'bad' } }, { lfs: null }, { rfilename: 'docs/aux.txt' }]) {
    assert.throws(() => hubSnapshot({ ...metadata, siblings: [{ ...sibling, ...change }] }, selected, observed));
  }
  for (const change of [{ private: true }, { gated: 'manual' }, { gated: 'auto' }, { siblings: Array(4097).fill(sibling) }]) {
    assert.throws(() => hubSnapshot({ ...metadata, ...change }, selected, observed));
  }
});

test('a complete split model is one file with the size of all its parts', () => {
  const part = (index: number, size: number) => ({
    ...sibling,
    rfilename: `Q8_0/big-UD-Q8_0-0000${index}-of-00002.gguf`,
    size,
    lfs: { size, sha256: String(index).repeat(64) },
  });
  const list = (siblings: object[]) => hubSnapshot({ ...metadata, siblings }, selected, observed).files;
  const [split, ...rest] = list([part(2, 1000), part(1, 3000)]);
  assert.equal(rest.length, 0);
  assert.deepEqual([split.path, split.bytes, split.quantization, split.sha256], [part(1, 0).rfilename, 4000, 'UD-Q8_0', '1'.repeat(64)]);
  assert.deepEqual(
    split.parts?.map((item) => item.bytes),
    [3000, 1000],
  );
  const settings = { context: 2048, cacheType: 'f16', gpuLayers: 'auto' } as const;
  assert.match(runCommand(repo, revision, split, settings, 'llama.cpp')!, /\/blob\/1{40}\/Q8_0\/big-UD-Q8_0-00001-of-00002\.gguf --context 2048$/);
  assert.equal(runCommand(repo, revision, split, settings, 'ollama'), undefined);
  assert.equal(signCommand(repo, revision, split, 'mit', false), undefined);
  assert.deepEqual(list([part(1, 3000)]), []);
  assert.deepEqual(list([part(2, 1000)]), []);
});

test('the Hub fetch uses a fixed origin and omits credentials, redirects and referrers', async (t) => {
  const call = t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify(metadata)));
  const signal = new AbortController().signal;
  const result = await inspectHub({ ...selected, revision: 'refs/pr/3' }, signal);
  assert.deepEqual(result.files, snapshot.files);
  assert.deepEqual(call.mock.calls[0].arguments, [
    'https://huggingface.co/api/models/' + repo + '/revision/refs%2Fpr%2F3?blobs=true',
    {
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      redirect: 'error',
      signal,
      cache: 'no-store',
    },
  ]);
  call.mock.mockImplementation(async () => new Response(new Uint8Array(16777217)));
  await assert.rejects(inspectHub(selected, signal), /too large/);
});

test('saved pins rebuild only a public URL, bound storage and never run arbitrary state', () => {
  const value = { repo, revision, observedAt: observed, file };
  const changed = { ...value, file: { ...file, https: 'file:///tmp/foo', command: 'execute' } };
  const saved = readPins(JSON.stringify([changed, changed, { ...value, revision: 'main' }, { ...value, repo: '../foo' }]));
  assert.deepEqual(saved, [value]);
  assert.equal(pinPage(saved[0]), hubPage({ ...selected, file: sha256 }));
  assert.deepEqual(readPins('invalid'), []);
  assert.deepEqual(readPins(JSON.stringify(Array(65).fill(value))), []);
});
