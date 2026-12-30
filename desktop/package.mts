import { packager } from '@electron/packager';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  componentSources,
  digest,
  electronArchive,
  electronHash,
  electronVersion,
  inspectBundle,
  llamaHash,
  llamaName,
  pythonArchive,
  pythonNotices,
  runtimeArchives,
  torrentWheel,
} from './installer-policy.mjs';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';

if (process.platform !== 'darwin' || process.arch !== 'arm64') throw new Error('The desktop alpha currently packages on Apple Silicon.');
const site = resolve('../build');
if (!existsSync(join(site, 'index.html'))) throw new Error('First run corepack yarn build in the repository root.');
if (readdirSync(site, { recursive: true, withFileTypes: true }).some((item) => item.isSymbolicLink())) throw new Error('Build the desktop SPA without symlinks.');
const version = JSON.parse(readFileSync('../package.json', 'utf8')).version;
if (electronVersion !== JSON.parse(readFileSync('package.json', 'utf8')).devDependencies.electron) throw new Error('Install the pinned Electron version.');
const llamaArchive = resolve(process.env.LLAMA_CPP_ARCHIVE ?? join('build', llamaName));
if (!existsSync(llamaArchive)) throw new Error('Download the llama.cpp b13171 macOS arm64 archive as described in desktop/README.md.');
const runtime = resolve(process.env.CLI_PYTHON ?? '../cli/.venv/bin/python');
const app = realpathSync(mkdtempSync(join(tmpdir(), 'modelswarm-package-')));
const electronZipDir = process.env.ELECTRON_ZIP_DIR;
const usePinnedRuntime = Object.keys(runtimeArchives).every((name) => existsSync(join('build', name)));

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
  const [localPython, localModules] = execFileSync(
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

  // Signing candidates take all distributed binary inputs from pinned archives,
  // even when prepare_models.py runs in the developer's virtual environment.
  if (usePinnedRuntime) {
    for (const [name, expected] of Object.entries(runtimeArchives)) {
      if (digest(join('build', name)) !== expected) throw new Error('Unexpected archive SHA-256: ' + name);
    }
    execFileSync('/usr/bin/tar', ['-xf', join('build', pythonArchive), '-C', app, 'python/bin/python3.11', 'python/lib/python3.11']);
    execFileSync('/usr/bin/tar', ['-xf', join('build', torrentWheel), '-C', app, 'libtorrent', 'libtorrent.dylibs']);
  }
  const python = usePinnedRuntime ? join(app, 'python') : localPython;
  const modules = usePinnedRuntime ? app : localModules;
  // Copy just the standalone interpreter and its standard library, never the
  // developer's virtual environment, site packages, credentials or cached data.
  mkdirSync(native);
  cpSync(join(python, 'bin/python3.11'), join(native, 'python/bin/python3.11'));
  cpSync(join(python, 'lib/python3.11'), join(native, 'python/lib/python3.11'), {
    recursive: true,
    verbatimSymlinks: true,
    filter: (source) =>
      !['__pycache__', 'site-packages', 'ensurepip', 'tkinter', 'idlelib'].includes(basename(source)) && !/^_(tkinter|testclinic)\./.test(basename(source)),
  });
  // Upstream CPython uses /install, uv substitutes an absolute prefix.
  // Resolve it inside the bundle instead of embedding the builder's home path.
  const systemConfig = join(native, 'python/lib/python3.11/_sysconfigdata__darwin_darwin.py');
  const variables = readFileSync(systemConfig, 'utf8')
    .replaceAll(python, '@python@')
    .replace(/(?<![\w./])\/install\b/g, '@python@');
  writeFileSync(
    systemConfig,
    variables +
      "\nimport sys\nfor key, value in build_time_vars.items():\n    if isinstance(value, str):\n        build_time_vars[key] = value.replace('@python@', sys.base_prefix)\n",
  );
  for (const name of ['libtorrent', 'libtorrent.dylibs']) cpSync(join(modules, name), join(native, name), { recursive: true, verbatimSymlinks: true });
  for (const file of ['__init__', 'engine', 'formats', 'manifest', 'cache', 'packing', 'upstream', 'ranges', 'completion', 'swarm', 'fit', 'hybrid', 'peer_delivery'])
    cpSync(`../cli/src/modelswarm/${file}.py`, join(native, 'modelswarm', file + '.py'));
  cpSync('worker.py', join(native, 'worker.py'));
  cpSync('cache_seeding.py', join(native, 'cache_seeding.py'));
  cpSync('delivery.py', join(native, 'delivery.py'));
  cpSync('../cli/src/modelswarm/delivery.json', join(native, 'modelswarm/delivery.json'));
  cpSync('../src/data/openface.json', join(native, 'openface.json'));
  cpSync('../cli/src/modelswarm/test-prompts.json', join(native, 'test-prompts.json'));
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
  const [prefix, pythonVersion, openssl] = execFileSync(
    pythonBin,
    [
      '-IBS',
      '-c',
      'import sys,sysconfig,ssl; assert sysconfig.get_config_var("prefix") == sys.prefix; print(sys.prefix); print(sys.version.split()[0]); print(ssl.OPENSSL_VERSION)',
    ],
    { encoding: 'utf8' },
  )
    .trim()
    .split('\n');
  if (realpathSync(prefix) !== realpathSync(join(native, 'python'))) throw new Error('Python is not relocatable. Use a uv-managed CPython installation.');
  execFileSync(pythonBin, ['-IBS', join(native, 'worker.py'), 'status', join(app, 'empty-cache'), 'demo']);
  const version = spawnSync(join(native, 'llama/llama-completion'), ['--version'], { encoding: 'utf8' });
  if (version.status !== 0 || !(version.stdout + version.stderr).includes('build 13171, commit 88405c1af')) throw new Error('Expected llama.cpp b13171.');
  return { pythonVersion, pythonOpenSSL: openssl };
}

