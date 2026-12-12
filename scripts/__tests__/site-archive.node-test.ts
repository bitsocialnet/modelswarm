import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { unzipSync } from 'fflate';
import { packageSite } from '../site-archive.ts';

test('portable site preserves assets, strips host analytics, excludes itself and builds repeatably', (t) => {
  const site = mkdtempSync(join(tmpdir(), 'ms-archive-'));
  t.after(() => rmSync(site, { force: true, recursive: true }));
  const script = '<script type="module" src="./assets/a.js"></script>';
  writeFileSync(join(site, 'index.html'), script + '<script defer src="/_vercel/insights/script.js"></script>');
  writeFileSync(join(site, '.DS_Store'), 'ignored');
  mkdirSync(join(site, 'assets'));
  writeFileSync(join(site, 'assets/a.js'), 'true');
  const sha = packageSite(site);
  assert.equal(packageSite(site), sha);
  assert.equal(readFileSync(join(site, 'modelswarm.zip.sha256'), 'utf8'), sha + '  modelswarm.zip\n');
  const zip = unzipSync(readFileSync(join(site, 'modelswarm.zip')));
  assert.deepEqual(Object.keys(zip), ['assets/a.js', 'index.html']);
  assert.equal(new TextDecoder().decode(zip['index.html']), script);
});
