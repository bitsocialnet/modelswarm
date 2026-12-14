import nostrFace from '../data/nostrface.json' with { type: 'json' };

type FileIdentity = { path: string; bytes: number; sha256: string; piecesRoot: string };
type Weight = FileIdentity & { quantization: string };
type Repository = { name: string; revision: string };
type Swarm = { infohash: string; infohashV2: string; bytes: number; seeders: number | null };
type Archive = Repository & Swarm & { files: Weight[]; license: string; description: string; pirateFace?: Swarm };

export type WeightDownload = Weight & { https: string };
export type CuratedSources = {
  source?: 'OpenFace';
  description?: string;
  sourceObservedAt?: string;
  file?: WeightDownload;
  otherFiles?: WeightDownload[];
  pirateFace?: Swarm & { magnet: string };
};

export const openFaceListing = (name: string) => `https://openface.co/?repo=${encodeURIComponent(`model/${name}`)}`;

// Derive all links from pinned identities. No trackers, web seeds or arbitrary URLs from any mirror.
const magnet = (swarm: Pick<Swarm, 'infohash' | 'infohashV2'>) => `magnet:?xt=urn:btih:${swarm.infohash}&xt=urn:btmh:1220${swarm.infohashV2}`;
const mirror = (swarm: Swarm) => ({ ...swarm, magnet: magnet(swarm) });

const direct = (repo: Repository, path: string) => `https://huggingface.co/${repo.name}/resolve/${repo.revision}/${encodeURIComponent(path)}`;

export function curatedImport(entry: Archive, sourceObservedAt: string) {
  const [file, ...otherFiles] = entry.files.map((weight) => ({ ...weight, https: direct(entry, weight.path) }));
  return {
    name: entry.name,
    license: entry.license,
    description: entry.description,
    revision: entry.revision,
    upstream: `https://huggingface.co/${entry.name}/tree/${entry.revision}`,
    source: 'OpenFace' as const,
    sourceObservedAt,
    format: 'GGUF',
    variant: file.quantization,
    bytes: entry.bytes,
    seeders: entry.seeders,
    infohash: entry.infohash,
    magnet: mirror(entry).magnet,
    file,
    otherFiles,
    pirateFace: entry.pirateFace ? mirror(entry.pirateFace) : undefined,
  };
}

// Drop a stale alternative when the demo release or the pinned Hugging Face source changes.
export function demoMirror(
  entry: Repository & FileIdentity & { pirateFace: Swarm | null },
  weights: { path: string; size: number; sha256: string },
  demo: { piecesRoot: string; https: string },
) {
  if (
    !entry.pirateFace ||
    entry.sha256 !== weights.sha256 ||
    entry.piecesRoot !== demo.piecesRoot ||
    entry.path !== weights.path ||
    entry.bytes !== weights.size ||
    direct(entry, entry.path) !== demo.https
  )
    return undefined;
  return mirror(entry.pirateFace);
}

// A refreshed catalogue or demo may have moved on since this independent snapshot was built.
export function nostrFaceListings(file: FileIdentity & { https: string }, known: { openFace?: string | null; pirateFace?: string }, snapshot = nostrFace) {
  const listings = [];
  for (const archive of snapshot.entries) {
    if (direct(archive, file.path) !== file.https || !/^[a-f0-9]{40}$/.test(archive.infohash) || !/^[a-f0-9]{64}$/.test(archive.infohashV2)) continue;
    const matching = archive.files.some(
      (item) => item.path === file.path && item.bytes === file.bytes && item.sha256 === file.sha256 && item.piecesRoot === file.piecesRoot,
    );
    if (!matching) continue;
    const link = magnet(archive);
    const shared = link === known.openFace ? 'OpenFace' : link === known.pirateFace ? 'Pirate Face' : undefined;
    listings.push({
      url: `https://nostrface.co/model/${archive.infohash}`,
      shared,
      magnet: shared ? undefined : link,
      bytes: archive.bytes,
      eventId: archive.eventId,
      indexer: snapshot.indexer,
      observedAt: snapshot.observedAt,
    });
  }
  return listings;
}
