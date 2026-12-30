const { test } = require('node:test');
const assert = require('node:assert/strict');
const { join } = require('node:path');
const { dataFolder, pythonIn, workerEnv } = require('../build/app/platform.js');

test('models stay out of roaming profiles and settings folders', () => {
  assert.equal(dataFolder('win32', { LOCALAPPDATA: join('/local') }, '/home'), join('/local', 'ModelSwarm', 'Data'));
  assert.equal(dataFolder('win32', {}, '/home'), join('/home', 'AppData', 'Local', 'ModelSwarm', 'Data'));
  assert.equal(dataFolder('linux', {}, '/home/a'), join('/home/a', '.local/share', 'ModelSwarm'));
  assert.equal(dataFolder('linux', { XDG_DATA_HOME: '/data' }, '/home/a'), join('/data', 'ModelSwarm'));
  assert.equal(dataFolder('linux', { XDG_DATA_HOME: 'relative' }, '/home/a'), join('/home/a', '.local/share', 'ModelSwarm'));
  assert.equal(dataFolder('darwin', {}, '/Users/a'), undefined);
});

test('the worker never inherits credentials or library overrides', () => {
  const secrets = { HF_TOKEN: 'x', AWS_SECRET_ACCESS_KEY: 'x', LD_LIBRARY_PATH: '/tmp/.mount', PYTHONPATH: '/x', LLAMA_ARG_MODEL: 'x', SSL_CERT_FILE: 'x' };
  for (const platform of ['darwin', 'linux', 'win32']) {
    const env = workerEnv(platform, { ...secrets, HOME: '/h', USERPROFILE: '/u', SystemRoot: 'D:\\Win' }, 'Some CPU');
    for (const name of Object.keys(secrets)) assert.equal(env[name], undefined, `${platform} ${name}`);
  }
});

test('each system gets what Python and its graphics driver need', () => {
  assert.deepEqual(workerEnv('darwin', { HOME: '/h', TMPDIR: '/t', PATH: '/evil' }, 'M3'), { PATH: '/usr/bin:/bin', HOME: '/h', TMPDIR: '/t', LANG: 'en_US.UTF-8' });
  const linux = workerEnv('linux', { HOME: '/h', VK_DRIVER_FILES: '/icd.json' }, 'Ryzen');
  assert.equal(linux.VK_DRIVER_FILES, '/icd.json');
  assert.equal(linux.MODELSWARM_CHIP, 'Ryzen');
  const windows = workerEnv('win32', { SystemRoot: 'D:\\Win', LOCALAPPDATA: 'L', TEMP: 'T', PATH: 'evil' }, 'Core');
  assert.equal(windows.PATH, 'D:\\Win\\System32;D:\\Win');
  assert.equal(windows.TEMP, 'T');
  assert.equal(workerEnv('win32', {}).SystemRoot, 'C:\\Windows');
});

test('Python has its own layout on Windows', () => {
  assert.equal(pythonIn('/n', 'win32'), join('/n', 'python/python.exe'));
  assert.equal(pythonIn('/n', 'linux'), join('/n', 'python/bin/python3.11'));
});
