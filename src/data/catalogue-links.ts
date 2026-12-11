type ImportRow = { kind: string; name: string; infohash?: string };

export function importedModelPage(model: Pick<ImportRow, 'name' | 'infohash'>) {
  const page = `./model.html?m=${encodeURIComponent(model.name)}`;
  return model.infohash ? `${page}&hash=${encodeURIComponent(model.infohash)}` : page;
}

// Name-only links keep working; an exact torrent link must never silently select a different variant.
export function findImport<T extends ImportRow>(models: T[], name: string, infohash?: string | null) {
  const hash = infohash?.toLowerCase();
  return models.find((model) => model.kind === 'import' && model.name === name && (hash == null || model.infohash?.toLowerCase() === hash));
}
