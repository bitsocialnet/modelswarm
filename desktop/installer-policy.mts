import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, readlinkSync, realpathSync } from 'node:fs';
import { isAbsolute, join, relative, sep } from 'node:path';
import { parseArgs } from 'node:util';
import { componentSources, inputsFor } from './inputs.mjs';

const { target: _, ...inputs } = inputsFor('darwin-arm64');
export const pinnedInputs = Object.fromEntries([...Object.values(inputs), ...componentSources].map(({ name, sha256 }) => [name, sha256]));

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
export function inspectBundle(bundle: string, provenance = 'Contents/Resources/Notices/provenance.json') {
  const targets: string[] = [];
  const inventory: string[] = [];
  const root = realpathSync(bundle);
  function visit(dir: string) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      // One spelling for every system, so the same files give the same inventory.
      const name = relative(root, path).split(sep).join('/');
      if (entry.isSymbolicLink()) {
        const link = readlinkSync(path);
        if (isAbsolute(link) || !realpathSync(path).startsWith(root + sep)) throw new Error('Link outside app bundle: ' + name);
        inventory.push(JSON.stringify([name, 'link', link]));
      } else if (entry.isDirectory()) {
        visit(path);
        if (/\.(app|framework)$/.test(name)) targets.push(path);
      } else if (entry.isFile()) {
        if (name === provenance) continue;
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
