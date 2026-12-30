const { test } = require('node:test');
const assert = require('node:assert/strict');
const { componentSources, inputsFor } = require('../build/app/inputs.mjs');

test('every system takes the same versions from pinned archives', () => {
  const versions = ['darwin-arm64', 'linux-x64', 'win32-x64'].map((name) => {
    const { target, ...inputs } = inputsFor(name);
    assert.equal(target, name);
    for (const { name, sha256, url } of [...Object.values(inputs), ...componentSources]) {
      assert.match(sha256, /^[0-9a-f]{64}$/, name);
      assert.match(url, /^https:\/\/(?:github\.com|codeload\.github\.com|files\.pythonhosted\.org)\//);
    }
    return Object.values(inputs).map(({ name }) => name.match(/^(electron-v[\d.]+|llama-b\d+|cpython-[\d.]+\+\d+|libtorrent-[\d.]+)/)[0]);
  });
  assert.deepEqual(versions[1], versions[0]);
  assert.deepEqual(versions[2], versions[0]);
});

test('a system without a build is named in the error', () => {
  for (const name of ['darwin-x64', 'win32-arm64', 'constructor']) assert.throws(() => inputsFor(name), new RegExp(name));
});
