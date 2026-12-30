import { packager } from '@electron/packager';
import { execFileSync, spawnSync } from 'node:child_process';
import { inspectBundle } from './installer-policy.mjs';
import { checkInput, componentSources, digest, electronVersion, inputsFor } from './inputs.mjs';
import { pythonIn } from './platform.js';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { tmpdir } from 'node:os';

// MODELSWARM_TARGET=win32-x64 lays out an app for another system. It cannot run
// there: only that system can supply its C++ runtime and start the result.
const { target, ...inputs } = inputsFor(process.env.MODELSWARM_TARGET ?? `${process.platform}-${process.arch}`);
const [platform, arch] = target.split('-') as ['darwin' | 'linux' | 'win32', 'arm64' | 'x64'];
const native = platform === process.platform && arch === process.arch;
const mac = platform === 'darwin';
const windows = platform === 'win32';
const site = resolve('../build');
if (!existsSync(join(site, 'index.html'))) throw new Error('First run corepack yarn build in the repository root.');
if (readdirSync(site, { recursive: true, withFileTypes: true }).some((item) => item.isSymbolicLink())) throw new Error('Build the desktop SPA without symlinks.');
const version = JSON.parse(readFileSync('../package.json', 'utf8')).version;
if (electronVersion !== JSON.parse(readFileSync('package.json', 'utf8')).devDependencies.electron) throw new Error('Install the pinned Electron version.');
const llamaArchive = resolve(process.env.LLAMA_CPP_ARCHIVE ?? join('build', inputs.llama.name));
const runtime = resolve(process.env.CLI_PYTHON ?? (process.platform === 'win32' ? '../cli/.venv/Scripts/python.exe' : '../cli/.venv/bin/python'));
const electronZipDir = process.env.ELECTRON_ZIP_DIR ?? (existsSync(join('build', inputs.electron.name)) ? resolve('build') : undefined);
const runtimeArchives = [inputs.python, inputs.notices, inputs.torrent];
const usePinnedRuntime = runtimeArchives.every(({ name }) => existsSync(join('build', name)));
// A Mac build can borrow the developer's Python. It is never signed that way.
if (!existsSync(llamaArchive) || (!usePinnedRuntime && !(mac && native)))
  throw new Error('First run corepack yarn inputs to download the pinned Python, libtorrent, llama.cpp and Electron builds.');
const app = realpathSync(mkdtempSync(join(tmpdir(), 'modelswarm-package-')));

function extract(archive: string, folder: string, members: string[] = []) {
  mkdirSync(folder, { recursive: true });
  if (/\.(whl|zip)$/.test(archive)) return execFileSync(runtime, ['-I', '-m', 'zipfile', '-e', archive, folder]);
  // Git for Windows puts a tar on the path that takes C: for a remote host.
  const tar = process.platform === 'win32' ? join(process.env.SystemRoot!, 'System32/tar.exe') : 'tar';
  execFileSync(tar, ['-xf', archive, '-C', folder, ...members]);
}

