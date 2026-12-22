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
async function load(key: string) {
  if (!import.meta.env.VITE_ACCOUNT_SERVICE || profiles[key]?.phase === 'loading' || profiles[key]?.phase === 'found') return;
  change(key, { phase: 'loading', posts: [] });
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
  // A check that was stopped found nothing out.
  change(key, posts ? { phase: 'found', posts } : signal.aborted ? undefined : { phase: 'missing', posts: [] });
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

/** The posts in a person's own profile. It is read when their page opens or, with live posts off, when the reader checks by hand. */
export function useProfile(key: string): LoadedProfile | undefined {
  const { live } = useSocialState();
  const { phase } = useHubs();
  const profile = useSyncExternalStore(subscribe, () => profiles[key]);
  useEffect(() => {
    if (canReadHubs && (live || phase === 'checking')) void load(key);
  }, [key, live, phase]);
  return profile;
}
