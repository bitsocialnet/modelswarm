import { useEffect, useState } from 'react';
import { openThread, openThreadPublic } from '../data/catalogue';
import type { DiscussionReply } from './discussion-client-protocol';
import { allReplies, threadHub, type HubSnapshot } from './hub-feed';
import { canReadHubs, useHubs } from './hub-reader';
import { useSocialState } from './social-store';

type Read = { key: string; phase: 'checking' | 'live' | 'failed'; replies: readonly DiscussionReply[]; truncated?: boolean };

async function readThread(files: readonly string[], signal: AbortSignal) {
  const { connectDiscussion, readPublicGateway } = await import('./discussion-client');
  // The limit is for finding the thread. A long one may take more time to read, and keeps the runs it got to.
  const within = (limit: number) => AbortSignal.any([signal, AbortSignal.timeout(limit)]);
  try {
    const finding = within(30_000);
    const client = await connectDiscussion(null, openThread!, undefined, finding);
    try {
      return await client.load({ signal, finding, files });
    } finally {
      await client.close();
    }
  } catch (error) {
    if (signal.aborted) throw error;
    return readPublicGateway(openThread!, signal, files, within(20_000));
  }
}

/**
 * Runs of these files in the open thread, read from the thread itself. The communities a reader follows usually
 * bring them already, so this asks only when they did not: the thread's own community is not followed, could not be
 * reached, or holds more than one read of a community covers. Use it only where the notice about live posts shows.
 */
export function useOpenThread(files: readonly string[]) {
  const { live } = useSocialState();
  const { followed, hubs, phase: check, fresh } = useHubs();
  const [asked, setAsked] = useState<{ key: string }>();
  const [read, setRead] = useState<Read>();
  // The same files in another order, after picking a different one of them, need no new read.
  const key = [...new Set(files)].sort().join(' ');

  // The button asks once. Changing the switch for live posts ends what it started.
  const [switched, setSwitched] = useState(live);
  if (switched !== live) {
    setSwitched(live);
    setAsked(undefined);
  }

  const follows = openThread !== undefined && followed.includes(openThread.community);
  const listed = hubs.find(({ address }) => address === openThread?.community)?.threads.find(({ cid }) => cid === openThread?.postCid);
  const whole = follows && fresh(openThread.community) && listed !== undefined && !listed.partial;
  // A followed community brings the thread along, so its check ends before this asks for more.
  const waiting = canReadHubs && follows && !whole && (check === 'checking' || (check === 'saved' && live));
  const missing = canReadHubs && openThreadPublic && !whole && !waiting;
  const start = missing && (live || asked?.key === key);

  useEffect(() => {
    if (!start) return;
    const controller = new AbortController();
    const { signal } = controller;
    const show = (phase: Read['phase'], result?: Pick<Read, 'replies' | 'truncated'>) => {
      if (signal.aborted) return;
      setRead((before) => {
        const known = before?.key === key ? before : undefined;
        if (!result) return { ...known, replies: known?.replies ?? [], key, phase };
        return { key, phase, replies: allReplies({ replies: result.replies, partial: result.truncated }, known?.replies ?? []), truncated: result.truncated };
      });
    };
    show('checking');
    readThread(key.split(' '), signal).then(
      (result) => show('live', result),
      () => show('failed'),
    );
    return () => controller.abort();
  }, [start, key, asked]);

  const current = read?.key === key ? read : undefined;
  const found: HubSnapshot | undefined = current?.replies.length ? threadHub(openThread!.community, openThread!.postCid, current.replies) : undefined;
  // A read that was called off reports nothing, so its last phase says it is still going.
  const reached = current?.phase === 'checking' && !start ? undefined : current?.phase;
  const phase = missing ? (reached ?? (start ? 'checking' : 'waiting')) : undefined;
  const partial = phase === 'live' && current?.truncated === true;
  return {
    /** What the thread added to the followed communities. */
    found,
    phase,
    partial,
    /** The thread, or the community that brings it, has not answered yet. */
    checking: waiting || phase === 'checking',
    /** Every run was read just now, so a file without one has none. */
    complete: openThread ? whole || (phase === 'live' && !partial) : check === 'live',
    again: () => setAsked({ key }),
  };
}
