import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { of as ipfsHash } from 'typestub-ipfs-only-hash';
import demo from '../../public/demo/qwen-q4-k-m.json' with { type: 'json' };
import { publisher, reader, record } from './discussion-client-fixture.ts';

import { verifyBundle } from '../../src/lib/verify-bundle.ts';

const name = 'Qwen/Qwen2.5-0.5B-Instruct-GGUF';
const version = '9217f5db79a29953eb74d5343926648285ec7e67';
const inputs = { ...demo, name, version };
const json = (value: unknown) => JSON.stringify(value) + '\n';

async function fixture(data = inputs, signer = publisher, location?: string) {
  const manifest = Buffer.from(json(data));
  const sha256 = createHash('sha256').update(manifest).digest('hex');
  const content = JSON.stringify({
    manifest: { sha256, url: location ?? 'ipfs://' + (await ipfsHash(manifest)) },
    modelCard: 'Publisher text is never imported into the site.',
    name,
    schema: 'modelswarm/release/v0',
    version,
  });
  const signed = await record(signer, { title: name + ' ' + version, content }, 0, publisher.address);
  const keys = new Set([...Object.keys(signed.comment), ...Object.keys(signed.comment.signature)]);
  const raw = JSON.stringify(signed.comment, [...keys].sort());
  return { cid: await ipfsHash(raw), manifest: manifest.toString('base64'), publisher: publisher.address, record: raw, schema: 'modelswarm/bundle/v0' };
}

test('a signed release pins one exact GGUF and exposes no network URLs, card or torrent', async () => {
  const signed = await fixture();
  const result = await verifyBundle(json(signed), publisher.address);
  assert.equal(result.manifestSha256, createHash('sha256').update(json(inputs)).digest('hex'));
  assert.equal(result.publisher, publisher.address);
  assert.equal(result.license, inputs.license);
  assert.equal(result.files[0].revision, undefined);
  const gguf = inputs.files[1];
  assert.deepEqual(result.files[1], { path: gguf.path, bytes: gguf.size, format: 'gguf', sha256: gguf.sha256, piecesRoot: gguf.pieces_root, revision: version });
  assert.doesNotMatch(json(result), /Publisher text|torrent|https:/);
});

test('reject changed manifest bytes, a substituted signer, a changed record with a fresh CID and ambiguous JSON', async () => {
  const signed = await fixture();
  const manifest = Buffer.from(json({ ...inputs, license: 'changed' })).toString('base64');
  await assert.rejects(verifyBundle(json({ ...signed, manifest })), /manifest does not match/);
  await assert.rejects(verifyBundle(json(signed), reader.address), /different publisher/);
  await assert.rejects(verifyBundle(json(await fixture(inputs, reader))), /signed release from this publisher/);
  const modified = signed.record.replace('Publisher text', 'Tampered');
  await assert.rejects(verifyBundle(json({ ...signed, record: modified, cid: await ipfsHash(modified) })), /signature verification failed/);
  const reordered = JSON.stringify(Object.fromEntries(Object.entries(JSON.parse(signed.record)).reverse()));
  await assert.rejects(verifyBundle(json({ ...signed, record: reordered, cid: await ipfsHash(reordered) })), /signed release from this publisher/);
  await assert.rejects(verifyBundle(json(signed).replace('{"cid":', '{"cid":"also","cid":')), /Invalid signed release/);
});

test('a signed manifest location can be HTTPS or the exact UnixFS CID and is never forwarded', async () => {
  const signed = await fixture(inputs, publisher, 'https://example.org/manifest.json');
  const result = await verifyBundle(json(signed), publisher.address);
  assert.equal(result.files[1].revision, version);
  assert.doesNotMatch(json(result), /example\.org/);
  for (const location of ['https://example.org/release.json?token=1', 'http://example.org/release.json', 'ipfs://' + signed.cid]) {
    await assert.rejects(verifyBundle(json(await fixture(inputs, publisher, location))), /Invalid signed release/);
  }
});

test('only the exact pinned Hub URL qualifies, and a signature alone cannot override the model or file rules', async () => {
  const gguf = inputs.files[1];
  const url = gguf.sources[0].url;
  for (const source of [url.replace(version, 'main'), url.replace(name, 'other/repo'), url.replace(gguf.path, 'other.gguf')]) {
    const files = [{ ...gguf, sources: [{ type: 'http', url: source }] }];
    const result = await verifyBundle(json(await fixture({ ...inputs, files })));
    assert.equal(result.files[0].revision, undefined);
  }
  for (const path of ['mmproj-Q4.gguf', 'name with spaces.gguf', 'model-00001-of-00002.gguf']) {
    const files = [{ ...gguf, path, sources: [{ type: 'http', url: url.replace(gguf.path, encodeURIComponent(path)) }] }];
    assert.equal((await verifyBundle(json(await fixture({ ...inputs, files })))).files[0].revision, undefined);
  }
  for (const data of [
    { ...inputs, name: 'wrong/model' },
    { ...inputs, files: [{ ...gguf, path: '../model.gguf' }] },
    { ...inputs, files: [{ ...gguf, path: 'nul.gguf' }] },
    { ...inputs, files: [{ ...gguf, sources: [{ type: 'http', url: url + '?token=1' }] }] },
    { ...inputs, files: [gguf, gguf] },
  ]) {
    await assert.rejects(verifyBundle(json(await fixture(data))), /Invalid signed release/);
  }
});
