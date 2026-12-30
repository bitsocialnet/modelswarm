// The fake worker is a script with a shebang, which Windows cannot start. stop_test.py covers the real worker there.
const test = process.platform === 'win32' ? require('node:test').test.skip : require('node:test').test;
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
const op=process.argv[5];
const log=msg=>require('node:fs').appendFileSync('operations',msg+'\\n');
log(op);
const {existsSync, readSync, writeFileSync}=require('node:fs');
// The app sends one line and keeps the input open.
const line=()=>{ let text=''; const byte=Buffer.alloc(1); while(readSync(0,byte)&&byte[0]!==10) text+=byte.toString('latin1'); return Buffer.from(text,'latin1').toString(); };
if(op==='status'||op==='pull'||op==='swarm') writeFileSync(op+'.json',line());
const match={id:'a'.repeat(64),name:'test.gguf',bytes:2**31,source:'Ollama',license:'mit',seeders:0,observedAt:'2026-12-12'};
if(op==='status') console.log(JSON.stringify({event:'status',phase:existsSync('idle')?'idle':'ready'}));
if(op==='run') {
  line();
  console.log(JSON.stringify({event:'running'}));
  process.exitCode=1;
}
if(op==='pull'||op==='swarm') console.log(JSON.stringify({event:'status',phase:'ready'}));
if(op==='scan-cache') {
  if(existsSync('fail-scan')) process.exit(1);
  console.log(JSON.stringify({event:'matches',matches:existsSync('empty-cache')?[]:[match]}));
}
if(op==='share-cache') {
  const req=JSON.parse(line());
  if(req.uploadMiB!==2||req.storageGiB!==4) process.exit(1);
  if(req.auto ? req.ids.length||typeof req.preserve!=='boolean' : req.ids[0]!==match.id||req.preserve) process.exit(1);
  process.once('SIGTERM',()=>{log('sharing-stopped');process.exit(0)});
  const report=update=>console.log(JSON.stringify({event:'shared',uploaded:100,active:[match],swarms:2,failed:0,downloaded:0,scanning:false,checking:false,...update}));
  if(req.auto) {
    report({active:[],swarms:0,...(req.preserve ? {checking:true,fetching:match.name,downloaded:256} : {scanning:true})});
    const scan=setInterval(()=>{
      if(!existsSync('next-scan'))return;
      clearInterval(scan);
      report(req.preserve ? {failed:1,downloaded:512} : {});
    },10);
  } else report({});
  setInterval(()=>{},50);
}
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

test('a Hub selection keeps its exact source even for a catalogue digest', () =>
  withSeed(async ({ runner, dir, until, current }) => {
    const id = 'b'.repeat(64);
    mkdirSync(join(dir, 'weights'));
    writeFileSync(join(dir, 'weights', id + '.json'), '{}');
    writeFileSync(join(dir, 'idle'), '');
    const target = { repo: 'mirror/copy', revision: 'a'.repeat(40), path: 'sub/renamed.gguf', bytes: 1234 };
    const input = (op) => JSON.parse(readFileSync(join(dir, op + '.json'), 'utf8'));
    for (const selection of [target, { ...target, revision: 'b'.repeat(40) }, undefined]) {
      runner.dispatch({ action: 'select', id, target: selection });
      await until(() => current().phase === 'idle');
      assert.deepEqual(input('status').target, selection);
      assert.deepEqual(current().target, selection);
      runner.dispatch({ action: 'run', id, prompt: 'test', peers: false, download: true });
      await until(() => current().phase === 'ready');
      assert.deepEqual(input('pull').target, selection);
    }
  }));

test('a Hub swarm request keeps the original target and requires an explicit expected root', () =>
  withSeed(async ({ runner, dir, until, current }) => {
    runner.dispatch({ action: 'seed', enabled: false });
    await until(() => current().seed === 'off');
    const id = 'c'.repeat(64);
    const target = { repo: 'a/b', revision: 'e'.repeat(40), path: 'q5.gguf', bytes: 1000 };
    const request = { action: 'run', id, prompt: 'test', peers: true, download: true };
    writeFileSync(join(dir, 'idle'), '');
    runner.dispatch({ action: 'select', id, target });
    await until(() => current().phase === 'idle');
    runner.dispatch(request);
    assert.equal(current().phase, 'idle');
    const expectedRoot = 'd'.repeat(64);
    runner.dispatch({ ...request, expectedRoot });
    await until(() => current().phase === 'ready');
    const received = JSON.parse(readFileSync(join(dir, 'swarm.json'), 'utf8'));
    assert.deepEqual(received.target, target);
    assert.equal(received.expectedRoot, expectedRoot);
  }));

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

