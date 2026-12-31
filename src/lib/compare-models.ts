import { bundledModels, type BundledFile } from './bundled-hub.ts';
import { measuredRuns } from './measured-runs.ts';
import { defaults, estimate, recommend, settingsPage, type Memory } from './model-fit.ts';
import { reportFileFor } from './run-report.ts';
import { samples } from './samples.ts';
import type { Sample } from '../../desktop/api.d.ts';

// The samples our own measurements used.
export const tests = {
  'inventory-v1': { ...samples['inventory-v1'], context: 8192 },
  'planet-v1': { ...samples['planet-v1'], context: 2048 },
};
type Workload = keyof typeof tests;
const measured = (sample?: Sample): sample is Workload => sample !== undefined && Object.hasOwn(tests, sample);

// Keep distinct machines, runtimes and offload settings in separate comparisons.
// A source without the same workload or file identity belongs on its file page.
const measurements = bundledModels.flatMap(({ repo: name, files }) =>
  files.flatMap((file) =>
    measuredRuns(reportFileFor(file)).flatMap(({ key, report, origin }) => {
      const { hardware, runtime, profile, context_tokens: context } = report;
      const workload = profile?.workload;
      if (origin !== 'project' || !profile || !measured(workload) || context !== tests[workload].context) return [];
      const settings = { gpuLayers: profile.gpu_layers, cacheType: profile.cache_type };
      const machine = { hardware, runtime, ...settings, temperature: profile.temperature, maxTokens: profile.max_tokens, reasoning: profile.reasoning };
      // Context is chosen by the test, not by the machine.
      const machineKey = JSON.stringify(machine);
      return [
        {
          key,
          name,
          file,
          machine,
          machineKey,
          report,
          workload,
          matched: report.verdict === 'works' && profile.sample_match === true,
          setup: settingsPage(file.page, { ...settings, context }, workload) + '#setup',
        },
      ];
    }),
  ),
);

export const machines = [...new Map(measurements.map(({ machineKey, machine }) => [machineKey, { ...machine, key: machineKey }])).values()];

export function compareTests(machine: string, workload: Workload, sort: 'answer' | 'peak' | 'size') {
  const rows = measurements.filter((item) => item.machineKey === machine && item.workload === workload);
  return rows.sort((a, b) => {
    if (sort === 'size') return a.file.bytes - b.file.bytes;
    if (sort === 'peak') return (a.report.peak_memory_gib ?? Infinity) - (b.report.peak_memory_gib ?? Infinity);
    return Number(b.matched) - Number(a.matched) || (b.report.generation_tokens_per_second ?? 0) - (a.report.generation_tokens_per_second ?? 0);
  });
}

export function workloadFor(context: number) {
  return (Object.keys(tests) as Workload[]).find((key) => tests[key].context === context);
}

function sampleOutcome(file: BundledFile, sample?: Workload) {
  if (!sample) return;
  const runs = measurements.filter((item) => item.file === file && item.workload === sample);
  if (!runs.length) return;
  if (runs.every((row) => row.matched)) return 'Matched';
  if (runs.every(({ report }) => report.verdict !== 'works')) return 'Run failed';
  if (runs.every(({ report }) => report.verdict === 'works' && report.profile?.sample_match === false)) return 'Missed';
  return 'Mixed';
}

export function compareFit(context: number, memory?: Memory, view: 'picks' | 'tested' | 'all' = 'all') {
  const picksOnly = view === 'picks';
  const sample = workloadFor(context);
  const settings = { ...defaults, context, gpuLayers: memory?.kind === 'cpu' ? 0 : defaults.gpuLayers };
  return bundledModels
    .flatMap(({ repo: name, files }) => {
      const pick = memory && recommend(files, memory, settings);
      return files.map((file) => {
        const estimateAtLimit = estimate(file, settings);
        const exceedsContext = !!estimateAtLimit.maxContext && context > estimateAtLimit.maxContext;
        const selected = pick?.file === file && (picksOnly || pick.context === context);
        // Only a labelled recommendation can offer a lower context. All other
        // links keep the requested limit even when the user inspects larger files.
        const limit = selected && pick?.context ? pick.context : context;
        const choice = { ...settings, context: limit };
        const cost = limit === context ? estimateAtLimit : estimate(file, choice);
        const over = limit === context && exceedsContext;
        const result = limit === context ? sampleOutcome(file, sample) : undefined;
        const fits = pick && !over && cost.required <= pick.budget;
        return {
          name,
          file,
          limit,
          cost,
          selected,
          fits,
          result,
          exceedsContext: over,
          setup: settingsPage(file.page, choice, view === 'tested' ? sample : undefined) + '#setup',
        };
      });
    })
    .filter((row) => (view === 'tested' ? row.fits && row.result : !memory || !picksOnly || row.selected))
    .sort((a, b) => {
      if (picksOnly && memory) {
        // Start with the largest model this memory holds, not the smallest download.
        const failed = (row: typeof a) => row.result === 'Missed' || row.result === 'Run failed';
        const rank = Number(b.limit === context) - Number(a.limit === context) || Number(failed(a)) - Number(failed(b));
        return rank || b.cost.required - a.cost.required || a.name.localeCompare(b.name);
      }
      if (view !== 'all') {
        const rank = Number(b.limit === context) - Number(a.limit === context) || Number(b.result === 'Matched') - Number(a.result === 'Matched');
        if (rank) return rank;
      }
      return a.cost.required - b.cost.required || a.name.localeCompare(b.name);
    });
}
