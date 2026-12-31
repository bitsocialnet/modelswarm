import { createAnchorIpnsRecord } from '@pkcprotocol/pkc-js';
import { CID } from 'multiformats/cid';
import { bounded, closing, firstUpdate, gatewayNetwork, noError, peerNetwork, publishTimeout, startPkc } from './discussion-client.ts';
import { isTimestamp, maxCopied } from './account-state.ts';
import { addressForKey, DiscussionError, validateIdentity, verifyOwnPost, verifyProfileEntry, type ProfilePost } from './discussion-client-protocol.ts';

// A person's profile is a community at their own key (BSIP-14). An account service can run it, but only the key can
// say which node does, and it never leaves this browser: the node gets a record signed here.
type PKC = Awaited<ReturnType<typeof startPkc>>;
type Community = Awaited<ReturnType<PKC['createCommunity']>>;
type HostedCommunity = Extract<Community, { publishAnchorRecord: unknown }>;

const hostTimeout = 45_000;
const maxEntries = 64;

const profileOptions = (owner: string) => ({
  anchor: { publicKey: owner },
  roles: { [owner]: { role: 'owner' } },
  suggested: { uiType: 'author' },
  settings: {
    fetchThumbnailUrls: false,
    challenges: [{ name: 'fail', options: { error: 'Only the owner can post to this profile.' }, publicOptions: ['error'], exclude: [{ roles: ['owner'] }] }],
    pages: { posts: [{ name: 'new' as const, preloaded: true }], replies: [] },
  },
});

function ownProfile(community: Community, owner: string): HostedCommunity {
  if (
    !('publishAnchorRecord' in community) ||
    community.address !== owner ||
    community.anchor?.publicKey !== owner ||
    community.suggested?.uiType !== 'author' ||
    !community.signer?.address ||
    Object.entries(community.roles ?? {}).some(([address, { role }]) => (address === owner) !== (role === 'owner')) ||
    community.roles?.[owner]?.role !== 'owner'
  )
    throw new DiscussionError('The service returned something other than your profile.');
  return community;
}

// The node says so in one of two ways when no record for this key was ever published.
function neverPublished(error: unknown) {
  const data = (error as { data?: { nodeError?: unknown; reason?: unknown } } | undefined)?.data;
  const code = (error as { code?: unknown } | undefined)?.code;
  return (
    code === 'ERR_UNABLE_TO_DETERMINE_ANCHOR_SEQUENCE' ||
    data?.nodeError === 'ERR_UNABLE_TO_DETERMINE_ANCHOR_SEQUENCE' ||
    data?.reason === 'No anchor record has been published for this community; sign sequence 0'
  );
}

// A service may give out a limited number of free communities a day, and a profile is one.
function dailyLimit(error: unknown) {
  const { limit, retryAt } = (error as { data?: { limit?: unknown; retryAt?: unknown } } | undefined)?.data ?? {};
  if (limit !== 'newFreeCommunitiesPerDay' || !isTimestamp(retryAt)) return;
  const time = new Date(retryAt * 1000).toLocaleString(undefined, { dateStyle: 'long', timeStyle: 'short' });
  return new DiscussionError(`The daily limit of new free profiles has been reached. Try again after ${time}.`);
}

async function connected(pkc: PKC, signal: AbortSignal) {
  const rpc = Object.values(pkc.clients.pkcRpcClients)[0];
  if (rpc.settings) return;
  let clean = noError;
  await bounded(
    new Promise<void>((resolve, reject) => {
      clean = () => {
        rpc.removeListener('settingschange', ready);
        pkc.removeListener('error', reject);
      };
      const ready = () => resolve();
      rpc.on('settingschange', ready);
      pkc.on('error', reject);
    }),
    signal,
    hostTimeout,
  ).finally(clean);
}

export type ProfileHost = 'here' | 'elsewhere' | 'none';
export type HostProfileOptions = {
  /** The service's node and the session that opens it. */
  node: string;
  token: string;
  key: string;
  signal: AbortSignal;
  /** Create the profile if the service has none. A key made for this account cannot have one anywhere else. */
  create?: 'new-key' | 'known-key';
};

