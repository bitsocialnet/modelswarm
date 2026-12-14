import curated from '../data/openface.json' with { type: 'json' };

// Counts belong to one swarm at the snapshot date, not all copies of a model.
export function isEndangered(seeders: number | null | undefined): seeders is number {
  return typeof seeders === 'number' && Number.isInteger(seeders) && seeders >= 0 && seeders < 3;
}

export function preservationCandidates() {
  return curated.entries
    .flatMap(({ name, seeders, files, license }) =>
      isEndangered(seeders) && (license === 'apache-2.0' || license === 'mit') ? [{ name, license, seeders, file: files[0] }] : [],
    )
    .sort((a, b) => a.seeders - b.seeders || a.file.bytes - b.file.bytes || a.file.sha256.localeCompare(b.file.sha256));
}
