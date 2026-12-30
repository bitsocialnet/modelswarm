import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { digest } from './inputs.mjs';
import { checkCandidate, installerOptions } from './installer-policy.mjs';

function run(tool: string, args: string[]) {
  execFileSync(tool, args, { stdio: 'inherit' });
}

function signApp(bundle: string, targets: string[], entitlements: string, identity: string, timestamp: string) {
  const identities = execFileSync('/usr/bin/security', ['find-identity', '-v', '-p', 'codesigning'], { encoding: 'utf8' });
  if (!identities.split('\n').some((row) => row.includes(identity + ' "Developer ID Application: ')))
    throw new Error('Valid Developer ID Application identity unavailable.');
  writeFileSync(entitlements, '<plist version="1.0"><dict><key>com.apple.security.cs.allow-jit</key><true/></dict></plist>\n');
  for (const path of targets) {
    // Only Electron processes need JIT. Keep library validation enabled everywhere.
    const extras = path.endsWith('.app') ? ['--entitlements', entitlements] : [];
    run('/usr/bin/codesign', ['--force', '--sign', identity, '--options', 'runtime', timestamp, ...extras, path]);
    if (path.includes('/Contents/Resources/native/')) run('/usr/bin/codesign', ['--verify', '--strict', path]);
  }
  run('/usr/bin/codesign', ['--verify', '--deep', '--strict', bundle]);
}

function notarize(dmg: string, app: string, profile: string) {
  console.log('Submitting signed DMG to the Apple notary service.');
  const result = JSON.parse(
    execFileSync('/usr/bin/xcrun', ['notarytool', 'submit', dmg, '--keychain-profile', profile, '--wait', '--output-format', 'json'], { encoding: 'utf8' }),
  );
  if (result.status !== 'Accepted') throw new Error(`Apple returned ${result.status} for submission ${result.id}. Inspect the notarytool log.`);
  console.log('Apple accepted submission ' + result.id);
  run('/usr/bin/xcrun', ['stapler', 'staple', dmg]);
  run('/usr/bin/xcrun', ['stapler', 'validate', dmg]);
  run('/usr/sbin/spctl', ['--assess', '--type', 'open', '--context', 'context:primary-signature', '--verbose=4', dmg]);
  run('/usr/sbin/spctl', ['--assess', '--type', 'execute', '--verbose=4', app]);
}

function installer() {
  const options = installerOptions(process.argv.slice(2), process.env);
  if (process.platform !== 'darwin' || process.arch !== 'arm64') throw new Error('Package on Apple Silicon.');
  const source = resolve('build/ModelSwarm-darwin-arm64/ModelSwarm.app');

  // Use a new directory on every invocation to preserve earlier installers for rollback.
  const out = mkdtempSync(resolve('build/installer-'));
  const stage = join(out, 'staging');
  const folder = join(stage, 'image');
  const app = join(folder, 'ModelSwarm.app');
  const dmg = join(stage, 'candidate.dmg');
  mkdirSync(folder, { recursive: true });
  try {
    run('/usr/bin/ditto', ['--norsrc', '--noextattr', source, app]);
    const { version, targets } = checkCandidate(app, !!options.identity);
    const filename = `ModelSwarm-${version}-arm64-${options.suffix}.dmg`;
    symlinkSync('/Applications', join(folder, 'Applications'));
    const timestamp = options.timestamp ? '--timestamp' : '--timestamp=none';
    if (options.identity) signApp(app, targets, join(stage, 'jit.plist'), options.identity, timestamp);
    run('/usr/bin/hdiutil', ['create', '-volname', 'ModelSwarm', '-srcfolder', folder, '-fs', 'HFS+', '-format', 'UDZO', dmg]);
    if (options.identity) {
      run('/usr/bin/codesign', ['--sign', options.identity, '--identifier', 'org.modelswarm.desktop.dmg', timestamp, dmg]);
      run('/usr/bin/codesign', ['--verify', '--strict', dmg]);
    }
    if (options.profile) notarize(dmg, app, options.profile);
    run('/usr/bin/hdiutil', ['verify', dmg]);
    const hash = digest(dmg);
    const finalPath = join(out, filename);
    renameSync(dmg, finalPath);
    writeFileSync(finalPath + '.sha256', hash + '  ' + filename + '\n');
    console.log(`Verified image at ${finalPath}\nSHA-256 ${hash}`);
    if (!options.profile) console.log('Local test only. Apple notarization and Gatekeeper assessment were skipped.');
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}

installer();
