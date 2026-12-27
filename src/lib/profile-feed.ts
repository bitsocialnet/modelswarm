import type { ProfilePost } from './discussion-client-protocol.ts';
import type { FeedItem, HubSnapshot } from './hub-feed.ts';
import { parseRunReport } from './run-report.ts';

export type SharedPost = { cid: string; hub: string };

/** The plain posts and replies a key signed in these hubs. A listed release already belongs to its publisher's profile. */
export const ownPosts = (hubs: readonly HubSnapshot[], address: string): SharedPost[] =>
  hubs.flatMap(({ address: hub, threads }) =>
    threads
      .flatMap((thread) => [...(thread.release ? [] : [thread]), ...thread.replies])
      .filter(({ author }) => author === address)
      .map(({ cid }) => ({ cid, hub })),
  );

/** A person's posts from their profile, joined with the ones the hubs already show, newest first. */
export function withProfile(items: readonly FeedItem[], posts: readonly ProfilePost[], hubs: readonly HubSnapshot[]): FeedItem[] {
  const known = new Set(items.flatMap((item) => (item.kind === 'release' ? [item.id, item.release.cid] : [item.id])));
  const added = posts
    .filter(({ cid }) => !known.has(cid))
    .map(({ thread: root, ...post }): FeedItem => {
      const { cid: id, hub, author, timestamp, release, title, text } = post;
      const thread =
        (root && hubs.find(({ address }) => address === hub)?.threads.find(({ cid }) => cid === root)) ||
        // The thread is not on this page. Its address is enough to link to it.
        (root ? { cid: root, hub, author: '', timestamp, upvotes: 0, replies: [] } : { ...post, upvotes: 0, replies: [] });
      // What someone posts to their own profile is confirmed by the profile itself.
      const item = { id, hub, author, timestamp, upvotes: 0, thread, ...(hub !== author && { unconfirmed: true }) };
      if (release) return { ...item, kind: 'release', release };
      const run = parseRunReport(text ?? '');
      return run ? { ...item, ...run, kind: 'run' } : { ...item, kind: 'question', title, text };
    });
  return [...items, ...added].sort((a, b) => b.timestamp - a.timestamp);
}
