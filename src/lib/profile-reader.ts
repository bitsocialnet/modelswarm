import { useEffect, useSyncExternalStore } from 'react';
import type { ProfilePost } from './discussion-client-protocol';
import { canReadHubs, useHubs } from './hub-reader';
import { socialState, useSocialState, watchSocialState } from './social-store';

export type LoadedProfile = { phase: 'loading' | 'found' | 'missing'; posts: ProfilePost[] };
let profiles: Record<string, LoadedProfile> = {};
const listeners = new Set<() => void>();
function change(key: string, profile: LoadedProfile) {
  profiles = { ...profiles, [key]: profile };
  for (const listener of listeners) listener();
}
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

let reading: AbortController | undefined;
async function load(key: string) {
  if (!import.meta.env.VITE_ACCOUNT_SERVICE || profiles[key]?.phase === 'loading' || profiles[key]?.phase === 'found') return;
  change(key, { phase: 'loading', posts: [] });
  const { signal } = (reading = new AbortController());
  let posts: ProfilePost[] | null = null;
  try {
    const { readProfile } = await import('./profile-client');
    const within = (limit: number) => AbortSignal.any([signal, AbortSignal.timeout(limit)]);
    // Peers first, then a gateway for networks where browsers cannot reach peers, as for hubs.
    posts = await readProfile(key, 'peers', within(40_000)).catch(() => (signal.aborted ? null : readProfile(key, 'gateway', within(15_000))));
  } catch {
    // Most keys have no profile, and nothing says so. The posts from hubs stay.
  }
  change(key, posts ? { phase: 'found', posts } : { phase: 'missing', posts: [] });
}
// Turning live posts off ends a check that is running.
watchSocialState(() => {
  if (!socialState().live) reading?.abort();
});

/** The posts in a person's own profile. It is read when their page opens, or when the reader checks for new posts. */
export function useProfile(key: string): LoadedProfile | undefined {
  const { live } = useSocialState();
  const { checkedAt } = useHubs();
  const profile = useSyncExternalStore(subscribe, () => profiles[key]);
  useEffect(() => {
    if (canReadHubs && (live || checkedAt)) void load(key);
  }, [key, live, checkedAt]);
  return profile;
}
