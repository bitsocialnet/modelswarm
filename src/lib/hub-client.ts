import {
  bitsocialRouters,
  bounded,
  checkSigningOrigin,
  closing,
  firstUpdate,
  gatewayNetwork,
  noError,
  peerNetwork,
  privateSeed,
  publishTimeout,
  startPkc,
} from './discussion-client.ts';
import { addressForKey, DiscussionError, validateCid, validateIdentity, verifyDiscussionReply, verifyHubPost, type HubPost } from './discussion-client-protocol.ts';
import { identityStorageKey, savedKey } from './identity.ts';
import { accepts, type HubSnapshot, type HubThread } from './hub-feed.ts';
import { defaultHub } from './social-state.ts';

const networkFor = (addresses: readonly string[]) => peerNetwork(addresses.some((address) => address !== defaultHub) ? bitsocialRouters : []);

const maxThreads = 60;
const maxReplies = 200;

// The parts of an SDK page this reader uses. Counts are the hub's own claim; authors and text are checked here.
type PageComment = {
  cid: string;
  raw?: { comment?: { timestamp?: unknown } };
  removed?: boolean;
  deleted?: boolean;
  pendingApproval?: boolean;
  upvoteCount?: number;
  replies?: { pages?: Partial<Record<string, Page>>; pageCids?: Partial<Record<string, string>> };
};
type Page = { comments: readonly PageComment[]; nextCid?: string };

const count = (value: unknown) => (typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : 0);
const line = (value: unknown, limit: number) => (typeof value === 'string' && value.trim() ? value.trim().slice(0, limit) : undefined);
const newest = (pages: Partial<Record<string, Page>> | undefined) => pages?.new ?? pages?.hot ?? pages?.best ?? Object.values(pages ?? {})[0];

const dated = ({ raw }: PageComment) => (typeof raw?.comment?.timestamp === 'number' ? raw.comment.timestamp : 0);
const listed = (page: Page | undefined) => (page?.comments ?? []).filter((post) => !post.removed && !post.deleted && !post.pendingApproval);

// Reads several hubs over one connection and hands over each as it arrives. A hub that cannot be read is skipped.
export async function readHubs(addresses: readonly string[], via: 'peers' | 'gateway', signal: AbortSignal, onHub: (hub: HubSnapshot) => void): Promise<void> {
  const pkc = await startPkc(via === 'peers' ? networkFor(addresses) : gatewayNetwork(), signal);
  try {
    await Promise.all(addresses.map((address) => readHub(pkc, address, signal).then(onHub, noError)));
  } finally {
    await closing(pkc.destroy(), 3000);
  }
}

