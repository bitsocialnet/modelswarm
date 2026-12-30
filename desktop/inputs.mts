import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';

// Every binary in the app comes from one of these archives. Check a new digest
// against its publisher before changing it here.
export type Input = { name: string; sha256: string; url: string };
export type Target = 'darwin-arm64' | 'linux-x64' | 'win32-x64';

const require = createRequire(import.meta.url);
export const electronVersion = require('electron/package.json').version as string;
const checksums = require('electron/checksums.json') as Record<string, string>;

function electron(target: Target): Input {
  const name = `electron-v${electronVersion}-${target}.zip`;
  return { name, sha256: checksums[name], url: `https://github.com/electron/electron/releases/download/v${electronVersion}/${name}` };
}
const llama = (name: string, sha256: string): Input => ({ name, sha256, url: 'https://github.com/ggml-org/llama.cpp/releases/download/b13171/' + name });
const python = (build: string, sha256: string): Input => {
  const name = 'cpython-3.11.15+20260510-' + build;
  return { name, sha256, url: 'https://github.com/astral-sh/python-build-standalone/releases/download/20260510/' + encodeURIComponent(name) };
};
const torrent = (build: string, sha256: string, path: string): Input => {
  const name = `libtorrent-2.1.1-cp311-cp311-${build}.whl`;
  return { name, sha256, url: `https://files.pythonhosted.org/packages/${path}/${name}` };
};

const targets = {
  'darwin-arm64': {
    electron: electron('darwin-arm64'),
    llama: llama('llama-b13171-bin-macos-arm64.tar.gz', '2aabc6be47f7287c30c734c6af2118a765b8e1db17bde84af3a34c134561d84b'),
    python: python('aarch64-apple-darwin-install_only.tar.gz', '03bcedae9b19a48888d7dc8ba064f73f6efaaf2b13f6a8e1a1bcc062df13e855'),
    notices: python('aarch64-apple-darwin-pgo+lto-full.tar.zst', '0fdbc1a816bb04d0c8244c51ef623372f92870c6e8f7e6c603575976cbb0d1ea'),
    torrent: torrent(
      'macosx_15_0_arm64',
      '068a693e4aa744b41c0fcb7bac80befff8182981462f5e9b33c73dfe1c13704b',
      'c5/95/bd4df0d598e69ff4c3075a04cd04489ba787511b3921b37294a3848453ef',
    ),
  },
  // Vulkan runs on NVIDIA, AMD and Intel cards with the driver people already have.
  'linux-x64': {
    electron: electron('linux-x64'),
    llama: llama('llama-b13171-bin-ubuntu-vulkan-x64.tar.gz', '40233e459624654c2d05cc4e43df51c3072be4ac255e3d83e69380fe1a2708b0'),
    python: python('x86_64-unknown-linux-gnu-install_only_stripped.tar.gz', '171dffd8c0f66e8a0725364a7428015b22fc18dd298b24f541392e17dd0e561f'),
    notices: python('x86_64-unknown-linux-gnu-pgo+lto-full.tar.zst', 'b39fa2759249edaeda915ecf02221111cce5f91cbd3b3abc39882414ce6b9061'),
    torrent: torrent(
      'manylinux_2_17_x86_64.manylinux2014_x86_64',
      '36c823ddd89283cd37f03a8cc0dae17f096ba45247e029713ee0f8f00b8ecf08',
      'cc/04/821365b3523973b749edeee73cc12215fe20523fd98e3169c6c8f5a77dd1',
    ),
  },
  'win32-x64': {
    electron: electron('win32-x64'),
    llama: llama('llama-b13171-bin-win-vulkan-x64.zip', '71436f810fce3195ce5f90603184cc14da31f5401c60d1624ef8c723ff74a0cd'),
    python: python('x86_64-pc-windows-msvc-install_only_stripped.tar.gz', '756d7f148498b8822f6aedf44a020613576f09983161f346ad36dcef6238cdc3'),
    notices: python('x86_64-pc-windows-msvc-pgo-full.tar.zst', 'f43b97ae11df57bca86b6523f12f0a3dc00cd269faccf6ec6577a3ad30795356'),
    torrent: torrent(
      'win_amd64',
      '1db0d91cc90f6f8b0deef088ad9366d534b98dce9399f76de0f1eecefb56bff7',
      '7b/ba/9185569da1602bd53e01ff4a7a877b8cb8dbf519f1fc4bbdf56646d03ef5',
    ),
  },
} satisfies Record<Target, Record<string, Input>>;

export function inputsFor(name: string) {
  const target = name as Target;
  if (!Object.hasOwn(targets, target)) throw new Error(`No desktop build for ${target}. Use Apple Silicon, 64-bit Windows or 64-bit Linux.`);
  return { target, ...targets[target] };
}

// Archives correspond to the npm gitHead for each installed version.
const source = (name: string, repo: string, commit: string, sha256: string): Input => ({
  name: name + '-source.tar.gz',
  sha256,
  url: `https://codeload.github.com/${repo}/tar.gz/${commit}`,
});
export const componentSources = [
  source('pkc-js-0.0.194', 'pkcprotocol/pkc-js', 'ce7f6cae236e496c74e6f877318ee6487a649827', '7ac32bc2b7dc1af8d8ca322b68ce0c2387b77eab04d1596e92c5e03c2be7517e'),
  source('pkc-logger-0.3.1', 'pkcprotocol/pkc-logger', 'f73ffb36fab1cd106c89a8a21e3f924ab3ace3d5', '6c4c70ffb8acc6c66e6f4eca386c64fcdbbc592a6741e437ca6c60ee047d8e82'),
  source(
    'rpc-websockets-9.3.8',
    'elpheria/rpc-websockets',
    '783ade0f4d80dad3fc3c4d959e24c18ef0a24f73',
    '772b6876a699e65c106243857a4469b776dc6ba10f723d00447c26e4692964d9',
  ),
];

export function digest(path: string) {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

export function checkInput({ name, sha256 }: Input, path: string) {
  if (!sha256 || digest(path) !== sha256) throw new Error('Unexpected archive SHA-256: ' + name);
}
