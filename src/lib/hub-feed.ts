import type { DiscussionReply, HubPost, HubRelease } from './discussion-client-protocol.ts';
import { parseRunReport, type RunReportFile, type RunReportInput } from './run-report.ts';
import type { Machine } from './social-state.ts';

export type HubReply = DiscussionReply & { upvotes: number };
export type HubThread = HubPost & {
  upvotes: number;
  replies: HubReply[];
  /** The hub has more replies than were read. */
  partial?: boolean;
};
export type HubSnapshot = {
  address: string;
  title?: string;
  description?: string;
  /** Plain text the hub's owner wrote, including why it turns a post away. */
  rules: string[];
  /** Whether readers can upvote, and whether they can start a thread. */
  votes: boolean;
  posts: boolean;
  people?: { ever: number; week: number };
  threads: HubThread[];
  /** False when the hub has more pages than were read. */
  complete: boolean;
  /** Posts the hub lists that are not here: past the limit, or impossible to check. */
  skipped: string[];
};

type Challenge = { exclude?: readonly Record<string, unknown>[] };

// A hub publishes its challenges but not whether one can be passed, so count on a kind of post only when every
// challenge lets everyone skip it. An exemption for moderators or for known accounts does not cover a new reader.
export function accepts(challenges: readonly Challenge[], kind: 'post' | 'reply' | 'vote') {
  return challenges.every(({ exclude }) =>
    exclude?.some((rule) => {
      const { publicationType: types, rateLimit: _limit, rateLimitChallengeSuccess: _scope, ...conditions } = rule;
      if (Object.keys(conditions).length) return false;
      return types === undefined || (types as Record<string, unknown>)[kind] === true;
    }),
  );
}

/** A thread's replies, with the saved ones a partial read did not reach. A full read leaves out what the hub removed. */
export function allReplies<T extends { cid: string }>(thread: { replies: readonly T[]; partial?: boolean }, saved: readonly T[]): T[] {
  if (!thread.partial) return [...thread.replies];
  const read = new Set(thread.replies.map(({ cid }) => cid));
  return [...thread.replies, ...saved.filter(({ cid }) => !read.has(cid))];
}

/** A hub with the saved copies of posts it still lists but that could not be read this time. */
export function withSaved(hub: HubSnapshot, saved: HubSnapshot | undefined): HubSnapshot {
  if (!saved || !(hub.skipped.length || hub.threads.some(({ partial }) => partial))) return hub;
  const lost = new Set(hub.skipped);
  const restore = <T extends { cid: string }>(posts: readonly T[]) => posts.filter(({ cid }) => lost.delete(cid));
  const threads = hub.threads.map((thread) => {
    const before = saved.threads.find(({ cid }) => cid === thread.cid)?.replies ?? [];
    const read = allReplies(thread, before);
    for (const { cid } of read) lost.delete(cid);
    return { ...thread, replies: [...read, ...restore(before)] };
  });
  threads.push(...restore(saved.threads));
  return { ...hub, threads, skipped: [...lost] };
}

export type Posted = { thread: string; reply: DiscussionReply };
/** The replies a hub has not listed yet. Once it has, only the hub says whether they are still up. */
export const unlisted = (posted: readonly Posted[], hub: HubSnapshot) =>
  posted.filter(({ thread, reply }) => !hub.threads.some(({ cid, replies }) => cid === thread && replies.some((listed) => listed.cid === reply.cid)));

/** A hub with the replies it has not listed yet. */
export function withReplies(hub: HubSnapshot, posted: readonly Posted[]): HubSnapshot {
  if (!posted.length) return hub;
  const threads = hub.threads.map((thread) => {
    const missing = posted.filter((entry) => entry.thread === thread.cid && !thread.replies.some(({ cid }) => cid === entry.reply.cid));
    return missing.length ? { ...thread, replies: [...missing.map(({ reply }) => ({ ...reply, upvotes: 0 })), ...thread.replies] } : thread;
  });
  return { ...hub, threads };
}

/** What this reader did to a post, with the hub's total before it and the total to show meanwhile. */
export type Vote = { on: boolean; before: number; after: number };
/** The total after a vote. Once the hub publishes a different one, that one counts. */
export const upvotesAfter = (listed: number, vote: Vote | undefined) => (vote && vote.before === listed ? vote.after : listed);

