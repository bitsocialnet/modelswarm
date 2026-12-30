import { useEffect, useSyncExternalStore } from 'react';
import { savedHubs } from '../data/hubs';
import type { DiscussionReply } from './discussion-client-protocol';
import { feedItems, repliesTo, unlisted, withReplies, withSaved, type HubSnapshot, type Posted, type Vote } from './hub-feed';
import { identityStorageKey, savedAddress } from './identity';
import { defaultHub, withUpvote } from './social-state';
import { socialState, updateSocialState, useSocialState, watchSocialState } from './social-store';

type Reading = {
  phase: 'saved' | 'checking' | 'live' | 'failed';
  /** Hubs read from the network since the page opened. */
  live: Record<string, HubSnapshot>;
  /** When each of those was read, and when the latest check began and ended. */
  readAt: Record<string, number>;
  startedAt: number;
  checkedAt?: number;
  /** Replies published from this page. A hub takes a while to list them, so they are added to what it returns. */
  posted: Posted[];
  /** Votes sent since the page opened, by post, with the totals to show. */
  votes: Record<string, Vote>;
  /** The public key saved in this browser, if there is one. */
  address?: string;
};

let reading: Reading = { phase: 'saved', live: {}, readAt: {}, startedAt: 0, posted: [], votes: {} };
const listeners = new Set<() => void>();
function change(next: Partial<Reading>) {
  reading = { ...reading, ...next };
  for (const listener of listeners) listener();
}
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
const useReading = () => useSyncExternalStore(subscribe, () => reading);

// Offline builds and the skeleton capture never contact a hub.
export const canReadHubs = import.meta.env.VITE_DISCUSSION_OFFLINE !== '1' && !(window as { __BONEYARD_BUILD?: boolean }).__BONEYARD_BUILD;

export async function refreshAddress() {
  change({ address: await savedAddress() });
}
window.addEventListener('storage', ({ key }) => {
  if (key === null || key === identityStorageKey) void refreshAddress();
});

export function addReply(thread: string, reply: DiscussionReply) {
  change({ posted: [...reading.posted, { thread, reply }] });
  void refreshAddress();
}

/** Whether this reader's key has upvoted a post, now or on an earlier visit, and the vote sent since the page opened. */
export function useVote(cid: string): { on: boolean; vote?: Vote } {
  const { votes, address } = useReading();
  const { upvoted } = useSocialState();
  const vote = votes[cid];
  return { vote, on: vote ? vote.on : address !== undefined && upvoted?.address === address && upvoted.posts.includes(cid) };
}
export function addVote(cid: string, vote: Vote, address: string) {
  change({ votes: { ...reading.votes, [cid]: vote } });
  updateSocialState({ upvoted: withUpvote(socialState().upvoted, address, cid, vote.on) });
  void refreshAddress();
}

// The latest check, and the latest one that began while live posts were on. Turning them off, here or in another tab, ends that one.
let latest: AbortController | undefined;
let whileLive: AbortController | undefined;
let opened = false;
watchSocialState(() => {
  if (socialState().live) return;
  whileLive?.abort();
  opened = false;
});

export async function checkHubs(): Promise<void> {
  if (!canReadHubs || reading.phase === 'checking') return;
  const { hubs, live } = socialState();
  if (!hubs.length) return;
  latest = new AbortController();
  if (live) whileLive = latest;
  const { signal } = latest;
  const within = (limit: number) => AbortSignal.any([signal, AbortSignal.timeout(limit)]);
  const missing = new Set(hubs);
  const found = (hub: HubSnapshot) => {
    missing.delete(hub.address);
    change({
      live: { ...reading.live, [hub.address]: hub },
      readAt: { ...reading.readAt, [hub.address]: Date.now() },
      posted: unlisted(reading.posted, hub),
    });
  };
  change({ phase: 'checking', startedAt: Date.now() });
  try {
    const { readHubs } = await import('./hub-client');
    // Peers first. A gateway reads the rest on networks where browsers cannot reach peers directly.
    // Hubs a reader added are found through more routers, which can take half a minute.
    await readHubs([...missing], 'peers', within(hubs.some((address) => address !== defaultHub) ? 40_000 : 20_000), found).catch(() => {});
    if (missing.size && !signal.aborted) await readHubs([...missing], 'gateway', within(15_000), found).catch(() => {});
  } catch {
    // The reader's code could not load. The saved posts stay.
  }
  change(missing.size < hubs.length ? { phase: 'live', checkedAt: Date.now() } : { phase: signal.aborted ? 'saved' : 'failed' });
  // Live posts were turned off and on again, or a hub was followed while this check ran.
  const now = socialState();
  if (now.live && (signal.aborted || now.hubs.some((address) => !hubs.includes(address)))) return checkHubs();
}

/** Reads again through the services the reader just chose. A check still using the old ones ends first, then starts over. */
export function recheckHubs() {
  if (!socialState().live) return;
  if (reading.phase === 'checking') latest?.abort();
  else void checkHubs();
}

// Once per visit, after the page has painted. The reader's code is large and the saved posts are already up.
function checkOnOpen() {
  if (opened || !socialState().live) return;
  opened = true;
  const later = window.requestIdleCallback ?? ((run: () => void) => window.setTimeout(run, 1000));
  later(() => {
    if (socialState().live) void checkHubs();
  });
}

/** Checks hubs once per visit. Only what shows the notice about live posts calls this, so nothing connects unannounced. */
export function useLiveCheck() {
  const { live } = useSocialState();
  useEffect(() => {
    if (live) checkOnOpen();
  }, [live]);
}

function shownHub(from: string) {
  const saved = savedHubs.find((hub) => hub.address === from);
  const hub = Object.hasOwn(reading.live, from) ? withSaved(reading.live[from], saved) : saved;
  return hub && withReplies(hub, reading.posted);
}
/** The followed hubs as the pages show them now, for code outside a component. */
export const hubsNow = () => socialState().hubs.flatMap((hub) => shownHub(hub) ?? []);

/** The hubs a reader follows, live where they have been read and saved otherwise. */
export function useHubs() {
  const { hubs: followed } = useSocialState();
  const { readAt, startedAt, phase, checkedAt, address } = useReading();
  useEffect(() => void refreshAddress(), []);
  const times = followed.flatMap((hub) => readAt[hub] ?? []);
  return {
    phase,
    checkedAt,
    address,
    followed,
    /** How many followed hubs the latest check read, and when one was last read at all. */
    reached: times.filter((time) => time >= startedAt).length,
    readAt: times.length ? Math.max(...times) : undefined,
    read: shownHub,
    /** Whether the latest check read this hub. Otherwise the pages show an older copy of it. */
    fresh: (hub: string) => (readAt[hub] ?? -1) >= startedAt,
    hubs: followed.flatMap((hub) => shownHub(hub) ?? []),
  };
}

/** Replies to this reader that arrived since they last opened their own page. */
export function useUnread() {
  const { seen, hubs } = useSocialState();
  const { address, live } = useReading();
  if (!address) return 0;
  const items = feedItems(hubs.flatMap((hub) => live[hub] ?? []));
  return repliesTo(items, address).filter(({ timestamp }) => timestamp > seen).length;
}
