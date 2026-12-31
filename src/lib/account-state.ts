import type { AccountService } from '@bitsocial/account-client';
import { isKey } from './social-state.ts';

/** Whether these seconds make a date. A service can send any number, and one that is too high is "Invalid Date". */
export const isTimestamp = (seconds: unknown): seconds is number => typeof seconds === 'number' && seconds > 0 && !Number.isNaN(new Date(seconds * 1000).getTime());

// What this browser knows about accounts. The signing key itself stays where it always was, in identity.ts, and
// the password is never stored. A session counts only while the saved key is the one it was opened for.
export type Session = {
  service: AccountService;
  email: string;
  token: string;
  /** The public key the account is bound to. */
  address: string;
  /** The key was made for this sign-up, so nothing can have been published under it before. */
  newKey?: true;
};
export type Pending = Pick<Session, 'service' | 'email' | 'address' | 'newKey'>;
export type AccountState = {
  session?: Session;
  /** A sign-up that waits for the code the service emailed. */
  pending?: Pending;
  /** The public half of a key its owner brought. It can post without an account. */
  ownKey?: string;
  /** The key someone logged out of and left here. It has an account, so they are asked to log in rather than sign up. */
  loggedOut?: string;
  /** The account service the reader chose instead of the one this build names. */
  host?: string;
  /** The key whose profile the service runs, and the posts already copied there. */
  profile?: { address: string; copied: string[] };
  /** The key its owner has saved a copy of. */
  backedUp?: string;
  /** Private keys that a login replaced here. They are kept until their owner deletes them. */
  earlier: string[];
};

/** How many posts of a profile this browser keeps track of. */
export const maxCopied = 2048;
const isObject = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);
const text = (value: unknown, limit = 512): value is string => typeof value === 'string' && value.length > 0 && value.length <= limit;

function readService(value: unknown): AccountService | undefined {
  if (!isObject(value) || !text(value.host) || !text(value.api)) return;
  const { host, api, node, settings, antispam } = value;
  return {
    host,
    api,
    ...(text(node) ? { node } : {}),
    ...(text(settings) ? { settings } : {}),
    ...(isObject(antispam) && text(antispam.type) && typeof antispam.sitekey === 'string' ? { antispam: { type: antispam.type, sitekey: antispam.sitekey } } : {}),
  };
}

function readPending(value: unknown): Pending | undefined {
  if (!isObject(value) || !text(value.email) || !isKey(value.address)) return;
  const service = readService(value.service);
  return service && { service, email: value.email, address: value.address, ...(value.newKey === true ? { newKey: true } : {}) };
}

// Storage can hold anything, including another version's fields. Keep only what this one understands.
export function readAccountState(stored: string | null): AccountState {
  let value: unknown;
  try {
    value = JSON.parse(stored ?? '');
  } catch {
    return { earlier: [] };
  }
  if (!isObject(value)) return { earlier: [] };
  const { session: open, ownKey, loggedOut, host, profile, backedUp } = value;
  const session = readPending(open);
  const token = isObject(open) ? open.token : undefined;
  const pending = readPending(value.pending);
  return {
    ...(session && typeof token === 'string' && /^[\w-]{16,256}$/.test(token) ? { session: { ...session, token } } : {}),
    ...(pending ? { pending } : {}),
    ...(isKey(ownKey) ? { ownKey } : {}),
    ...(isKey(loggedOut) ? { loggedOut } : {}),
    ...(text(host, 255) ? { host } : {}),
    ...(isObject(profile) && isKey(profile.address) && Array.isArray(profile.copied)
      ? { profile: { address: profile.address, copied: profile.copied.filter((cid): cid is string => text(cid, 128)).slice(-maxCopied) } }
      : {}),
    ...(isKey(backedUp) ? { backedUp } : {}),
    earlier: Array.isArray(value.earlier) ? value.earlier.filter((key): key is string => typeof key === 'string' && /^[A-Za-z0-9+/]{43}$/.test(key)) : [],
  };
}

/** Whether a key can post: its owner signed up with it, or brought it themself. */
export const mayPostAs = ({ session, ownKey }: AccountState, address: string | undefined) =>
  address !== undefined && (session?.address === address || ownKey === address);

/** What to open for someone who cannot post yet: log-in if the key here has an account, sign-up otherwise. */
export const accountStart = ({ session, loggedOut }: AccountState, address: string | undefined) =>
  session || (address !== undefined && loggedOut === address) ? 'login' : 'signup';

/** The profile record after posts were copied to it. */
export const withCopied = (profile: AccountState['profile'], address: string, cids: readonly string[]) => ({
  address,
  copied: [...new Set([...(profile?.address === address ? profile.copied : []), ...cids])].slice(-maxCopied),
});
