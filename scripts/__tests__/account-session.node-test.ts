import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { addressForKey } from '../../src/lib/discussion-client-protocol.ts';
import { browserModule, browserStorage } from './discussion-client-fixture.ts';

const { accountProblem, bringKey, deleteEarlier, logIn, logOut, markOwnKey, postWithoutAccount, problemRetryAt, signUp, verifySignUp } =
  await browserModule('account-session.ts');
const { problemText } = await browserModule('../components/account/account-text.ts');
const { accountStart, mayPostAs, readAccountState, withCopied } = await browserModule('account-state.ts');
const { accountState, updateAccountState } = await browserModule('account-store.ts');
const { deriveAccountSecrets, encryptAccountKey } = await import('@bitsocial/account-client');
const { identityStorageKey, savedKey } = await browserModule('identity.ts');

const host = 'accounts.example';
const api = `https://${host}/bitsocial-account/v1`;
const node = `wss://node.${host}`;
const form = { email: 'Reader@Example.com', password: 'a long password', host, solve: async () => assert.fail('No check is asked for') };
const here = Buffer.alloc(32, 1).toString('base64').slice(0, 43);
const elsewhere = Buffer.alloc(32, 2).toString('base64').slice(0, 43);
const token = 'example-valid-token-0001';
const is = (code: string) => (error: unknown) => accountProblem(error) === code;

type Reply = { body: object; status?: number };
/** A service that answers each endpoint, and remembers what it was sent. */
function service(t: TestContext, endpoints: Record<string, () => Reply | Promise<Reply>>, discovery: object = {}) {
  const seen: { endpoint: string; body?: Record<string, unknown>; authorization?: string }[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string, options: RequestInit) => {
    if (url === `https://${host}/.well-known/bitsocial-account`) return Response.json({ v: 1, api, node, ...discovery });
    assert.ok(url.startsWith(api + '/'), url);
    const endpoint = url.slice(api.length + 1);
    if (endpoint === 'challenge') return Response.json({ challenge: 'abc', expiresAt: Date.now() + 300_000 });
    const authorization = (options.headers as Record<string, string>).authorization;
    seen.push({ endpoint, ...(options.body ? { body: JSON.parse(String(options.body)) } : {}), ...(authorization ? { authorization } : {}) });
    const { body, status } = await (endpoints[endpoint] ?? (() => assert.fail(endpoint)))();
    return Response.json(body, { status: status ?? 200 });
  });
  return seen;
}
const accountWith = async (key: string) => {
  const { wrapKey } = await deriveAccountSecrets(form.email, form.password);
  return { body: { token, encryptedKey: await encryptAccountKey(wrapKey, key) } };
};

test('sign-up binds the key already in this browser', async (t) => {
  const { storage } = browserStorage(t);
  storage.setItem(identityStorageKey, here);
  const seen = service(t, { signup: () => ({ body: { token } }) });
  await signUp(form);
  assert.equal(savedKey(), here);
  const { session } = accountState();
  assert.deepEqual(session, { service: { host, api, node }, email: 'reader@example.com', address: addressForKey(here), token });
  assert.equal(mayPostAs(accountState(), addressForKey(here)), true);
  assert.equal(mayPostAs(accountState(), addressForKey(elsewhere)), false);
  assert.equal(seen.length, 1);
  const wire = JSON.stringify(seen);
  assert.equal(wire.includes(here) || wire.includes(form.password), false);
  assert.equal(JSON.stringify(accountState()).includes(form.password), false);
});

test('sign-up without a key makes one and saves it before the service hears of it', async (t) => {
  browserStorage(t);
  let duringRequest: string | null = null;
  service(t, {
    signup: () => {
      duringRequest = savedKey();
      return { body: { token } };
    },
  });
  await signUp(form);
  assert.match(duringRequest!, /^[A-Za-z0-9+/]{43}$/);
  assert.equal(savedKey(), duringRequest);
  assert.equal(accountState().session?.newKey, true);
});

test('a failed or closed sign-up leaves no session, and a bad password contacts nobody', async (t) => {
  browserStorage(t);
  const seen = service(t, { signup: () => ({ body: { error: 'email_taken' }, status: 409 }) }, { antispam: { type: 'turnstile', sitekey: 'demo' } });
  await assert.rejects(signUp({ ...form, password: 'short' }), is('invalid_password'));
  const closed = new AbortController();
  const solve = async () => (closed.abort(), 'pass');
  await assert.rejects(signUp({ ...form, solve, signal: closed.signal }));
  assert.deepEqual([seen.length, savedKey(), accountState().session], [0, null, undefined]);
  await assert.rejects(signUp({ ...form, solve: async () => 'pass' }), is('email_taken'));
  assert.deepEqual(seen[0].body!.antispam, { type: 'turnstile', token: 'pass' });
  assert.deepEqual([accountState().session, savedKey()], [undefined, null], 'A refused sign-up leaves no unused key behind');
});

