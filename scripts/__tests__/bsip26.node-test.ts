import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { addressForKey } from '../../src/lib/discussion-client-protocol.ts';
import { browserModule } from './discussion-client-fixture.ts';
import vectors from './bsip26-vectors.json' with { type: 'json' };

const {
  accountClient,
  accountSettingsUrl,
  decryptAccountKey,
  deriveAccountSecrets,
  discoverAccountService,
  encryptAccountKey,
  getForgeAccountErrorCode,
  importAccountSigner,
  logOutOnForge,
  normalizeBareKey,
  normalizeEmail,
  normalizePassword,
} = await import('@bitsocial/account-client');
const { signWithKey } = await browserModule('account-session.ts');

const token = 'example-valid-token-0001';
const first = vectors.cases[0];
const service = { host: 'accounts.example', api: first.keyProof.service };
const login = { service, email: first.emailInput, password: first.passwordInput };
const signup = { ...login, accountPrivateKey: first.accountPrivateKey };
const { signUpOnForge, logInOnForge, verifyForgeAccount } = accountClient('modelswarm', signWithKey);
const challenge = { body: { challenge: first.keyProof.challenge, expiresAt: Date.now() + 300_000 } };

type Answer = { body: object; status?: number };
function answers(t: TestContext, ...replies: Answer[]) {
  const calls: { url: string; options: RequestInit; body?: Record<string, unknown> }[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string, options: RequestInit) => {
    calls.push({ url, options, ...(options.body ? { body: JSON.parse(String(options.body)) } : {}) });
    const next = replies.shift();
    if (!next) assert.fail('Unexpected request to ' + url);
    return new Response(JSON.stringify(next.body), { status: next.status ?? 200 });
  });
  return calls;
}
const code = (expected: string) => (error: unknown) => getForgeAccountErrorCode(error) === expected;

test('emails and passwords are normalized as the BSIP-26 vectors say', () => {
  for (const { input, email, valid } of vectors.emailNormalization as { input: string; email?: string; valid?: boolean }[]) {
    if (valid === false) assert.throws(() => normalizeEmail(input), code('invalid_email'), JSON.stringify(input));
    else assert.equal(normalizeEmail(input), email);
  }
  for (const { input, nfcHex, valid } of vectors.passwordNormalization as { input: string; nfcHex?: string; valid?: boolean }[]) {
    if (valid === false) assert.throws(() => normalizePassword(input), code('invalid_password'), JSON.stringify(input));
    else assert.equal(Buffer.from(normalizePassword(input)).toString('hex'), nfcHex);
  }
  assert.throws(() => normalizePassword('😀'.repeat(7)));
  assert.equal(normalizePassword(' password '), ' password ');
  assert.throws(() => normalizeBareKey(first.accountPrivateKey.slice(0, 42) + 'F'), code('invalid_key'));
});

for (const v of vectors.cases)
  test(`the ${v.name} vector gives the same login, wrapped key and proof`, async (t) => {
    const { authSecret, wrapKey } = await deriveAccountSecrets(v.emailInput, v.passwordInput);
    assert.equal(authSecret, v.authSecret);
    assert.equal(wrapKey.extractable, false);
    assert.equal(await decryptAccountKey(wrapKey, v.encryptedKey), v.accountPrivateKey + '=');
    assert.notEqual((await encryptAccountKey(wrapKey, v.accountPrivateKey)).iv, v.encryptedKey.iv);
    assert.equal((await importAccountSigner(v.accountPrivateKey)).publicKey, v.accountPublicKey);
    assert.equal(addressForKey(v.accountPrivateKey), v.accountAddress);

    const calls = answers(t, { body: { challenge: v.keyProof.challenge, expiresAt: Date.now() + 300_000 } }, { body: { token } });
    const account = { service: { ...service, api: v.keyProof.service }, email: v.emailInput, password: v.passwordInput, accountPrivateKey: v.accountPrivateKey };
    assert.deepEqual(await signUpOnForge(account), { authKey: token });
    const sent = calls[1].body!;
    assert.deepEqual(sent.keyProof, { publicKey: v.keyProof.publicKey, challenge: v.keyProof.challenge, signature: v.keyProof.signature });
    assert.deepEqual([sent.email, sent.authSecret, sent.label], [v.email, v.authSecret, 'modelswarm']);
    assert.equal(await decryptAccountKey(wrapKey, sent.encryptedKey), v.accountPrivateKey + '=');
    // Neither the password nor the key in the clear may leave the device.
    const wire = JSON.stringify(calls);
    assert.equal(wire.includes(v.accountPrivateKey) || wire.includes(v.passwordInput), false);
  });

