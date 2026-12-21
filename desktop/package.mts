import { packager } from '@electron/packager';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';

if (process.platform !== 'darwin' || process.arch !== 'arm64') throw new Error('The desktop alpha currently packages on Apple Silicon.');
const site = resolve('../build');
if (!existsSync(join(site, 'index.html'))) throw new Error('First run corepack yarn build in the repository root.');
if (readdirSync(site, { recursive: true, withFileTypes: true }).some((item) => item.isSymbolicLink())) throw new Error('Build the desktop SPA without symlinks.');
const config = JSON.parse(readFileSync('package.json', 'utf8'));
const version = JSON.parse(readFileSync('../package.json', 'utf8')).version;
const electronVersion = config.devDependencies.electron;
const llamaArchive = resolve(process.env.LLAMA_CPP_ARCHIVE ?? 'build/llama-b13171-bin-macos-arm64.tar.gz');
if (!existsSync(llamaArchive)) throw new Error('Download the llama.cpp b13171 macOS arm64 archive as described in desktop/README.md.');
const runtime = resolve(process.env.CLI_PYTHON ?? '../cli/.venv/bin/python');
const app = realpathSync(mkdtempSync(join(tmpdir(), 'modelswarm-package-')));
const electronZipDir = process.env.ELECTRON_ZIP_DIR;