test('a successful recheck after a Qwen seeder failure preserves the foreground run error', () =>
  withSeed(async ({ runner, dir, until, current }) => {
    runner.dispatch({ action: 'run', id: 'demo', prompt: 'test', peers: false });
    await until(() => current().phase === 'ready' && current().error);
    const error = current().error;
    assert.match(error, /couldn’t run/);
    writeFileSync(join(dir, 'fail-seed'), '');
    await until(() => current().seed === 'off' && current().phase === 'ready');
    assert.equal(readFileSync(join(dir, 'operations'), 'utf8'), 'status\nseed\nrun\nstatus\n');
    assert.equal(current().error, error);
  }));

test('cache uploads require a verified match and budget, stop on demand and quit', () =>
  withSeed(async ({ runner, dir, until, current }) => {
    const request = { action: 'share-cache', ids: ['a'.repeat(64)], uploadMiB: 2, storageGiB: 4 };
    const sharing = () => current().sharing;
    runner.dispatch(request);
    runner.dispatch({ action: 'scan-cache' });
    await until(() => sharing().phase === 'ready');
    runner.dispatch(request);
    assert.match(sharing().error, /Stop seeding/);
    assert.equal(sharing().blocked, true);
    runner.dispatch({ action: 'seed', enabled: false });
    await until(() => current().seed === 'off');
    assert.equal(sharing().error, undefined);
    assert.equal(sharing().blocked, undefined);
    runner.dispatch({ ...request, ids: ['b'.repeat(64)] });
    runner.dispatch({ ...request, storageGiB: 1 });
    assert.equal(sharing().phase, 'ready');
    runner.dispatch(request);
    await until(() => sharing().phase === 'on');
    assert.equal(sharing().uploaded, 100);
    assert.equal(sharing().activity.active[0].seeders, 0);
    assert.equal(sharing().activity.swarms, 2);
    runner.dispatch({ action: 'seed', enabled: true });
    assert.equal(current().seed, 'off');
    runner.dispatch({ action: 'stop-cache' });
    await until(() => sharing().phase === 'ready');
    runner.dispatch(request);
    await until(() => sharing().phase === 'on');
    await runner.close();
    assert.equal(readFileSync(join(dir, 'operations'), 'utf8'), 'status\nseed\nscan-cache\nstopped\nshare-cache\nsharing-stopped\nshare-cache\nsharing-stopped\n');
  }));

const automatic = { action: 'share-cache', ids: [], uploadMiB: 2, storageGiB: 4, auto: true };

test('only a successful scan enables automatic sharing, including with an empty cache', () =>
  withSeed(async ({ runner, dir, until, current }) => {
    const sharing = () => current().sharing;
    runner.dispatch({ action: 'seed', enabled: false });
    await until(() => current().seed === 'off');
    writeFileSync(join(dir, 'fail-scan'), '');
    runner.dispatch({ action: 'scan-cache' });
    await until(() => sharing().phase === 'failed');
    runner.dispatch(automatic);
    assert.equal(sharing().phase, 'failed');
    rmSync(join(dir, 'fail-scan'));
    writeFileSync(join(dir, 'empty-cache'), '');
    runner.dispatch({ action: 'scan-cache' });
    await until(() => sharing().phase === 'ready');
    assert.deepEqual(sharing().matches, []);
    runner.dispatch(automatic);
    await until(() => sharing().phase === 'on');
    assert.equal(sharing().selection.preserve, false);
    assert.equal(sharing().activity.scanning, true);
    assert.equal(sharing().activity.fetching, undefined);
    assert.equal(sharing().activity.downloaded, 0);
    writeFileSync(join(dir, 'next-scan'), '');
    await until(() => !sharing().activity.scanning);
    assert.equal(sharing().activity.active[0].name, 'test.gguf');
    assert.equal(sharing().activity.swarms, 2);
    runner.dispatch({ action: 'stop-cache' });
    await until(() => sharing().phase === 'ready');
    assert.equal(sharing().activity, undefined);
    assert.equal(sharing().selection.auto, undefined);
  }));

