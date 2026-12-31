import {
  accountClient,
  discoverAccountService,
  getForgeAccountErrorCode,
  importAccountSigner,
  logOutOnForge,
  normalizeBareKey,
  normalizeEmail,
  normalizePassword,
  type ForgeAccountErrorCode,
} from '@bitsocial/account-client';
import { isTimestamp, type Pending, type Session } from './account-state.ts';
import { accountState, updateAccountState } from './account-store.ts';
import { addressForKey } from './discussion-client-protocol.ts';
import { isSharedGatewayPath } from './discussion-origin.ts';
import { identityStorageKey, savedKey } from './identity.ts';

const base64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));

export async function signWithKey(key: string, message: string) {
  const signer = await importAccountSigner(key);
  const signature = await crypto.subtle.sign('Ed25519', signer.key, new TextEncoder().encode(message));
  return { publicKey: signer.publicKey, signature: base64(new Uint8Array(signature)) };
}

const { signUpOnForge, verifyForgeAccount, logInOnForge } = accountClient('modelswarm', signWithKey);

export type AccountProblem = ForgeAccountErrorCode | 'key_changed' | 'not_saved' | 'insecure_page' | 'shared_page';
class LocalError extends Error {
  readonly code: AccountProblem;
  constructor(code: AccountProblem) {
    super(code);
    this.code = code;
  }
}
const problem = (code: AccountProblem) => new LocalError(code);
export const accountProblem = (error: unknown): AccountProblem => (error instanceof LocalError ? error.code : getForgeAccountErrorCode(error));

/** With `address_limit`: when the service takes new accounts from this connection again, in Unix seconds, if it said so. */
export const problemRetryAt = (error: unknown) => (error instanceof Error && 'retryAt' in error && isTimestamp(error.retryAt) ? error.retryAt : undefined);

// The form this app stores keys in: base64 without padding.
const bare = (key: string) => normalizeBareKey(key).replace(/=+$/, '');
const newKey = () => bare(base64(crypto.getRandomValues(new Uint8Array(32))));

function saveKey(key: string) {
  try {
    localStorage.setItem(identityStorageKey, key);
  } catch {
    throw problem('not_saved');
  }
}

// Sites on a path gateway share one storage, and browsers offer encryption only on a secure page.
function checkPage() {
  if (isSharedGatewayPath(window.location.pathname)) throw problem('shared_page');
  if (!globalThis.crypto?.subtle) throw problem('insecure_page');
}

const revoke = ({ service, token }: Pick<Session, 'service' | 'token'>) => logOutOnForge(service, token).catch(() => {});

async function open(pending: Pending, token: string, key: string) {
  const session: Session = { ...pending, token };
  try {
    if (savedKey() !== key) throw problem('key_changed');
    const { profile } = accountState();
    updateAccountState({ session, pending: undefined, ownKey: undefined, loggedOut: undefined, profile: profile?.address === session.address ? profile : undefined });
  } catch (error) {
    await revoke(session);
    throw error instanceof LocalError ? error : problem('not_saved');
  }
}

export type SignUp = {
  email: string;
  password: string;
  host: string;
  /** Answers the service's sign-up check and returns its token. */
  solve: (sitekey: string) => Promise<string>;
  signal?: AbortSignal;
};

/** Creates an account for the key in this browser, or for a new one if there is none. */
export async function signUp({ email: input, password, host, solve, signal }: SignUp): Promise<void> {
  checkPage();
  const email = normalizeEmail(input);
  normalizePassword(password);
  const before = savedKey();
  const service = await discoverAccountService(host, signal);
  const { antispam } = service;
  if (antispam && antispam.type !== 'turnstile') throw problem('unsupported_antispam');
  const turnstileToken = antispam && (await solve(antispam.sitekey));
  signal?.throwIfAborted();
  if (savedKey() !== before) throw problem('key_changed');
  const key = before ?? newKey();
  // Saved before the request, so an answer that never arrives cannot leave an account bound to a lost key.
  if (!before) saveKey(key);
  const address = addressForKey(key);
  const waiting = accountState().pending;
  const pending: Pending = { service, email, address, ...(!before || (waiting?.address === address && waiting.newKey) ? { newKey: true } : {}) };
  let authKey: string;
  try {
    ({ authKey } = await signUpOnForge({ service, email, password, accountPrivateKey: key, turnstileToken }));
  } catch (error) {
    const reason = accountProblem(error);
    if (reason === 'email_unverified') updateAccountState({ pending });
    // Refused, so nothing is bound to a key made for this attempt. Left here, it would stand in the way of a log-in.
    else if (reason !== 'request_failed' && !before && savedKey() === key) localStorage.removeItem(identityStorageKey);
    throw error;
  }
  await open(pending, authKey, key);
}

