import PKC from '@pkcprotocol/pkc-js';
import { Buffer } from 'buffer';
import { CID } from 'multiformats/cid';
import { isSharedGatewayPath } from './discussion-origin';
import { identityStorageKey } from './identity';
import { defaultNetwork } from './social-state';
import { socialState } from './social-store';
import { readDiscussionReplies, type DiscussionSnapshot } from './discussion-snapshot';
import {
  DiscussionError,
  validateTarget,
  validateReply,
  verifyDiscussionThread,
  verifyDiscussionReply,
  type DiscussionReply,
  type DiscussionTarget,
} from './discussion-client-protocol';

export type { DiscussionReply, DiscussionTarget } from './discussion-client-protocol';
export type { DiscussionSnapshot } from './discussion-snapshot';
export type DiscussionChallenge = { prompts: string[] };
export type DiscussionOptions = { signal?: AbortSignal };
export type DiscussionLoadOptions = DiscussionOptions & {
  /** Keeps only the replies that name one of these files by SHA-256. */
  files?: readonly string[];
  /** Ends the search for the thread. Once it is found, reading its replies has a time limit of its own and keeps what it read. */
  finding?: AbortSignal;
};
export type DiscussionReplyOptions = DiscussionOptions & {
  expectedAuthor: string;
  onPublishAttempt?: () => void;
  onChallenge?: (challenge: DiscussionChallenge) => Promise<string[]>;
};
export type DiscussionClient = {
  load(options?: DiscussionLoadOptions): Promise<DiscussionSnapshot>;
  identity(mode: 'preview' | 'create'): Promise<string>;
  importIdentity(privateKey: string): Promise<string>;
  forgetIdentity(): Promise<void>;
  reply(text: string, options: DiscussionReplyOptions): Promise<DiscussionReply>;
  close(): Promise<void>;
};

type NativePKC = Awaited<ReturnType<typeof PKC>>;
type NativeComment = Awaited<ReturnType<NativePKC['createComment']>>;
type NativeSigner = Awaited<ReturnType<NativePKC['createSigner']>>;
export const readTimeout = 45_000;
export const publishTimeout = 180_000;
export const noError = () => {};

export function checkSigningOrigin() {
  if (isSharedGatewayPath(window.location.pathname)) {
    throw new DiscussionError('Signing keys are disabled on shared gateway paths. Open a trusted site or an isolated IPFS subdomain.');
  }
}

export function forgetSavedDiscussionIdentity(): void {
  checkSigningOrigin();
  try {
    localStorage.removeItem(identityStorageKey);
  } catch {
    throw new DiscussionError('Could not remove the saved browser identity.');
  }
}
export const canceled = () => new DiscussionError('Discussion operation canceled.');

// Never expose a PKC error's message/details: they can include a signer, endpoint token or untrusted markup.
export function safeError(error: unknown, stage: 'discussion' | 'preflight' | 'publishing' = 'discussion'): Error {
  if (error instanceof DiscussionError) return error;
  const code = error && typeof error === 'object' && 'code' in error ? error.code : undefined;
  const suffix = typeof code === 'string' && /^ERR_[A-Z0-9_]{1,100}$/.test(code) ? ` (${code})` : '';
  if (stage === 'preflight') return new DiscussionError(`Reply was not sent${suffix}. Check the RPC endpoint and thread.`);
  return new DiscussionError(
    stage === 'publishing'
      ? `Reply failed${suffix}. It may have reached the community. Refresh before retrying.`
      : `Could not verify or load this discussion${suffix}. Check the RPC endpoint and thread.`,
  );
}

function rpcUrl(value: string): string {
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    throw new DiscussionError('Enter a valid PKC WebSocket RPC URL.');
  }
  if (
    value.length > 8192 ||
    url.username ||
    url.password ||
    url.hash ||
    !['ws:', 'wss:'].includes(url.protocol) ||
    (url.protocol === 'ws:' && !['localhost', '127.0.0.1'].includes(url.hostname))
  ) {
    throw new DiscussionError('RPC requires wss://, or ws:// on localhost. Do not include a username, password or fragment.');
  }
  return url.href;
}

