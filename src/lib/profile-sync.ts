import { useSyncExternalStore } from 'react';
import { withCopied } from './account-state';
import { accountState, updateAccountState } from './account-store';
import { addressForKey } from './discussion-client-protocol';
import { hubsNow } from './hub-reader';
import { savedKey } from './identity';
import { copyPosts, hostProfile } from './profile-client';
import { ownPosts, type SharedPost } from './profile-feed';

// Setting up a profile and copying posts to it happen behind whatever the person is doing. A post never waits for them.
export type ProfileSync = { phase: 'idle' | 'finding' | 'creating' | 'copying'; missing?: true; problem?: string };
let sync: ProfileSync = { phase: 'idle' };
const listeners = new Set<() => void>();
function change(next: ProfileSync) {
  sync = next;
  for (const listener of listeners) listener();
}
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
export const useProfileSync = () => useSyncExternalStore(subscribe, () => sync);

const message = (cause: unknown, otherwise: string) => (cause instanceof Error && cause.message ? cause.message : otherwise);

// The session and the key it belongs to, while both are still here.
function signedIn() {
  const { session } = accountState();
  const key = savedKey();
  return session && key && addressForKey(key) === session.address ? { session, key } : undefined;
}

/** Finds this account's profile, or creates it when asked, then copies the posts it lacks. */
export async function setUpProfile(create: boolean): Promise<void> {
  const account = signedIn();
  if (!account || sync.phase === 'finding' || sync.phase === 'creating') return;
  const { session, key } = account;
  const { node, host } = session.service;
  if (!node) return change({ phase: 'idle', missing: true, problem: `${host} does not run profiles.` });
  change({ phase: create ? 'creating' : 'finding' });
  try {
    const found = await hostProfile({
      node,
      token: session.token,
      key,
      signal: AbortSignal.timeout(240_000),
      ...(create && { create: session.newKey ? 'new-key' : 'known-key' }),
    });
    const now = accountState();
    // Someone logged out, or in as someone else, while the service answered.
    if (now.session?.token !== session.token) return change({ phase: 'idle' });
    if (found === 'none') {
      updateAccountState({ profile: undefined });
      return change({ phase: 'idle', missing: true });
    }
    updateAccountState({ session: { ...now.session, newKey: undefined }, profile: withCopied(now.profile, session.address, []) });
  } catch (cause) {
    return change({ phase: 'idle', problem: message(cause, 'Your profile could not be set up.') });
  }
  change({ phase: 'idle' });
  await copyOwnPosts();
}

const waiting = new Map<string, SharedPost>();

/** The posts this person signed in the hubs they follow, or just published, that their profile lacks. */
export function uncopiedPosts(): SharedPost[] {
  const { session, profile } = accountState();
  if (!session || profile?.address !== session.address) return [];
  const settled = new Set(profile.copied);
  const posts = new Map([...ownPosts(hubsNow(), session.address), ...waiting.values()].map((post) => [post.cid, post]));
  return [...posts.values()].filter(({ cid }) => !settled.has(cid));
}

// A new profile takes a while to be found, so a copy that fails is tried again before its owner is told.
const pauses = [0, 20_000, 60_000];
async function copyAll() {
  if (!uncopiedPosts().length) return;
  let problem: string | undefined;
  for (const pause of pauses) {
    if (pause) await new Promise((resolve) => setTimeout(resolve, pause));
    const account = signedIn();
    const posts = uncopiedPosts();
    if (!account) break;
    const { address } = account.session;
    change({ phase: 'copying' });
    problem = undefined;
    try {
      await copyPosts({
        key: account.key,
        posts,
        signal: AbortSignal.timeout(300_000),
        // A post that must not be copied is settled too, so it is never tried again.
        onSettled: (cid) => {
          waiting.delete(cid);
          const { session, profile } = accountState();
          if (session?.address === address) updateAccountState({ profile: withCopied(profile, address, [cid]) });
        },
      });
    } catch (cause) {
      problem = message(cause, 'Your posts were not copied to your profile.');
    }
    if (!uncopiedPosts().length) break;
  }
  const left = uncopiedPosts().length;
  change({ phase: 'idle', ...(left && { problem: problem ?? 'Some hubs did not answer, so not every post is copied yet.' }) });
}

let queue: Promise<unknown> = Promise.resolve();
/** Copies what is missing, one run at a time, also when several tabs are open. */
export function copyOwnPosts(posts: readonly SharedPost[] = []): Promise<unknown> {
  for (const post of posts) waiting.set(post.cid, post);
  return (queue = queue.then(() => (navigator.locks ? navigator.locks.request('modelswarm.profile', copyAll) : copyAll())).catch(() => {}));
}
