import { threadsForFile, type RunReportFile, type WeightIdentity } from '../lib/run-report';
import { demoModel } from './demo-model';
import release from './demo-release.json';
import curated from './openface.json';
import { curatedThreads } from './curated-threads';
import { curatedImport, demoMirror, type CuratedSources } from '../lib/model-sources';
import { importedModelPage } from './catalogue-links';
import { importModel, type ImportedModel } from './catalogue-imports';
export { findImport } from './catalogue-links';
export { isTrackerlessMagnet, type ImportedModel } from './catalogue-imports';

export type IndexSnapshot<T> = { version: 1; entries: T[]; observedAt?: string };

export type ImportCoverage = { inventory: number; checked: number; unresolved: number };
type ImportSnapshot = IndexSnapshot<ImportedModel> & { indexBuild?: string; coverage?: ImportCoverage };

export type CommunityFile = { path: string; bytes: number; sha256: string; torrent: string | null; https: string | null; flagged: boolean };
export type CommunityModel = Pick<ImportedModel, 'name' | 'format' | 'bytes' | 'seeders' | 'license'> & {
  publisher: string;
  releaseCid: string;
  version: string;
  postCid: string;
  files: CommunityFile[];
  replies: { author: string; cid: string; text: string; timestamp: number }[];
};

type CommunitySnapshot = IndexSnapshot<CommunityModel> & { community: string };

export type Model = Omit<ImportedModel, 'magnet' | 'trackedMagnet'> &
  CuratedSources & {
    id: string;
    kind: 'demo' | 'import' | 'community';
    download: string | null;
    peerOnly?: string;
    trackedMagnet?: string;
    community?: CommunityModel & { key: string };
  };

const imports = import.meta.glob<{ default: ImportSnapshot }>('./pirateface-*.json');
const communities = import.meta.glob<{ default: CommunitySnapshot }>('./community-*.json');
const importSnapshot = imports['./pirateface-index.json'] ?? imports['./pirateface-mirror.json'] ?? imports['./pirateface-preview.json'];

export const demoEntry: Model = {
  id: 'signed-qwen',
  kind: 'demo',
  name: 'Qwen/Qwen2.5-0.5B-Instruct · Q4_K_M',
  format: demoModel.format,
  bytes: release.weights.size,
  seeders: null,
  license: demoModel.license,
  download: demoModel.torrent,
  sourceObservedAt: curated.observedAt,
  pirateFace: demoMirror(curated.demo, release.weights, demoModel),
};

export async function loadCatalogue() {
  const [importResult, communityResult] = await Promise.all([importSnapshot?.(), Promise.all(Object.values(communities).map((load) => load()))]);
  const imported = importResult?.default;
  const communityEntries = new Map<string, CommunityModel & { key: string }>();
  for (const { default: snapshot } of communityResult) {
    for (const entry of snapshot.entries) communityEntries.set(entry.postCid, { ...entry, key: snapshot.community });
  }
  const models: Model[] = [
    demoEntry,
    ...Array.from(communityEntries.values()).map((entry): Model => ({
      ...entry,
      format: ({ gguf: 'GGUF', safetensors: 'Safetensors', other: 'Other' } as Record<string, string>)[entry.format] ?? entry.format,
      id: entry.postCid,
      kind: 'community',
      download: null,
      community: entry,
    })),
    ...curated.entries.map((entry) => importModel(curatedImport(entry, curated.observedAt))),
    ...(imported?.entries ?? []).map(importModel),
  ];
  return { models, observedAt: imported?.observedAt, indexBuild: imported?.indexBuild, coverage: imported?.coverage };
}

export type ReleaseDiscussionSnapshot = {
  /** Both are missing from the open thread, which takes reports on any file. */
  publisher?: string;
  releaseCid?: string;
  preferred?: boolean;
  publicThread?: boolean;
  community: string;
  postCid: string;
  replies: CommunityModel['replies'];
  observedAt?: string;
};

type CuratedThreads = IndexSnapshot<ReleaseDiscussionSnapshot & { file: RunReportFile }>;
// A local preview can contain private identifiers and replies. Keep it out of production builds.
const localThread = import.meta.env.DEV
  ? import.meta.glob<ReleaseDiscussionSnapshot>('./qwen-thread.local.json', { import: 'default' })['./qwen-thread.local.json']
  : undefined;
const publicThread = import.meta.glob<ReleaseDiscussionSnapshot>('./qwen-thread.json', { import: 'default' })['./qwen-thread.json'];

const localCurated = import.meta.env.DEV
  ? import.meta.glob<CuratedThreads>('./curated-threads.local.json', { import: 'default' })['./curated-threads.local.json']
  : undefined;