export function privateSeed(value: string): string {
  const key = value.trim().replace(/=$/, '');
  const decoded = Buffer.from(key, 'base64');
  if (!/^[A-Za-z0-9+/]{43}$/.test(key) || decoded.byteLength !== 32 || decoded.toString('base64').replace(/=+$/, '') !== key) {
    throw new DiscussionError('Enter a base64 Ed25519 private key containing exactly 32 bytes.');
  }
  return key;
}

const replyLate = 'Reply timed out. It may have reached the community. Refresh before retrying.';
// Race SDK calls with cancellation/deadlines, removing every app-owned listener when settled.
export function bounded<T>(work: Promise<T>, signal: AbortSignal, timeout: number, late = 'Discussion timed out. Check the RPC endpoint and retry.'): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const cleanup = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', abort);
    };
    const abort = () => {
      cleanup();
      reject(canceled());
    };
    const timer = setTimeout(() => {
      cleanup();
      reject(new DiscussionError(late));
    }, timeout);
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) abort();
    work.then(
      (value) => {
        cleanup();
        resolve(value);
      },
      (error: unknown) => {
        cleanup();
        reject(error);
      },
    );
  });
}

// Public routers can advertise transient NAT ports. Skip WebTransport dials to any host but the ModelSwarm hub's,
// because each one fails only after a timeout. Supplying a connection gater replaces PKC's default, so preserve its
// WebRTC exclusions too.
function denyDialMultiaddr(address: { toString(): string }) {
  const path = address.toString();
  const parts = path.split('/');
  if (parts.includes('webrtc') || parts.includes('webrtc-direct')) return true;
  return parts.includes('webtransport') && !path.startsWith('/ip4/159.195.210.230/udp/4402/quic-v1/webtransport/certhash/');
}

type Network = Parameters<typeof PKC>[0];
// The reader's own list under You replaces every default router.
export const peerNetwork = (): Network => ({
  libp2pJsClientsOptions: [{ key: 'libp2pjs', libp2pOptions: { connectionGater: { denyDialMultiaddr } } }],
  httpRoutersOptions: socialState().network?.routers ?? defaultNetwork.routers,
  ipfsGatewayUrls: [],
});
// A gateway can still serve signed records on networks where direct browser transports are blocked.
export const gatewayNetwork = (): Network => ({ ipfsGatewayUrls: socialState().network?.gateways ?? defaultNetwork.gateways, httpRoutersOptions: [] });

export async function startPkc(network: Network, signal: AbortSignal): Promise<NativePKC> {
  if (signal.aborted) throw canceled();
  const initializing = PKC({
    ...network,
    noData: true,
    kuboRpcClientsOptions: [],
    pubsubKuboRpcClientsOptions: [],
    validatePages: true,
    nameResolvers: [],
    resolveAuthorNames: false,
  });
  try {
    const pkc = await bounded(initializing, signal, readTimeout);
    pkc.on('error', noError);
    return pkc;
  } catch (error) {
    void initializing.then((late) => late.destroy()).catch(noError);
    throw safeError(error);
  }
}

// Closing is best effort. The SDK stops local state before its RPC unsubscribe or shutdown can stall.
export const closing = (work: Promise<unknown>, limit: number) => Promise.race([work.catch(noError), new Promise((resolve) => setTimeout(resolve, limit))]);

type Observed = {
  updatedAt?: number;
  on(name: 'update' | 'error', listener: (cause: unknown) => void): unknown;
  removeListener(name: 'update' | 'error', listener: (cause: unknown) => void): unknown;
  update(): Promise<unknown>;
};
// The first signed update of a post or a hub. Listeners are removed however the wait ends.
export async function firstUpdate(observed: Observed, signal: AbortSignal): Promise<void> {
  let cleanUpdate = noError;
  try {
    await bounded(
      new Promise<void>((resolve, reject) => {
        const clean = () => {
          observed.removeListener('update', update);
          observed.removeListener('error', error);
          signal.removeEventListener('abort', abort);
        };
        const update = () => {
          if (typeof observed.updatedAt === 'number') {
            clean();
            resolve();
          }
        };
        const error = (cause: unknown) => {
          clean();
          reject(cause);
        };
        const abort = () => {
          clean();
          reject(canceled());
        };
        cleanUpdate = clean;
        observed.on('update', update);
        observed.on('error', error);
        signal.addEventListener('abort', abort, { once: true });
        Promise.resolve()
          .then(() => {
            if (signal.aborted) throw canceled();
            return observed.update();
          })
          .catch(error);
      }),
      signal,
      readTimeout,
    );
  } finally {
    cleanUpdate();
  }
}

