import { join } from 'node:path';

type Env = Record<string, string | undefined>;

export function pythonIn(native: string, platform: string = process.platform) {
  return join(native, platform === 'win32' ? 'python/python.exe' : 'python/bin/python3.11');
}

// Models take many gigabytes. Electron's default is the roaming profile on
// Windows and the settings folder on Linux, which people sync and back up.
export function dataFolder(platform: string, env: Env, home: string) {
  if (platform === 'win32') return join(env.LOCALAPPDATA || join(home, 'AppData', 'Local'), 'ModelSwarm', 'Data');
  if (platform === 'linux') return join(env.XDG_DATA_HOME?.startsWith('/') ? env.XDG_DATA_HOME : join(home, '.local/share'), 'ModelSwarm');
}

// The worker gets what Python, the graphics driver and a private temporary
// folder need, and nothing else from the user's environment.
const windows = [
  'SystemRoot',
  'SystemDrive',
  'windir',
  'USERPROFILE',
  'LOCALAPPDATA',
  'APPDATA',
  'ProgramData',
  'ProgramFiles',
  'TEMP',
  'TMP',
  'NUMBER_OF_PROCESSORS',
  'PROCESSOR_ARCHITECTURE',
];
const linux = ['XDG_DATA_HOME', 'XDG_DATA_DIRS', 'XDG_CONFIG_HOME', 'XDG_CONFIG_DIRS', 'XDG_CACHE_HOME', 'VK_DRIVER_FILES', 'VK_ICD_FILENAMES'];

export function workerEnv(platform: string, env: Env, chip?: string) {
  const pick = (names: string[]) => Object.fromEntries(names.filter((name) => env[name] !== undefined).map((name) => [name, env[name]]));
  const processor = chip && { MODELSWARM_CHIP: chip };
  if (platform === 'win32') {
    const system = env.SystemRoot || 'C:\\Windows';
    return { ...pick(windows), SystemRoot: system, PATH: `${system}\\System32;${system}`, ...processor };
  }
  const base = { PATH: '/usr/bin:/bin', ...pick(['HOME', 'TMPDIR']), LANG: 'en_US.UTF-8' };
  return platform === 'linux' ? { ...base, ...pick(linux), ...processor } : base;
}
