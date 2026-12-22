// Explicit opt-in. Downloads the 271 MB SmolLM2 file over HTTPS only.
// Use build/ for an isolated throwaway cache, never a user's models.
import { Runner } from '../build/app/runner.js';
import { constants, copyFileSync, existsSync, mkdtempSync, readFileSync, statSync, truncateSync } from 'node:fs';
import { resolve, join } from 'node:path';
import assert from 'node:assert/strict';
import { setTimeout as wait } from 'node:timers/promises';

const { entries } = JSON.parse(readFileSync('../src/data/openface.json'));
const { sha256: id, path, bytes } = entries.find((entry) => entry.name === 'unsloth/SmolLM2-360M-Instruct-GGUF').files[0];
assert.equal(bytes, 270590560);
const native = resolve('build/ModelSwarm-darwin-arm64/ModelSwarm.app/Contents/Resources/native');
const cache = mkdtempSync(resolve('build/transfer-'));
const payload = join(cache, id, 'payload', path);
console.log(cache);
let state;
let revealed;
const runner = new Runner(
  native,
  cache,
  (next) => {
    if (next.phase !== state?.phase || next.completed !== state?.completed) console.log(next.phase, next.completed, next.total);
    state = next;
  },
  (file) => {
    revealed = file;
  },
);
async function until(condition, timeout = 20_000) {
  const deadline = Date.now() + timeout;
  while (!condition()) {
    if (state?.error) throw new Error(state.error);
    if (Date.now() > deadline) throw new Error('Timeout waiting for transfer');
    await wait(100);
  }
}
try {
  runner.dispatch({ action: 'select', id });
  await until(() => state.phase === 'idle');
  runner.dispatch({ action: 'run', id, prompt: 'no download', peers: false });
  assert.equal(state.phase, 'idle');
  if (process.env.SMOLLM_FILE) {
    // Exercise recovery of an incomplete file, without changing the original fixture.
    copyFileSync(process.env.SMOLLM_FILE, payload, constants.COPYFILE_EXCL);
    truncateSync(payload, Math.floor(bytes * 0.8));
  }
  runner.dispatch({ action: 'download', id });
  await until(() => state.completed > 0 || state.phase === 'ready', 45_000);
  if (state.phase !== 'ready') {
    runner.dispatch({ action: 'pause' });
    await until(() => state.phase === 'paused' || state.phase === 'ready');
    if (state.phase === 'paused') {
      assert.ok(existsSync(join(cache, id, 'resume.data')));
      assert.ok(existsSync(payload));
      runner.dispatch({ action: 'download', id });
    }
  }
  await until(() => state.phase === 'ready', 150_000);
  assert.equal(statSync(payload).size, bytes);
  assert.equal(state.result, undefined);
  runner.dispatch({ action: 'reveal', id: 'demo' });
  assert.equal(revealed, undefined);
  runner.dispatch({ action: 'reveal', id });
  assert.equal(revealed, payload);
  runner.dispatch({ action: 'run', id, prompt: 'What is the capital of France? Give the city only.', peers: false });
  await until(() => state.phase === 'ready');
  assert.ok(state.result?.answer);
  console.log(state.result);
  assert.equal(state.seed, 'off');
} finally {
  await runner.close();
}
