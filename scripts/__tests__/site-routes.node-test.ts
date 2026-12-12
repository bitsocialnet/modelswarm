import { test } from 'node:test';
import assert from 'node:assert/strict';
import { legacyRoute } from '../../src/lib/routes.ts';

test('legacy links preserve exact model, query and deep section on a nested static copy', () => {
  const url = new URL('https://gateway.example/ipfs/CID/model.html?m=owner%2Fmodel+GGUF&hash=43#source');
  const next = new URL(legacyRoute(url)!, url);
  assert.equal(next.href, 'https://gateway.example/ipfs/CID/index.html#/model?m=owner%2Fmodel+GGUF&hash=43#source');
  assert.equal(legacyRoute(next), null);
  assert.equal(legacyRoute(new URL('https://example.org/release.html#run-reports')), './index.html#/release#run-reports');
  assert.equal(legacyRoute(new URL('https://example.org/#faq')), '#/how#faq');
  assert.equal(legacyRoute(new URL('https://example.org/constructor')), null);
});