type OpenThread = Pick<ReleaseDiscussionSnapshot, 'community' | 'postCid'>;
const localOpenThread = import.meta.env.DEV
  ? import.meta.glob<OpenThread>('./open-thread.local.json', { import: 'default', eager: true })['./open-thread.local.json']
  : undefined;
// One hub thread for runs of files that no release thread covers. Adding the file with its two identifiers turns it on.
export const openThread = localOpenThread ?? import.meta.glob<OpenThread>('./open-thread.json', { import: 'default', eager: true })['./open-thread.json'];

// A private pin must never be sent to public peers.
export const openThreadPublic = openThread !== undefined && !localOpenThread && import.meta.env.VITE_DISCUSSION_OFFLINE !== '1';

export async function loadCuratedDiscussions(file: WeightIdentity): Promise<ReleaseDiscussionSnapshot[]> {
  const index = (await localCurated?.()) ?? { version: 1, entries: curatedThreads };
  const threads = threadsForFile(index, file);
  if (!threads.length && openThread) return [{ ...openThread, replies: [], publicThread: openThreadPublic }];
  return threads.map(({ publisher, releaseCid, community, postCid, observedAt, replies }) => ({
    publisher,
    releaseCid,
    community,
    postCid,
    observedAt,
    replies,
    publicThread: !localCurated && import.meta.env.VITE_DISCUSSION_OFFLINE !== '1',
  }));
}

// Release discussion needs only the exported hub files, not the imported torrent catalogue.
export async function loadReleaseDiscussions(publisher: string, releaseCid: string): Promise<ReleaseDiscussionSnapshot[]> {
  // In development the private pin takes precedence and must never be sent to public peers.
  const [pin, loaded] = await Promise.all([(localThread ?? publicThread)?.(), Promise.all(Object.values(communities).map((load) => load()))]);
  const threads = new Map<string, ReleaseDiscussionSnapshot>();
  if (pin?.publisher === publisher && pin.releaseCid === releaseCid) {
    threads.set(`${pin.community}:${pin.postCid}`, { ...pin, preferred: true, publicThread: !localThread && import.meta.env.VITE_DISCUSSION_OFFLINE !== '1' });
  }
  for (const { default: snapshot } of loaded) {
    for (const entry of snapshot.entries) {
      if (entry.publisher !== publisher || entry.releaseCid !== releaseCid) continue;
      const key = `${snapshot.community}:${entry.postCid}`;
      if (threads.has(key)) continue;
      threads.set(key, {
        publisher,
        releaseCid,
        community: snapshot.community,
        postCid: entry.postCid,
        replies: entry.replies,
        observedAt: snapshot.observedAt,
      });
    }
  }
  return Array.from(threads.values());
}

const sizeNumber = new Intl.NumberFormat('en', { maximumFractionDigits: 1 });
const countNumber = new Intl.NumberFormat('en');

export function formatBytes(bytes: number | null) {
  if (bytes === null) return 'Unknown';
  if (bytes >= 1e12) return `${sizeNumber.format(bytes / 1e12)} TB`;
  if (bytes >= 1e9) return `${sizeNumber.format(bytes / 1e9)} GB`;
  if (bytes >= 1e6) return `${sizeNumber.format(bytes / 1e6)} MB`;
  if (bytes >= 1e3) return `${sizeNumber.format(bytes / 1e3)} KB`;
  return `${countNumber.format(bytes)} B`;
}

export function formatCount(n: number) {
  return countNumber.format(n);
}

// The index stores SPDX ids in lower case; show the two it holds the way their authors write them.
const LICENSES: Record<string, string> = { 'apache-2.0': 'Apache-2.0', mit: 'MIT' };
export const formatLicense = (license: string) => LICENSES[license] ?? license;

export const formatSeeders = (seeders: number | null) =>
  seeders === null ? 'Seeders unknown' : `${countNumber.format(seeders)} ${seeders === 1 ? 'seeder' : 'seeders'}`;

// One load per page, shared by every component that shows catalogue entries.
let snapshot: Promise<Awaited<ReturnType<typeof loadCatalogue>> | null> | undefined;
export const catalogueSnapshot = () => (snapshot ??= loadCatalogue().catch(() => null));

// A catalogue search for one model, used to link a model name to its row.
export const catalogueSearch = (query: string) => `#/models?q=${encodeURIComponent(query)}`;

// Catalogue filters a link can preset; the catalogue reads the same names from its query string.
export const catalogueFilter = (filter: { format?: string; size?: number; sort?: 'seeders' | 'size' }) =>
  `#/models?${new URLSearchParams(Object.entries(filter).map(([key, value]) => [key, String(value)]))}`;

// A model's own page: imported variants use their exact infohash; legacy entries still resolve by name.
// Community releases have no page yet; the catalogue shows their files and replies in its row.
export const modelPage = (model: Model) => (model.kind === 'demo' ? demoModel.page : model.kind === 'import' ? importedModelPage(model) : null);
