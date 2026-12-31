const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { installerOptions, inspectBundle, checkCandidate, pinnedInputs } = require('../build/app/installer-policy.mjs');

test('the default DMG never uses credentials or submits a build', () => {
  const env = { MODELSWARM_SIGN_IDENTITY: 'b'.repeat(40), MODELSWARM_NOTARY_PROFILE: 'modelswarm' };
  assert.deepEqual(installerOptions([], env), { identity: undefined, profile: undefined, timestamp: false, suffix: 'local' });
  assert.deepEqual(installerOptions(['--sign-local'], env), { identity: 'B'.repeat(40), profile: undefined, timestamp: false, suffix: 'local-signed' });
  assert.deepEqual(installerOptions(['--sign'], env), { identity: 'B'.repeat(40), profile: undefined, timestamp: true, suffix: 'signed' });
  assert.deepEqual(installerOptions(['--sign', '--notarize'], env), { identity: 'B'.repeat(40), profile: 'modelswarm', timestamp: true, suffix: 'notarized' });
  for (const args of [['--sign-local', '--sign'], ['--notarize'], ['--sign-local', '--notarize'], ['--publish']]) assert.throws(() => installerOptions(args, env));
  assert.throws(() => installerOptions(['--sign'], { MODELSWARM_SIGN_IDENTITY: '-' }));
  assert.throws(() => installerOptions(['--sign', '--notarize'], { ...env, MODELSWARM_NOTARY_PROFILE: '' }));
});

test('sign only executable code, each bundle after its nested code, never external links', (t) => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'modelswarm-signing-')));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const app = join(base, 'ModelSwarm.app');
  const framework = join(app, 'Contents/Frameworks/Electron Framework.framework');
  const helper = join(app, 'Contents/Frameworks/Helper.app');
  const native = join(app, 'Contents/Resources/native');
  const lib = join(framework, 'Versions/A/Libraries');
  const magic = Buffer.from('cffaedfe', 'hex');
  for (const dir of [lib, native, join(app, 'Contents/MacOS'), join(helper, 'Contents/MacOS')]) mkdirSync(dir, { recursive: true });
  writeFileSync(join(app, 'Contents/MacOS/ModelSwarm'), magic);
  writeFileSync(join(framework, 'Versions/A/Electron Framework'), magic);
  writeFileSync(join(helper, 'Contents/MacOS/Helper'), magic);
  writeFileSync(join(native, 'python'), magic);
  writeFileSync(join(native, 'worker.py'), '#!/usr/bin/python3');
  writeFileSync(join(lib, 'codec.dylib'), magic);
  symlinkSync('A', join(framework, 'Versions/Current'));
  const { targets: paths } = inspectBundle(app);
  assert.deepEqual(new Set(paths), new Set([join(lib, 'codec.dylib'), join(native, 'python'), framework, helper, app]));
  assert.equal(paths.at(-1), app);
  assert.ok(paths.indexOf(join(lib, 'codec.dylib')) < paths.indexOf(framework));
  symlinkSync(base, join(native, 'outside'));
  assert.throws(() => inspectBundle(app), /outside app/);
});

test('decline to sign development builds and detect source or site archive drift', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'modelswarm-candidate-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const resources = join(dir, 'Contents/Resources');
  const notices = join(resources, 'Notices');
  const site = join(resources, 'app/site');
  mkdirSync(notices, { recursive: true });
  mkdirSync(site, { recursive: true });
  const manifest = { version: '0.0.1', verifiedArchives: {} };
  writeFileSync(join(resources, 'app/package.json'), JSON.stringify({ name: 'ModelSwarm', version: manifest.version }));
  writeFileSync(join(notices, 'ModelSwarm-source.zip'), 'archive');
  writeFileSync(join(site, 'modelswarm.zip'), 'archive');
  writeFileSync(join(site, 'third-party-licenses.md'), 'text');
  manifest.unsignedSHA256 = inspectBundle(dir).unsignedSHA256;
  writeFileSync(join(notices, 'provenance.json'), JSON.stringify(manifest));
  assert.equal(checkCandidate(dir, false).version, manifest.version);
  assert.throws(() => checkCandidate(dir, true), /pinned archives/);
  manifest.verifiedArchives = { ...pinnedInputs };
  writeFileSync(join(notices, 'provenance.json'), JSON.stringify(manifest));
  assert.equal(checkCandidate(dir, true).version, manifest.version);
  manifest.verifiedArchives[Object.keys(pinnedInputs)[0]] = 'a'.repeat(64);
  writeFileSync(join(notices, 'provenance.json'), JSON.stringify(manifest));
  assert.throws(() => checkCandidate(dir, true), /pinned archives/);
  writeFileSync(join(notices, 'ModelSwarm-source.zip'), 'changed');
  assert.throws(() => checkCandidate(dir, true), /changed after packaging/);
});