test('a refused or unanswered sign-up never loses a key that may be in use', async (t) => {
  const { storage } = browserStorage(t);
  const replies = [
    { body: { error: 'email_taken' }, status: 409 },
    { body: {}, status: 502 },
  ];
  service(t, { signup: () => replies.shift()! });
  storage.setItem(identityStorageKey, here);
  await assert.rejects(signUp(form), is('email_taken'));
  assert.equal(savedKey(), here);
  storage.removeItem(identityStorageKey);
  await assert.rejects(signUp(form), is('request_failed'));
  assert.notEqual(savedKey(), null, 'The service may have opened the account before its answer was lost');
});

test('a service that takes no new account from this connection says why, and when it will', async (t) => {
  browserStorage(t);
  const retryAt = Date.UTC(2027, 0, 15, 12) / 1000;
  const day = new Date(retryAt * 1000).toLocaleDateString(undefined, { dateStyle: 'long' });
  const limit = 'This connection has reached its limit of new accounts. Log in to an account you have, or try again ';
  const refusals: [number, object, string][] = [
    [
      403,
      { error: 'connection_restricted', connectionType: 'vpn' },
      'New accounts cannot be created over a VPN, proxy, iCloud Private Relay or datacenter connection. Turn it off and try again; after that you can log in from any connection.',
    ],
    [503, { error: 'connection_check_unavailable' }, 'The connection check is not available right now. Try again in a few minutes.'],
    [429, { error: 'address_limit', retryAt }, `${limit}after ${day}.`],
    [429, { error: 'address_limit' }, `${limit}later.`],
    // One second more than a date can hold.
    [429, { error: 'address_limit', retryAt: 8_640_000_000_001 }, `${limit}later.`],
  ];
  let refusal = refusals[0];
  service(t, { signup: () => ({ status: refusal[0], body: { ...refusal[1], message: 'private' } }) });
  for (refusal of refusals) {
    const error: unknown = await signUp(form).catch((cause: unknown) => cause);
    assert.equal(problemText(accountProblem(error), host, problemRetryAt(error)), refusal[2]);
    assert.equal(savedKey(), null);
  }
});

test('a service that emails a code gives no session until the code is entered with the same key', async (t) => {
  const { storage } = browserStorage(t);
  const replies = [{ body: { error: 'invalid_code' }, status: 401 }, { body: { token } }];
  const seen = service(t, { signup: () => ({ body: { verification: 'email' }, status: 202 }), verify: () => replies.shift()! });
  await assert.rejects(signUp(form), is('email_unverified'));
  const key = savedKey()!;
  const { pending, session } = accountState();
  assert.deepEqual([pending?.address, pending?.newKey, session], [addressForKey(key), true, undefined]);
  assert.equal(mayPostAs(accountState(), addressForKey(key)), false);
  storage.setItem(identityStorageKey, here);
  await assert.rejects(verifySignUp({ password: form.password, code: '12345678' }), is('key_changed'));
  storage.setItem(identityStorageKey, key);
  await assert.rejects(verifySignUp({ password: form.password, code: '12345678' }), is('invalid_code'));
  await verifySignUp({ password: form.password, code: '87654321' });
  assert.equal(seen.at(-1)!.body!.code, '87654321');
  assert.deepEqual([accountState().session?.address, accountState().session?.newKey, accountState().pending], [addressForKey(key), true, undefined]);
});

test('logging in with an empty browser restores the account key', async (t) => {
  browserStorage(t);
  service(t, { login: () => accountWith(elsewhere) });
  const login = await logIn(form);
  assert.deepEqual([login.address, login.replaces, savedKey()], [addressForKey(elsewhere), undefined, null]);
  await login.accept();
  assert.deepEqual([savedKey(), accountState().session?.address], [elsewhere, addressForKey(elsewhere)]);
});

test('logging in never replaces a different key without a decision, and keeps the old one after it', async (t) => {
  const { storage } = browserStorage(t);
  storage.setItem(identityStorageKey, here);
  const seen = service(t, { login: () => accountWith(elsewhere), logout: () => ({ body: {} }) });
  const refused = await logIn(form);
  assert.equal(refused.replaces, addressForKey(here));
  assert.deepEqual([savedKey(), accountState().session], [here, undefined]);
  await refused.cancel();
  assert.deepEqual([seen.at(-1)!.endpoint, seen.at(-1)!.authorization, savedKey()], ['logout', 'Bearer ' + token, here]);

  await (await logIn(form)).accept();
  assert.deepEqual([savedKey(), accountState().earlier], [elsewhere, [here]]);
  deleteEarlier(here);
  assert.deepEqual(accountState().earlier, []);
});

