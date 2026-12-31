import { portablePath, runnablePath, splitPaths, validRepo } from '../../desktop/target.mts';
import { isSample } from './samples.ts';
export { runnablePath, validRepo };

// A shared link is a description. It names a public repository and can never choose which site is contacted.
// The only remote lookup here is a credential-free Hub request, which opening a model starts while live posts are on.
export type SharedThread = { community: string; post: string };
export type HubSelection = { repo: string; revision: string; path?: string; file?: string; release?: string; thread?: SharedThread };
type HubPart = { path: string; bytes: number; sha256: string; https: string };
// A split model is listed under its first part, with the size of the whole set.
export type HubFile = HubPart & { quantization: string; parts?: HubPart[] };
export type HubSnapshot = { repo: string; revision: string; files: HubFile[]; observedAt: string; count: number; bundled?: boolean };

const id = /^[a-f0-9]{64}$/;
export const commit = /^[a-f0-9]{40}$/;
// The name of a model that carries an MTP head.
export const mtpName = /[._-]mtp[._-]/i;

export function readHubSelection(params: URLSearchParams): HubSelection | null {
  const repo = params.get('repo') ?? '';
  const revision = params.get('revision') ?? 'main';
  const path = params.get('path') ?? undefined;
  const file = params.get('file') ?? undefined;
  const release = params.get('release') ?? undefined;
  const community = params.get('community');
  const post = params.get('post');
  if (
    (post !== null || community !== null) &&
    (!release || !community || !post || !/^12D3KooW[1-9A-HJ-NP-Za-km-z]{44}$/.test(community) || !/^(?:Qm[1-9A-HJ-NP-Za-km-z]{44}|bafybei[a-z2-7]{52})$/.test(post))
  )
    return null;
  if (
    !validRepo(repo) ||
    !/^[A-Za-z0-9][\w./-]{0,127}$/.test(revision) ||
    revision.split('/').some((part) => !part || part === '.' || part === '..' || part.endsWith('.lock')) ||
    ['repo', 'revision', 'file', 'path', 'release', 'community', 'post'].some((key) => params.getAll(key).length > 1) ||
    (path !== undefined && (!path || path.length > 512 || path.split('/').some((part) => !part || part === '.' || part === '..' || /[\\?#\p{Cc}]/u.test(part)))) ||
    (release !== undefined && (!/^Qm[1-9A-HJ-NP-Za-km-z]{44}$/.test(release) || !file || !path || !commit.test(revision))) ||
    (file !== undefined && !id.test(file))
  )
    return null;
  return { repo, revision, path, file, release, ...(community && post ? { thread: { community, post } } : {}) };
}

export function hubPage({ repo, revision, file, path, release, thread }: HubSelection) {
  const params = new URLSearchParams({ repo, revision });
  if (file) params.set('file', file);
  if (path) params.set('path', path);
  if (release) params.set('release', release);
  if (thread) {
    params.set('community', thread.community);
    params.set('post', thread.post);
  }
  return '#/hub?' + params.toString();
}

export function hubQuery(text: string) {
  if (text.includes('/') && validRepo(text)) return hubPage({ repo: text, revision: 'main' });
  if (text.length > 8192 || /[\p{Cc}\\]/u.test(text)) return;
  // Parse before URL normalization so a literal or encoded ".." can never select a different model.
  const match = /^https:\/\/(?:huggingface|hf)\.co\/([^?#]+?)(?:\/)?(?:\?download=(?:true|1))?(?:#[^#]*)?$/i.exec(text);
  if (!match) return;
  const parts = match[1].split('/');
  const routes = ['tree', 'resolve', 'blob'];
  const count = parts.length === 1 || (parts.length >= 3 && routes.includes(parts[1]) && !routes.includes(parts[2])) ? 1 : 2;
  const repo = parts.slice(0, count).join('/');
  const [action, ref, ...tail] = parts.slice(count);
  if (action !== undefined && (!routes.includes(action) || !ref || (action === 'tree' ? tail.length > 0 : !tail.length))) return;
  try {
    const params = new URLSearchParams({ repo, revision: ref ? decodeURIComponent(ref) : 'main' });
    if (tail.length) params.set('path', decodeURIComponent(tail.join('/')));
    const selection = readHubSelection(params);
    return selection ? hubPage(selection) : undefined;
  } catch {
    return;
  }
}

export function hubFile(repo: string, revision: string, path: string, sha256: string, bytes: number): HubFile {
  const name = path
    .split('/')
    .at(-1)!
    .slice(0, -5)
    .replace(/-\d{5}-of-\d{5}$/, '')
    .replace(/[._-]mtp$/i, '');
  const quantization = name.match(/(?:^|[._-])((?:UD-)?(?:I?Q\d[\w]*|BF16|FP?16|FP?32|MXFP4(?:_MOE)?|TQ\d[\w]*))$/i)?.[1]?.toUpperCase() ?? 'GGUF';
  return {
    path,
    sha256,
    bytes,
    quantization: quantization.length <= 64 ? quantization : 'GGUF',
    https: 'https://huggingface.co/' + repo + '/resolve/' + revision + '/' + path,
  };
}

type Metadata = { id?: unknown; sha?: unknown; siblings?: unknown; private?: unknown; gated?: unknown };
type Sibling = { rfilename?: unknown; size?: unknown; blobId?: unknown; lfs?: { sha256?: unknown; size?: unknown } };

export function hubSnapshot(data: Metadata, selection: HubSelection, observedAt: string): HubSnapshot {
  const { repo, revision } = selection;
  if ((data?.private !== undefined && data.private !== false) || (data?.gated !== undefined && data.gated !== false))
    throw new Error('This model requires access. Choose a public repository without a gate.');
  if (Array.isArray(data?.siblings) && data.siblings.length > 4096)
    throw new Error('There are more than 4,096 entries in this repository. Choose a smaller repository or use Hugging Face directly.');
  if (
    typeof data?.id !== 'string' ||
    data.id.toLowerCase() !== repo.toLowerCase() ||
    !validRepo(data.id) ||
    typeof data.sha !== 'string' ||
    !commit.test(data.sha) ||
    (commit.test(revision) && revision !== data.sha) ||
    !Array.isArray(data.siblings)
  )
    throw new Error('Hugging Face returned a different repository or revision.');
  const files: HubFile[] = [];
  const listed = new Map<string, HubFile>();
  const paths = new Set<string>();
  for (const row of data.siblings as Sibling[]) {
    const path = row?.rfilename;
    if (typeof path !== 'string' || !portablePath(path))
      throw new Error('The model listing contains unsupported file paths. Check the original repository on Hugging Face.');
    const key = path.normalize('NFC').toLowerCase();
    if (paths.has(key)) throw new Error('Duplicate file path in the model listing.');
    paths.add(key);
    const bytes = row.size;
    const sha256 = row.lfs?.sha256;
    if (typeof bytes !== 'number' || !Number.isSafeInteger(bytes) || bytes < 0 || bytes > 2 ** 40) throw new Error('Invalid size in the model listing.');
    if (row.lfs == null) {
      if (typeof row.blobId !== 'string' || !commit.test(row.blobId)) throw new Error('Missing file identity in the model listing.');
      continue;
    }
    if (bytes !== row.lfs.size || typeof sha256 !== 'string' || !id.test(sha256)) throw new Error('File identity mismatch in the model listing.');
    if (bytes < 24) continue;
    const file = hubFile(data.id, data.sha, path, sha256, bytes);
    if (runnablePath(path)) files.push(file);
    else listed.set(path, file);
  }
  for (const first of listed.values()) {
    const parts = splitPaths(first.path)?.map((path) => listed.get(path));
    if (!parts?.every((part) => part !== undefined)) continue;
    files.push({
      ...first,
      bytes: parts.reduce((sum, part) => sum + part.bytes, 0),
      parts: parts.map(({ path, bytes, sha256, https }) => ({ path, bytes, sha256, https })),
    });
  }
  for (const key of paths) {
    const parts = key.split('/');
    while (parts.length > 1) {
      parts.pop();
      if (paths.has(parts.join('/'))) throw new Error('A file and folder have the same name in the model listing.');
    }
  }
  return { repo: data.id, revision: data.sha, files: files.sort((a, b) => a.bytes - b.bytes), observedAt, count: data.siblings.length };
}

const publicRequest = { credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error', cache: 'no-store' } as const;

// Hugging Face limits anonymous requests per address and says when the window ends,
// e.g. RateLimit: "api";r=0;t=212
export function rateLimited(response: Response) {
  if (response.status !== 429) return;
  const seconds = Number(/;\s*t=(\d{1,5})(?:;|$)/.exec(response.headers.get('ratelimit') ?? '')?.[1] ?? 300);
  const minutes = Math.max(1, Math.ceil(seconds / 60));
  return `Hugging Face is limiting requests from your network. Try again in ${minutes === 1 ? 'a minute' : minutes + ' minutes'}.`;
}

export type HubMatch = { repo: string; downloads: number; likes: number };

// Runs only when a reader asks, because it sends their words to huggingface.co.
export async function searchHub(query: string, signal: AbortSignal): Promise<HubMatch[]> {
  const params = new URLSearchParams({ filter: 'gguf', search: query.trim().slice(0, 128), sort: 'downloads', direction: '-1', limit: '10' });
  const response = await fetch('https://huggingface.co/api/models?' + params.toString(), { ...publicRequest, signal });
  if (!response.ok) throw new Error(rateLimited(response) ?? 'Hugging Face search is unavailable right now. Try again, or paste a model address.');
  const rows: unknown = await response.json();
  if (!Array.isArray(rows)) throw new Error('Hugging Face returned an unexpected answer. Paste a model address instead.');
  const count = (value: unknown) => (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : 0);
  return rows
    .slice(0, 10)
    .flatMap((row) =>
      typeof row?.id === 'string' && row.id.includes('/') && validRepo(row.id) ? [{ repo: row.id, downloads: count(row.downloads), likes: count(row.likes) }] : [],
    );
}

export async function inspectHub(selection: HubSelection, signal: AbortSignal) {
  const { repo, revision } = selection;
  if (!readHubSelection(new URLSearchParams({ repo, revision }))) throw new Error('Invalid model address.');
  const response = await fetch('https://huggingface.co/api/models/' + repo + '/revision/' + encodeURIComponent(revision) + '?blobs=true', { ...publicRequest, signal });
  if (!response.ok || !response.body) throw new Error(rateLimited(response) ?? 'No public model found. Check the repository, access requirements and revision.');
  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let size = 0,
    body = '';
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > 16 * 1024 * 1024) throw new Error('The repository listing is too large. Try the CLI.');
      body += decoder.decode(value, { stream: true });
    }
    return hubSnapshot(JSON.parse(body + decoder.decode()), selection, new Date().toISOString());
  } finally {
    await reader.cancel().catch(() => {});
  }
}

export const publisherKey = '~/.config/modelswarm/publisher.key.json';

function safePin(repo: string, revision: string, file: HubFile) {
  return validRepo(repo) && commit.test(revision) && (runnablePath(file.path) || (file.parts && splitPaths(file.path))) && id.test(file.sha256);
}

// Keep key handling inside the CLI. Restrict the copyable form to a single
// shell-safe license label. Other labels can be entered directly in the CLI.
export function signCommand(repo: string, revision: string, file: HubFile, license: string, local: boolean) {
  if (file.parts || !repo.includes('/') || !safePin(repo, revision, file) || !/^[a-zA-Z0-9][a-zA-Z0-9._+-]{0,127}$/.test(license)) return;
  const args = ['modelswarm sign --hub', 'https://huggingface.co/' + repo + '/blob/' + revision + '/' + file.path, '--sha256', file.sha256, '--license', license];
  if (local) args.push('--local-file', './' + file.path);
  return [...args, '--key', publisherKey, '-o', 'release-' + file.sha256.slice(0, 12) + '.modelswarm'].join(' ');
}

export type RuntimeName = 'llama.cpp' | 'ollama' | 'lmstudio';
// The address names one file at one commit, and the CLI checks it against the SHA-256 published there.
// Options appear only when they differ from the CLI's own defaults. The inventory sample has a longer one.
export function runCommand(
  repo: string,
  revision: string,
  file: HubFile,
  settings: import('../../desktop/api.d.ts').RunSettings,
  runtime: RuntimeName,
  sample?: import('../../desktop/api.d.ts').Sample,
) {
  if (
    !safePin(repo, revision, file) ||
    (file.parts && runtime !== 'llama.cpp') ||
    !['llama.cpp', 'lmstudio', 'ollama'].includes(runtime) ||
    !Number.isInteger(settings.context) ||
    settings.context < 512 ||
    settings.context > 131072 ||
    !['f16', 'q8_0', 'q4_0'].includes(settings.cacheType) ||
    (settings.gpuLayers !== 'auto' && (!Number.isInteger(settings.gpuLayers) || settings.gpuLayers < 0 || settings.gpuLayers > 256))
  )
    return;
  const args = ['modelswarm run', `https://huggingface.co/${repo}/blob/${revision}/${file.path}`];
  if (runtime !== 'llama.cpp') args.push('--runtime', runtime);
  if (settings.context !== (sample === 'inventory-v1' ? 8192 : 4096)) args.push('--context', String(settings.context));
  if (runtime === 'llama.cpp') {
    if (settings.cacheType !== 'f16') args.push('--cache-type', settings.cacheType);
    if (settings.gpuLayers !== 'auto') args.push('--gpu-layers', String(settings.gpuLayers));
  }
  if (isSample(sample)) args.push('--sample', sample);
  return args.join(' ');
}