function prepareIcon() {
  if (!mac) return resolve('icons/icon.ico');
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

// The developer's own interpreter and libtorrent, for a Mac build without the pinned archives.
function localRuntime() {
  const check = [
    'import sys, pathlib, libtorrent as lt',
    'assert sys.version_info[:2] == (3, 11) and lt.__version__ == "2.1.1.0"',
    'print(pathlib.Path(sys.base_prefix).resolve())',
    'print(pathlib.Path(lt.__file__).resolve().parents[1])',
  ].join('\n');
  return execFileSync(runtime, ['-IB', '-c', check], { encoding: 'utf8' }).trim().split('\n');
}

function copyPython(python: string, resources: string) {
  const unused = /^(?:__pycache__|site-packages|ensurepip|tkinter|idlelib|turtledemo|_tkinter\..*|_testclinic\..*|_test.*\.pyd|_ctypes_test\.pyd|(?:tcl|tk)\d+t\.dll)$/;
  const filter = (source: string) => !unused.test(basename(source));
  const library = windows ? 'Lib' : 'lib/python3.11';
  // Copy just the standalone interpreter and its standard library, never the
  // developer's virtual environment, site packages, credentials or cached data.
  for (const name of windows ? ['python.exe', 'python3.dll', 'python311.dll', 'vcruntime140.dll', 'vcruntime140_1.dll', 'LICENSE.txt', 'DLLs'] : ['bin/python3.11'])
    cpSync(join(python, name), join(resources, 'python', name), { recursive: true, filter });
  cpSync(join(python, library), join(resources, 'python', library), { recursive: true, verbatimSymlinks: true, filter });
  // Upstream CPython uses /install, uv substitutes an absolute prefix.
  // Resolve it inside the bundle instead of embedding the builder's home path.
  for (const name of readdirSync(join(resources, 'python', library)).filter((name) => name.startsWith('_sysconfigdata_'))) {
    const file = join(resources, 'python', library, name);
    const variables = readFileSync(file, 'utf8')
      .replaceAll(python, '@python@')
      .replace(/(?<![\w./])\/install\b/g, '@python@');
    writeFileSync(
      file,
      variables +
        "\nimport sys\nfor key, value in build_time_vars.items():\n    if isinstance(value, str):\n        build_time_vars[key] = value.replace('@python@', sys.base_prefix)\n",
    );
  }
}

function copyLlama(from: string, to: string) {
  const parts = {
    darwin: /^(?:LICENSE|llama-completion|lib(?:ggml[^/]*|llama-completion-impl|llama(?:-common)?(?:\.[\d.]+)?|mtmd(?:\.[\d.]+)?)\.dylib)$/,
    linux: /^(?:LICENSE|llama-completion|lib(?:ggml[^/]*|llama-completion-impl|llama(?:-common)?|mtmd)\.so(?:\.[\d.]+)?)$/,
    win32: /^(?:LICENSE-LLVM-OpenMP|llama-completion\.exe|(?:ggml[^/]*|llama-completion-impl|llama(?:-common)?|mtmd|libomp)\.dll)$/,
  }[platform];
  for (const name of readdirSync(from)) if (parts.test(name)) cpSync(join(from, name), join(to, name), { verbatimSymlinks: true });
}

// llama.cpp and libtorrent need these, and a clean computer may not have them.
// Take them from the build system, where Ubuntu and Visual Studio keep them current.
function copySystemLibraries(resources: string, notices: string) {
  if (mac) return;
  if (!native) return console.log(`Without the ${platform} runtime libraries. Build on ${platform} for an app that starts.`);
  if (!windows) {
    cpSync(realpathSync('/usr/lib/x86_64-linux-gnu/libgomp.so.1'), join(resources, 'llama/libgomp.so.1'));
    cpSync(realpathSync('/usr/share/doc/libgomp1/copyright'), join(notices, 'libgomp.txt'));
    return;
  }
  // Microsoft supports installing the redistributable DLLs next to the programs that use them.
  const found = execFileSync(
    join(process.env['ProgramFiles(x86)']!, 'Microsoft Visual Studio/Installer/vswhere.exe'),
    ['-latest', '-products', '*', '-find', 'VC/Redist/MSVC/*/x64/Microsoft.VC*.CRT/msvcp140.dll'],
    { encoding: 'utf8' },
  )
    .trim()
    .split(/\r?\n/)
    .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
  if (!found.at(-1)) throw new Error('Install the Visual C++ redistributable files with Visual Studio.');
  for (const name of ['msvcp140.dll', 'vcruntime140.dll', 'vcruntime140_1.dll'])
    for (const folder of ['python', 'llama']) cpSync(join(dirname(found.at(-1)!), name), join(resources, folder, name));
}

function bundleRuntime(native: string, llamaDir: string) {
  const [localPython, localModules] = usePinnedRuntime ? [] : localRuntime();
  // Signing candidates take all distributed binary inputs from pinned archives,
  // even when prepare_models.py runs in the developer's virtual environment.
  if (usePinnedRuntime) {
    for (const input of runtimeArchives) checkInput(input, join('build', input.name));
    extract(join('build', inputs.python.name), app);
    extract(join('build', inputs.torrent.name), app);
  }
  mkdirSync(native);
  copyPython(localPython ?? join(app, 'python'), native);
  for (const name of ['libtorrent', 'libtorrent.dylibs']) {
    const module = join(localModules ?? app, name);
    if (existsSync(module)) cpSync(module, join(native, name), { recursive: true, verbatimSymlinks: true });
  }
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
  copyLlama(llamaDir, join(native, 'llama'));
  for (const item of readdirSync(native, { recursive: true, withFileTypes: true })) {
    if (item.isSymbolicLink() && !realpathSync(join(item.parentPath, item.name)).startsWith(realpathSync(native) + sep)) {
      throw new Error(`Native module links outside the app: ${item.name}`);
    }
  }
}

// Start the bundled programs before anyone else has to.
function checkRuntime(resources: string) {
  const versions = { python: '3.11.15', libtorrent: '2.1.1', llamaCpp: 'b13171', electron: electronVersion };
  if (!native) return versions;
  const pythonBin = pythonIn(resources, platform);
  const [prefix, python, pythonOpenSSL] = execFileSync(
    pythonBin,
    [
      '-IBS',
      '-c',
      'import sys,sysconfig,ssl; assert sysconfig.get_config_var("prefix") == sys.prefix; print(sys.prefix); print(sys.version.split()[0]); print(ssl.OPENSSL_VERSION)',
    ],
    { encoding: 'utf8' },
  )
    .trim()
    .split(/\r?\n/);
  if (realpathSync(prefix) !== realpathSync(join(resources, 'python'))) throw new Error('Python is not relocatable. Use a uv-managed CPython installation.');
  execFileSync(pythonBin, ['-IBS', join(resources, 'worker.py'), 'status', join(app, 'empty-cache'), 'demo']);
  const llama = spawnSync(join(resources, 'llama', windows ? 'llama-completion.exe' : 'llama-completion'), ['--version'], { encoding: 'utf8' });
  if (llama.status !== 0 || !(llama.stdout + llama.stderr).includes('build 13171, commit 88405c1af')) throw new Error('Expected llama.cpp b13171.');
  return { ...versions, python, pythonOpenSSL };
}

function bundleNotices(output: string, bundle: string, resources: string) {
  const notices = join(resources, 'Notices');
  const source = join(notices, 'ModelSwarm-source.zip');
  cpSync(join(output, 'LICENSE'), join(notices, 'electron.txt'));
  cpSync(join(output, 'LICENSES.chromium.html'), join(notices, 'LICENSES.chromium.html'));
  cpSync('../catalogue/PIRATE-FACE-INDEX-LICENSE', join(notices, 'pirate-face-index.txt'));
  for (const name of ['boost', 'libtorrent', 'llama.cpp', 'openssl']) cpSync(`licenses/${name}.txt`, join(notices, name + '.txt'));
  if (usePinnedRuntime) extract(join('build', inputs.notices.name), notices, ['python/licenses']);
  const verifiedSources: Record<string, string> = {};
  for (const name of ['@pkcprotocol/pkc-js', '@pkcprotocol/pkc-logger', 'rpc-websockets']) {
    const dependency = join('../node_modules', name, 'package.json');
    if (!existsSync(dependency)) continue;
    const { version } = JSON.parse(readFileSync(dependency, 'utf8'));
    const archive = componentSources.find((source) => source.name === `${basename(name)}-${version}-source.tar.gz`);
    const path = archive && join('build', archive.name);
    if (!path || !existsSync(path)) continue;
    checkInput(archive, path);
    cpSync(path, join(notices, archive.name));
    verifiedSources[archive.name] = archive.sha256;
  }
  execFileSync(runtime, ['-IBS', 'package_source.py', source]);
  const provenance = {
    version,
    unsignedSHA256: inspectBundle(bundle).unsignedSHA256,
    sourceSHA256: digest(source),
    siteSHA256: digest(join(resources, 'app/site/modelswarm.zip')),
    verifiedArchives: {
      ...Object.fromEntries(
        [...(electronZipDir ? [inputs.electron] : []), inputs.llama, ...(usePinnedRuntime ? runtimeArchives : [])].map(({ name, sha256 }) => [name, sha256]),
      ),
      ...verifiedSources,
    },
    runtime: checkRuntime(join(resources, 'native')),
  };
  writeFileSync(join(notices, 'provenance.json'), JSON.stringify(provenance, null, 2) + '\n');
}

try {
  checkInput(inputs.llama, llamaArchive);
  extract(llamaArchive, join(app, 'llama'));
  if (electronZipDir) checkInput(inputs.electron, join(electronZipDir, inputs.electron.name));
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
    platform,
    arch,
    electronVersion,
    electronZipDir,
    icon: prepareIcon(),
    appBundleId: 'org.modelswarm.desktop',
    extendInfo: { LSMinimumSystemVersion: '15.0' },
    win32metadata: { CompanyName: 'ModelSwarm', FileDescription: 'ModelSwarm', ProductName: 'ModelSwarm' },
    asar: false,
    asarIntegrityDigest: false,
    prune: false,
    overwrite: true,
  });
  const bundle = mac ? join(output, 'ModelSwarm.app') : output;
  const resources = join(bundle, mac ? 'Contents/Resources' : 'resources');
  // The Windows archive has no folder of its own.
  bundleRuntime(join(resources, 'native'), join(app, 'llama', windows ? '' : 'llama-b13171'));
  mkdirSync(join(resources, 'Notices'));
  if (platform === 'linux') cpSync('icons/icon.png', join(resources, 'icon.png'));
  copySystemLibraries(join(resources, 'native'), join(resources, 'Notices'));
  bundleNotices(output, bundle, resources);
  console.log(`Built local ${target} client at ${bundle}`);
} finally {
  rmSync(app, { recursive: true, force: true });
}
