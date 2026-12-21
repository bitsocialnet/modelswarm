import assert from 'node:assert/strict';
import { test } from 'node:test';
import { inventoryResults, measuredRuns } from '../../src/lib/measured-runs.ts';
import { readLocalRun, reportFileFor } from '../../src/lib/run-report.ts';
import measured from '../../src/data/benchmarks.json' with { type: 'json' };
import external from '../../src/data/external-results.json' with { type: 'json' };
import snapshot from '../../src/data/openface.json' with { type: 'json' };

const files = [...snapshot.entries.flatMap((repo) => repo.files), { ...snapshot.demo, quantization: 'Q4_K_M' }];

test('published tests are attributable observations with exact file identity and no raw prompts or responses', () => {
  const keys = new Set<string>();
  for (const run of measured.runs) {
    const file = files.find((f) => f.sha256 === run.file.sha256);
    assert.ok(file);
    assert.deepEqual(reportFileFor(file), run.file);
    for (const trial of run.trials) assert.deepEqual(readLocalRun({ file: run.file, report: trial }, run.file), trial);
    const machine = run.trials[0].hardware;
    const key = run.file.sha256 + machine + run.trials[0].profile.workload;
    assert.ok(!keys.has(key));
    keys.add(key);
    const all = measuredRuns(run.file);
    assert.equal(new Set(all.map((row) => row.key)).size, all.length);
    const actual = all.filter((r) => r.origin === 'project' && r.report.hardware === machine && r.report.profile?.workload === run.trials[0].profile.workload);
    const middle = run.trials.map((t) => t.generation_tokens_per_second).toSorted((a, b) => a - b)[1];
    assert.equal(actual.length, 1);
    assert.equal(actual[0].report.generation_tokens_per_second, middle);
    assert.equal(actual[0].report.profile?.sample_match, run.trials[0].profile.sample_match);
    if (run.trials[0].profile.workload === 'inventory-v1' && file.sha256 !== snapshot.demo.sha256) {
      assert.equal(inventoryResults(file).find((row) => row.hardware === machine)?.generation_tokens_per_second, middle);
      assert.deepEqual(inventoryResults({ ...file, bytes: file.bytes + 1 }), []);
    }
  }
});

test('an external result is never relabeled as a signed or local run', () => {
  for (const row of external) {
    const file = files.find((f) => f.sha256 === row.file.sha256 && f.bytes === row.file.bytes)!;
    const identity = reportFileFor(file);
    const matches = measuredRuns(identity).filter((data) => data.origin === 'external');
    assert.equal(matches.length, 1);
    assert.equal(matches[0].sourceUrl, row.url);
    assert.equal(matches[0].report.profile, undefined);
    assert.equal(measuredRuns({ ...identity, pieces_root: '0'.repeat(64) }).length, 0);
    assert.equal(measuredRuns({ ...identity, quantization: 'wrong' }).length, 0);
  }
});
