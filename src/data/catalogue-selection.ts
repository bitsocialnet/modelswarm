type SelectionRow = { id: string; name: string; kind: string };
type StarterRow = SelectionRow & { format: string; bytes: number | null; download: string | null };
type SearchRow = SelectionRow & {
  format: string;
  bytes: number | null;
  seeders: number | null;
  license: string;
  variant?: string;
  file?: { bytes: number; quantization: string };
  otherFiles?: { quantization: string }[];
  source?: string;
  description?: string;
  community?: { publisher: string };
};

const smolLM360 = 'SmolLM2-360M-Instruct';

// These conversions name HuggingFaceTB/SmolLM2-360M-Instruct as their upstream base.
const variantGroups = new Map([
  ['HuggingFaceTB/SmolLM2-360M-Instruct-GGUF', smolLM360],
  ['unsloth/SmolLM2-360M-Instruct-GGUF', smolLM360],
  ['mfuntowicz/SmolLM2-360M-Instruct-Q4_K_M-GGUF', smolLM360],
]);

export const starterPicks = [
  {
    id: 'signed-qwen',
    name: 'Qwen2.5-0.5B-Instruct',
    description: 'A small, general-purpose chat model.',
    format: 'GGUF · Q4_K_M',
  },
  {
    repository: 'bartowski/SmolLM2-135M-Instruct-GGUF',
    name: 'SmolLM2-135M-Instruct',
    description: 'A compact chat model for a quick first try.',
    format: 'GGUF',
  },
  {
    repository: 'mfuntowicz/SmolLM2-360M-Instruct-Q4_K_M-GGUF',
    name: 'SmolLM2-360M-Instruct',
    description: 'A larger SmolLM2 chat model in four-bit GGUF.',
    format: 'GGUF · Q4_K_M',
  },
] as const;

export function starterModel<T extends StarterRow>(models: T[], pick: (typeof starterPicks)[number]) {
  if ('id' in pick) return models.find((model) => model.id === pick.id && model.download);

  let smallest: T | undefined;
  for (const model of models) {
    if (model.kind !== 'import' || model.name !== pick.repository || model.format !== 'GGUF' || !model.download) continue;
    if (!smallest || (model.bytes ?? Infinity) < (smallest.bytes ?? Infinity)) smallest = model;
  }
  return smallest;
}

export function modelFamily(model: Pick<SelectionRow, 'kind' | 'name'>) {
  return model.kind === 'import' ? variantGroups.get(model.name) : undefined;
}

export function selectModels<T extends SearchRow>(models: T[], { query, format, limit, order }: { query: string; format: string; limit: string; order: string }) {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const maxBytes = limit ? Number(limit) : Infinity;
  // A curated model opens on a single GGUF, even if its torrent holds the entire repository.
  const downloadSize = (model: T) => model.file?.bytes ?? model.bytes ?? Infinity;
  const matches = models.filter((model) => {
    if (format && model.format !== format) return false;
    if (limit && downloadSize(model) > maxBytes) return false;
    if (!words.length) return true;
    const haystack = [
      model.name,
      model.variant,
      modelFamily(model),
      model.format,
      model.license,
      model.community?.publisher,
      model.file?.quantization,
      model.otherFiles?.map((file) => file.quantization).join(' '),
      model.source,
      model.description,
    ]
      .join(' ')
      .toLowerCase();
    return words.every((word) => haystack.includes(word));
  });
  if (order === 'seeders') matches.sort((a, b) => (b.seeders ?? -1) - (a.seeders ?? -1));
  if (order === 'size') matches.sort((a, b) => downloadSize(a) - downloadSize(b));
  return matches;
}

export function groupVariants<T extends SelectionRow>(models: T[]) {
  const groups = new Map<string, { key: string; name?: string; models: T[] }>();
  for (const model of models) {
    const family = modelFamily(model);
    const name = family ?? (model.kind === 'import' ? model.name : undefined);
    const key = family ? `family-${family}` : name ? `repository-${name}` : model.id;
    const group = groups.get(key);
    if (group) group.models.push(model);
    else groups.set(key, { key, name, models: [model] });
  }
  return groups.values();
}
