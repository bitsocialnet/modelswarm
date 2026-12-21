import catalogue from '../data/openface.json' with { type: 'json' };
import tested from '../data/benchmarks.json' with { type: 'json' };
import external from '../data/external-results.json' with { type: 'json' };
import { importedModelPage } from '../data/catalogue-links.ts';
import { reportFileFor, readLocalRun, type RunReportFile, type RunReportInput } from './run-report.ts';

type Measurement = {
  key: string;
  source: string;
  origin: 'project' | 'external';
  report: RunReportInput;
  date: string;
  sourceUrl?: string;
};

function importedResult(file: RunReportFile): Measurement[] {
  // The source did not publish a pieces root. Only join by SHA-256 and size to a known
  // catalogue file and keep the weaker evidence separate from signed, dual-hash replies.
  const pinned = catalogue.entries
    .flatMap((entry) => entry.files)
    .find((f) => f.sha256 === file.sha256 && f.piecesRoot === file.pieces_root && f.quantization === file.quantization);
  if (!pinned) return [];
  return external
    .filter((entry) => entry.file.sha256 === file.sha256 && entry.file.bytes === pinned.bytes && entry.file.quantization === file.quantization)
    .map(({ id, date, source, url, hardware, runtime, context_tokens, prompt_tokens_per_second, generation_tokens_per_second, note }) => ({
      key: id,
      source,
      date,
      origin: 'external',
      sourceUrl: url,
      report: { hardware, runtime, context_tokens, prompt_tokens_per_second, generation_tokens_per_second, note, verdict: 'works' },
    }));
}

export function measuredRuns(file: RunReportFile) {
  const rows = importedResult(file);
  const runs: { file: RunReportFile; trials: unknown[] }[] = tested.runs;
  for (const [seriesIndex, run] of runs.entries()) {
    if (run.file.sha256 !== file.sha256) continue;
    const trials = run.trials.map((report) => readLocalRun({ file: run.file, report }, file)).filter((t): t is RunReportInput => !!t);
    if (!trials.length || trials.length !== run.trials.length) continue;
    const comparable =
      trials.length === 3 &&
      trials.every(
        (t) =>
          t.verdict === 'works' &&
          t.generation_tokens_per_second !== undefined &&
          t.hardware === trials[0].hardware &&
          t.runtime === trials[0].runtime &&
          t.context_tokens === trials[0].context_tokens &&
          JSON.stringify(t.profile) === JSON.stringify(trials[0].profile),
      );
    // Keep all measurements on the same observed run. Never hide a failure behind a median.
    const series = comparable ? [trials.toSorted((a, b) => a.generation_tokens_per_second! - b.generation_tokens_per_second!)[1]] : trials;
    for (const [index, report] of series.entries()) {
      const description = comparable ? 'The middle of three runs by generation speed.' : 'Trial ' + (index + 1) + ' of ' + trials.length + '.';
      rows.push({
        key: ['bench', file.sha256, report.profile?.workload, report.context_tokens, seriesIndex, index].join('-'),
        origin: 'project',
        source: 'ModelSwarm local test',
        date: tested.date,
        report: { ...report, note: description + ' Peak memory is the process’s maximum resident size. The sample check looks only for the expected text.' },
      });
    }
  }
  return rows;
}
// A comparison uses the same long-prompt preset across sizes. Requiring the
// content digest, size and quantization keeps same-name mirrors from joining.
type InventoryResult = RunReportInput & { page: string; bytes: number; quantization: string };
const inventory = new Map<string, InventoryResult[]>();
for (const repo of catalogue.entries) {
  for (const file of repo.files) {
    if (!tested.runs.some((run) => run.file.sha256 === file.sha256)) continue;
    const trials = measuredRuns(reportFileFor(file)).filter(({ origin, report }) => origin === 'project' && report.profile?.workload === 'inventory-v1');
    // Only put a single comparable result per machine in the summary. Mixed trials
    // and failures are available individually in the report table below it.
    const rows = trials
      .filter(({ report }) => report.context_tokens === 8192 && report.verdict === 'works' && trials.filter((t) => t.report.hardware === report.hardware).length === 1)
      .map(({ report }) => ({ ...report, page: importedModelPage(repo, file.sha256), bytes: file.bytes, quantization: file.quantization }));
    if (rows.length) inventory.set(file.sha256, rows);
  }
}

export function inventoryResults(file: { sha256: string; bytes: number; quantization: string }) {
  return inventory.get(file.sha256)?.filter((row) => row.bytes === file.bytes && row.quantization === file.quantization) ?? [];
}
