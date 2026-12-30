import type { DiscussionReply } from './discussion-client-protocol.ts';

export type DiscussionSnapshot = { replies: DiscussionReply[]; truncated: boolean };
export const maxDiscussionReplies = 200;
// A page grows to several megabytes, so eight of them hold thousands of replies.
const maxPages = 8;
const maxListed = 5000;

export function prependPublishedReply(snapshot: DiscussionSnapshot, reply: DiscussionReply): DiscussionSnapshot {
  const replies = [reply, ...snapshot.replies.filter((item) => item.cid !== reply.cid)];
  return { replies: replies.slice(0, maxDiscussionReplies), truncated: snapshot.truncated || replies.length > maxDiscussionReplies };
}

type ReplyPage = {
  comments: readonly { cid: string; raw?: { comment?: unknown }; removed?: boolean; deleted?: boolean; pendingApproval?: boolean }[];
  nextCid?: string;
};

type ReplyScan = {
  pages: Partial<Record<string, ReplyPage>>;
  pageCids: Partial<Record<string, string>>;
  childCount?: number;
  getPage: (cid: string, signal: AbortSignal) => Promise<ReplyPage>;
  fetchRecord: (cid: string, signal: AbortSignal) => Promise<string>;
  verifyReply: (raw: string, cid: string, signal: AbortSignal) => Promise<DiscussionReply>;
  /** Keeps only the replies whose text passes, so one thread can hold the runs of many files. */
  wanted?: (text: string) => boolean;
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
  wanted,
  signal,
  timeoutMs,
}: ReplyScan): Promise<DiscussionSnapshot> {
  signal.throwIfAborted();
  // PKC's default preloaded reply sort is best. These sorts contain direct children.
  let sort = ['new', 'best', 'old'].find((name) => pages[name] || pageCids[name]);
  if (!sort) return { replies: [], truncated: childCount !== 0 || Object.keys(pages).length > 0 || Object.keys(pageCids).length > 0 };

  const replies: DiscussionReply[] = [];
  const seen = new Set<string>();
  const scanSignal = AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]);
  let page = pages[sort];
  let next = pageCids[sort];
  let truncated = false;
  let failedFetches = 0;
  let passedOver = 0;
  scan: for (let count = 0; page || next; count++) {
    if (scanSignal.aborted || count >= maxPages || seen.size >= maxListed || replies.length >= maxDiscussionReplies) {
      truncated = true;
      break;
    }
    try {
      page ??= await getPage(next!, scanSignal);
    } catch {
      truncated = true;
      // The newest replies are a separate page. Without it, the replies the thread carries are better than none.
      page = count === 0 ? (pages.best ?? pages.old) : undefined;
      if (!page) break;
      sort = 'best';
    }
    for (const candidate of page.comments) {
      if (scanSignal.aborted) break scan;
      if (seen.has(candidate.cid)) continue;
      if (seen.size >= maxListed) {
        truncated = true;
        break scan;
      }
      seen.add(candidate.cid);
      if (candidate.removed || candidate.deleted || candidate.pendingApproval) continue;
      // The page repeats each record. A hub that changes one to hide it here could as well leave it out.
      const record = candidate.raw?.comment as { content?: unknown } | undefined;
      if (wanted && typeof record?.content === 'string' && !wanted(record.content)) {
        passedOver++;
        continue;
      }
      if (replies.length >= maxDiscussionReplies) {
        truncated = true;
        break scan;
      }
      // Re-encoding the repeated record saves a request when its bytes still match the CID. The same check decides either way.
      let reply = record && (await verifyReply(JSON.stringify(record), candidate.cid, scanSignal).catch(() => undefined));
      if (scanSignal.aborted) break scan;
      if (!reply) {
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
        reply = await verifyReply(raw, candidate.cid, scanSignal).catch(() => undefined);
        if (scanSignal.aborted) break scan;
      }
      if (!reply) truncated = true;
      else if (wanted && !wanted(reply.text)) passedOver++;
      else replies.push(reply);
    }
    next = page.nextCid;
    page = undefined;
  }
  signal.throwIfAborted();
  if (sort !== 'new') replies.sort((a, b) => b.timestamp - a.timestamp);
  return { replies, truncated: scanSignal.aborted || truncated || (childCount !== undefined && childCount > replies.length + passedOver) };
}
