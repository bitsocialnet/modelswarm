// Simulate a replaced model between verification and the next prompt.
import { Runner } from '../build/app/runner.js';
import { cpSync, linkSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as wait } from 'node:timers/promises';
import assert from 'node:assert/strict';

const { weights } = JSON.parse(readFileSync('../src/data/demo-release.json'));
const native = resolve('build/ModelSwarm-darwin-arm64/ModelSwarm.app/Contents/Resources/native');
const cache = realpathSync(mkdtempSync(join(tmpdir(), 'modelswarm-recheck-')));
const payload = join(cache, weights.sha256, 'payload');
const id = 'demo';
let state;
let disclosed = false;
const runner = new Runner(
  native,
  cache,
  (update) => {
    state = update;
  },
  () => {
    disclosed = true;
  },
);
async function until(condition) {
  const deadline = Date.now() + 10_000;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error('Timed out checking model');
    await wait(25);
  }
}
try {
  mkdirSync(payload, { recursive: true, mode: 0o700 });
  cpSync(process.env.QWEN_FILE, join(payload, weights.path));
  runner.dispatch({ action: 'select', id });
  await until(() => state.phase === 'ready');
  const duplicate = join(cache, 'duplicate');
  linkSync(join(payload, weights.path), duplicate);
  runner.dispatch({ action: 'run', id, prompt: 'No inference expected.', peers: false });
  await until(() => state.error);
  console.log(state.phase, state.error);
  assert.equal(state.phase, 'unavailable');
  assert.equal(state.result, undefined);
  runner.dispatch({ action: 'reveal', id });
  assert.equal(disclosed, false);
  rmSync(duplicate);
  runner.dispatch({ action: 'select', id });
  await until(() => state.phase === 'ready');
  assert.equal(state.error, undefined);
} finally {
  await runner.close();
  rmSync(cache, { recursive: true, force: true });
}
