import { sameTarget } from './target.mjs';
import { pythonIn, workerEnv } from './platform';
import { execFile, spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { existsSync, realpathSync, rmSync, statSync } from 'node:fs';
import { lstat, readFile, realpath } from 'node:fs/promises';
import { cpus, totalmem } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import type { CacheActivity, CacheMatch, CacheSelection, DesktopAction, DesktopState, Hardware, RunMetrics, RunSettings, RunVerdict } from './api';

type Operation = 'status' | 'run' | 'pull' | 'swarm' | 'seed' | 'download' | 'scan-cache' | 'share-cache';
type RunInput = { prompt: string; settings?: RunSettings; reuse: boolean; expectedRoot?: string };
type Update =
  | { event: 'file'; digest: string; name: string }
  | { event: 'status'; phase: 'idle' | 'paused' | 'ready' }
  | { event: 'progress'; completed: number; total: number; unit?: 'pieces' | 'bytes' }
  | { event: 'identity'; digest: string; root: string }
  | { event: 'source'; source: string }
  | { event: 'running' }
  | { event: 'result'; answer: string; metrics: RunMetrics; verdict?: RunVerdict }
  | { event: 'seed'; uploaded: number }
  | ({ event: 'shared'; uploaded: number } & CacheActivity)
  | { event: 'matches'; matches: CacheMatch[] };

// Closing its input asks a worker to save its progress and exit. Windows has no
// signal for that: kill() there ends the process at once.
function stop(worker: ChildProcess) {
  if (process.platform === 'win32') worker.stdin?.end();
  else worker.kill();
}

export class Runner {
  private state: DesktopState = { attempt: 0, id: '', phase: 'checking', completed: 0, total: 0, seed: 'off', uploaded: 0 };
  private file?: string;
  private completedRuns = 0;
  private closing?: Promise<void>;
  private task?: ChildProcess;
  private seeder?: ChildProcess;
  private peerTransfer = false;
  private cacheWorker?: ChildProcess;
  private seedError?: string;
  private readonly native: string;
  private readonly cache: string;
  private readonly update: (state: DesktopState) => void;

  constructor(
    native: string,
    cache: string,
    update: (state: DesktopState) => void,
    private readonly reveal?: (file: string) => void,
  ) {
    this.native = native;
    this.cache = cache;
    this.update = update;
    this.discardPrompt();
  }

  // The prompt is in a file while llama.cpp runs. Windows ends a worker without
  // letting it clean up, and any system can kill one.
  private discardPrompt() {
    try {
      rmSync(join(this.cache, 'prompt'), { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
    } catch {
      /* Removed after the next run or at the next start. */
    }
  }

  // macOS shares its memory with the graphics chip. Elsewhere the worker asks
  // llama.cpp for graphics cards and falls back to the computer's memory.
  async hardware(): Promise<Hardware> {
    const chip = cpus()[0]?.model.trim();
    const ram = Math.round(totalmem() / 2 ** 30);
    if (process.platform === 'darwin') return { kind: 'unified', chip: chip || 'Apple Silicon', gib: ram, ram };
    const line = await new Promise<string>((resolve, reject) => {
      execFile(
        pythonIn(this.native),
        ['-IBS', '-Xutf8', join(this.native, 'worker.py'), 'hardware', '', ''],
        { cwd: this.native, env: workerEnv(process.platform, process.env), timeout: 15_000, windowsHide: true },
        (error, stdout) => (error ? reject(error) : resolve(stdout)),
      );
    });
    const found: Omit<Hardware, 'chip'> & { chip?: string } = JSON.parse(line);
    return { kind: found.kind, gib: found.gib, ram: found.ram, chip: found.chip || chip || 'This processor' };
  }

  // Only check named payloads inside this app. The renderer cannot supply a
  // path. A matching size is a shortcut to setup, never permission to run.
  async available(saved: unknown): Promise<Record<string, number>> {
    const digest = /^[0-9a-f]{64}$/;
    if (!Array.isArray(saved) || saved.length > 64 || saved.some((id) => typeof id !== 'string' || !digest.test(id))) throw new Error('Invalid saved files');
    type Weight = { sha256: string; path: string; bytes: number };
    const { demo, entries }: { demo: Weight; entries: { files: Weight[] }[] } = JSON.parse(await readFile(join(this.native, 'openface.json'), 'utf8'));
    const expected = new Map([demo, ...entries.flatMap(({ files }) => files)].map((file) => [file.sha256, file]));
    // The worker stores Hub-only downloads under a fixed name. Never use
    // filenames or local paths from the renderer to discover files.
    const variants: Pick<Weight, 'sha256' | 'bytes'>[] = JSON.parse(await readFile(join(this.native, 'modelswarm/delivery.json'), 'utf8'));
    for (const { sha256, bytes } of variants) {
      if (!expected.has(sha256)) expected.set(sha256, { sha256, bytes, path: 'weights.gguf' });
    }
    const present: Record<string, number> = {};
    try {
      if (!(await lstat(this.cache)).isDirectory() || (await realpath(this.cache)) !== this.cache) return present;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return present;
      throw error;
    }
    await Promise.all(
      [...new Set([...expected.keys(), ...saved])].map(async (id) => {
        const file = expected.get(id);
        const name = file?.path ?? 'weights.gguf';
        if (!digest.test(id) || !/^[A-Za-z0-9_-][A-Za-z0-9_.-]*\.gguf$/i.test(name)) return;
        const folder = join(this.cache, id);
        const payload = join(folder, 'payload');
        const path = join(payload, name);
        try {
          if (!(await lstat(folder)).isDirectory() || !(await lstat(payload)).isDirectory()) return;
          const info = await lstat(path);
          if (info.isFile() && info.nlink === 1 && info.size > 0 && (!file || info.size === file.bytes) && (await realpath(path)) === path) present[id] = info.size;
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
        }
      }),
    );
    return present;
  }

  subscribe() {
    if (this.closing) return;
    // Seeding outlives navigation. Surface its failure only on Qwen and
    // never replace an error from the foreground model operation.
    const { id, error, sharing, seed } = this.state;
    const snapshot = id === 'demo' && this.seedError && !error ? { ...this.state, error: this.seedError } : this.state;
    if (sharing?.phase === 'ready' && (seed !== 'off' || this.peerTransfer)) {
      const reason =
        seed !== 'off'
          ? 'Stop seeding on the Qwen page before sharing cached models.'
          : id === 'demo'
            ? 'Pause the Qwen peer download before sharing cached models.'
            : 'Pause the peer download before sharing cached models.';
      this.update({ ...snapshot, sharing: { ...sharing, blocked: true, error: reason } });
    } else this.update(snapshot);
  }

  dispatch(request: DesktopAction) {
    if (this.closing) return;
    switch (request.action) {
      case 'reveal':
        if (request.id !== this.state.id || this.state.phase !== 'ready' || !this.file) return;
        try {
          const stat = statSync(this.file);
          if (realpathSync(this.file) !== this.file || !stat.isFile() || stat.nlink !== 1) throw new Error('File changed');
          this.reveal?.(this.file);
        } catch {
          this.invalidate();
        }
        break;
      case 'select': {
        if (this.task || (request.id === this.state.id && sameTarget(request.target, this.state.target) && this.state.phase !== 'unavailable')) return;
        this.file = undefined;
        const selected = { id: request.id, target: request.target, completed: 0, total: 0, result: undefined, piecesRoot: undefined, unit: undefined, source: undefined };
        if (!request.target && request.id !== 'demo' && !existsSync(join(this.native, 'weights', request.id + '.json'))) {
          this.change({ ...selected, phase: 'unavailable', error: 'This file is missing from your desktop build.' });
          return;
        }
        this.change({ ...selected, phase: 'checking', error: undefined });
        this.start('status');
        break;
      }
      case 'download':
        if (this.task || request.id !== this.state.id || !['idle', 'paused'].includes(this.state.phase)) return;
        this.change({ phase: 'downloading', error: undefined });
        this.start('download');
        break;
      case 'run': {
        if (this.task || request.id !== this.state.id || !['idle', 'paused', 'ready'].includes(this.state.phase)) return;
        if (request.id !== 'demo' && this.state.phase !== 'ready' && !request.download) return;
        if (request.peers && this.state.target && !request.expectedRoot) return;
        // A peer conflict is a reply to this request too, even without a worker.
        const attempt = this.state.attempt + 1;
        const local = this.state.phase === 'ready';
        if (!local && request.peers && (this.seeder || (this.cacheWorker && this.state.sharing?.selection))) {
          this.change({ attempt, error: 'Stop sharing on the Models page or uncheck BitTorrent to use HTTPS.' });
          return;
        }
        this.peerTransfer = !local && request.peers;
        // Only the worker may acknowledge that the file was reverified for this run.
        this.change({
          attempt,
          phase: local ? 'checking' : 'downloading',
          error: undefined,
          result: undefined,
          source: local ? 'Local file' : undefined,
          unit: undefined,
          completed: 0,
          total: 0,
        });
        this.start(local ? 'run' : this.peerTransfer ? 'swarm' : 'pull', {
          prompt: request.prompt.trim(),
          settings: request.settings,
          reuse: request.reuse === true,
          expectedRoot: request.expectedRoot,
        });
        break;
      }
      case 'pause':
        if (this.task && this.state.phase === 'downloading') {
          this.change({ phase: 'pausing' });
          stop(this.task);
        }
        break;
      case 'scan-cache':
        if (this.cacheWorker) return;
        this.change({ sharing: { phase: 'scanning', matches: [], uploaded: 0 } });
        this.start('scan-cache');
        break;
      case 'share-cache': {
        const { sharing } = this.state;
        if (this.cacheWorker || sharing?.phase !== 'ready') return;
        const { ids, uploadMiB, storageGiB, auto, preserve } = request;
        if ((auto ? ids.length !== 0 : ids.length === 0) || (preserve && !auto)) return;
        const requested = new Set(ids);
        const selected = sharing.matches.filter(({ id }) => requested.has(id));
        if (selected.length !== ids.length || selected.reduce((total, match) => total + match.bytes, 0) > storageGiB * 2 ** 30) return;
        // A second peer session could upload outside the aggregate cap.
        if (this.seeder || this.peerTransfer) return;
        const selection: CacheSelection = { ids, uploadMiB, storageGiB };
        if (auto) {
          selection.auto = true;
          selection.preserve = preserve === true;
        }
        this.change({ sharing: { phase: 'checking', matches: sharing.matches, uploaded: 0, selection } });
        this.start('share-cache', selection);
        break;
      }
      case 'stop-cache':
        if (this.cacheWorker && this.state.sharing && this.state.sharing.phase !== 'stopping') {
          this.change({ sharing: { ...this.state.sharing, phase: 'stopping' } });
          stop(this.cacheWorker);
        }
        break;
      case 'seed':
        if (!request.enabled && this.seeder) {
          this.change({ seed: 'stopping' });
          stop(this.seeder);
        } else if (request.enabled && !this.seeder && this.state.id === 'demo' && this.state.phase === 'ready') {
          if (this.cacheWorker && this.state.sharing?.selection) {
            this.change({ error: 'Stop sharing cached files on the Models page before seeding Qwen here.' });
            return;
          }
          this.seedError = undefined;
          this.change({ seed: 'starting', uploaded: 0, error: undefined });
          this.start('seed');
        }
    }
  }

  close() {
    if (this.closing) return this.closing;
    const pending = [this.task, this.seeder, this.cacheWorker].filter((worker): worker is ChildProcess => !!worker);
    // Mark the runner closed before signalling any child. In particular,
    // the seeder's exit must not start a verification worker during shutdown.
    this.closing = Promise.resolve().then(async () => {
      await Promise.all(
        pending.map(
          (worker) =>
            new Promise<void>((resolve) => {
              const deadline = setTimeout(() => {
                worker.kill('SIGKILL');
                resolve();
              }, 5000);
              worker.once('close', () => {
                clearTimeout(deadline);
                resolve();
              });
              if (!worker.killed) stop(worker);
            }),
        ),
      );
      this.discardPrompt();
    });
    return this.closing;
  }

  private invalidate() {
    this.file = undefined;
    if (this.seeder && this.state.id === 'demo') this.dispatch({ action: 'seed', enabled: false });
    this.change({ phase: 'unavailable', result: undefined, error: 'Could not verify the local file. Check its location and permissions, then try again.' });
  }

  private change(next: Partial<DesktopState>) {
    this.state = { ...this.state, ...next };
    this.subscribe();
  }

  private start(operation: Operation, request?: CacheSelection | RunInput) {
    const input = operation !== 'share-cache' && operation !== 'scan-cache' && operation !== 'seed';
    const child = spawn(
      pythonIn(this.native),
      ['-IBS', '-Xutf8', join(this.native, 'worker.py'), operation, this.cache, this.state.id, ...(input ? ['--request'] : []), '--supervised'],
      {
        cwd: this.native,
        env: workerEnv(process.platform, process.env, cpus()[0]?.model),
        stdio: ['pipe', 'pipe', 'ignore'],
        windowsHide: true,
      },
    );
    if (operation === 'seed') this.seeder = child;
    else if (operation === 'scan-cache' || operation === 'share-cache') this.cacheWorker = child;
    else this.task = child;

    let matches: CacheMatch[] | undefined;

    let result: DesktopState['result'];
    let status: DesktopState['phase'] | undefined;
    child.stdin.on('error', () => {
      /* The close handler reports workers that exit before consuming stdin. */
    });
    // Keep the input open. The worker stops when it closes.
    child.stdin.write((JSON.stringify(input ? { target: this.state.target, ...request } : request) ?? '') + '\n');
    child.on('error', () => {
      /* spawn errors are followed by close. */
    });
    createInterface({ input: child.stdout }).on('line', (line) => {
      if (this.closing) return;
      let update: Update;
      try {
        update = JSON.parse(line);
      } catch {
        child.kill();
        return;
      }
      switch (update.event) {
        case 'file':
          if (
            /^[a-f0-9]{64}$/.test(update.digest) &&
            /^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*\.gguf$/.test(update.name) &&
            (this.state.id === 'demo' || this.state.id === update.digest)
          ) {
            this.file = join(this.cache, update.digest, 'payload', update.name);
          }
          break;
        case 'identity':
          if ((this.state.id === 'demo' || this.state.id === update.digest) && /^[a-f0-9]{64}$/.test(update.root)) this.change({ piecesRoot: update.root });
          break;
        case 'source':
          this.change({ source: update.source });
          break;
        case 'progress':
          this.change({ completed: update.completed, total: update.total, unit: update.unit ?? 'pieces' });
          break;
        case 'status':
          status = update.phase;
          break;
        case 'running':
          // The peer transfer has finished before the worker starts local inference.
          if (operation === 'swarm') this.peerTransfer = false;
          if (this.state.phase !== 'pausing') this.change({ phase: 'running' });
          break;
        case 'result':
          result = { run: ++this.completedRuns, answer: update.answer, metrics: update.metrics, verdict: update.verdict };
          break;
        case 'matches':
          matches = update.matches;
          break;
        case 'shared': {
          const { sharing } = this.state;
          if (operation !== 'share-cache' || !sharing || sharing.phase === 'stopping') break;
          const { uploaded, active, swarms, fetching, failed, downloaded, scanning, checking } = update;
          const activity = { active, swarms, fetching, failed, downloaded, scanning, checking };
          this.change({ sharing: { ...sharing, phase: 'on', uploaded, activity } });
          break;
        }
        case 'seed':
          if (this.state.seed !== 'stopping') this.change({ seed: 'on', uploaded: update.uploaded });
      }
    });
    child.once('close', (code, signal) => {
      if (this.closing) return;
      if (operation === 'scan-cache' || operation === 'share-cache') {
        this.cacheWorker = undefined;
        const { sharing } = this.state;
        if (!sharing) return;
        const stopped = sharing.phase === 'stopping';
        if (operation === 'scan-cache' && stopped) this.change({ sharing: undefined });
        else if (operation === 'scan-cache' && code === 0 && matches) this.change({ sharing: { ...sharing, phase: 'ready', matches } });
        else
          this.change({
            sharing: {
              matches: sharing.matches,
              uploaded: sharing.uploaded,
              // Keep the chosen limits, but require new consent for automatic sharing.
              selection: sharing.selection && { ids: sharing.selection.ids, uploadMiB: sharing.selection.uploadMiB, storageGiB: sharing.selection.storageGiB },
              phase: operation === 'scan-cache' ? 'failed' : 'ready',
              error: stopped
                ? undefined
                : operation === 'scan-cache'
                  ? 'Scan failed. Check cache permissions and try again.'
                  : 'Sharing stopped. Check free disk space and cache permissions, then scan again. Cached files need to be on the same APFS volume as app data.',
            },
          });
        return;
      }
      if (operation === 'seed') {
        this.seeder = undefined;
        const stopped = this.state.seed === 'stopping';
        this.seedError = stopped ? undefined : 'Could not seed Qwen. Check the connection and try again.';
        this.change({ seed: 'off' });
        if (!stopped && !this.task && this.state.id === 'demo' && this.state.phase === 'ready') {
          this.change({ phase: 'checking' });
          this.start('status');
        }
        return;
      }
      this.task = undefined;
      this.discardPrompt();
      this.peerTransfer = false;
      if (this.state.phase === 'pausing') {
        // Pause can race the worker's final flushed line, even if SIGTERM
        // interrupts its exit. Progress and the inference handoff aren't final.
        const finished = operation === 'download' ? status === 'ready' : !!result;
        if (finished && (code === 0 || code === 130 || signal === 'SIGTERM')) this.change({ phase: 'ready', result });
        else this.change({ phase: 'paused' });
      } else if (code === 0 && result) {
        this.change({ phase: 'ready', result });
      } else if (code === 0 && status) {
        // A successful background recheck after a seed failure only confirms the file.
        if (status === 'ready') this.change({ phase: status });
        else {
          if (this.state.id === 'demo' && this.seeder) this.dispatch({ action: 'seed', enabled: false });
          this.change({ phase: status, error: operation === 'run' ? 'The local file changed. Download again to repair it.' : undefined });
        }
      } else if (code === 65 || code === 66) {
        this.change({
          phase: 'unavailable',
          result: undefined,
          piecesRoot: undefined,
          error:
            code === 65
              ? 'This public file is unavailable or requires access. Check the repository and choose a public GGUF.'
              : 'File verification failed. Check the original revision, SHA-256 and signed release before trying again.',
        });
      } else if (this.state.phase === 'checking') {
        this.invalidate();
      } else if (code === 28) {
        this.change({ phase: 'paused', error: 'Not enough disk space. Free up some space on this computer and resume.' });
      } else if (this.state.phase === 'running') {
        this.change({ phase: 'ready', error: 'The model couldn’t run. Check available memory or try another file. Some models require a newer runtime.' });
      } else {
        this.change({
          phase: 'paused',
          error: 'Transfer interrupted. Check your network and available disk space, then resume.',
        });
      }
    });
  }
}