function bundleNotices(output: string, resources: string, versions: ReturnType<typeof bundleRuntime>) {
  const notices = join(resources, 'Notices');
  const source = join(notices, 'ModelSwarm-source.zip');
  mkdirSync(notices);
  cpSync(join(output, 'LICENSE'), join(notices, 'electron.txt'));
  cpSync(join(output, 'LICENSES.chromium.html'), join(notices, 'LICENSES.chromium.html'));
  cpSync('../catalogue/PIRATE-FACE-INDEX-LICENSE', join(notices, 'pirate-face-index.txt'));
  for (const name of ['boost', 'libtorrent', 'openssl']) cpSync(`licenses/${name}.txt`, join(notices, name + '.txt'));
  if (usePinnedRuntime) execFileSync('/usr/bin/tar', ['-xf', join('build', pythonNotices), '-C', notices, 'python/licenses']);
  const verifiedSources: Record<string, string> = {};
  for (const name of ['@pkcprotocol/pkc-js', '@pkcprotocol/pkc-logger', 'rpc-websockets']) {
    const dependency = join('../node_modules', name, 'package.json');
    if (!existsSync(dependency)) continue;
    const { version } = JSON.parse(readFileSync(dependency, 'utf8'));
    const archive = `${basename(name)}-${version}-source.tar.gz`;
    const path = join('build', archive);
    if (!componentSources[archive] || !existsSync(path)) continue;
    if (digest(path) !== componentSources[archive]) throw new Error('Unexpected source archive SHA-256: ' + archive);
    cpSync(path, join(notices, archive));
    verifiedSources[archive] = componentSources[archive];
  }
  execFileSync(runtime, ['-IBS', 'package_source.py', source]);
  const provenance = {
    version,
    unsignedSHA256: inspectBundle(join(output, 'ModelSwarm.app')).unsignedSHA256,
    sourceSHA256: digest(source),
    siteSHA256: digest(join(resources, 'app/site/modelswarm.zip')),
    verifiedArchives: {
      ...(electronZipDir && { [electronArchive]: electronHash }),
      [llamaName]: llamaHash,
      ...(usePinnedRuntime && runtimeArchives),
      ...verifiedSources,
    },
    runtime: { ...versions, libtorrent: '2.1.1', llamaCpp: 'b13171', electron: electronVersion },
  };
  writeFileSync(join(notices, 'provenance.json'), JSON.stringify(provenance, null, 2) + '\n');
}

try {
  if (digest(llamaArchive) !== llamaHash) throw new Error('Unexpected llama.cpp archive SHA-256.');
  execFileSync('/usr/bin/tar', ['-xzf', llamaArchive, '-C', app]);
  if (electronZipDir && digest(join(electronZipDir, electronArchive)) !== electronHash) throw new Error('Unexpected Electron archive SHA-256.');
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
  for (const file of ['main.js', 'preload.js', 'platform.js', 'policy.js', 'runner.js', 'target.mjs']) cpSync(join('build/app', file), join(dir, file));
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
  const resources = join(bundle, 'Contents/Resources');
  const versions = bundleRuntime(join(resources, 'native'), join(app, 'llama-b13171'));
  bundleNotices(output, resources, versions);
  console.log(`Built local Mac client at ${bundle}`);
} finally {
  rmSync(app, { recursive: true, force: true });
}
