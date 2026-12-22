import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bundledModels, reportedFile } from '../../src/lib/bundled-hub.ts';
import { groupRuns, importRuns, savedRuns } from '../../src/lib/private-runs.ts';
import { encodeRunReport, parseRunReport, reportFileFor, reportStorageKey, type RunReportInput } from '../../src/lib/run-report.ts';

const files = bundledModels.flatMap(({ files }) => files);
const first = reportFileFor(files[0]);
const other = reportFileFor(files[1]);
const profile = { workload: 'inventory-v1', sample_match: true, gpu_layers: 'auto', cache_type: 'q8_0', temperature: 0, max_tokens: 128, reasoning: 'off' } as const;
const run: RunReportInput = { hardware: 'Test laptop', runtime: 'llama.cpp fixture', verdict: 'works', context_tokens: 8192, profile };
test('a report names a listed file only when all three identifiers match it', () => {
  assert.equal(reportedFile(first)?.file.sha256, first.sha256);
  assert.equal(reportedFile({ ...first, pieces_root: other.pieces_root }), undefined);
  assert.equal(reportedFile({ ...first, quantization: 'Q1_K' }), undefined);
  assert.equal(reportedFile({ ...first, sha256: 'f'.repeat(64) }), undefined);
});

const jsonFile = (text: string) => ({ size: Buffer.byteLength(text), text: async () => text });

test('reads only known report keys on isolated origins and checks the storage key against both hashes', () => {
  const store = new Map(files.map((file) => ['modelswarm.run.v0.' + file.sha256, encodeRunReport(run, reportFileFor(file))]));
  const keys: string[] = [];
  const read = (key: string) => {
    keys.push(key);
    return store.get(key) ?? null;
  };
  for (const path of ['/ipfs/test/', '/nested/%69pns/name', '/bad%']) assert.deepEqual(savedRuns(path, read).rows, []);
  assert.deepEqual(keys, []);
  const { rows } = savedRuns('/index.html', read);
  assert.deepEqual(keys, [...store.keys()]);
  assert.equal(rows.length, files.length);
  assert.ok(rows.every((row) => row.origin === 'saved' && row.setup?.includes('sample=inventory-v1')));
  store.set(reportStorageKey(first.sha256), encodeRunReport(run, other));
  store.set(reportStorageKey(other.sha256), '{');
  assert.equal(savedRuns('/', read).rows.length, files.length - 2);
  assert.match(
    savedRuns('/', () => {
      throw Error('blocked');
    }).notice,
    /unavailable/,
  );
});

test('imports only bounded, exact catalogue results and never follows names from a report', async () => {
  const aliased = encodeRunReport(run, { ...first, path: 'different-name.gguf' });
  const mismatch = encodeRunReport(run, { ...first, pieces_root: other.pieces_root });
  const unknown = encodeRunReport(run, { ...first, sha256: 'b'.repeat(64) });
  const wrongQuant = encodeRunReport(run, { ...first, quantization: 'unrecognized' });
  let reads = 0;
  const large = {
    size: 4097,
    text: async () => {
      reads++;
      throw Error('too large');
    },
  };
  const result = await importRuns(
    [],
    [
      jsonFile(aliased),
      jsonFile(unknown),
      jsonFile(mismatch),
      jsonFile(wrongQuant),
      jsonFile(aliased),
      jsonFile('{'),
      large,
      {
        size: 4,
        text: async () => {
          throw Error('unreadable');
        },
      },
    ],
  );
  assert.equal(reads, 0);
  assert.deepEqual([result.added, result.duplicates, result.rejected], [1, 1, 6]);
  const [row] = result.rows;
  assert.equal(row.origin, 'imported');
  assert.equal(row.file.path, first.path);
  assert.ok(row.setup?.startsWith(files[0].page));
  assert.match(row.setup!, /sample=inventory-v1&ctx=8192&gpu=auto&kv=q8_0#setup$/);
  assert.doesNotMatch(row.setup!, /different-name|laptop|fixture/);
  await assert.rejects(importRuns(result.rows, Array(32).fill(jsonFile(aliased))), /32 reports/);
  const saved = savedRuns('/', (key) => (key === reportStorageKey(first.sha256) ? aliased : null)).rows;
  const again = await importRuns(saved, [jsonFile(encodeRunReport(run, first))]);
  assert.equal(again.duplicates, 1);
  assert.deepEqual(again.rows, saved);
});

test('keeps devices, runtimes, prompts, allocation and execution settings separate, including failures', async () => {
  const reports: RunReportInput[] = [
    { ...run, profile: { ...profile, sample_match: false } },
    { ...run, verdict: 'out-of-memory', profile: { ...profile, sample_match: undefined } },
    { ...run, hardware: 'Desktop' },
    { ...run, runtime: 'Another version' },
    { ...run, context_tokens: 4096 },
    ...([{ workload: 'planet-v1' }, { gpu_layers: 0 }, { cache_type: 'f16' }, { backend: 'CPU' }, { threads: 2 }, { effective_context: 8448 }] as const).map((extra) => ({
      ...run,
      profile: { ...profile, ...extra },
    })),
    { ...run, profile: undefined },
  ];
  const { rows } = await importRuns([], [jsonFile(encodeRunReport(run, first)), ...reports.map((r) => jsonFile(encodeRunReport(r, other)))]);
  const groups = groupRuns(rows);
  assert.equal(rows.length, reports.length + 1);
  assert.equal(groups.length, reports.length - 1);
  assert.deepEqual(
    groups[0].map(({ report }) => report.profile?.sample_match),
    [true, false, undefined],
  );
  assert.equal(groups[0][2].report.verdict, 'out-of-memory');
  assert.equal(groups.at(-1)?.[0].setup, undefined);
});

test('report parsing rejects noncanonical identities and fields before looking up a file', () => {
  const text = encodeRunReport(run, first);
  assert.deepEqual(parseRunReport(text), { file: first, report: run });
  const raw = JSON.parse(text);
  for (const data of [{ sha256: [first.sha256] }, { pieces_root: 0 }, { path: '' }, { extra: true }]) {
    assert.equal(parseRunReport(JSON.stringify({ ...raw, files: [{ ...raw.files[0], ...data }] })), null);
  }
  assert.equal(parseRunReport(JSON.stringify({ ...raw, quantization: ' ' + first.quantization })), null);
});
