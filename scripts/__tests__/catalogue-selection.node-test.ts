import assert from 'node:assert/strict';
import { test } from 'node:test';
import { groupVariants, selectModels, starterModel, starterPicks } from '../../src/data/catalogue-selection.ts';

function imported(name: string, id: string, bytes: number | null = 100, download: string | null = 'magnet:?example') {
  return { name, id, kind: 'import' as const, format: 'GGUF', bytes, download, license: 'apache-2.0', seeders: null as number | null };
}

test('multiple torrents from one repository keep separate rows inside a variant group', () => {
  const name = 'publisher/model-GGUF';
  const first = imported(name, 'import-model#first');
  const second = imported(name, 'import-model#second');
  const community = { ...first, id: 'community-release', kind: 'community' as const };
  const [variants, release] = Array.from(groupVariants([first, community, second]));

  assert.equal(variants.name, name);
  assert.deepEqual(variants.models, [first, second]);
  assert.deepEqual(release.models, [community]);
});

test('known SmolLM2 conversions still group across their two repositories', () => {
  const first = imported('HuggingFaceTB/SmolLM2-360M-Instruct-GGUF', 'import-hf#hash');
  const second = imported('mfuntowicz/SmolLM2-360M-Instruct-Q4_K_M-GGUF', 'import-mf#hash');
  const [family] = Array.from(groupVariants([first, second]));

  assert.equal(family.name, 'SmolLM2-360M-Instruct');
  assert.deepEqual(family.models, [first, second]);
});

test('starter picks resolve legacy and hash-specific rows and use the smallest downloadable GGUF', () => {
  const pick = starterPicks[1];
  const legacy = imported(pick.repository, `import-${pick.repository}`);
  const large = imported(pick.repository, 'import-pick#large', 1_000);
  const small = imported(pick.repository, 'import-pick#small', 80);
  const unknown = imported(pick.repository, 'import-pick#unknown', null);
  const missing = imported(pick.repository, 'import-pick#no-download', 60, null);

  assert.equal(starterModel([legacy], pick), legacy);
  assert.equal(starterModel([large, unknown, missing, small], pick), small);
  assert.equal(starterModel([missing], pick), undefined);
});

test('variant searches combine case-insensitive terms with format and size filters before grouping', () => {
  const q4 = { ...imported('publisher/model-GGUF', 'q4', 400), variant: 'weights-Q4_K_M.gguf' };
  const q8 = { ...imported(q4.name, 'q8', 800), variant: 'weights-Q8_0.gguf' };
  const unknownSize = { ...q4, id: 'unknown', bytes: null };
  const matches = selectModels([q8, unknownSize, q4], { query: '  PUBLISHER Q4_k_m Apache  ', format: 'GGUF', limit: '500', order: 'catalogue' });
  assert.deepEqual(matches, [q4]);
  assert.deepEqual(Array.from(groupVariants(matches))[0].models, [q4]);
  assert.deepEqual(selectModels([q4], { query: '', format: 'Safetensors', limit: '', order: 'catalogue' }), []);
});

test('family aliases and community publishers stay searchable', () => {
  const conversion = imported('mfuntowicz/SmolLM2-360M-Instruct-Q4_K_M-GGUF', 'conversion');
  const community = { ...imported('custom/model', 'signed'), kind: 'community', community: { publisher: 'alice.eth' } };
  assert.deepEqual(selectModels([conversion, community], { query: 'smollm2-360m-instruct', format: '', limit: '', order: 'catalogue' }), [conversion]);
  assert.deepEqual(selectModels([conversion, community], { query: 'alice.eth', format: '', limit: '', order: 'catalogue' }), [community]);
});

test('sorting keeps unknown metrics last and preserves the source order for equal metrics', () => {
  const unknown = imported('publisher/unknown', 'unknown', null);
  const first = { ...imported('publisher/first', 'first', 100), seeders: 0 };
  const second = { ...imported('publisher/second', 'second', 100), seeders: 5 };
  const source = [unknown, first, second];
  assert.deepEqual(selectModels(source, { query: '', format: '', limit: '', order: 'size' }), [first, second, unknown]);
  assert.deepEqual(selectModels(source, { query: '', format: '', limit: '', order: 'seeders' }), [second, first, unknown]);
  assert.deepEqual(source, [unknown, first, second]);
});

test('a large repository keeps every hash-specific variant once in one group', () => {
  const variants = Array.from({ length: 12_000 }, (_, index) => imported('publisher/large-GGUF', `import-large#${index}`));
  const groups = Array.from(groupVariants(variants));
  assert.equal(groups.length, 1);
  assert.equal(groups[0].models.length, variants.length);
  assert.equal(new Set(groups[0].models.map((model) => model.id)).size, variants.length);
  assert.equal(groups[0].models.at(-1), variants.at(-1));
});