/** Finishes a sign-up with the code the service emailed. */
export async function verifySignUp({ password, code }: { password: string; code: string }): Promise<void> {
  checkPage();
  const { pending } = accountState();
  const key = savedKey();
  if (!pending || !key || addressForKey(key) !== pending.address) throw problem('key_changed');
  const { service, email } = pending;
  const { authKey } = await verifyForgeAccount({ service, email, password, code, accountPrivateKey: key });
  await open(pending, authKey, key);
}

export type Login = {
  /** The key the account holds. */
  address: string;
  /** The different key in this browser that accepting would replace. */
  replaces?: string;
  accept: () => Promise<void>;
  cancel: () => Promise<void>;
};

/** Unlocks an account's key. Nothing changes in this browser until the login is accepted. */
export async function logIn({ email: input, password, host, mfaCode }: { email: string; password: string; host: string; mfaCode?: string }): Promise<Login> {
  checkPage();
  const email = normalizeEmail(input);
  const service = await discoverAccountService(host);
  const { authKey: token, privateKey } = await logInOnForge({ service, email, password, ...(mfaCode ? { mfaCode } : {}) });
  const key = bare(privateKey);
  const address = addressForKey(key);
  const current = savedKey();
  const other = current !== null && current !== key;
  return {
    address,
    ...(other ? { replaces: addressForKey(current) } : {}),
    async accept() {
      try {
        if (savedKey() !== current) throw problem('key_changed');
        if (other) keepEarlier(current);
        if (current !== key) saveKey(key);
      } catch (error) {
        await revoke({ service, token });
        throw error;
      }
      await open({ service, email, address }, token, key);
    },
    cancel: () => revoke({ service, token }),
  };
}

function keepEarlier(key: string) {
  const { earlier } = accountState();
  try {
    if (!earlier.includes(key)) updateAccountState({ earlier: [...earlier, key] });
  } catch {
    throw problem('not_saved');
  }
}

export function deleteEarlier(key: string) {
  updateAccountState({ earlier: accountState().earlier.filter((other) => other !== key) });
}

/** Records that the owner of a key put it here, so it can post without an account. */
export function markOwnKey(address: string) {
  const { session } = accountState();
  if (session?.address === address) return;
  updateAccountState({ ownKey: address, session: undefined, pending: undefined, loggedOut: undefined });
  if (session) void revoke(session);
}

/** Saves a key its owner brought. A different key already here is kept under You. */
export function bringKey(input: string): string {
  checkPage();
  const key = bare(input);
  const address = addressForKey(key);
  const current = savedKey();
  if (current !== null && current !== key) keepEarlier(current);
  if (current !== key) saveKey(key);
  markOwnKey(address);
  return address;
}

/** Lets someone post without an account, with the key already in this browser or a new one. */
export function postWithoutAccount(): void {
  checkPage();
  const key = savedKey() ?? newKey();
  saveKey(key);
  markOwnKey(addressForKey(key));
}

/** Ends the session here and at the service. The key stays unless its owner asks to remove it. */
export async function logOut(removeKey: boolean): Promise<void> {
  const { session } = accountState();
  if (!session) return;
  const key = savedKey();
  updateAccountState({ session: undefined, profile: undefined, loggedOut: removeKey ? undefined : session.address });
  if (removeKey && key && addressForKey(key) === session.address) localStorage.removeItem(identityStorageKey);
  await revoke(session);
}
