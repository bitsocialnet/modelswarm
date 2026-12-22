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
import { DiscussionError, validateCid, validateIdentity, verifyDiscussionReply, verifyHubPost } from './discussion-client-protocol.ts';
import { identityStorageKey, savedKey } from './identity.ts';
import { accepts, type HubSnapshot, type HubThread } from './hub-feed.ts';
import { defaultHub } from './social-state.ts';

const networkFor = (addresses: readonly string[]) => peerNetwork(addresses.some((address) => address !== defaultHub) ? bitsocialRouters : []);

const maxThreads = 24;
const maxReplies = 64;

// The parts of an SDK page this reader uses. Counts are the hub's own claim; authors and text are checked here.
type PageComment = {
  cid: string;
  raw?: { comment?: unknown };
  removed?: boolean;
  deleted?: boolean;
  pendingApproval?: boolean;
  upvoteCount?: number;
  replies?: { pages?: Partial<Record<string, Page>> };
};
type Page = { comments: readonly PageComment[]; nextCid?: string };

const count = (value: unknown) => (typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : 0);
const line = (value: unknown, limit: number) => (typeof value === 'string' && value.trim() ? value.trim().slice(0, limit) : undefined);
const newest = (pages: Partial<Record<string, Page>> | undefined) => pages?.new ?? pages?.hot ?? pages?.best ?? Object.values(pages ?? {})[0];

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
    // The page repeats each record. Re-encoding it saves a request when the bytes still match the CID, and
    // the record is fetched when they do not. Either way the same signature check decides.
    const checked = async <T>({ cid, raw }: PageComment, verify: (raw: string, cid: string) => Promise<T>): Promise<T | undefined> => {
      signal.throwIfAborted();
      try {
        return await verify(JSON.stringify(raw?.comment), cid);
      } catch {
        try {
          return await verify((await pkc.fetchCid({ cid })).content, cid);
        } catch {
          return;
        }
      }
    };
    const visible = (post: PageComment) => !post.removed && !post.deleted && !post.pendingApproval;
    const threads: HubThread[] = [];
    let page = newest(hub.posts.pages as Partial<Record<string, Page>>);
    const first = hub.posts.pageCids.new ?? Object.values(hub.posts.pageCids)[0];
    if (!page && first) page = (await hub.posts.getPage({ cid: first })) as Page;
    let complete = !page?.nextCid;
    let replyCount = 0;
    for (const item of page?.comments ?? []) {
      if (!visible(item)) continue;
      if (threads.length >= maxThreads) {
        complete = false;
        break;
      }
      const post = await checked(item, (raw, cid) => verifyHubPost(raw, cid, address));
      if (!post) {
        complete = false;
        continue;
      }
      const replies: HubThread['replies'] = [];
      const answers = newest(item.replies?.pages);
      if (answers?.nextCid) complete = false;
      const target = { community: address, postCid: post.cid, releaseCid: post.cid, publisher: address };
      for (const answer of answers?.comments ?? []) {
        if (!visible(answer)) continue;
        if (++replyCount > maxReplies) {
          complete = false;
          break;
        }
        const reply = await checked(answer, (raw, cid) => verifyDiscussionReply(raw, cid, target));
        if (reply) replies.push({ ...reply, upvotes: count(answer.upvoteCount) });
        else complete = false;
      }
      threads.push({ ...post, upvotes: count(item.upvoteCount), replies });
    }
    let people: HubSnapshot['people'];
    if (hub.statsCid)
      try {
        const stats = JSON.parse((await pkc.fetchCid({ cid: hub.statsCid })).content);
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
    };
  } finally {
    await closing(hub.stop(), 1500);
  }
}

// Adds or withdraws an upvote. Hubs publish only a total, so whether this reader voted is known only here.
export async function sendVote(hub: string, cid: string, vote: 0 | 1, signal: AbortSignal): Promise<void> {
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
      true,
    ).finally(() => closing(publication.stop(), 1500));
  } catch (error) {
    if (error instanceof DiscussionError) throw error;
    throw new DiscussionError(sent ? 'The hub did not confirm this vote.' : 'The vote was not sent.');
  } finally {
    await closing(pkc.destroy(), 3000);
  }
}
