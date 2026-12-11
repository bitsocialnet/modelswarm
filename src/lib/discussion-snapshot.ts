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
  getPage: (cid: string, signal: AbortSignal) => Promise<ReplyPage>;
  fetchRecord: (cid: string, signal: AbortSignal) => Promise<string>;
  verifyReply: (raw: string, cid: string, signal: AbortSignal) => Promise<DiscussionReply>;
  signal: AbortSignal;
  timeoutMs: number;
};

export async function readDiscussionReplies({
  pages,
  pageCids,
  childCount,
  getPage,
  fetchRecord,
  verifyReply,
  signal,
  timeoutMs,
}: ReplyScan): Promise<DiscussionSnapshot> {
  signal.throwIfAborted();
  // PKC's default preloaded reply sort is best. These sorts contain direct children.
  const sort = ['new', 'best', 'old'].find((name) => pages[name] || pageCids[name]);
  if (!sort) return { replies: [], truncated: childCount !== 0 || Object.keys(pages).length > 0 || Object.keys(pageCids).length > 0 };

  const replies: DiscussionReply[] = [];
  const seen = new Set<string>();
  const scanSignal = AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]);
  let page = pages[sort];
  let next = pageCids[sort];
  let truncated = false;
  let failedFetches = 0;
  scan: for (let count = 0; page || next; count++) {
    if (scanSignal.aborted || count >= 4 || seen.size >= 100 || replies.length >= maxDiscussionReplies) {
      truncated = true;
      break;
    }
    try {
      page ??= await getPage(next!, scanSignal);
    } catch {
      truncated = true;
      break;
    }
    for (const candidate of page.comments) {
      if (scanSignal.aborted) break scan;
      if (seen.has(candidate.cid)) continue;
      if (seen.size >= 100 || replies.length >= maxDiscussionReplies) {
        truncated = true;
        break scan;
      }
      seen.add(candidate.cid);
      if (candidate.removed || candidate.deleted || candidate.pendingApproval) continue;
      let raw: string;
      try {
        raw = await fetchRecord(candidate.cid, scanSignal);
      } catch {
        truncated = true;
        // Stop early when the node repeatedly fails to fetch individual records.
        if (++failedFetches >= 3) break scan;
        continue;
      }
      if (scanSignal.aborted) break scan;
      try {
        const reply = await verifyReply(raw, candidate.cid, scanSignal);
        if (scanSignal.aborted) break scan;
        replies.push(reply);
      } catch {
        truncated = true;
      }
    }
    next = page.nextCid;
    page = undefined;
  }
  signal.throwIfAborted();
  if (sort !== 'new') replies.sort((a, b) => b.timestamp - a.timestamp);
  return { replies, truncated: scanSignal.aborted || truncated || (childCount !== undefined && childCount > replies.length) };
}