type Item = {
  id: string;
  hub: string;
  author: string;
  timestamp: number;
  upvotes: number;
  thread: HubThread;
  /** Known only from its author's profile. The hub it names has not confirmed it. */
  unconfirmed?: boolean;
};
export type ReleaseItem = Item & { kind: 'release'; release: HubRelease };
export type RunItem = Item & { kind: 'run'; file: RunReportFile; report: RunReportInput };
export type QuestionItem = Item & { kind: 'question'; title?: string; text?: string };
export type FeedItem = ReleaseItem | RunItem | QuestionItem;

// Every signed post in the hubs a reader follows, newest first. A release belongs to the key that signed it,
// not to whoever listed it in the hub.
export function feedItems(hubs: readonly HubSnapshot[]): FeedItem[] {
  const items: FeedItem[] = [];
  for (const { address: hub, threads } of hubs) {
    for (const thread of threads) {
      const { cid, release, title, text, upvotes, author, timestamp } = thread;
      if (release) items.push({ kind: 'release', id: cid, hub, author: release.publisher, timestamp: release.timestamp, upvotes, thread, release });
      else items.push({ kind: 'question', id: cid, hub, author, timestamp, upvotes, thread, title, text });
      for (const reply of thread.replies) {
        const run = parseRunReport(reply.text);
        const post = { id: reply.cid, hub, author: reply.author, timestamp: reply.timestamp, upvotes: reply.upvotes, thread };
        items.push(run ? { ...post, ...run, kind: 'run' } : { ...post, kind: 'question', text: reply.text });
      }
    }
  }
  return items.sort((a, b) => b.timestamp - a.timestamp);
}

/** The runs of these files, newest first. The same run can come from more than one read. */
export function runsOf(hubs: readonly HubSnapshot[], files: ReadonlySet<string>): RunItem[] {
  const found = new Map<string, RunItem>();
  for (const item of feedItems(hubs)) if (item.kind === 'run' && files.has(item.file.sha256) && !found.has(item.id)) found.set(item.id, item);
  return [...found.values()];
}

/** One thread that was read by itself, in the form the pages show a hub. */
export const threadHub = (hub: string, cid: string, replies: readonly DiscussionReply[]): HubSnapshot => ({
  address: hub,
  rules: [],
  votes: false,
  posts: false,
  threads: [{ cid, hub, author: '', timestamp: 0, upvotes: 0, replies: replies.map((reply) => ({ ...reply, upvotes: 0 })) }],
  complete: false,
  skipped: [],
});

/** How many of each a person signed. Text that starts a thread is not a reply. */
export function tally(items: readonly FeedItem[]) {
  const counts = { release: 0, run: 0, thread: 0, reply: 0 };
  for (const { kind, id, thread } of items) counts[kind !== 'question' ? kind : id === thread.cid ? 'thread' : 'reply']++;
  return counts;
}

const backends: Partial<Record<string, Machine>> = { Metal: 'apple', CUDA: 'nvidia', ROCm: 'amd', CPU: 'cpu' };
const names: Record<Machine, RegExp> = {
  apple: /\bapple\b/i,
  nvidia: /\b(?:nvidia|geforce|rtx|gtx)\b/i,
  amd: /\b(?:radeon|instinct)\b|\brx ?\d{3,4}/i,
  cpu: /\bv?cpus?\b/i,
};

// What did the work, not what the machine contains: a Mac that ran on its CPU is a CPU run.
export function ranOn({ hardware, profile }: Pick<RunReportInput, 'hardware' | 'profile'>, machine: Machine) {
  const backend = profile?.backend && backends[profile.backend];
  if (backend) return backend === machine;
  return names[machine].test(hardware) && (machine === 'cpu' || !names.cpu.test(hardware));
}

// Replies written to a reader: they cite the reader's key, or answer a thread or release the reader started.
export function repliesTo(items: readonly FeedItem[], address: string) {
  return items.filter(
    (item) =>
      item.author !== address &&
      item.id !== item.thread.cid &&
      (item.thread.author === address || item.thread.release?.publisher === address || (item.kind === 'question' && item.text?.startsWith(`@${address} `))),
  );
}

export const seeditThread = (hub: string, cid: string) => `https://seedit.app/#/s/${hub}/comments/${cid}`;
export const seeditHub = (hub: string) => `https://seedit.app/#/s/${hub}`;