/** Finds, and if asked creates and starts, the profile of `key` at an account service. */
export async function hostProfile({ node, token, key, signal, create }: HostProfileOptions): Promise<ProfileHost> {
  const owner = addressForKey(key);
  let pkc: PKC | undefined;
  try {
    pkc = await startPkc({ pkcRpcClientsOptions: [`${node}/${token}`], httpRoutersOptions: [], ipfsGatewayUrls: [] }, signal);
    await connected(pkc, signal);
    const found = await bounded(pkc.createCommunity({ address: owner }), signal, hostTimeout);
    const made = !('publishAnchorRecord' in found);
    if (made && !create) return 'none';
    const profile = ownProfile(made ? await bounded(pkc.createCommunity(profileOptions(owner)), signal, hostTimeout) : found, owner);
    let sequence: string | undefined;
    if (made && create === 'new-key') sequence = '0';
    else if (made || profile.anchorRecordSequence === undefined)
      try {
        const prepared = await bounded(profile.prepareAnchorPublish(), signal, hostTimeout);
        if (!prepared.hasPersistedAnchorRecord) {
          // Another node already runs this profile. A newer record would take it away from there, so leave it.
          await bounded(profile.delete(), signal, hostTimeout).catch(noError);
          return 'elsewhere';
        }
      } catch (error) {
        if (!neverPublished(error)) throw error;
        sequence = '0';
      }
    if (sequence !== undefined) {
      if (!create) return 'none';
      const record = await createAnchorIpnsRecord({ anchorSigner: { privateKey: key }, minterIpnsName: profile.signer.address, sequence });
      signal.throwIfAborted();
      await bounded(profile.publishAnchorRecord(record), signal, hostTimeout);
    }
    if (!profile.started) await bounded(profile.start(), signal, hostTimeout);
    return 'here';
  } catch (error) {
    // Never pass on an SDK error: it can hold the address with the session token in it.
    if (error instanceof DiscussionError) throw error;
    throw dailyLimit(error) ?? new DiscussionError('The service did not set up your profile.');
  } finally {
    // This closes the connection. The profile keeps running.
    if (pkc) await closing(pkc.destroy(), 1500);
  }
}

type Item = { cid: string; raw?: { comment?: unknown }; removed?: boolean; deleted?: boolean; pendingApproval?: boolean };
type Page = { comments: readonly Item[]; nextCid?: string };

// The first lookup often misses, because the peer that has the record is still connecting. pkc-js says when a miss may
// pass and tries again by itself. Most keys have no profile, so stop listening after a few tries.
const missesFor = 10_000;
const mayPass = (error: unknown) => (error as { details?: { retriableError?: unknown } } | null)?.details?.retriableError === true;
async function openCommunity(pkc: PKC, publicKey: string, signal: AbortSignal) {
  const community = await pkc.createCommunity({ publicKey });
  community.on('error', noError);
  const started = Date.now();
  for (;;) {
    try {
      await firstUpdate(community, signal);
      return community;
    } catch (error) {
      if (mayPass(error) && !signal.aborted && Date.now() - started < missesFor) continue;
      await closing(community.stop(), 1500);
      throw error;
    }
  }
}
const isProfile = (community: Community) => community.suggested?.uiType === 'author';

// Every entry the profile lists, newest first. A page is loaded only when the ones before it are used up.
async function* entriesOf(community: Community, signal: AbortSignal): AsyncGenerator<Item> {
  const pages = community.posts.pages as Partial<Record<string, Page>>;
  let page = pages.new ?? Object.values(pages)[0];
  let next: string | undefined = page ? undefined : (community.posts.pageCids.new ?? Object.values(community.posts.pageCids)[0]);
  while (page || next) {
    page ??= await bounded(community.posts.getPage({ cid: next! }) as Promise<Page>, signal, 10_000);
    yield* page.comments;
    next = page.comments.length ? page.nextCid : undefined;
    page = undefined;
  }
}

// Nobody else's word is taken for what the owner of a profile posted.
function readEntry(pkc: PKC, { cid, raw }: Item, owner: string, signal: AbortSignal): Promise<ProfilePost | void> {
  signal.throwIfAborted();
  return verifyProfileEntry(JSON.stringify(raw?.comment), cid, owner)
    .catch(async () => verifyProfileEntry((await bounded(pkc.fetchCid({ cid }), signal, 10_000)).content, cid, owner))
    .catch(noError);
}

async function readEntries(pkc: PKC, community: Community, owner: string, signal: AbortSignal): Promise<ProfilePost[]> {
  const posts = new Map<string, ProfilePost>();
  const latest = Date.now() / 1000 + 300;
  let seen = 0;
  for await (const item of entriesOf(community, signal)) {
    const post = item.removed || item.deleted || item.pendingApproval ? undefined : await readEntry(pkc, item, owner, signal);
    if (post && post.timestamp <= latest && !posts.has(post.cid)) posts.set(post.cid, post);
    if (++seen === maxEntries) break;
  }
  return [...posts.values()];
}

