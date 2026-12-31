// Where each system keeps the packaged app. MODELSWARM_APP tests an installed copy.
import { join, resolve } from 'node:path';
import { pythonIn } from '../build/app/platform.js';

export const mac = process.platform === 'darwin';
export const windows = process.platform === 'win32';
export const app = resolve(process.env.MODELSWARM_APP ?? `build/ModelSwarm-${process.platform}-${process.arch}${mac ? '/ModelSwarm.app' : ''}`);
// An AppImage starts from one file. Its contents only exist while it runs.
export const executable = process.env.MODELSWARM_EXECUTABLE ?? join(app, mac ? 'Contents/MacOS/ModelSwarm' : windows ? 'ModelSwarm.exe' : 'ModelSwarm');
export const native = join(app, mac ? 'Contents/Resources/native' : 'resources/native');
export const python = pythonIn(native);
