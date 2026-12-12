const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { setTimeout: wait } = require('node:timers/promises');
const { Runner } = require('../build/app/runner.js');

async function withSeed(check) {
  const dir = mkdtempSync(join(tmpdir(), 'modelswarm-shutdown-'));
  const bin = join(dir, 'python/bin');
  mkdirSync(bin, { recursive: true });
  writeFileSync(
    join(bin, 'python3.11'),
    `#!${process.execPath}
const op=process.argv[4];
const log=msg=>require('node:fs').appendFileSync('operations',msg+'\\n');
log(op);
if(op==='status') console.log(JSON.stringify({event:'status',phase:'ready'}));
if(op==='seed'){
  setInterval(()=>{if(require('node:fs').existsSync('fail-seed'))process.exit(1)},10);
  process.once('SIGTERM',()=>setTimeout(()=>{log('stopped');process.exit(0)},50));
  console.log(JSON.stringify({event:'seed',uploaded:0}));
}`,
    { mode: 0o700 },
  );
  let state;
  const runner = new Runner(dir, dir, (next) => {
    state = next;
  });
  async function until(condition) {
    const deadline = Date.now() + 3000;
    while (!condition()) {
      if (Date.now() > deadline) throw new Error('Timed out waiting for worker');
      await wait(10);
    }
  }
  try {
    runner.dispatch({ action: 'select', id: 'demo' });
    await until(() => state.phase === 'ready');
    runner.dispatch({ action: 'seed', enabled: true });
    await until(() => state.seed === 'on');
    await check({ runner, dir, until, current: () => state });
  } finally {
    await runner.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

test('closing a seed waits for exit and never starts another worker', () =>
  withSeed(async ({ runner, dir }) => {
    await runner.close();
    await wait(100);
    assert.equal(readFileSync(join(dir, 'operations'), 'utf8'), 'status\nseed\nstopped\n');
  }));

test('a background Qwen seeder failure preserves another model’s error', () =>
  withSeed(async ({ runner, dir, until, current }) => {
    const id = 'b'.repeat(64);
    runner.dispatch({ action: 'select', id });
    await until(() => current().id === id && current().error);
    const error = current().error;
    assert.equal(current().seed, 'on');
    writeFileSync(join(dir, 'fail-seed'), '');
    await until(() => current().seed === 'off');
    assert.equal(current().error, error);
    runner.dispatch({ action: 'select', id: 'demo' });
    await until(() => current().phase === 'ready');
    assert.match(current().error, /seed Qwen/);
  }));
