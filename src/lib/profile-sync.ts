import { useSyncExternalStore } from 'react';
import { withCopied } from './account-state';
import { accountState, updateAccountState } from './account-store';
import { addressForKey } from './discussion-client-protocol';
import { hubsNow } from './hub-reader';
import { savedKey } from './identity';
import { copyPosts, hostProfile } from './profile-client';
import { ownPosts, type SharedPost } from './profile-feed';
import { hasOwnProfile } from './profile-reader';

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

// You looks for a profile as soon as someone is logged in, so sign-up can ask to create one during that search.
let wanted = false;

/** Finds this account's profile, or creates it when asked, then copies the posts it lacks. */
export async function setUpProfile(create: boolean): Promise<void> {
  const account = signedIn();
  if (!account) return;
  if (create) wanted = true;
  if (sync.phase === 'finding' || sync.phase === 'creating') return;
  const { session, key } = account;
  const { node, host } = session.service;
  try {
    let found: Awaited<ReturnType<typeof hostProfile>>;
    do {
      const creating = wanted;
      wanted = false;
      change({ phase: creating && node ? 'creating' : 'finding' });
      found = !node
        ? 'none'
        : await hostProfile({
            node,
            token: session.token,
            key,
            signal: AbortSignal.timeout(240_000),
            ...(creating && { create: session.newKey ? 'new-key' : 'known-key' }),
          });
      // The service knows only the profiles it runs. A key that is older than the account can have one on another node.
      if (found === 'none' && !session.newKey && (await hasOwnProfile(session.address))) found = 'elsewhere';
    } while (node && found === 'none' && wanted && accountState().session?.token === session.token);
    const now = accountState();
    // Someone logged out, or in as someone else, while the service answered.
    if (now.session?.token !== session.token) return change({ phase: 'idle' });
    if (found === 'none') {
      updateAccountState({ profile: undefined });
      return change({ phase: 'idle', missing: true, ...(!node && { problem: `${host} does not run profiles.` }) });
    }
    updateAccountState({ session: { ...now.session, newKey: undefined }, profile: withCopied(now.profile, session.address, []) });
  } catch (cause) {
    return change({ phase: 'idle', problem: message(cause, 'Your profile could not be set up.') });
  } finally {
    wanted = false;
  }
  // Straight on to copying, so You does not say for a moment that posts are missing.
  change({ phase: uncopiedPosts().length ? 'copying' : 'idle' });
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
  if (!uncopiedPosts().length) return sync.phase === 'copying' ? change({ phase: 'idle' }) : undefined;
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
  change({ phase: 'idle', ...(left && { problem: problem ?? 'Some communities did not answer, so not every post is copied yet.' }) });
}

let queue: Promise<unknown> = Promise.resolve();
/** Copies what is missing, one run at a time, also when several tabs are open. */
export function copyOwnPosts(posts: readonly SharedPost[] = []): Promise<unknown> {
  for (const post of posts) waiting.set(post.cid, post);
  return (queue = queue.then(() => (navigator.locks ? navigator.locks.request('modelswarm.profile', copyAll) : copyAll())).catch(() => {}));
}
