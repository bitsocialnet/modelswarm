type ImportRow = { kind: string; name: string; infohash?: string };

export function importedModelPage(model: Pick<ImportRow, 'name' | 'infohash'>, sha256?: string) {
  const page = `#/model?m=${encodeURIComponent(model.name)}`;
  const torrent = model.infohash ? `${page}&hash=${encodeURIComponent(model.infohash)}` : page;
  return sha256 ? `${torrent}&file=${encodeURIComponent(sha256)}` : torrent;
}

// Name-only links keep working; an exact torrent link must never silently select a different variant.
export function findImport<T extends ImportRow>(models: T[], name: string, infohash?: string | null) {
  const hash = infohash?.toLowerCase();
  return models.find((model) => model.kind === 'import' && model.name === name && (hash == null || model.infohash?.toLowerCase() === hash));
}

// A requested GGUF must exist in this torrent. Never substitute the default file for a stale link.
export function findWeight<T extends { sha256: string }>(model: { file?: T; otherFiles?: T[] }, sha256: string | null) {
  if (sha256 === null) return model.file;
  const digest = sha256.toLowerCase();
  return model.file?.sha256 === digest ? model.file : model.otherFiles?.find((file) => file.sha256 === digest);
}
