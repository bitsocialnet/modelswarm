const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, mkdirSync, writeFileSync, realpathSync, symlinkSync, linkSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { Runner } = require('../build/app/runner.js');

test('list only catalogue or saved files in this app without trusting links, reading weights or starting workers', async () => {
  const base = realpathSync.native(mkdtempSync(join(tmpdir(), 'modelswarm-library-')));
  try {
    const cache = join(base, 'models');
    const item = (digit) => ({ sha256: digit.repeat(64), path: digit + '.gguf', bytes: 4 });
    const demo = item('1');
    const files = ['2', '3', '4', '5', '6'].map(item);
    writeFileSync(join(base, 'openface.json'), JSON.stringify({ demo, entries: [{ files }] }));
    mkdirSync(join(base, 'modelswarm'));
    writeFileSync(join(base, 'modelswarm/delivery.json'), JSON.stringify([demo, item('7'), item('8'), item('9')]));
    function file(index, path = index + '.gguf') {
      const folder = join(cache, item(index).sha256, 'payload');
      mkdirSync(folder, { recursive: true });
      return join(folder, path);
    }
    writeFileSync(file('1'), '1234');
    writeFileSync(file('2'), 'ABCD');
    writeFileSync(file('3'), '123');
    const outside = join(base, 'external');
    writeFileSync(outside, '1234');
    symlinkSync(outside, file('4'));
    linkSync(outside, file('5'));
    symlinkSync(base, join(cache, item('6').sha256), 'dir');
    mkdirSync(join(base, 'payload'));
    writeFileSync(join(base, 'payload', '6.gguf'), '1234');
    writeFileSync(file('7', 'weights.gguf'), 'HUB1');
    writeFileSync(file('8', 'weights.gguf'), 'wrong size');
    writeFileSync(file('9'), 'name');
    writeFileSync(file('a', 'weights.gguf'), 'pinned file');
    writeFileSync(file('b', 'weights.gguf'), 'unlisted');
    const runner = new Runner(base, cache, () => assert.fail('unexpected worker activity'));
    const stock = { [demo.sha256]: 4, [files[0].sha256]: 4, [item('7').sha256]: 4 };
    assert.deepEqual(await runner.available([]), stock);
    const alias = join(base, 'alias');
    symlinkSync(cache, alias, 'dir');
    for (const missing of [alias, join(base, 'empty')]) assert.deepEqual(await new Runner(base, missing, () => {}).available([]), {});
    assert.deepEqual(await runner.available([item('a').sha256]), { ...stock, [item('a').sha256]: 11 });
    for (const ids of [null, ['../external'], [7], Array(65).fill(demo.sha256)]) await assert.rejects(runner.available(ids), /saved files/i);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});