// The newest posts and the replies the hub's pages already carry. Nothing is written and no key is used.
async function readHub(pkc: Awaited<ReturnType<typeof startPkc>>, address: string, signal: AbortSignal): Promise<HubSnapshot> {
  const hub = await pkc.createCommunity({ publicKey: validateIdentity(address) });
  try {
    hub.on('error', noError);
    await firstUpdate(hub, signal);
    const fetched = async (cid: string, limit: number) => (await bounded(pkc.fetchCid({ cid }), signal, limit)).content;
    // An author picks the date. One in the future would stay on top of the feed and hide every later reply.
    const latest = Date.now() / 1000 + 300;
    const skipped: string[] = [];
    // The page repeats each record. Re-encoding it saves a request when the bytes still match the CID, and
    // the record is fetched when they do not. Either way the same signature check decides.
    const checked = async <T extends { timestamp: number; release?: { timestamp: number } }>(
      { cid, raw }: PageComment,
      verify: (raw: string, cid: string) => Promise<T>,
    ): Promise<T | undefined> => {
      signal.throwIfAborted();
      const post = await verify(JSON.stringify(raw?.comment), cid)
        .catch(async () => verify(await fetched(cid, 10_000), cid))
        .catch(noError);
      if (post && post.timestamp <= latest && !(post.release && post.release.timestamp > latest)) return post;
      skipped.push(cid);
    };
    // A hub carries its "hot" page, where votes choose the posts. Unless that is all of them, ask for the newest.
    const pages = hub.posts.pages as Partial<Record<string, Page>>;
    const carried = newest(pages);
    const { pageCids } = hub.posts;
    const wanted = carried ? (carried !== pages.new && carried.nextCid ? pageCids.new : undefined) : (pageCids.new ?? Object.values(pageCids)[0]);
    const page = wanted
      ? await bounded(hub.posts.getPage({ cid: wanted }) as Promise<Page>, signal, 10_000).catch((cause) => {
          if (carried) return carried;
          throw cause;
        })
      : carried;
    let complete = !page?.nextCid;
    // The limits go to the newest posts in the hub, whichever thread they are in: a run of an old release is still news.
    const when = (post: PageComment) => (dated(post) <= latest ? dated(post) : 0);
    const found = listed(page).map((item) => {
      const carried = newest(item.replies?.pages);
      const answers = listed(carried).toSorted((a, b) => when(b) - when(a));
      const partial = carried ? Boolean(carried.nextCid) : Object.keys(item.replies?.pageCids ?? {}).length > 0;
      return { item, answers, partial, active: Math.max(when(item), ...answers.slice(0, 1).map(when)) };
    });
    const kept: ((typeof found)[number] & { post: HubPost; replies: HubThread['replies'] })[] = [];
    for (const entry of found.toSorted((a, b) => b.active - a.active)) {
      if (kept.length >= maxThreads) {
        skipped.push(entry.item.cid);
        continue;
      }
      const post = await checked(entry.item, (raw, cid) => verifyHubPost(raw, cid, address));
      if (post) kept.push({ ...entry, post, replies: [] });
    }
    // Only what was checked counts, so replies nobody will see cannot push out the ones that can be shown.
    let replyCount = 0;
    const answers = kept.flatMap((thread) => thread.answers.map((answer) => ({ thread, answer })));
    for (const { thread, answer } of answers.toSorted((a, b) => when(b.answer) - when(a.answer))) {
      if (replyCount >= maxReplies) {
        thread.partial = true;
        skipped.push(answer.cid);
        continue;
      }
      const { cid: postCid } = thread.post;
      const target = { community: address, postCid, releaseCid: postCid, publisher: address };
      const reply = await checked(answer, (raw, cid) => verifyDiscussionReply(raw, cid, target));
      if (!reply) continue;
      replyCount++;
      thread.replies.push({ ...reply, upvotes: count(answer.upvoteCount) });
    }
    const threads: HubThread[] = kept.map(({ post, item, replies, partial }) => ({ ...post, upvotes: count(item.upvoteCount), replies, ...(partial && { partial }) }));
    if (kept.some(({ partial }) => partial)) complete = false;
    let people: HubSnapshot['people'];
    if (hub.statsCid)
      try {
        const stats = JSON.parse(await fetched(hub.statsCid, 3000));
        people = { ever: count(stats.allActiveUserCount), week: count(stats.weekActiveUserCount) };
      } catch {
        // Activity is a detail. The posts do not depend on it.
      }
    const challenges = hub.challenges ?? [];
    return {
      address,
      title: line(hub.title, 80),
      description: line(hub.description, 400),
      rules: [...(hub.rules ?? []), ...challenges.map(({ publicOptions }) => publicOptions?.error)].flatMap((rule) => line(rule, 300) ?? []).slice(0, 8),
      votes: !hub.features?.noUpvotes && accepts(challenges, 'vote'),
      posts: accepts(challenges, 'post'),
      people,
      threads,
      complete,
      skipped,
    };
  } finally {
    await closing(hub.stop(), 1500);
  }
}

// Adds or withdraws an upvote and returns the key that voted. Hubs publish only a total, so who voted is known only here.
export async function sendVote(hub: string, cid: string, vote: 0 | 1, signal: AbortSignal): Promise<string> {
  checkSigningOrigin();
  validateIdentity(hub);
  validateCid(cid);
  const pkc = await startPkc(networkFor([hub]), signal);
  let sent = false;
  try {
    const stored = savedKey();
    const signer = await (stored ? pkc.createSigner({ type: 'ed25519', privateKey: privateSeed(stored) }) : pkc.createSigner());
    if (savedKey() !== stored) throw new DiscussionError('Your signing key changed in another tab. Try again.');
    if (!stored) localStorage.setItem(identityStorageKey, signer.privateKey);
    const publication = await pkc.createVote({ signer, communityPublicKey: hub, commentCid: cid, vote });
    await bounded(
      new Promise<void>((resolve, reject) => {
        publication.on('challengeverification', ({ challengeSuccess }) =>
          challengeSuccess ? resolve() : reject(new DiscussionError('The hub rejected this vote. Check its rules.')),
        );
        publication.on('challenge', () => reject(new DiscussionError('This hub asks a question before it counts a vote. Vote from another Bitsocial app.')));
        publication.on('error', reject);
        sent = true;
        publication.publish().catch(reject);
      }),
      signal,
      publishTimeout,
      'The hub has not answered. The vote may still count, so check again before you repeat it.',
    ).finally(() => closing(publication.stop(), 1500));
    return addressForKey(signer.privateKey);
  } catch (error) {
    if (error instanceof DiscussionError) throw error;
    throw new DiscussionError(sent ? 'The hub did not confirm this vote.' : 'The vote was not sent.');
  } finally {
    await closing(pkc.destroy(), 3000);
  }
}
