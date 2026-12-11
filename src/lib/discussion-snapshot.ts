import type { DiscussionReply } from './discussion-client-protocol.ts';

export type DiscussionSnapshot = { replies: DiscussionReply[]; truncated: boolean };
export const maxDiscussionReplies = 32;

export function prependPublishedReply(snapshot: DiscussionSnapshot, reply: DiscussionReply): DiscussionSnapshot {
  const replies = [reply, ...snapshot.replies.filter((item) => item.cid !== reply.cid)];
  return { replies: replies.slice(0, maxDiscussionReplies), truncated: snapshot.truncated || replies.length > maxDiscussionReplies };
}
