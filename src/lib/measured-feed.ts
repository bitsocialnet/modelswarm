import tested from '../data/benchmarks.json' with { type: 'json' };
import { bundledModels } from './bundled-hub.ts';
import { inventoryResults } from './measured-runs.ts';

type Result = ReturnType<typeof inventoryResults>[number];
export type MeasuredGroup = { id: string; name: string; hardware: string; runtime: string; date: string; results: Result[] };

// ModelSwarm's own measurements, one post for each model on each machine. They carry no signature, so the feed
// keeps them apart from what people posted.
export const measuredGroups: MeasuredGroup[] = [];
for (const { repo, files } of bundledModels) {
  const groups = new Map<string, MeasuredGroup>();
  for (const result of files.flatMap(inventoryResults)) {
    const { hardware, runtime } = result;
    const id = JSON.stringify([repo, hardware, runtime]);
    const group = groups.get(id) ?? { id, name: repo, hardware, runtime, date: tested.date, results: [] };
    group.results.push(result);
    groups.set(id, group);
  }
  measuredGroups.push(...groups.values());
}
