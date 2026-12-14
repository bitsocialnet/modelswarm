const { test } = require('node:test');
const assert = require('node:assert/strict');
const { isAppPage, assetPath, validAction, webLink } = require('../build/app/policy.js');

test('require the bundled top-level SPA for native commands', () => {
  assert.ok(isAppPage('app://modelswarm/index.html#/release#run-reports'));
  for (const url of [
    'file:///index.html',
    'app://modelswarm/assets/app.js',
    'app://modelswarm/index.html?url=x',
    'app://modelswarm@other/index.html',
    'https://modelswarm.org/',
  ]) {
    assert.equal(isAppPage(url), false);
  }
});

test('serve normal static assets without accepting encoded path separators or absolute filenames', () => {
  assert.equal(assetPath('app://modelswarm/assets/qwen-thread.local-x_y.js'), 'assets/qwen-thread.local-x_y.js');
  for (const url of ['app://modelswarm@other/assets/main.js', 'app://modelswarm/%2Fetc/passwd', 'app://modelswarm/assets/%2e%2e%2fprivate', 'app://modelswarm//tmp/x']) {
    assert.equal(assetPath(url), undefined);
  }
});

test('the host only accepts bounded prompts, pause and explicit seeding', () => {
  for (const command of [
    null,
    {},
    { action: 'fetch' },
    { action: 'seed', enabled: 'yes' },
    { action: 'run', id: 'demo', prompt: 'x' },
    { action: 'run', id: 'demo', prompt: 'x'.repeat(501), peers: false },
    { action: 'run', id: 'demo', prompt: 'x\0y', peers: true },
  ]) {
    assert.equal(validAction(command), false);
  }
  assert.ok(validAction({ action: 'run', id: 'demo', prompt: 'Explain light.', peers: false }));
  assert.ok(validAction({ action: 'seed', enabled: true }));
  assert.ok(validAction({ action: 'pause' }));
});

test('do not pass arbitrary remote pages or custom protocols to the OS', () => {
  assert.ok(webLink('https://huggingface.co/Qwen/Qwen2.5-0.5B-Instruct-GGUF'));
  for (const link of [
    'mailto:me@example.com',
    'file:///tmp/foo',
    'https://github.com:9090',
    'https://other@github.com',
    'https://github.com.ex.org/',
    'http://localhost',
    'not a url',
  ])
    assert.equal(webLink(link), false);
});

test('curated files only accept exact digest selectors and HTTPS actions', () => {
  const id = 'a'.repeat(64);
  for (const value of ['../demo', 'demo/../../qwen', 'https://example.org', 'a'.repeat(63), 'a'.repeat(65), id.toUpperCase(), id + '\n']) {
    assert.equal(validAction({ action: 'select', id: value }), false);
    assert.equal(validAction({ action: 'download', id: value }), false);
    assert.equal(validAction({ action: 'run', id: value, peers: false, prompt: 'test' }), false);
  }
  assert.ok(validAction({ action: 'select', id }));
  assert.ok(validAction({ action: 'download', id }));
  assert.ok(validAction({ action: 'run', id, peers: false, prompt: 'test' }));
  assert.equal(validAction({ action: 'download', id: 'demo' }), false);
  assert.equal(validAction({ action: 'run', id, peers: true, prompt: 'test' }), false);
});

test('Finder can only receive a model selector and never a renderer path', () => {
  assert.ok(validAction({ action: 'reveal', id: 'demo' }));
  assert.ok(validAction({ action: 'reveal', id: '0'.repeat(64) }));
  assert.equal(validAction({ action: 'reveal', id: 'demo', path: '/tmp' }), false);
  assert.equal(validAction({ action: 'reveal', id: '../../Library' }), false);
});

test('cache actions accept bounded selection and limits, never paths or peers', () => {
  const id = 'b'.repeat(64);
  const valid = { action: 'share-cache', ids: [id], uploadMiB: 2, storageGiB: 16 };
  assert.ok(validAction(valid));
  assert.ok(validAction({ action: 'scan-cache' }));
  assert.ok(validAction({ action: 'stop-cache' }));
  assert.ok(webLink('https://nostrface.co/model/' + id));
  assert.equal(validAction({ action: 'scan-cache', root: '/' }), false);
  for (const bad of [
    { ids: [] },
    { ids: ['demo'] },
    { ids: ['../weight'] },
    { ids: [id, id] },
    { ids: [id + '\n'] },
    { ids: [1] },
    { uploadMiB: 0 },
    { uploadMiB: 1.5 },
    { uploadMiB: 101 },
    { storageGiB: 0 },
    { storageGiB: 1025 },
    { storageGiB: Infinity },
    { peers: [] },
    { preserve: true },
    { auto: true },
    { auto: false, preserve: true },
    { ids: [], auto: false, preserve: true },
  ]) {
    assert.equal(validAction({ ...valid, ...bad }), false);
  }
});

test('automatic sharing cannot inject model paths, sources or unbounded preservation options', () => {
  const automatic = { action: 'share-cache', auto: true, ids: [], uploadMiB: 1, storageGiB: 1 };
  assert.ok(validAction(automatic));
  assert.ok(validAction({ ...automatic, preserve: false }));
  assert.ok(validAction({ ...automatic, preserve: true, uploadMiB: 100, storageGiB: 1024 }));
  for (const bad of [
    { ids: ['a'.repeat(64)] },
    { auto: 1 },
    { auto: 'true' },
    { preserve: null },
    { preserve: 'yes' },
    { uploadMiB: 0 },
    { storageGiB: NaN },
    { storageGiB: 1025 },
    { path: '/tmp' },
    { url: 'https://example.org' },
    { seeders: 2 },
  ]) {
    assert.equal(validAction({ ...automatic, ...bad }), false);
  }
});