function digest(path: string) {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

function prepareIcon() {
  const icons = join(app, 'ModelSwarm.iconset');
  mkdirSync(icons);
  for (const size of [16, 32, 128, 256, 512]) {
    for (const scale of [1, 2]) {
      const name = `icon_${size}x${size}${scale === 1 ? '' : '@2x'}.png`;
      execFileSync('/usr/bin/sips', ['-s', 'format', 'png', '-Z', String(size * scale), '../public/logo.svg', '--out', join(icons, name)]);
    }
  }
  execFileSync('/usr/bin/iconutil', ['-c', 'icns', icons]);
  return join(app, 'ModelSwarm.icns');
}

function bundleRuntime(native: string, llamaDir: string) {
  const [python, modules] = execFileSync(
    runtime,
    [
      '-IB',
      '-c',
      [
        'import sys, pathlib, libtorrent as lt',
        'assert sys.version_info[:2] == (3, 11) and lt.__version__ == "2.1.1.0"',
        'print(pathlib.Path(sys.base_prefix).resolve())',
        'print(pathlib.Path(lt.__file__).resolve().parents[1])',
      ].join('\n'),
    ],
    { encoding: 'utf8' },
  )
    .trim()
    .split('\n');

  // Copy just the standalone interpreter and its standard library, never the
  // developer's virtual environment, site packages, credentials or cached data.
  mkdirSync(native);
  cpSync(join(python, 'bin/python3.11'), join(native, 'python/bin/python3.11'));
  cpSync(join(python, 'lib/python3.11'), join(native, 'python/lib/python3.11'), {
    recursive: true,
    verbatimSymlinks: true,
    filter: (source) => !['__pycache__', 'site-packages', 'ensurepip', 'tkinter', 'idlelib'].includes(basename(source)),
  });
  // uv writes its installation prefix to CPython's generated build variables.
  // Resolve it inside the bundle instead of embedding the builder's home path.
  const systemConfig = join(native, 'python/lib/python3.11/_sysconfigdata__darwin_darwin.py');
  const variables = readFileSync(systemConfig, 'utf8').replaceAll(python, '@python@');
  writeFileSync(
    systemConfig,
    variables +
      "\nimport sys\nfor key, value in build_time_vars.items():\n    if isinstance(value, str):\n        build_time_vars[key] = value.replace('@python@', sys.base_prefix)\n",
  );
  for (const name of ['libtorrent', 'libtorrent.dylibs']) cpSync(join(modules, name), join(native, name), { recursive: true, verbatimSymlinks: true });
  for (const file of ['__init__', 'engine', 'formats', 'manifest', 'cache', 'packing', 'upstream', 'completion'])
    cpSync(`../cli/src/modelswarm/${file}.py`, join(native, 'modelswarm', file + '.py'));
  cpSync('worker.py', join(native, 'worker.py'));
  cpSync('cache_seeding.py', join(native, 'cache_seeding.py'));
  cpSync('delivery.py', join(native, 'delivery.py'));
  cpSync('../cli/src/modelswarm/test-prompts.json', join(native, 'test-prompts.json'));
  cpSync('../src/data/openface.json', join(native, 'openface.json'));
  execFileSync(runtime, ['-IB', 'prepare_models.py', join(native, 'weights')]);
  cpSync('../public/demo/qwen-q4-k-m.json', join(native, 'qwen-q4-k-m.json'));
  cpSync('../LICENSE', join(native, 'LICENSE'));
  for (const name of readdirSync(llamaDir)) {
    if (
      name === 'LICENSE' ||
      name === 'llama-completion' ||
      /^lib(?:ggml[^/]*|llama-completion-impl|llama(?:-common)?(?:\.[\d.]+)?|mtmd(?:\.[\d.]+)?)\.dylib$/.test(name)
    ) {
      cpSync(join(llamaDir, name), join(native, 'llama', name), { verbatimSymlinks: true });
    }
  }
  for (const item of readdirSync(native, { recursive: true, withFileTypes: true })) {
    if (item.isSymbolicLink() && !realpathSync(join(item.parentPath, item.name)).startsWith(realpathSync(native) + '/')) {
      throw new Error(`Native module links outside the app: ${item.name}`);
    }
  }
  const pythonBin = join(native, 'python/bin/python3.11');
  const prefix = execFileSync(pythonBin, ['-IBS', '-c', 'import sys,sysconfig; assert sysconfig.get_config_var("prefix") == sys.prefix; print(sys.prefix)'], {
    encoding: 'utf8',
  }).trim();
  if (realpathSync(prefix) !== realpathSync(join(native, 'python'))) throw new Error('Python is not relocatable. Use a uv-managed CPython installation.');
  execFileSync(pythonBin, ['-IBS', join(native, 'worker.py'), 'status', join(app, 'empty-cache'), 'demo']);
  const version = spawnSync(join(native, 'llama/llama-completion'), ['--version'], { encoding: 'utf8' });
  if (version.status !== 0 || !(version.stdout + version.stderr).includes('build 13171, commit 88405c1af')) throw new Error('Expected llama.cpp b13171.');
}

try {
  if (digest(llamaArchive) !== '2aabc6be47f7287c30c734c6af2118a765b8e1db17bde84af3a34c134561d84b') throw new Error('Unexpected llama.cpp archive SHA-256.');
  execFileSync('/usr/bin/tar', ['-xzf', llamaArchive, '-C', app]);
  if (electronZipDir) {
    const archive = `electron-v${electronVersion}-darwin-arm64.zip`;
    const hashes = JSON.parse(readFileSync('node_modules/electron/checksums.json', 'utf8'));
    if (digest(join(electronZipDir, archive)) !== hashes[archive]) throw new Error('Unexpected Electron archive SHA-256.');
  }
  const manifest = JSON.parse(readFileSync('../public/demo/qwen-q4-k-m.json', 'utf8'));
  const signed = '../public/demo/qwen-signed-manifest.json';
  if (digest(signed) !== 'f3be8e3f6959ca66668a575c7bcd42ad56c66fa2a543fe2d2426a09ef0c99e1c') throw new Error('Unexpected publisher manifest.');
  for (const [index, file] of JSON.parse(readFileSync(signed, 'utf8')).files.entries()) {
    const local = manifest.files[index];
    if (file.path !== local.path || file.size !== local.size || file.pieces_root !== local.pieces_root || file.sha256 !== local.sha256)
      throw new Error('Qwen file identity differs.');
  }
  const dir = join(app, 'app');
  mkdirSync(dir);
  for (const file of ['main.js', 'preload.js', 'policy.js', 'runner.js', 'target.mjs']) cpSync(join('build/app', file), join(dir, file));
  cpSync(site, join(dir, 'site'), { recursive: true });
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'ModelSwarm', main: 'main.js', version, private: true }));
  const [output] = await packager({
    name: 'ModelSwarm',
    dir,
    out: resolve('build'),
    platform: 'darwin',
    arch: 'arm64',
    electronVersion,
    electronZipDir,
    icon: prepareIcon(),
    appBundleId: 'org.modelswarm.desktop',
    extendInfo: { LSMinimumSystemVersion: '15.0' },
    asar: false,
    asarIntegrityDigest: false,
    prune: false,
    overwrite: true,
  });
  const bundle = join(output, 'ModelSwarm.app');
  bundleRuntime(join(bundle, 'Contents/Resources/native'), join(app, 'llama-b13171'));
  console.log(`Built local Mac client at ${bundle}`);
} finally {
  rmSync(app, { recursive: true, force: true });
}
