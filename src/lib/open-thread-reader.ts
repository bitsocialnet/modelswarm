import { useEffect, useState } from 'react';
import { openThread, openThreadPublic } from '../data/catalogue';
import type { DiscussionReply } from './discussion-client-protocol';
import { threadHub, type HubSnapshot } from './hub-feed';
import { canReadHubs, useHubs } from './hub-reader';
import { useSocialState } from './social-store';

type Read = { key: string; phase: 'checking' | 'live' | 'failed'; replies: readonly DiscussionReply[]; truncated?: boolean };

async function readThread(files: readonly string[], signal: AbortSignal) {
  const { connectDiscussion, readPublicGateway } = await import('./discussion-client');
  const within = (limit: number) => AbortSignal.any([signal, AbortSignal.timeout(limit)]);
  try {
    const peers = within(30_000);
    const client = await connectDiscussion(null, openThread!, undefined, peers);
    try {
      return await client.load({ signal: peers, files });
    } finally {
      await client.close();
    }
  } catch (error) {
    if (signal.aborted) throw error;
    return readPublicGateway(openThread!, within(20_000), files);
  }
}

/**
 * Runs of these files in the open thread, read from the thread itself. The communities a reader follows usually
 * bring them already, so this asks only when they cannot: the thread's own community is not followed, or it holds
 * more than one read of a community covers. Use it only where the notice about live posts shows.
 */
export function useOpenThread(files: readonly string[]) {
  const { live } = useSocialState();
  const { followed, hubs, phase: check } = useHubs();
  const [asked, setAsked] = useState(0);
  const [read, setRead] = useState<Read>();
  const key = files.join(' ');

  const follows = openThread !== undefined && followed.includes(openThread.community);
  const listed = hubs.find(({ address }) => address === openThread?.community)?.threads.find(({ cid }) => cid === openThread?.postCid);
  // One connection at a time: a check of the followed communities ends first.
  const settled = check === 'live' || check === 'failed' || !followed.length || !live;
  const missing = canReadHubs && openThreadPublic && (follows ? check === 'live' && (!listed || listed.partial === true) : settled);
  const start = missing && (live || asked > 0);

  useEffect(() => {
    if (!start) return;
    const controller = new AbortController();
    const { signal } = controller;
    const show = (phase: Read['phase'], result?: Pick<Read, 'replies' | 'truncated'>) => {
      if (!signal.aborted) setRead((before) => ({ replies: [], ...(before?.key === key && before), ...result, key, phase }));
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
  return {
    /** What the thread added to the followed communities. */
    found,
    phase: missing ? (current?.phase ?? 'waiting') : undefined,
    partial: current?.truncated === true,
    again: () => setAsked((times) => times + 1),
  };
}
