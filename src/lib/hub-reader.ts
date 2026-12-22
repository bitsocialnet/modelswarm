import { useEffect, useSyncExternalStore } from 'react';
import { savedHubs } from '../data/hubs';
import type { DiscussionReply } from './discussion-client-protocol';
import { feedItems, repliesTo, withReplies, type HubSnapshot } from './hub-feed';
import { savedAddress } from './identity';
import { socialState, useSocialState } from './social-store';

type Reading = {
  phase: 'saved' | 'checking' | 'live' | 'failed';
  /** Hubs read from the network since the page opened. */
  live: Record<string, HubSnapshot>;
  checkedAt?: number;
  /** Replies published from this page. A hub takes a while to list them, so they are added to what it returns. */
  posted: { thread: string; reply: DiscussionReply }[];
  /** The public key saved in this browser, if there is one. */
  address?: string;
};

let reading: Reading = { phase: 'saved', live: {}, posted: [] };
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

export function addReply(thread: string, reply: DiscussionReply) {
  change({ posted: [...reading.posted, { thread, reply }] });
  void refreshAddress();
}

export async function checkHubs(): Promise<void> {
  if (!canReadHubs || reading.phase === 'checking') return;
  const { hubs } = socialState();
  if (!hubs.length) return;
  const missing = new Set(hubs);
  const found = (hub: HubSnapshot) => {
    missing.delete(hub.address);
    change({ live: { ...reading.live, [hub.address]: hub } });
  };
  change({ phase: 'checking' });
  try {
    const { readHubs } = await import('./hub-client');
    // Peers first. A gateway reads the rest on networks where browsers cannot reach peers directly.
    await readHubs([...missing], 'peers', AbortSignal.timeout(hubs.length > 1 ? 40_000 : 20_000), found).catch(() => {});
    if (missing.size) await readHubs([...missing], 'gateway', AbortSignal.timeout(15_000), found).catch(() => {});
  } catch {
    // The reader's code could not load. The saved posts stay.
  }
  change(missing.size < hubs.length ? { phase: 'live', checkedAt: Date.now() } : { phase: 'failed' });
  // A hub followed while this check ran was not part of it.
  if (socialState().hubs.some((address) => !hubs.includes(address))) return checkHubs();
}

let opened = false;
// Once per visit, after the page has painted. The reader's code is large and the saved posts are already up.
function checkOnOpen() {
  if (opened || !socialState().live) return;
  opened = true;
  const later = window.requestIdleCallback ?? ((run: () => void) => window.setTimeout(run, 1000));
  later(() => void checkHubs());
}

/** The hubs a reader follows, live where they have been read and saved otherwise. */
export function useHubs() {
  const { hubs: followed, live: enabled } = useSocialState();
  const { live, posted, ...state } = useReading();
  useEffect(() => {
    void refreshAddress();
    if (enabled) checkOnOpen();
  }, [enabled]);
  const read = (address: string) => {
    const hub = live[address] ?? savedHubs.find((saved) => saved.address === address);
    return hub && withReplies(hub, posted);
  };
  return {
    ...state,
    followed,
    reached: followed.filter((address) => Object.hasOwn(live, address)).length,
    read,
    hubs: followed.flatMap((address) => read(address) ?? []),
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
