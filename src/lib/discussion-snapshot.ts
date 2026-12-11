import type { DiscussionReply } from './discussion-client-protocol.ts';

export type DiscussionSnapshot = { replies: DiscussionReply[]; truncated: boolean };
export const maxDiscussionReplies = 32;

export function prependPublishedReply(snapshot: DiscussionSnapshot, reply: DiscussionReply): DiscussionSnapshot {
  const replies = [reply, ...snapshot.replies.filter((item) => item.cid !== reply.cid)];
  return { replies: replies.slice(0, maxDiscussionReplies), truncated: snapshot.truncated || replies.length > maxDiscussionReplies };
}

type ReplyPage = {
  comments: readonly { cid: string; removed?: boolean; deleted?: boolean; pendingApproval?: boolean }[];
  nextCid?: string;
};

type ReplyScan = {
  pages: Partial<Record<string, ReplyPage>>;
  pageCids: Partial<Record<string, string>>;
  childCount?: number;
  getPage: (cid: string) => Promise<ReplyPage>;
  fetchRecord: (cid: string) => Promise<string>;
  verifyReply: (raw: string, cid: string) => Promise<DiscussionReply>;
  signal: AbortSignal;
};

export async function readDiscussionReplies({ pages, pageCids, childCount, getPage, fetchRecord, verifyReply, signal }: ReplyScan): Promise<DiscussionSnapshot> {
  signal.throwIfAborted();
  // PKC's default preloaded reply sort is best. These sorts contain direct children.
  const sort = ['new', 'best', 'old'].find((name) => pages[name] || pageCids[name]);
  if (!sort) return { replies: [], truncated: childCount !== 0 || Object.keys(pages).length > 0 || Object.keys(pageCids).length > 0 };

  const replies: DiscussionReply[] = [];
  const seen = new Set<string>();
  let page = pages[sort];
  let next = pageCids[sort];
  let truncated = false;
  let failedFetches = 0;
  scan: for (let count = 0; page || next; count++) {
    if (count >= 4 || seen.size >= 100 || replies.length >= maxDiscussionReplies) {
      truncated = true;
      break;
    }
    try {
      page ??= await getPage(next!);
    } catch {
      signal.throwIfAborted();
      truncated = true;
      break;
    }
    for (const candidate of page.comments) {
      if (seen.has(candidate.cid)) continue;
      if (seen.size >= 100 || replies.length >= maxDiscussionReplies) {
        truncated = true;
        break scan;
      }
      seen.add(candidate.cid);
      if (candidate.removed || candidate.deleted || candidate.pendingApproval) continue;
      signal.throwIfAborted();
      let raw: string;
      try {
        raw = await fetchRecord(candidate.cid);
      } catch {
        signal.throwIfAborted();
        truncated = true;
        // Bound failed reads separately: each unavailable CID can take the full RPC timeout.
        if (++failedFetches >= 3) break scan;
        continue;
      }
      signal.throwIfAborted();
      try {
        replies.push(await verifyReply(raw, candidate.cid));
      } catch {
        signal.throwIfAborted();
        truncated = true;
      }
    }
    next = page.nextCid;
    page = undefined;
  }
  signal.throwIfAborted();
  if (sort !== 'new') replies.sort((a, b) => b.timestamp - a.timestamp);
  return { replies, truncated: truncated || (childCount !== undefined && childCount > replies.length) };
}
