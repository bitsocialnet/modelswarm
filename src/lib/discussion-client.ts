import PKC from '@pkcprotocol/pkc-js';
import { Buffer } from 'buffer';
import { CID } from 'multiformats/cid';
import { maxDiscussionReplies, type DiscussionSnapshot } from './discussion-snapshot';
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
export type DiscussionReplyOptions = DiscussionOptions & {
  onChallenge?: (challenge: DiscussionChallenge) => Promise<string[]>;
};
export type DiscussionClient = {
  load(options?: DiscussionOptions): Promise<DiscussionSnapshot>;
  identity(): Promise<string>;
  importIdentity(privateKey: string): Promise<string>;
  forgetIdentity(): Promise<void>;
  reply(text: string, options?: DiscussionReplyOptions): Promise<DiscussionReply>;
  close(): Promise<void>;
};

type NativePKC = Awaited<ReturnType<typeof PKC>>;
type NativeComment = Awaited<ReturnType<NativePKC['createComment']>>;
type NativeSigner = Awaited<ReturnType<NativePKC['createSigner']>>;
const identityStorageKey = 'modelswarm.discussion.identity.v1';
const readTimeout = 45_000;
const publishTimeout = 180_000;
const noError = () => {};

export function forgetSavedDiscussionIdentity(): void {
  try {
    localStorage.removeItem(identityStorageKey);
  } catch {
    throw new DiscussionError('Could not remove the saved browser identity.');
  }
}
const canceled = () => new DiscussionError('Discussion operation canceled.');

