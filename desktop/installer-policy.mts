import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { readFileSync, readdirSync, readlinkSync, realpathSync } from 'node:fs';
import { isAbsolute, join, relative } from 'node:path';
import { parseArgs } from 'node:util';

const require = createRequire(import.meta.url);
export const electronVersion = require('electron/package.json').version as string;
export const electronArchive = `electron-v${electronVersion}-darwin-arm64.zip`;
export const electronHash = require('electron/checksums.json')[electronArchive] as string;
export const llamaName = 'llama-b13171-bin-macos-arm64.tar.gz';
export const llamaHash = '2aabc6be47f7287c30c734c6af2118a765b8e1db17bde84af3a34c134561d84b';
export const pythonArchive = 'cpython-3.11.15+20260510-aarch64-apple-darwin-install_only.tar.gz';
export const pythonNotices = 'cpython-3.11.15+20260510-aarch64-apple-darwin-pgo+lto-full.tar.zst';
export const torrentWheel = 'libtorrent-2.1.1-cp311-cp311-macosx_15_0_arm64.whl';
export const runtimeArchives = {
  [pythonArchive]: '03bcedae9b19a48888d7dc8ba064f73f6efaaf2b13f6a8e1a1bcc062df13e855',
  [pythonNotices]: '0fdbc1a816bb04d0c8244c51ef623372f92870c6e8f7e6c603575976cbb0d1ea',
  [torrentWheel]: '068a693e4aa744b41c0fcb7bac80befff8182981462f5e9b33c73dfe1c13704b',
};

// Archives correspond to the npm gitHead for each installed version. Keep
// these optional for development and require the reviewed set for signing.
export const componentSources: Record<string, string> = {
  'pkc-js-0.0.194-source.tar.gz': '7ac32bc2b7dc1af8d8ca322b68ce0c2387b77eab04d1596e92c5e03c2be7517e',
  'pkc-logger-0.3.1-source.tar.gz': '6c4c70ffb8acc6c66e6f4eca386c64fcdbbc592a6741e437ca6c60ee047d8e82',
  'rpc-websockets-9.3.8-source.tar.gz': '772b6876a699e65c106243857a4469b776dc6ba10f723d00447c26e4692964d9',
};
export const pinnedInputs = { [electronArchive]: electronHash, [llamaName]: llamaHash, ...runtimeArchives, ...componentSources };

export function digest(path: string) {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

export function installerOptions(args: string[], env: NodeJS.ProcessEnv) {
  const { values } = parseArgs({ args, options: { sign: { type: 'boolean' }, 'sign-local': { type: 'boolean' }, notarize: { type: 'boolean' } } });
  if (values.sign && values['sign-local']) throw new Error('Choose either --sign-local or --sign.');
  if (values.notarize && !values.sign) throw new Error('Uploading a DMG to Apple requires --sign --notarize.');
  const sign = values.sign || values['sign-local'];
  const identity = sign ? env.MODELSWARM_SIGN_IDENTITY?.trim().toUpperCase() : undefined;
  if (sign && (!identity || !/^[0-9A-F]{40}$/.test(identity))) throw new Error('Set MODELSWARM_SIGN_IDENTITY to the Developer ID Application certificate fingerprint.');
  const profile = values.notarize ? env.MODELSWARM_NOTARY_PROFILE?.trim() : undefined;
  if (values.notarize && (!profile || profile.startsWith('-'))) throw new Error('Specify a notarytool keychain profile in MODELSWARM_NOTARY_PROFILE.');
  return { identity, profile, timestamp: !!values.sign, suffix: profile ? 'notarized' : values.sign ? 'signed' : identity ? 'local-signed' : 'local' };
}

// Walk children before their enclosing bundles. Recursive readdir follows
// framework aliases on some Node versions, so check links without descending.
export function inspectBundle(bundle: string) {
  const targets: string[] = [];
  const inventory: string[] = [];
  const root = realpathSync(bundle);
  function visit(dir: string) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      const name = relative(root, path);
      if (entry.isSymbolicLink()) {
        const link = readlinkSync(path);
        if (isAbsolute(link) || !realpathSync(path).startsWith(root + '/')) throw new Error('Link outside app bundle: ' + name);
        inventory.push(JSON.stringify([name, 'link', link]));
      } else if (entry.isDirectory()) {
        visit(path);
        if (/\.(app|framework)$/.test(name)) targets.push(path);
      } else if (entry.isFile()) {
        if (name === 'Contents/Resources/Notices/provenance.json') continue;
        const bytes = readFileSync(path);
        inventory.push(JSON.stringify([name, 'file', createHash('sha256').update(bytes).digest('hex')]));
        // A 64-bit Mach-O or a universal binary. The bundle signature covers
        // its own main executable, which must not be signed before its children.
        if (bytes.length < 4 || ![0xcffaedfe, 0xcafebabe, 0xcafebabf].includes(bytes.readUInt32BE())) continue;
        if (name.startsWith('Contents/MacOS/') || /\.app\/Contents\/MacOS\/[^/]+$/.test(name) || /([^/]+)\.framework\/Versions\/[^/]+\/\1$/.test(name)) continue;
        if (!name.startsWith('Contents/Frameworks/') && !name.startsWith('Contents/Resources/native/')) throw new Error('Unexpected binary in ' + name);
        targets.push(path);
      } else throw new Error('Unexpected filesystem entry in the app: ' + name);
    }
  }
  visit(root);
  return { targets: [...targets, root], unsignedSHA256: createHash('sha256').update(inventory.sort().join('\n')).digest('hex') };
}

export function checkCandidate(source: string, signed: boolean) {
  const { targets, unsignedSHA256 } = inspectBundle(source);
  const resources = join(source, 'Contents/Resources');
  const { name, version } = JSON.parse(readFileSync(join(resources, 'app/package.json'), 'utf8'));
  if (name !== 'ModelSwarm' || typeof version !== 'string' || !/^\d+\.\d+\.\d+$/.test(version)) throw new Error('Expected a ModelSwarm app build.');
  const notices = join(resources, 'Notices');
  const manifest = JSON.parse(readFileSync(join(notices, 'provenance.json'), 'utf8'));
  if (manifest.version !== version || manifest.unsignedSHA256 !== unsignedSHA256) throw new Error('The app changed after packaging. Rebuild it before making the DMG.');
  if (!readFileSync(join(resources, 'app/site/third-party-licenses.md')).length) throw new Error('Rebuild the site with third-party licenses.');
  if (signed && Object.entries(pinnedInputs).some(([name, hash]) => !hash || manifest.verifiedArchives[name] !== hash)) {
    throw new Error('Signing requires a build from pinned archives. See desktop/PACKAGING.md.');
  }
  return { version, targets };
}
