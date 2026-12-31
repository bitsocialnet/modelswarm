const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { PassThrough } = require('node:stream');
const { Runner } = require('../build/app/runner.js');

const id = 'a'.repeat(64);
const target = { repo: 'a/b', revision: 'b'.repeat(40), path: 'test.gguf', bytes: 123 };
const expectedRoot = 'c'.repeat(64);

function transfer(t, operation) {
  let state;
  let child;
  t.mock.method(require('node:child_process'), 'spawn', (_, args) => {
    child = Object.assign(new EventEmitter(), { operation: args[3], stdin: new PassThrough(), stdout: new PassThrough(), kill: t.mock.fn() });
    return child;
  });
  const runner = new Runner(__dirname, __dirname, (next) => {
    state = next;
  });
  const line = (event) => child.stdout.write(JSON.stringify(event) + '\n');
  const close = (code, signal = null) => {
    child.stdout.end();
    child.emit('close', code, signal);
    return state;
  };
  runner.dispatch({ action: 'select', id, target });
  line({ event: 'status', phase: 'idle' });
  close(0);
  if (operation === 'download') runner.dispatch({ action: 'download', id });
  else runner.dispatch({ action: 'run', id, prompt: 'test', download: true, peers: operation === 'swarm', expectedRoot });
  assert.equal(child.operation, operation);
  line({ event: 'progress', completed: target.bytes, total: target.bytes, unit: 'bytes' });
  runner.dispatch({ action: 'pause' });
  // Windows has no signal that lets a worker save its progress. Its closed input asks instead.
  if (process.platform === 'win32') assert.ok(child.stdin.writableEnded);
  else assert.equal(child.kill.mock.callCount(), 1);
  assert.equal(state.phase, 'pausing');
  return { line, close, current: () => state };
}

for (const code of [0, 130, null]) {
  test(`a verified download survives Pause before worker exit ${code ?? 'SIGTERM'}`, (t) => {
    const { line, close } = transfer(t, 'download');
    line({ event: 'status', phase: 'ready' });
    assert.equal(close(code, code === null ? 'SIGTERM' : null).phase, 'ready');
  });
}

test('full byte progress alone does not complete a paused download', (t) => {
  const { close } = transfer(t, 'download');
  assert.equal(close(130).phase, 'paused');
});

for (const [operation, code] of [
  ['pull', 0],
  ['swarm', 130],
]) {
  test(`Pause preserves a completed ${operation} result buffered before worker exit ${code}`, (t) => {
    const { line, close, current } = transfer(t, operation);
    line({ event: 'identity', digest: id, root: expectedRoot });
    line({ event: 'running' });
    assert.equal(current().phase, 'pausing');
    line({ event: 'result', answer: 'done', verdict: 'works', metrics: { profile: {} } });
    const state = close(code);
    assert.equal(state.phase, 'ready');
    assert.equal(state.result.answer, 'done');
    assert.equal(state.piecesRoot, expectedRoot);
  });
}

test('full progress and a late handoff without a result still pause the run', (t) => {
  const { line, close } = transfer(t, 'swarm');
  line({ event: 'identity', digest: id, root: expectedRoot });
  line({ event: 'running' });
  const state = close(130);
  assert.equal(state.phase, 'paused');
  assert.equal(state.completed, target.bytes);
  assert.equal(state.result, undefined);
});

test('a prompt file left by a stopped worker is removed after the run, on quit and at the next start', async (t) => {
  const cache = mkdtempSync(join(tmpdir(), 'modelswarm-prompt-test-'));
  t.after(() => rmSync(cache, { recursive: true, force: true }));
  const leave = () => {
    mkdirSync(join(cache, 'prompt/modelswarm-prompt-x'), { recursive: true });
    writeFileSync(join(cache, 'prompt/modelswarm-prompt-x/prompt.txt'), 'private');
  };
  let child;
  t.mock.method(require('node:child_process'), 'spawn', () => {
    child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), kill: () => end(null, 'SIGTERM') });
    return child;
  });
  const end = (code, signal = null) => {
    child.stdout.end();
    child.emit('close', code, signal);
  };
  leave();
  const runner = new Runner(__dirname, cache, () => {});
  assert.equal(existsSync(join(cache, 'prompt')), false);
  runner.dispatch({ action: 'select', id, target });
  leave();
  end(1);
  assert.equal(existsSync(join(cache, 'prompt')), false);
  runner.dispatch({ action: 'select', id: 'demo' });
  leave();
  child.stdin.on('finish', () => end(130));
  await runner.close();
  assert.equal(existsSync(join(cache, 'prompt')), false);
});
