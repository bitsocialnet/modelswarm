import type { Sample } from '../../desktop/api.d.ts';

// The public test prompts, in cli/src/modelswarm/test-prompts.json. Results are only comparable for the same prompt, so new wording gets a new ID
// and the old one stays readable. With planet-v1 the smallest models often name the Earth.
export const samples: Record<Sample, { name: string; answer: string }> = {
  'planet-v2': { name: 'Planet question', answer: 'Jupiter' },
  'planet-v1': { name: 'Planet question (older wording)', answer: 'Jupiter' },
  'inventory-v1': { name: 'Inventory lookup', answer: '34 copper rings' },
};

export const isSample = (value: unknown): value is Sample => typeof value === 'string' && Object.hasOwn(samples, value);

// The planet question in our commands. The app can be ahead of the released CLI, which refuses a question it does not know.
// CLI 0.3.0 only knows planet-v1. Use planet-v2 once the release that cliInstall names includes it.
export const cliSample: Sample = 'planet-v1';