// Only the catalogue's public thread opts into direct peer discovery. A malformed or blank
// custom RPC must fail locally and never leak its thread or credentials to public routers.
export async function connectDiscussion(
  endpoint: string | null,
  target: DiscussionTarget,
  onIdentityInvalidated?: () => void,
  signal?: AbortSignal,
): Promise<DiscussionClient> {
  const network = endpoint === null ? peerNetwork() : { pkcRpcClientsOptions: [rpcUrl(endpoint)], httpRoutersOptions: [], ipfsGatewayUrls: [] };
  return openClient(network, target, onIdentityInvalidated, signal);
}

// Never expose the gateway as a publishing client or hand it a signing key.
export async function readPublicGateway(
  target: DiscussionTarget,
  signal: AbortSignal,
  files?: readonly string[],
  finding: AbortSignal = signal,
): Promise<DiscussionSnapshot> {
  const client = await openClient(gatewayNetwork(), target, undefined, finding);
  try {
    return await client.load({ signal, files, finding });
  } finally {
    await client.close();
  }
}

async function openClient(network: Network, target: DiscussionTarget, onIdentityInvalidated?: () => void, signal?: AbortSignal): Promise<DiscussionClient> {
  validateTarget(target);
  // Snapshot caller-owned selectors; a UI edit must never retarget a publish already in progress.
  target = {
    ...target,
    // Older RPC nodes compare the default UnixFS CID as a string. Normalize equivalent selectors.
    postCid: CID.parse(target.postCid).toV0().toString(),
    releaseCid: target.releaseCid && CID.parse(target.releaseCid).toV0().toString(),
  };
  const lifetime = new AbortController();
  const pkc = await startPkc(network, signal ?? lifetime.signal);
  const resources = new Set<NativeComment>();
  let signer: NativeSigner | undefined;
  let sending = false;
  let closed = false;
  const checkOpen = () => {
    if (closed) throw canceled();
  };
  const combinedSignal = (signal?: AbortSignal) => (signal ? AbortSignal.any([signal, lifetime.signal]) : lifetime.signal);
  const fetchRecord = async (cid: string, signal: AbortSignal) => {
    checkOpen();
    const response = await bounded(pkc.fetchCid({ cid }), signal, readTimeout);
    return response.content;
  };
  const track = (comment: NativeComment) => {
    comment.on('error', noError);
    resources.add(comment);
    return comment;
  };
  const stop = async (comment: NativeComment) => {
    await closing(comment.stop(), 1500);
    resources.delete(comment);
  };
  const loadThread = async (signal: AbortSignal) => {
    await verifyDiscussionThread(await fetchRecord(target.postCid, signal), target);
    if (signal.aborted) throw canceled();
    const observed = track(await pkc.createComment({ cid: target.postCid }));
    try {
      await firstUpdate(observed, signal);
      if (observed.removed || observed.deleted || observed.pendingApproval) {
        throw new DiscussionError('This discussion is removed, deleted or awaiting moderator approval.');
      }
      checkOpen();
      if (signal.aborted) throw canceled();
      return observed;
    } catch (error) {
      await stop(observed);
      throw error;
    }
  };
  const invalidateSigner = () => {
    if (!signer) return;
    signer = undefined;
    onIdentityInvalidated?.();
  };
  const savedIdentity = () => {
    checkSigningOrigin();
    let stored: string | null;
    try {
      stored = localStorage.getItem(identityStorageKey);
    } catch {
      invalidateSigner();
      throw new DiscussionError('Browser storage is unavailable. Allow local storage to use this identity.');
    }
    if (signer && signer.privateKey !== stored) invalidateSigner();
    return stored;
  };
  const requireSavedSigner = () => {
    savedIdentity();
    if (!signer) throw new DiscussionError('Reopen the form to load a saved browser identity and review its address before posting.');
    return signer;
  };
  const onStorage = (event: StorageEvent) => {
    if (event.key !== null && event.key !== identityStorageKey) return;
    // Read the latest value because several changes can be queued from another tab.
    try {
      savedIdentity();
    } catch {
      // savedIdentity already invalidated the signer when storage became unavailable.
    }
  };
  if (!isSharedGatewayPath(window.location.pathname)) window.addEventListener('storage', onStorage);
  const setIdentity = async (mode: 'preview' | 'create' | 'import', key?: string) => {
    checkOpen();
    if (sending) throw new DiscussionError('Finish or cancel the pending reply before changing identity.');
    const stored = savedIdentity();
    if (mode === 'preview' && stored === null) return '';
    if (mode === 'create' && stored !== null) {
      onIdentityInvalidated?.();
      throw new DiscussionError('A signing key was saved in another tab. Reopen the form to review its address before publishing.');
    }
    if (mode === 'preview' && signer) return signer.address;
    const seed = key ?? stored;
    const next = seed === null ? await pkc.createSigner() : await pkc.createSigner({ type: 'ed25519', privateKey: privateSeed(seed) });
    checkOpen();
    if (sending) throw new DiscussionError('Finish or cancel the pending reply before changing identity.');
    if (savedIdentity() !== stored) throw new DiscussionError('The saved identity changed. Load it again.');
    if (stored !== next.privateKey) {
      try {
        localStorage.setItem(identityStorageKey, next.privateKey);
      } catch {
        throw new DiscussionError('Browser storage is unavailable. Allow local storage to save this identity.');
      }
    }
    signer = next;
    return next.address;
  };
  const client: DiscussionClient = {
    async identity(mode) {
      try {
        return await setIdentity(mode);
      } catch (error) {
        throw safeError(error);
      }
    },
    async importIdentity(key) {
      try {
        return await setIdentity('import', key);
      } catch (error) {
        throw safeError(error);
      }
    },
    async forgetIdentity() {
      if (sending) throw new DiscussionError('Finish or cancel the pending reply before forgetting identity.');
      forgetSavedDiscussionIdentity();
      signer = undefined;
    },
    async load(options = {}) {
      const signal = combinedSignal(options.signal);
      const files = options.files && new Set(options.files);
      let thread: NativeComment | undefined;
      let snapshot: DiscussionSnapshot;
      try {
        checkOpen();
        thread = await loadThread(options.finding ? AbortSignal.any([signal, options.finding]) : signal);
        const { replies } = thread;
        snapshot = await readDiscussionReplies({
          pages: replies.pages,
          pageCids: replies.pageCids,
          childCount: thread.childCount ?? (thread.replyCount === 0 ? 0 : undefined),
          getPage: (cid, scanSignal) => bounded(replies.getPage({ cid, abortSignal: scanSignal }), scanSignal, readTimeout),
          fetchRecord,
          verifyReply: (raw, cid, scanSignal) => bounded(verifyDiscussionReply(raw, cid, target), scanSignal, readTimeout),
          wanted: files && ((text) => text.match(/\b[a-f0-9]{64}\b/g)?.some((hash) => files.has(hash)) === true),
          timeoutMs: readTimeout,
          signal,
        });
      } catch (error) {
        if (signal.aborted) throw canceled();
        throw safeError(error);
      } finally {
        if (thread) await stop(thread);
      }
      if (signal.aborted) throw canceled();
      return snapshot;
    },
    async reply(text, options) {
      const operation = new AbortController();
      const callerSignal = combinedSignal(options.signal);
      const signal = AbortSignal.any([callerSignal, operation.signal]);
      let reply: DiscussionReply;
      let publication: NativeComment | undefined;
      let preflight: NativeComment | undefined;
      let ownsSend = false;
      let publishAttempted = false;
      let cleanEvents = noError;
      try {
        checkOpen();
        validateReply(text);
        const author = requireSavedSigner().address;
        if (author !== options.expectedAuthor) throw new DiscussionError('Your signing key changed. Reopen the form to review its address before publishing.');
        if (sending) throw new DiscussionError('A reply is already pending.');
        sending = true;
        ownsSend = true;
        preflight = await loadThread(signal);
        if (preflight.locked || preflight.archived) throw new DiscussionError('This discussion is locked or archived.');
        if (signal.aborted) throw canceled();
        publication = track(
          await pkc.createComment({
            signer: requireSavedSigner(),
            communityPublicKey: target.community,
            parentCid: target.postCid,
            postCid: target.postCid,
            content: text,
          }),
        );
        const comment = publication;
        const receipt = new Promise<void>((resolve, reject) => {
          let answering = false;
          cleanEvents = () => {
            comment.removeListener('challengeverification', verification);
            comment.removeListener('challenge', challenge);
            comment.removeListener('error', error);
          };
          const error = (cause: unknown) => {
            cleanEvents();
            reject(cause);
          };
          const verification = (result: { challengeSuccess: boolean }) => {
            cleanEvents();
            if (!result.challengeSuccess || !comment.cid || comment.pendingApproval) {
              reject(
                new DiscussionError(
                  comment.pendingApproval
                    ? 'Reply is awaiting moderator approval. Refresh later before retrying.'
                    : 'The community rejected the reply. Check its rules and challenge answer.',
                ),
              );
            } else resolve();
          };
          const challenge = (value: { challenges: Record<string, { type: string; challenge: string }> }) => {
            if (answering) return error(new DiscussionError('The community sent an unsupported repeated challenge.'));
            answering = true;
            const entries = Object.entries(value.challenges).sort(([left], [right]) => Number(left) - Number(right));
            if (
              !options.onChallenge ||
              !entries.length ||
              entries.length > 16 ||
              entries.some(([, item]) => item.type !== 'text/plain' || item.challenge.length > 4096)
            ) {
              error(new DiscussionError('This community requires an unsupported challenge. Only plain text challenges are supported.'));
              return;
            }
            void bounded(
              Promise.resolve().then(() => options.onChallenge!({ prompts: entries.map(([, item]) => item.challenge) })),
              signal,
              publishTimeout,
              replyLate,
            )
              .then(async (answers) => {
                if (signal.aborted) throw canceled();
                if (answers.length !== entries.length || answers.some((answer) => typeof answer !== 'string' || answer.length > 4096)) {
                  throw new DiscussionError('Answer every challenge with up to 4,096 characters.');
                }
                requireSavedSigner();
                await comment.publishChallengeAnswers({ challengeAnswers: Object.fromEntries(entries.map(([key], index) => [key, answers[index]])) });
              })
              .catch(error);
          };
          comment.on('challengeverification', verification);
          comment.on('challenge', challenge);
          comment.on('error', error);
          Promise.resolve()
            .then(() => {
              if (signal.aborted) throw canceled();
              requireSavedSigner();
              options.onPublishAttempt?.();
              publishAttempted = true;
              return comment.publish();
            })
            .catch(error);
        });
        await bounded(receipt, signal, publishTimeout, replyLate);
        const cid = comment.cid!;
        const raw = await fetchRecord(cid, signal);
        reply = await verifyDiscussionReply(raw, cid, target);
        const receivedSignature = (JSON.parse(raw) as { signature: { signature: string } }).signature.signature;
        const sentSignature = comment.raw.pubsubMessageToPublish?.signature.signature;
        if (reply.author !== author || reply.text !== text || receivedSignature !== sentSignature)
          throw new DiscussionError('Published reply differs from the locally signed reply. Refresh before retrying.');
        checkOpen();
        if (signal.aborted) throw canceled();
      } catch (error) {
        throw safeError(error, publishAttempted ? 'publishing' : 'preflight');
      } finally {
        operation.abort();
        cleanEvents();
        if (publication) await stop(publication);
        if (preflight) await stop(preflight);
        if (ownsSend) sending = false;
      }
      if (callerSignal.aborted) throw new DiscussionError('Reply wait canceled. Refresh the thread before retrying.');
      return reply;
    },
    async close() {
      if (closed) return;
      closed = true;
      lifetime.abort();
      window.removeEventListener('storage', onStorage);
      signer = undefined;
      await Promise.allSettled([...resources].map(stop));
      await closing(pkc.destroy(), 3000);
    },
  };
  return client;
}
