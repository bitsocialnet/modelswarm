const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { setTimeout: wait } = require('node:timers/promises');
const { Runner } = require('../build/app/runner.js');

test('closing a seed waits for exit and never starts another worker', async () => {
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
  setInterval(()=>{},1000);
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
    await runner.close();
    await wait(100);
    assert.equal(readFileSync(join(dir, 'operations'), 'utf8'), 'status\nseed\nstopped\n');
  } finally {
    await runner.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