test('a service is read from its well-known document, and unsafe ones are refused', async (t) => {
  const antispam = { type: 'turnstile', sitekey: 'demo' };
  const calls = answers(
    t,
    { body: { v: 1, api: service.api, node: 'wss://node.accounts.example', antispam, other: true } },
    ...[
      { api: 'http://other.example/api' },
      { api: 'https://a:b@host.test/api' },
      { api: service.api, node: 'wss://host.test/path' },
      { api: service.api, node: 'ws://127.0.0.1' },
      { api: service.api, v: 2 },
    ].map((fields) => ({ body: { v: 1, ...fields } })),
  );
  assert.deepEqual(await discoverAccountService('accounts.example'), { ...service, node: 'wss://node.accounts.example', antispam });
  assert.equal(calls[0].url, 'https://accounts.example/.well-known/bitsocial-account');
  assert.deepEqual([calls[0].options.credentials, calls[0].options.redirect, calls[0].options.referrerPolicy], ['omit', 'error', 'no-referrer']);
  for (let i = 0; i < 5; i++) await assert.rejects(discoverAccountService('accounts.example'), code('invalid_service'));
  await assert.rejects(discoverAccountService('http://other.example'), code('invalid_service'));
  assert.equal(calls.length, 6);
  assert.equal(accountSettingsUrl({ ...service, settings: 'https://other.example/dashboard' }), undefined);
});

test('a service that emails a code creates nothing until the code comes back with the same key', async (t) => {
  const antispam = { type: 'turnstile', sitekey: 'demo' };
  const calls = answers(t, challenge, { body: { verification: 'email' }, status: 202 }, { body: { token } });
  await assert.rejects(signUpOnForge({ ...signup, service: { ...service, antispam } }), code('antispam_failed'));
  assert.equal(calls.length, 0);
  await assert.rejects(signUpOnForge({ ...signup, service: { ...service, antispam }, turnstileToken: 'pass' }), code('email_unverified'));
  assert.deepEqual(calls[1].body!.antispam, { type: 'turnstile', token: 'pass' });
  assert.deepEqual(await verifyForgeAccount({ ...signup, code: '12345678' }), { authKey: token });
  assert.deepEqual(calls[2].body, { email: first.email, authSecret: first.authSecret, code: '12345678', label: 'modelswarm', expectedPublicKey: first.accountPublicKey });
});

test('logging in restores the key, asks for a second factor and ends a session it cannot unlock', async (t) => {
  const calls = answers(
    t,
    { body: { error: 'mfa_required' }, status: 403 },
    { body: { token, encryptedKey: first.encryptedKey } },
    { body: { token, encryptedKey: { ...first.encryptedKey, extra: 1 } } },
    { body: {} },
    { body: { error: 'surprise', message: 'private' }, status: 500 },
    { body: {} },
  );
  await assert.rejects(logInOnForge(login), code('mfa_required'));
  assert.deepEqual(await logInOnForge({ ...login, mfaCode: ' 001234 ' }), { authKey: token, privateKey: first.accountPrivateKey + '=' });
  assert.equal(calls[1].body!.mfaCode, '001234');
  await assert.rejects(logInOnForge(login), code('unlock_failed'));
  assert.equal(calls[3].url, service.api + '/logout');
  await assert.rejects(logInOnForge(login), code('request_failed'));
  await logOutOnForge(service, token);
  assert.deepEqual([calls[5].options.headers, calls[5].options.body], [{ authorization: 'Bearer ' + token }, undefined]);
});
