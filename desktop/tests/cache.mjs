import { spawnSync } from 'node:child_process';
import { linkSync, mkdirSync, mkdtempSync, realpathSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { homedir, tmpdir } from 'node:os';
import assert from 'node:assert/strict';

const app = resolve(process.env.MODELSWARM_APP ?? 'build/ModelSwarm-darwin-arm64/ModelSwarm.app');
const native = join(app, 'Contents/Resources/native');
const cache = realpathSync(mkdtempSync(join(tmpdir(), 'modelswarm-check-')));
const { entries } = JSON.parse(readFileSync('../src/data/openface.json'));
const files = entries.flatMap((entry) => entry.files);

function worker(id, operation = 'status') {
  const result = spawnSync(join(native, 'python/bin/python3.11'), ['-IBS', join(native, 'worker.py'), operation, cache, id], {
    encoding: 'utf-8',
    input: 'A bounded prompt.',
    timeout: 10_000,
  });
  if (result.error) throw result.error;
  if (result.status === 0) return JSON.parse(result.stdout.trim().split('\n').at(-1)).phase;
  assert.equal(result.status, 1, result.stderr);
  return 'rejected';
}

try {
  const buildVariables = readFileSync(join(native, 'python/lib/python3.11/_sysconfigdata__darwin_darwin.py'), 'utf8');
  assert.ok(!buildVariables.includes(homedir() + '/'), 'The packaged interpreter contains the builder’s home directory');
  assert.equal(worker('demo'), 'idle');
  for (const { sha256 } of files) assert.equal(worker(sha256), 'idle');
  const { path, sha256 } = files[0];
  const payload = join(cache, sha256, 'payload', path);
  assert.equal(worker(sha256, 'run'), 'idle');
  assert.equal(worker('demo', 'run'), 'idle');
  assert.equal(worker('../qwen-q4-k-m'), 'rejected');
  assert.equal(worker('0'.repeat(64)), 'rejected');
  assert.equal(worker(sha256, 'swarm'), 'rejected');
  assert.equal(worker(sha256, 'seed'), 'rejected');
  const decoy = join(cache, 'decoy');
  writeFileSync(decoy, 'GGUF');
  symlinkSync(decoy, payload);
  assert.equal(worker(sha256), 'rejected');
  rmSync(payload);
  linkSync(decoy, payload);
  assert.equal(worker(sha256), 'rejected');
  rmSync(payload);
  writeFileSync(payload, 'GGUF');
  assert.equal(worker(sha256, 'run'), 'paused');
  rmSync(payload);
  mkdirSync(payload);
  assert.equal(worker(sha256), 'rejected');
  console.log('Validated bundled metadata for Qwen and', files.length, 'other files. Missing files, corrupted files, symlinks and hard links rejected.');
} finally {
  rmSync(cache, { recursive: true, force: true });
}
