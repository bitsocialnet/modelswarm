import { bundledByHash, type BundledFile } from './bundled-hub.ts';
import { isSharedGatewayPath } from './discussion-origin.ts';
import { settingsPage } from './model-fit.ts';
import { parseRunReport, reportStorageKey, type RunReportInput } from './run-report.ts';

export type PrivateRun = {
  key: string;
  origin: 'saved' | 'imported';
  name: string;
  file: BundledFile;
  report: RunReportInput;
  setup?: string;
};

function identify(text: string, savedFor?: string): PrivateRun | undefined {
  const run = parseRunReport(text);
  if (!run || (savedFor && savedFor !== run.file.sha256)) return;
  const target = bundledByHash.get(run.file.sha256);
  if (!target || target.file.piecesRoot !== run.file.pieces_root || target.file.quantization !== run.file.quantization) return;

  // Only the bundled catalogue supplies names and routes, even for renamed mirrors.
  const { report } = run;
  const { profile, context_tokens: context } = report;
  const setup =
    profile && context
      ? settingsPage(target.file.page, { context, gpuLayers: profile.gpu_layers, cacheType: profile.cache_type }, profile.workload) + '#setup'
      : undefined;
  return { ...target, setup, report, key: JSON.stringify([target.file.sha256, report]), origin: savedFor ? 'saved' : 'imported' };
}

export function savedRuns(pathname: string, read: (key: string) => string | null) {
  const rows: PrivateRun[] = [];
  if (isSharedGatewayPath(pathname)) return { rows, notice: 'Saved runs are unavailable on a shared gateway.' };
  try {
    for (const hash of bundledByHash.keys()) {
      const text = read(reportStorageKey(hash));
      if (!text) continue;
      const row = identify(text, hash);
      if (row) rows.push(row);
    }
    return { rows, notice: '' };
  } catch {
    return { rows, notice: 'Device storage is unavailable. You can still open report files.' };
  }
}

export async function importRuns(current: PrivateRun[], selected: Pick<File, 'size' | 'text'>[]) {
  const imported = current.filter((row) => row.origin === 'imported').length;
  if (imported + selected.length > 32) throw new Error('Open up to 32 reports at a time. Clear imports to start again.');
  const reports = await Promise.all(
    selected.map(async (file) => {
      if (file.size > 4096) return;
      try {
        return identify(await file.text());
      } catch {
        return;
      }
    }),
  );
  const unique = new Map(current.map((row) => [row.key, row]));
  let rejected = 0;
  for (const row of reports) {
    if (!row) rejected++;
    else if (!unique.has(row.key)) unique.set(row.key, row);
  }
  const added = unique.size - current.length;
  return { rows: [...unique.values()], added, rejected, duplicates: selected.length - added - rejected };
}

export function groupRuns(rows: PrivateRun[]) {
  const groups = new Map<string, PrivateRun[]>();
  for (const row of rows) {
    const { hardware, runtime, context_tokens, profile: p } = row.report;
    // Group by the requested offload policy. Actual layer counts vary across models.
    const key = JSON.stringify([
      hardware,
      runtime,
      context_tokens,
      p?.workload,
      p?.gpu_layers,
      p?.cache_type,
      p?.backend,
      p?.threads,
      p?.effective_context,
      p?.temperature,
      p?.max_tokens,
      p?.reasoning,
    ]);
    const group = groups.get(key);
    if (group) group.push(row);
    else groups.set(key, [row]);
  }
  return [...groups.values()];
}
