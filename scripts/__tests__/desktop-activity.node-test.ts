import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { DesktopState } from '../../desktop/api.d.ts';
import { finishRun, startRun } from '../../src/lib/desktop-activity.ts';

const origin = { id: 'demo', path: 'qwen.gguf', page: '#/release', link: '#/release' };
const paused: DesktopState = { id: 'demo', phase: 'paused', attempt: 1, completed: 1, total: 2, seed: 'off', uploaded: 0 };
const conflict = { ...paused, attempt: 2, error: 'Stop sharing' };

test('a queued pause does not hide a rejected peer request, even without a busy phase', () => {
  const activity = startRun(origin, paused);
  const queued = finishRun(activity, { ...paused, sharing: { phase: 'on', matches: [], uploaded: 1 } });
  assert.equal(finishRun(queued, conflict)?.finished?.error, conflict.error);
});

test('a queued error cannot take the place of a resumed answer while browsing', () => {
  const activity = startRun(origin, conflict);
  const resumed = { ...paused, attempt: 3 };
  const queued = finishRun(activity, conflict);
  const busy = finishRun(queued, { ...resumed, phase: 'downloading' });
  const result: DesktopState['result'] = {
    run: 1,
    answer: 'Jupiter',
    metrics: {
      hardware: 'Mac',
      runtime: 'test',
      context_tokens: 2048,
      profile: { gpu_layers: 'auto', cache_type: 'f16', max_tokens: 10, temperature: 0, reasoning: 'off' },
    },
  };
  const done = finishRun(busy, { ...resumed, phase: 'ready', result });
  const browsing = finishRun(done, { ...resumed, id: 'a'.repeat(64), phase: 'checking' });
  assert.equal(browsing?.finished?.result, result);
});