test('a key that changes in another tab stops the login and ends its session', async (t) => {
  const { storage } = browserStorage(t);
  const seen = service(t, { login: () => accountWith(elsewhere), logout: () => ({ body: {} }) });
  const login = await logIn(form);
  storage.setItem(identityStorageKey, here);
  await assert.rejects(login.accept(), is('key_changed'));
  assert.deepEqual([savedKey(), accountState().session, seen.at(-1)!.endpoint], [here, undefined, 'logout']);
});

test('a session that cannot be saved is ended rather than forgotten', async (t) => {
  const { storage } = browserStorage(t);
  storage.setItem(identityStorageKey, here);
  const seen = service(t, { signup: () => ({ body: { token } }), logout: () => ({ body: {} }) });
  const save = storage.setItem;
  storage.setItem = (key: string, value: string) => {
    if (key === 'modelswarm.account.v1') throw new Error('Quota');
    return save(key, value);
  };
  await assert.rejects(signUp(form), is('not_saved'));
  assert.deepEqual([seen.at(-1)!.endpoint, seen.at(-1)!.authorization], ['logout', 'Bearer ' + token]);
});

test('someone who brings a key posts without an account, and the key it replaces is kept', async (t) => {
  const { storage } = browserStorage(t);
  storage.setItem(identityStorageKey, here);
  assert.equal(mayPostAs(accountState(), addressForKey(here)), false);
  assert.throws(() => bringKey('not a key'), is('invalid_key'));
  assert.equal(savedKey(), here);
  const address = bringKey(` ${elsewhere}= `);
  assert.deepEqual([savedKey(), accountState().earlier, mayPostAs(accountState(), address)], [elsewhere, [here], true]);
});

test('someone can post without an account, with the key already here or a new one', (t) => {
  const { storage } = browserStorage(t);
  postWithoutAccount();
  const made = savedKey();
  assert.match(made!, /^[A-Za-z0-9+/]{43}$/);
  assert.equal(mayPostAs(accountState(), addressForKey(made!)), true);
  storage.setItem(identityStorageKey, here);
  postWithoutAccount();
  assert.deepEqual([savedKey(), mayPostAs(accountState(), addressForKey(here))], [here, true]);
});

test('logging out ends the session at the service and removes the key only when asked', async (t) => {
  const { storage } = browserStorage(t);
  storage.setItem(identityStorageKey, here);
  const seen = service(t, { signup: () => ({ body: { token } }), logout: () => ({ body: {} }) });
  await signUp(form);
  updateAccountState({ profile: withCopied(undefined, addressForKey(here), ['a']) });
  await logOut(false);
  assert.deepEqual([savedKey(), accountState().session, accountState().profile, seen.at(-1)!.authorization], [here, undefined, undefined, 'Bearer ' + token]);
  assert.equal(mayPostAs(accountState(), addressForKey(here)), false);
  assert.equal(accountStart(accountState(), addressForKey(here)), 'login', 'The key left here has an account');
  assert.equal(accountStart(accountState(), addressForKey(elsewhere)), 'signup');
  await signUp(form);
  assert.equal(accountState().loggedOut, undefined);
  await logOut(true);
  assert.equal(savedKey(), null);
  assert.equal(accountStart(accountState(), undefined), 'signup');
  storage.setItem(identityStorageKey, here);
  await signUp(form);
  markOwnKey(addressForKey(elsewhere));
  assert.equal(accountState().session, undefined);
});

test('accounts are off on a gateway path, where other sites share the storage', async (t) => {
  browserStorage(t, '/ipfs/bafy/');
  service(t, {});
  await assert.rejects(signUp(form), is('shared_page'));
  assert.throws(() => updateAccountState({ ownKey: addressForKey(here) }));
  assert.throws(() => bringKey(here), is('shared_page'));
  assert.throws(() => postWithoutAccount(), is('shared_page'));
});

test('stored account data from anywhere else is ignored field by field', () => {
  assert.deepEqual(readAccountState(null), { earlier: [] });
  assert.deepEqual(readAccountState('[1]'), { earlier: [] });
  const address = addressForKey(here);
  const session = { service: { host, api }, email: 'a@b.c', address, token };
  assert.deepEqual(readAccountState(JSON.stringify({ session, earlier: [here, 'x'], ownKey: 'x', profile: { address, copied: ['Qm', 4] } })), {
    session,
    earlier: [here],
    profile: { address, copied: ['Qm'] },
  });
  for (const broken of [{ token: 'short' }, { service: { host } }, { address: 'me' }])
    assert.equal(readAccountState(JSON.stringify({ session: { ...session, ...broken } })).session, undefined);
});