// Never expose a PKC error's message/details: they can include a signer, endpoint token or untrusted markup.
function safeError(error: unknown, publishing = false): Error {
  if (error instanceof DiscussionError) return error;
  const code = error && typeof error === 'object' && 'code' in error ? error.code : undefined;
  const suffix = typeof code === 'string' && /^ERR_[A-Z0-9_]{1,100}$/.test(code) ? ` (${code})` : '';
  return new DiscussionError(
    publishing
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

function privateSeed(value: string): string {
  const key = value.trim().replace(/=$/, '');
  const decoded = Buffer.from(key, 'base64');
  if (!/^[A-Za-z0-9+/]{43}$/.test(key) || decoded.byteLength !== 32 || decoded.toString('base64').replace(/=+$/, '') !== key) {
    throw new DiscussionError('Enter a base64 Ed25519 private key containing exactly 32 bytes.');
  }
  return key;
}

// Race SDK calls with cancellation/deadlines, removing every app-owned listener when settled.
function bounded<T>(work: Promise<T>, signal: AbortSignal, timeout: number, publishing = false): Promise<T> {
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
      reject(
        new DiscussionError(
          publishing ? 'Reply timed out. It may have reached the community. Refresh before retrying.' : 'Discussion timed out. Check the RPC endpoint and retry.',
        ),
      );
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

export async function connectDiscussion(endpoint: string, target: DiscussionTarget): Promise<DiscussionClient> {
  validateTarget(target);
  const url = rpcUrl(endpoint);
  // Snapshot caller-owned selectors; a UI edit must never retarget a publish already in progress.
  target = {
    ...target,
    // Older RPC nodes compare the default UnixFS CID as a string. Normalize equivalent selectors.
    postCid: CID.parse(target.postCid).toV0().toString(),
    releaseCid: CID.parse(target.releaseCid).toV0().toString(),
  };
  const initializing = PKC({
    noData: true,
    pkcRpcClientsOptions: [url],
    kuboRpcClientsOptions: [],
    pubsubKuboRpcClientsOptions: [],
    ipfsGatewayUrls: [],
    httpRoutersOptions: [],
    nameResolvers: [],
    resolveAuthorNames: false,
  });
  let pkc: NativePKC;
  try {
    pkc = await bounded(initializing, new AbortController().signal, readTimeout);
  } catch (error) {
    void initializing.then((late) => late.destroy()).catch(noError);
    throw safeError(error);
  }
  pkc.on('error', noError);
  const lifetime = new AbortController();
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
    // The SDK stops local state synchronously before its RPC unsubscribe can stall.
    try {
      await Promise.race([comment.stop(), new Promise((resolve) => setTimeout(resolve, 1500))]);
    } catch {
      /* Closing is best effort. */
    }
    resources.delete(comment);
  };
  const loadThread = async (signal: AbortSignal) => {
    await verifyDiscussionThread(await fetchRecord(target.postCid, signal), target);
    if (signal.aborted) throw canceled();
    const observed = track(await pkc.createComment({ cid: target.postCid }));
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
      if (observed.removed || observed.deleted || observed.pendingApproval) {
        throw new DiscussionError('This discussion is removed, deleted or awaiting moderator approval.');
      }
      checkOpen();
      if (signal.aborted) throw canceled();
      return observed;
    } catch (error) {
      await stop(observed);
      throw error;
    } finally {
      cleanUpdate();
    }
  };
  const setIdentity = async (key: string) => {
    checkOpen();
    if (sending) throw new DiscussionError('Finish or cancel the pending reply before changing identity.');
    const next = await pkc.createSigner({ type: 'ed25519', privateKey: privateSeed(key) });
    checkOpen();
    if (sending) throw new DiscussionError('Finish or cancel the pending reply before changing identity.');
    try {
      localStorage.setItem(identityStorageKey, next.privateKey);
    } catch {
      throw new DiscussionError('Browser storage is unavailable. Allow local storage to save this identity.');
    }
    signer = next;
    return next.address;
  };
  const client: DiscussionClient = {
    async identity() {
      try {
        checkOpen();
        if (signer) return signer.address;
        let stored: string | null;
        try {
          stored = localStorage.getItem(identityStorageKey);
        } catch {
          throw new DiscussionError('Browser storage is unavailable. Allow local storage to save this identity.');
        }
        if (stored !== null) return await setIdentity(stored);
        const created = await pkc.createSigner();
        return await setIdentity(created.privateKey);
      } catch (error) {
        throw safeError(error);
      }
    },
    async importIdentity(key) {
      try {
        return await setIdentity(key);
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
      let thread: NativeComment | undefined;
      try {
        checkOpen();
        thread = await loadThread(signal);
        const replies: DiscussionReply[] = [];
        const seen = new Set<string>();
        let page = thread.replies.pages.new;
        let next = thread.replies.pageCids.new;
        let truncated = false;
        for (let count = 0; page || next; count++) {
          if (count >= 4 || seen.size >= 100 || replies.length >= maxDiscussionReplies) {
            truncated = true;
            break;
          }
          page ??= await bounded(thread.replies.getPage({ cid: next }), signal, readTimeout);
          for (const candidate of page.comments) {
            if (seen.has(candidate.cid)) continue;
            if (seen.size >= 100 || replies.length >= maxDiscussionReplies) {
              truncated = true;
              break;
            }
            seen.add(candidate.cid);
            if (candidate.removed || candidate.deleted || ('pendingApproval' in candidate && candidate.pendingApproval)) continue;
            // Fetch failures abort the scan; invalid records cannot claim an author's identity.
            const raw = await fetchRecord(candidate.cid, signal);
            try {
              replies.push(await verifyDiscussionReply(raw, candidate.cid, target));
            } catch (error) {
              if (!(error instanceof DiscussionError)) throw error;
            }
          }
          if (truncated) break;
          next = page.nextCid ?? '';
          page = undefined;
        }
        checkOpen();
        if (signal.aborted) throw canceled();
        return { replies, truncated };
      } catch (error) {
        throw safeError(error);
      } finally {
        if (thread) await stop(thread);
      }
    },
    async reply(text, options = {}) {
      const operation = new AbortController();
      const signal = AbortSignal.any([combinedSignal(options.signal), operation.signal]);
      let publication: NativeComment | undefined;
      let preflight: NativeComment | undefined;
      let ownsSend = false;
      let cleanEvents = noError;
      try {
        checkOpen();
        validateReply(text);
        if (!signer) throw new DiscussionError('Create or import a browser identity before replying.');
        if (sending) throw new DiscussionError('A reply is already pending.');
        sending = true;
        ownsSend = true;
        const author = signer.address;
        preflight = await loadThread(signal);
        if (preflight.locked || preflight.archived) throw new DiscussionError('This discussion is locked or archived.');
        if (signal.aborted) throw canceled();
        publication = track(
          await pkc.createComment({
            signer,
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
              true,
            )
              .then(async (answers) => {
                if (signal.aborted) throw canceled();
                if (answers.length !== entries.length || answers.some((answer) => typeof answer !== 'string' || answer.length > 4096)) {
                  throw new DiscussionError('Answer every challenge with up to 4,096 characters.');
                }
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
              return comment.publish();
            })
            .catch(error);
        });
        await bounded(receipt, signal, publishTimeout, true);
        const cid = comment.cid!;
        const raw = await fetchRecord(cid, signal);
        const reply = await verifyDiscussionReply(raw, cid, target);
        const receivedSignature = (JSON.parse(raw) as { signature: { signature: string } }).signature.signature;
        const sentSignature = comment.raw.pubsubMessageToPublish?.signature.signature;
        if (reply.author !== author || reply.text !== text || receivedSignature !== sentSignature)
          throw new DiscussionError('Published reply differs from the locally signed reply. Refresh before retrying.');
        checkOpen();
        if (signal.aborted) throw canceled();
        return reply;
      } catch (error) {
        throw safeError(error, true);
      } finally {
        operation.abort();
        cleanEvents();
        if (publication) await stop(publication);
        if (preflight) await stop(preflight);
        if (ownsSend) sending = false;
      }
    },
    async close() {
      if (closed) return;
      closed = true;
      lifetime.abort();
      signer = undefined;
      await Promise.allSettled([...resources].map(stop));
      await Promise.race([pkc.destroy().catch(noError), new Promise((resolve) => setTimeout(resolve, 3000))]);
    },
  };
  return client;
}
