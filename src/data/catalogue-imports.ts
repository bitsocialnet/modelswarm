export type ImportedModel = {
  name: string;
  format: string;
  bytes: number | null;
  seeders: number | null;
  license: string;
  magnet: string;
  trackedMagnet?: string;
  revision?: string;
  upstream?: string;
  variant?: string;
  infohash?: string;
};

const v1Hash = /^[a-f0-9]{40}$/i;

function magnetInfohash(magnet: string | null) {
  if (!magnet) return undefined;
  let digest: string | undefined;
  for (const topic of new URLSearchParams(magnet.slice(8)).getAll('xt')) {
    if (!topic.toLowerCase().startsWith('urn:btih:')) continue;
    const hash = topic.slice(9).toLowerCase();
    if (!v1Hash.test(hash) || (digest && digest !== hash)) return undefined;
    digest = hash;
  }
  return digest;
}

export function isTrackerlessMagnet(magnet: string | null) {
  return Boolean(magnet?.startsWith('magnet:?') && !new URLSearchParams(magnet.slice(8)).has('tr'));
}

export function importModel<T extends ImportedModel>({ magnet, trackedMagnet, ...entry }: T) {
  const peer = magnet.startsWith('magnet:?') ? magnet : null;
  const tracked = trackedMagnet?.startsWith('magnet:?') ? trackedMagnet : undefined;
  const infohash = entry.infohash && v1Hash.test(entry.infohash) ? entry.infohash.toLowerCase() : magnetInfohash(peer);
  // The older curated snapshot prefers its tracked magnet; deriving its identity must not change that policy.
  const peerFirst = Boolean(entry.infohash);
  return {
    ...entry,
    infohash,
    id: `import-${entry.name}${infohash ? `#${infohash}` : ''}`,
    kind: 'import' as const,
    download: peerFirst ? peer : (tracked ?? peer),
    peerOnly: !peerFirst && tracked ? (peer ?? undefined) : undefined,
    trackedMagnet: peerFirst ? tracked : undefined,
  };
}
