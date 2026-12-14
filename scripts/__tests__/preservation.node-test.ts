import assert from 'node:assert/strict';
import { test } from 'node:test';
import curated from '../../src/data/openface.json' with { type: 'json' };
import { isEndangered, preservationCandidates } from '../../src/lib/preservation.ts';

test('only known, low seeder counts indicate an endangered swarm', () => {
  for (const count of [undefined, null, -1, 1.2, NaN, 3, 59]) assert.equal(isEndangered(count), false);
  for (const count of [0, 1, 2]) assert.equal(isEndangered(count), true);
});

test('preservation offers one primary file per scarce swarm, rarest and then smallest first', () => {
  const candidates = preservationCandidates();
  const byName = new Map(curated.entries.map((row) => [row.name, row]));
  assert.equal(candidates.length, curated.entries.filter((row) => isEndangered(row.seeders)).length);
  assert.equal(new Set(candidates.map((entry) => entry.name)).size, candidates.length);
  for (const [index, { name, file, seeders }] of candidates.entries()) {
    assert.equal(file, byName.get(name)?.files[0]);
    assert.equal(seeders, byName.get(name)?.seeders);
    const previous = candidates[index - 1];
    if (previous) assert.ok(previous.seeders < seeders || (previous.seeders === seeders && previous.file.bytes <= file.bytes));
  }
});