// Which of these posts the profile has a copy of, however old it is. One its owner took down counts, so it stays down.
async function alreadyCopied(pkc: PKC, profile: Community, owner: string, cids: ReadonlySet<string>, signal: AbortSignal): Promise<Set<string>> {
  const found = new Set<string>();
  let seen = 0;
  for await (const item of entriesOf(profile, signal)) {
    const post = await readEntry(pkc, item, owner, signal);
    if (post && cids.has(post.cid)) found.add(post.cid);
    if (found.size === cids.size || ++seen === maxCopied) break;
  }
  return found;
}

/** Whether a profile is published at a key, on whichever node runs it. Throws when nothing was found there. */
export async function hasProfile(owner: string, signal: AbortSignal): Promise<boolean> {
  validateIdentity(owner);
  const pkc = await startPkc(peerNetwork(), signal);
  try {
    const community = await openCommunity(pkc, owner, signal);
    await closing(community.stop(), 1500);
    return isProfile(community);
  } finally {
    await closing(pkc.destroy(), 3000);
  }
}

/** The posts in the profile at a key, or null if that key has no profile. Throws when none could be loaded. */
export async function readProfile(owner: string, via: 'peers' | 'gateway', signal: AbortSignal): Promise<ProfilePost[] | null> {
  validateIdentity(owner);
  const pkc = await startPkc(via === 'peers' ? peerNetwork() : gatewayNetwork(), signal);
  try {
    const community = await openCommunity(pkc, owner, signal);
    try {
      return isProfile(community) ? await readEntries(pkc, community, owner, signal) : null;
    } finally {
      await closing(community.stop(), 1500);
    }
  } finally {
    await closing(pkc.destroy(), 3000);
  }
}

export type CopyPostsOptions = {
  key: string;
  posts: readonly { cid: string; hub: string }[];
  signal: AbortSignal;
  /** Called after each post that is in the profile, or that must never be copied to it. */
  onSettled: (cid: string, copied: boolean) => void;
};

/** Copies a person's own posts to their profile as crossposts. Posts it cannot reach are left for another time. */
export async function copyPosts({ key, posts, signal, onSettled }: CopyPostsOptions): Promise<void> {
  const owner = addressForKey(key);
  const pkc = await startPkc(peerNetwork(), signal);
  const open: Community[] = [];
  try {
    const profile = await openCommunity(pkc, owner, signal);
    open.push(profile);
    if (!isProfile(profile)) throw new DiscussionError('This key has no profile yet.');
    const present = await alreadyCopied(pkc, profile, owner, new Set(posts.map(({ cid }) => cid)), signal);
    const signer = await pkc.createSigner({ type: 'ed25519', privateKey: key });
    for (const hub of new Set(posts.map((post) => post.hub))) {
      const waiting = posts.filter((post) => post.hub === hub);
      for (const { cid } of waiting) if (present.has(cid)) onSettled(cid, true);
      const missing = waiting.filter(({ cid }) => !present.has(cid));
      if (!missing.length) continue;
      const source = await openCommunity(pkc, hub, signal).catch((error: unknown) => {
        if (signal.aborted) throw error;
      });
      if (!source) continue;
      open.push(source);
      // A hub that hides who posts there must not be undone by a public list of who posted what.
      if (source.features?.pseudonymityMode !== undefined) {
        for (const { cid } of missing) onSettled(cid, false);
        continue;
      }
      for (const { cid } of missing) {
        const raw = await bounded(pkc.fetchCid({ cid }), signal, hostTimeout).then(({ content }) => content, noError);
        if (raw === undefined) continue;
        const own = await verifyOwnPost(raw, cid, owner).catch(noError);
        if (own?.post.hub !== hub) {
          onSettled(cid, false);
          continue;
        }
        const comment = own.comment as never;
        const copy = await pkc.createComment({ signer, communityPublicKey: owner, crosspost: { cid: CID.parse(cid).toV0().toString(), comment } });
        await published(copy, signal);
        onSettled(cid, true);
      }
    }
  } catch (error) {
    if (error instanceof DiscussionError) throw error;
    throw new DiscussionError('Your posts were not copied to your profile.');
  } finally {
    await Promise.all(open.map((community) => closing(community.stop(), 1500)));
    await closing(pkc.destroy(), 3000);
  }
}

async function published(copy: Awaited<ReturnType<PKC['createComment']>>, signal: AbortSignal) {
  const refused = () => new DiscussionError('Your profile did not accept a copy.');
  await bounded(
    new Promise<void>((resolve, reject) => {
      copy.on('challengeverification', ({ challengeSuccess }) => (challengeSuccess ? resolve() : reject(refused())));
      copy.on('challenge', () => reject(refused()));
      copy.on('error', reject);
      copy.publish().catch(reject);
    }),
    signal,
    publishTimeout,
  ).finally(() => closing(copy.stop(), 1500));
}
