import { useEffect, useSyncExternalStore } from 'react';
import type { ProfilePost } from './discussion-client-protocol';
import { canReadHubs, useHubs } from './hub-reader';
import { socialState, useSocialState, watchSocialState } from './social-store';

export type LoadedProfile = { phase: 'loading' | 'found' | 'missing'; posts: ProfilePost[] };
let profiles: Record<string, LoadedProfile | undefined> = {};
const listeners = new Set<() => void>();
function change(key: string, profile: LoadedProfile | undefined) {
  profiles = { ...profiles, [key]: profile };
  for (const listener of listeners) listener();
}
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

let reading = new AbortController();
async function load(key: string, again: boolean) {
  const before = profiles[key];
  if (!import.meta.env.VITE_ACCOUNT_SERVICE || before?.phase === 'loading' || (before?.phase === 'found' && !again)) return;
  change(key, { phase: 'loading', posts: before?.posts ?? [] });
  const { signal } = reading;
  let posts: ProfilePost[] | null = null;
  try {
    const { readProfile } = await import('./profile-client');
    const within = (limit: number) => AbortSignal.any([signal, AbortSignal.timeout(limit)]);
    // Peers first, then a gateway for networks where browsers cannot reach peers, as for hubs.
    posts = await readProfile(key, 'peers', within(40_000)).catch(() => (signal.aborted ? null : readProfile(key, 'gateway', within(15_000))));
  } catch {
    // Most keys have no profile, and nothing says so. The posts from hubs stay.
  }
  // A check that was stopped found nothing out, and one that failed does not undo an earlier one.
  change(key, posts ? { phase: 'found', posts } : signal.aborted || before?.phase === 'found' ? before : { phase: 'missing', posts: [] });
}

/** Whether a key has a profile on any node. With live posts off nothing is asked, so the answer is no. */
export async function hasOwnProfile(key: string): Promise<boolean> {
  if (!socialState().live) return false;
  const { signal } = reading;
  try {
    const { hasProfile } = await import('./profile-client');
    return await hasProfile(key, AbortSignal.any([signal, AbortSignal.timeout(40_000)]));
  } catch {
    return false;
  }
}
// Turning live posts off ends every check that is running. A later one, by hand, starts afresh.
let on = socialState().live;
watchSocialState(() => {
  const was = on;
  on = socialState().live;
  if (on || !was) return;
  reading.abort();
  reading = new AbortController();
});

/** The posts in a person's own profile. It is read when their page opens, if live posts are on, and again with every check. */
export function useProfile(key: string): LoadedProfile | undefined {
  const { live } = useSocialState();
  const { phase } = useHubs();
  const profile = useSyncExternalStore(subscribe, () => profiles[key]);
  useEffect(() => {
    if (canReadHubs && (live || phase === 'checking')) void load(key, phase === 'checking');
  }, [key, live, phase]);
  return profile;
}