test('preservation needs a separate opt-in and reports progress until stopped or closed', () =>
  withSeed(async ({ runner, dir, until, current }) => {
    const sharing = () => current().sharing;
    runner.dispatch({ action: 'seed', enabled: false });
    await until(() => current().seed === 'off');
    runner.dispatch({ action: 'scan-cache' });
    await until(() => sharing().phase === 'ready');
    const request = { ...automatic, preserve: true };
    runner.dispatch({ ...request, ids: ['a'.repeat(64)] });
    runner.dispatch({ ...request, ids: ['a'.repeat(64)], auto: false });
    assert.equal(sharing().phase, 'ready');
    runner.dispatch(request);
    await until(() => sharing().phase === 'on');
    assert.equal(sharing().selection.preserve, true);
    assert.equal(sharing().activity.checking, true);
    assert.equal(sharing().activity.active.length, 0);
    assert.equal(sharing().activity.fetching, 'test.gguf');
    assert.equal(sharing().activity.downloaded, 256);
    writeFileSync(join(dir, 'next-scan'), '');
    await until(() => sharing().activity.failed === 1);
    assert.equal(sharing().activity.fetching, undefined);
    assert.equal(sharing().activity.downloaded, 512);
    assert.equal(sharing().activity.checking, false);
    assert.equal(sharing().activity.active.length, 1);
    runner.dispatch({ action: 'stop-cache' });
    await until(() => sharing().phase === 'ready');
    assert.equal(sharing().selection.preserve, undefined);
    runner.dispatch(request);
    await until(() => sharing().phase === 'on');
    await runner.close();
    runner.dispatch(request);
    assert.equal(readFileSync(join(dir, 'operations'), 'utf8'), 'status\nseed\nstopped\nscan-cache\nshare-cache\nsharing-stopped\nshare-cache\nsharing-stopped\n');
  }));

test('Qwen and automatic sharing cannot start competing peer sessions outside the upload cap', () =>
  withSeed(async ({ runner, dir, until, current }) => {
    runner.dispatch({ action: 'seed', enabled: false });
    await until(() => current().seed === 'off');
    writeFileSync(join(dir, 'idle'), '');
    runner.dispatch({ action: 'select', id: 'b'.repeat(64) });
    runner.dispatch({ action: 'select', id: 'demo' });
    await until(() => current().phase === 'idle');
    runner.dispatch({ action: 'scan-cache' });
    await until(() => current().sharing.phase === 'ready');
    const request = { action: 'run', id: 'demo', peers: true, prompt: 'Which model?' };
    runner.dispatch(request);
    runner.dispatch(automatic);
    assert.match(current().sharing.error, /Pause the Qwen peer download/);
    assert.equal(current().sharing.blocked, true);
    runner.dispatch({ action: 'pause' });
    await until(() => current().phase === 'paused');
    assert.equal(current().sharing.error, undefined);
    assert.equal(current().sharing.blocked, undefined);
    const paused = current().attempt;
    runner.dispatch(automatic);
    await until(() => current().sharing.phase === 'on');
    assert.equal(current().attempt, paused);
    runner.dispatch(request);
    assert.equal(current().attempt, paused + 1);
    assert.match(current().error, /Stop sharing/);
    assert.equal(current().phase, 'paused');
    writeFileSync(join(dir, 'next-scan'), '');
    await until(() => !current().sharing.activity.scanning);
    assert.match(current().error, /Stop sharing/);
    assert.equal(current().attempt, paused + 1);
    runner.dispatch({ ...request, peers: false });
    assert.equal(current().error, undefined);
    await until(() => current().phase === 'ready');
    assert.equal(current().attempt, paused + 2);
  }));

test('the Qwen seed conflict survives cache updates and clears on a successful retry', () =>
  withSeed(async ({ runner, dir, until, current }) => {
    runner.dispatch({ action: 'seed', enabled: false });
    await until(() => current().seed === 'off');
    runner.dispatch({ action: 'scan-cache' });
    await until(() => current().sharing.phase === 'ready');
    runner.dispatch(automatic);
    await until(() => current().sharing.phase === 'on');
    runner.dispatch({ action: 'seed', enabled: true });
    assert.match(current().error, /Stop sharing/);
    writeFileSync(join(dir, 'next-scan'), '');
    await until(() => !current().sharing.activity.scanning);
    runner.subscribe();
    assert.match(current().error, /Stop sharing/);
    runner.dispatch({ action: 'stop-cache' });
    await until(() => current().sharing.phase === 'ready');
    runner.dispatch({ action: 'seed', enabled: true });
    await until(() => current().seed === 'on');
    assert.equal(current().error, undefined);
  }));
