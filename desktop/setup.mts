import { getMakeNsisPath } from 'app-builder-lib/out/toolsets/windows.js';
import { Arch, build, Platform } from 'electron-builder';
import { mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { digest, inputsFor } from './inputs.mjs';
import { inspectBundle } from './installer-policy.mjs';

// Makes the Windows installer and the Linux AppImage from a finished app build.
// installer.mts makes the Mac disk image. Nothing here signs or publishes.
const { target } = inputsFor(process.env.MODELSWARM_TARGET ?? `${process.platform}-${process.arch}`);
if (target === 'darwin-arm64') throw new Error('Use node build/app/installer.mjs for the Mac disk image.');
const windows = target === 'win32-x64';
const source = resolve('build/ModelSwarm-' + target);
const provenance = 'resources/Notices/provenance.json';
const { version, unsignedSHA256 } = JSON.parse(readFileSync(join(source, provenance), 'utf8'));
if (inspectBundle(source, provenance).unsignedSHA256 !== unsignedSHA256) throw new Error('The app changed after packaging. Rebuild it before making the installer.');

// electron-builder 26 starts the installer's compiler through a batch file, which cuts quoted paths at a space.
// Start the compiler itself instead, as electron-builder 27 does: https://github.com/electron-userland/electron-builder/issues/10689
const nsis = '1.2.1';
if (windows && process.platform === 'win32') process.env.ELECTRON_BUILDER_NSIS_DIR = join(dirname((await getMakeNsisPath(nsis)).path), 'windows');

const out = mkdtempSync(resolve('build/installer-'));
const [file] = (
  await build({
    targets: (windows ? Platform.WINDOWS : Platform.LINUX).createTarget(windows ? 'nsis' : 'AppImage', Arch.x64),
    prepackaged: source,
    publish: 'never',
    config: {
      appId: 'org.modelswarm.desktop',
      productName: 'ModelSwarm',
      extraMetadata: { name: 'ModelSwarm', version, description: 'Run open-weight models on your own computer', author: 'ModelSwarm' },
      directories: { output: join(out, 'work') },
      // This AppImage runtime needs no FUSE library. The launcher keeps Chromium's
      // sandbox and only drops it where the system forbids the sandbox.
      toolsets: { appimage: '1.0.3', nsis },
      win: { icon: 'icons/icon.ico', signAndEditExecutable: false },
      // Installs for the current user, so Windows asks for no administrator
      // password. Downloaded models stay when the app is removed.
      nsis: { oneClick: true, perMachine: false, packElevateHelper: false, deleteAppDataOnUninstall: false, differentialPackage: false },
      linux: { icon: 'icons/icon.png', category: 'Science', executableName: 'ModelSwarm' },
    },
  })
).filter((path) => /\.(exe|AppImage)$/.test(path));
const name = windows ? `ModelSwarm-Setup-${version}.exe` : `ModelSwarm-${version}-x64.AppImage`;
const installer = join(out, name);
renameSync(file, installer);
rmSync(join(out, 'work'), { recursive: true, force: true });
writeFileSync(installer + '.sha256', `${digest(installer)}  ${basename(installer)}\n`);
console.log(`Unsigned installer at ${installer}`);
