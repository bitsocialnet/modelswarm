import { test } from 'node:test';
import assert from 'node:assert/strict';
import { legacyRoute } from '../../src/lib/routes.ts';

test('shared links can encode the section separator without changing the mirror URL', () => {
  const url = new URL('https://modelswarm.org/#/release%23run-reports');
  assert.equal(legacyRoute(url), '#/release#run-reports');
  const mirror = new URL('https://gateway.example/ipfs/CID/?from=share#/how%23mirrors');
  const next = new URL(legacyRoute(mirror)!, mirror);
  assert.equal(next.href, 'https://gateway.example/ipfs/CID/?from=share#/how#mirrors');
  assert.equal(legacyRoute(next), null);
});

test('a formatter can escape the reports anchor after an exact file without changing an encoded model name', () => {
  const base = '#/model?m=org%2Fname%23tag&hash=' + 'b'.repeat(40) + '&file=' + 'a'.repeat(64);
  const nested = new URL('https://gateway.example/ipfs/CID/' + base + '%23run-reports');
  assert.equal(legacyRoute(nested), base + '#run-reports');
  assert.equal(legacyRoute(new URL(base + '#run-reports', nested)), null);
  assert.equal(legacyRoute(new URL(base + '%23misc', nested)), null);
});

test('leave search terms, already valid anchors and unrelated routes alone', () => {
  for (const hash of ['#/models?q=C%23', '#/release?file=one%23two', '#/release#run-reports', '#/release%2523run-reports', '#/other%23run-reports']) {
    assert.equal(legacyRoute(new URL('https://modelswarm.org/' + hash)), null, hash);
  }
});

test('formatted comparison and section links keep the mirror path and exact model selection', () => {
  const base = 'https://gateway.example/ipfs/CID/';
  const torrent = '#/model?m=org%2Fmodel%23tag&hash=' + 'a'.repeat(40);
  for (const link of [
    '#/how#bit-face-comparison',
    '#/how#verification',
    '#/#explore',
    '#/profile#about',
    '#/models#browse',
    torrent + '#next',
    torrent + '&file=' + 'b'.repeat(64) + '#source',
  ]) {
    const escaped = new URL(base + link.replace(/#([^#]+)$/, '%23$1'));
    assert.equal(new URL(legacyRoute(escaped)!, escaped).href, base + link);
    assert.equal(legacyRoute(new URL(base + link)), null);
  }
  assert.equal(legacyRoute(new URL(base + '#/models?q=C%23browse')), null);
});

test('legacy links preserve exact model, query and deep section on a nested static copy', () => {
  const url = new URL('https://gateway.example/ipfs/CID/model.html?m=owner%2Fmodel+GGUF&hash=43#source');
  const next = new URL(legacyRoute(url)!, url);
  assert.equal(next.href, 'https://gateway.example/ipfs/CID/index.html#/model?m=owner%2Fmodel+GGUF&hash=43#source');
  assert.equal(legacyRoute(next), null);
  assert.equal(legacyRoute(new URL('https://example.org/release.html#run-reports')), './index.html#/release#run-reports');
  assert.equal(legacyRoute(new URL('https://example.org/#faq')), '#/how#faq');
  assert.equal(legacyRoute(new URL('https://example.org/constructor')), null);
});
test('restore only encoded section delimiters after structured setup and badge links', () => {
  const file = 'a'.repeat(64);
  const hub = '#/hub?repo=o%2Fm&revision=' + 'b'.repeat(40) + '&file=' + file + '&path=folder%2Fx.gguf';
  const signed = hub + '&release=Qm' + 'c'.repeat(44);
  const badge = signed + '&community=12D3KooW' + 'd'.repeat(44) + '&post=Qm' + 'e'.repeat(44);
  for (const base of [hub, signed, badge]) {
    const url = new URL('https://test.example/' + base + '%23run-reports');
    assert.equal(legacyRoute(url), base + '#run-reports');
    assert.equal(legacyRoute(new URL('https://test.example/' + base + '%23filename.gguf')), null);
  }
  for (const page of ['#/release', hub, signed, badge, '#/model?m=o%2Fm&file=' + file]) {
    const preset = page + (page.includes('?') ? '&' : '?') + 'sample=inventory-v1&ctx=8192&gpu=0&kv=q8_0';
    assert.equal(legacyRoute(new URL('https://test.example/' + preset + '%23setup')), preset + '#setup');
  }
  assert.equal(legacyRoute(new URL('https://test.example/#/hub?repo=o%2Fm&path=other%23run-reports')), null);
});
