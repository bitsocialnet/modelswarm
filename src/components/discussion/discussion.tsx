import type { SharedThread } from '../../lib/hub';
import { initialThread, prepareReply, reportBadge, type ReportReference } from '../../lib/discussion-links';
import { Copy } from '../run-setup/run-setup';
import { SectionLink } from '../section-head/section-head';
import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import type { FormEvent, ReactNode } from 'react';
import { loadCuratedDiscussions, loadReleaseDiscussions } from '../../data/catalogue';
import type { ReleaseDiscussionSnapshot } from '../../data/catalogue';
import type { DiscussionClient, DiscussionTarget } from '../../lib/discussion-client';
import { requireAccount, shareToProfile, trustOwnKey } from '../../lib/accounts';
import { bundledByHash } from '../../lib/bundled-hub';
import { isSharedGatewayPath } from '../../lib/discussion-origin';
import { allReplies } from '../../lib/hub-feed';
import { addReply, canReadHubs, refreshAddress, useHubs } from '../../lib/hub-reader';
import { socialState, useSocialState, watchSocialState } from '../../lib/social-store';
import { LiveNotice } from '../feed/live-status';
import { prependPublishedReply, type DiscussionSnapshot } from '../../lib/discussion-snapshot';
import { formatDay } from '../../lib/day';
import { DiscussionReplies, splitThread } from './discussion-thread';
import { RunReportTable } from './run-report-table';
import { DiscussionConnection } from './discussion-connection';
import type { DiscussionPhase } from './discussion-connection';
import { DiscussionComposer } from './discussion-composer';
import type { ComposerMode, DiscussionChallengeForm } from './discussion-composer';
import { encodeRunReport, readLocalRun, readRunReport, reportStorageKey } from '../../lib/run-report';
import type { RunReportFile, RunReportInput } from '../../lib/run-report';
import { runReportDraft } from './run-report-form';
import { Bones } from '../bones/bones';
import releasePosts from '../../bones/release-posts.bones.json';
import releaseReports from '../../bones/release-reports.bones.json';
import styles from './discussion.module.css';

type ReleaseIdentity =
  | { publisher: string; releaseCid: string; page?: string; thread?: SharedThread }
  | { publisher?: never; releaseCid?: never; page: string; thread?: never };
type ReleaseLayout = ReleaseIdentity & {
  reportFile: RunReportFile;
  reportPage?: string | null;
  onThreadChange?: (target?: Pick<DiscussionTarget, 'community' | 'postCid'>) => void;
  variants?: { page: string; label: string }[];
  /** A report read from a file. It opens in the form and is not saved or posted. */
  draft?: RunReportInput;
  /** Rendered beside the conversation, such as who signed the release. A page that passes it leads with the conversation. */
  aside?: ReactNode;
  /** The pages of the model's other files. Their runs show too when the thread holds runs of many files. */
  others?: ReadonlyMap<string, string>;
};
type ChallengeAnswer = { resolve: (answers: string[]) => void; reject: (reason: Error) => void };

function ReportLink({ page }: { page: string }) {
  const [status, setStatus] = useState<'copied' | 'manual'>();
  const { protocol, origin, pathname } = window.location;
  const site = protocol === 'https:' || protocol === 'http:' ? origin + pathname : 'https://modelswarm.org/';
  const url = `${site}${page}#run-reports`;

  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setStatus('copied');
    } catch {
      setStatus('manual');
    }
  }

  return (
    <div className={styles.actions}>
      <button className='button button-small' type='button' onClick={() => void copy()}>
        Copy report link
      </button>
      <Copy text={reportBadge(page)}>Copy Markdown badge</Copy>
      <span role='status'>{status === 'copied' ? 'Link copied.' : status === 'manual' ? 'Select and copy the link.' : ''}</span>
      {status === 'manual' && <input aria-label='Link to run reports' readOnly value={url} onFocus={(event) => event.target.select()} />}
    </div>
  );
}

function refreshedStatus({ truncated }: DiscussionSnapshot) {
  return truncated ? 'Some replies could not be checked. Showing verified replies only.' : '';
}

// Run reports and the conversation. One component keeps the connection, identity and drafts that both
// the report form and the reply form use.
export function ReleaseDiscussion(props: ReleaseLayout) {
  const { sha256, pieces_root, quantization } = props.reportFile;
  return (
    <DiscussionWorkspace
      key={`${props.publisher}:${props.releaseCid}:${props.thread?.community}:${props.thread?.post}:${sha256}:${pieces_root}:${quantization}`}
      {...props}
    />
  );
}

function DiscussionWorkspace({ publisher, releaseCid, reportFile, page, reportPage, thread, onThreadChange, variants, draft, aside, others }: ReleaseLayout) {
  const { sha256, pieces_root, quantization } = reportFile;
  const [snapshots, setSnapshots] = useState<ReleaseDiscussionSnapshot[] | null>(null);
  const [snapshotError, setSnapshotError] = useState(false);
  const [sourceChoice, setSource] = useState<string | null>(null);
  const source = sourceChoice ?? initialThread(snapshots, thread);
  const openSnapshots = useEffectEvent((threads: ReleaseDiscussionSnapshot[]) => {
    setSnapshots(threads);
    if (!thread && sourceChoice === null) onThreadChange?.(threads[0]);
  });

  useEffect(() => {
    let active = true;
    const load = publisher === undefined ? loadCuratedDiscussions({ sha256, pieces_root, quantization }) : loadReleaseDiscussions(publisher, releaseCid);
    void load.then(
      (result) => {
        if (active) openSnapshots(result);
      },
      () => {
        if (active) {
          setSnapshotError(true);
          setSnapshots([]);
        }
      },
    );
    return () => {
      active = false;
    };
  }, [publisher, releaseCid, sha256, pieces_root, quantization]);

  const [community, setCommunity] = useState(thread?.community ?? '');
  const [postCid, setPostCid] = useState(thread?.post ?? '');
  const [endpoint, setEndpoint] = useState('');
  const [connected, setConnected] = useState(false);
  const [live, setLive] = useState<DiscussionSnapshot | null>(null);
  // null blocks publication until the composer has checked the saved key. An empty
  // address means the check confirmed that Publish can create a fresh local key.
  const [identity, setIdentity] = useState<string | null>(null);
  const [privateKey, setPrivateKey] = useState('');
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [question, setQuestion] = useState<ReportReference>();
  const draftKey = question?.cid ?? 'reply';
  const text = drafts[draftKey] ?? '';
  const setText = (value: string) => setDrafts((previous) => ({ ...previous, [draftKey]: value }));
  const [mode, setMode] = useState<ComposerMode>(draft ? 'report' : null);
  const { hash, key: visit } = useLocation();
  const { live: checkOnOpen } = useSocialState();
  const { read, address: you } = useHubs();
  const sharedGateway = isSharedGatewayPath(window.location.pathname);
  const storageKey = reportStorageKey(reportFile.sha256);
  const listed = bundledByHash.get(reportFile.sha256)?.file;
  const [saved, setSaved] = useState(() => {
    if (sharedGateway) return null;
    try {
      return readRunReport(localStorage.getItem(storageKey) ?? '', reportFile);
    } catch {
      return null;
    }
  });
  const [reportDraft, setReportDraft] = useState(() => runReportDraft(draft ?? saved ?? undefined));
  const [phase, setPhase] = useState<DiscussionPhase>('idle');
  const [status, setStatus] = useState(draft ? 'Check each field before you share it. Nothing has been published.' : '');
  const [error, setError] = useState('');
  const [challenge, setChallenge] = useState<DiscussionChallengeForm | null>(null);
  const client = useRef<DiscussionClient | null>(null);
  const operation = useRef<AbortController | null>(null);
  const publication = useRef<'preflight' | 'attempted' | null>(null);
  const generation = useRef(0);
  const challengeAnswer = useRef<ChallengeAnswer | null>(null);
  const challengeInput = useRef<HTMLInputElement | null>(null);
  const replyInput = useRef<HTMLTextAreaElement | null>(null);
  const selected = source === 'custom' ? undefined : snapshots?.[Number(source)];
  // Imports can be discussed only through an exported, signed release for this file.
  const target: DiscussionTarget | null = selected
    ? { publisher: selected.publisher, releaseCid: selected.releaseCid, community: selected.community, postCid: selected.postCid }
    : publisher !== undefined
      ? { publisher, releaseCid, community: community.trim(), postCid: postCid.trim() }
      : null;
  const linked = target !== null;
  // The shared thread holds runs of many files, so this page shows only those of its own.
  const open = selected !== undefined && selected.releaseCid === undefined;
  const files = open ? [sha256, ...(others?.keys() ?? [])] : undefined;
  const busy = phase !== 'idle';
  // Reading takes seconds, so writing goes on meanwhile. Only a post or a key change on its way holds the forms.
  const sending = phase === 'posting' || phase === 'reporting' || phase === 'identity';
  const awaitingChallenge = challenge !== null;
  const online = connected && live !== null;
  const canPost = online && !sharedGateway;
  const allowPublic = selected?.publicThread === true;

  const reviewRun = useEffectEvent((event: Event) => {
    if (!(event instanceof CustomEvent) || publication.current) return;
    const report = readLocalRun(event.detail, reportFile);
    if (!report) {
      setError('These measurements do not match this model file.');
      return;
    }
    setError('');
    setPrivateKey('');
    setReportDraft(runReportDraft(report));
    setQuestion(undefined);
    setMode('report');
    setStatus('Review these local measurements before sharing. Nothing has been published.');
  });

  useEffect(() => {
    const activeClient = client.current;
    if (!canPost || !mode || !activeClient) return;
    let active = true;
    void activeClient.identity('preview').then(
      (address) => {
        if (active) setIdentity(address);
      },
      (cause: unknown) => {
        if (active) setError(cause instanceof Error ? cause.message : 'Could not check the saved signing key.');
      },
    );
    return () => {
      active = false;
    };
  }, [mode, canPost]);

  useEffect(() => {
    if (awaitingChallenge) challengeInput.current?.focus();
  }, [awaitingChallenge]);

  // Links from the feed open a form directly.
  const openForm = useEffectEvent((form: ComposerMode) => {
    if (!sending && mode !== form) changeMode(form);
  });
  useEffect(() => {
    if (hash === '#share-run') openForm('report');
    if (hash === '#write-reply') openForm('reply');
  }, [hash, visit]);

  // A public thread refreshes itself once, after the page has painted, unless the reader turned that off.
  const [opened, setOpened] = useState(false);
  const checkNow = useEffectEvent(() => {
    setOpened(true);
    if (!connected && !live && !busy && !endpoint) void connect();
  });
  const checksItself = allowPublic && checkOnOpen && canReadHubs;
  useEffect(() => {
    if (!checksItself) return;
    const timer = window.setTimeout(checkNow, 500);
    return () => window.clearTimeout(timer);
  }, [checksItself]);
  // Turning live posts off also leaves the public peers. A node the reader chose, and a post on its way, stay.
  const leavePeers = useEffectEvent(() => {
    if (endpoint || sending || (!connected && !busy)) return;
    clearSession();
    setStatus('Disconnected. You’re reading the saved copy.');
  });
  // Following someone, here or in another tab, is not turning them off: a typed key and a manual connection stay.
  useEffect(() => {
    let was = socialState().live;
    return watchSocialState(() => {
      const now = socialState().live;
      if (was && !now) leavePeers();
      was = now;
    });
  }, []);

  useEffect(() => {
    const review = (event: Event) => reviewRun(event);
    window.addEventListener('modelswarm:review-report', review);
    return () => {
      window.removeEventListener('modelswarm:review-report', review);
      generation.current += 1;
      operation.current?.abort();
      challengeAnswer.current?.reject(new Error('Cancelled.'));
      if (client.current) void client.current.close().catch(() => {});
      client.current = null;
    };
  }, []);

  function changeMode(value: ComposerMode, report?: ReportReference) {
    setPrivateKey('');
    if (mode !== value) setIdentity(null);
    setQuestion(report);
    setMode(value);
    setError('');
  }

  function clearSession() {
    generation.current += 1;
    operation.current?.abort();
    operation.current = null;
    publication.current = null;
    challengeAnswer.current?.reject(new Error('Cancelled.'));
    challengeAnswer.current = null;
    setChallenge(null);
    const previous = client.current;
    client.current = null;
    if (previous) void previous.close().catch(() => {});
    setConnected(false);
    setLive(null);
    setIdentity(null);
    setPrivateKey('');
    setPhase('idle');
    setError('');
  }

  function disconnect() {
    const wasPosting = publication.current === 'attempted';
    clearSession();
    setEndpoint('');
    if (mode === 'reply') changeMode(null);
    setStatus(
      wasPosting
        ? 'Disconnected. A reply already sent may still be published. Reconnect and refresh before trying again.'
        : 'Disconnected. RPC credentials are cleared. Your saved local identity stays in this browser.',
    );
  }

  async function connect(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault();
    if (busy || !target) return;
    clearSession();
    const current = generation.current;
    const controller = new AbortController();
    operation.current = controller;
    setPhase('connecting');
    setStatus('Connecting to Bitsocial…');
    const usePeers = allowPublic && !endpoint.trim();
    // The limit is for finding the thread. A long one may take more time to read, and keeps the replies it got to.
    const within = (limit: number) => AbortSignal.any([controller.signal, AbortSignal.timeout(limit)]);
    try {
      const { connectDiscussion } = await import('../../lib/discussion-client');
      if (generation.current !== current) return;
      const next = await connectDiscussion(
        usePeers ? null : endpoint.trim(),
        target,
        () => {
          if (generation.current !== current) return;
          setIdentity(null);
          setStatus('Your signing key changed in another tab. Close and reopen the form to review the new address.');
        },
        controller.signal,
      );
      if (generation.current !== current) {
        await next.close();
        return;
      }
      client.current = next;
      setConnected(true);
      setPhase('loading');
      setStatus('Checking signatures…');
      const result = await next.load({ signal: controller.signal, finding: usePeers ? within(20_000) : undefined, files });
      if (generation.current !== current) return;
      setLive(result);
      onThreadChange?.(target);
      setStatus(refreshedStatus(result));
    } catch (cause) {
      if (generation.current !== current) return;
      const previous = client.current;
      client.current = null;
      if (previous) void previous.close().catch(() => {});
      setConnected(false);
      if (usePeers) {
        setStatus('Looking for signed replies through an IPFS gateway…');
        try {
          const { readPublicGateway } = await import('../../lib/discussion-client');
          if (generation.current !== current) return;
          const result = await readPublicGateway(target, controller.signal, files, within(15_000));
          if (generation.current !== current) return;
          setLive(result);
          onThreadChange?.(target);
          setStatus(refreshedStatus(result));
          return;
        } catch {
          if (generation.current !== current) return;
        }
      } else {
        setError(cause instanceof Error ? cause.message : 'Could not connect to that node.');
      }
      setStatus('Live replies are unavailable. Try again or choose a different connection.');
    } finally {
      if (generation.current === current) {
        operation.current = null;
        setPhase('idle');
      }
    }
  }

  async function refresh() {
    const currentClient = client.current;
    if (!currentClient || busy) return;
    const current = generation.current;
    const controller = new AbortController();
    operation.current = controller;
    setPhase('loading');
    setError('');
    setStatus('Refreshing verified replies…');
    try {
      const result = await currentClient.load({ signal: controller.signal, files });
      if (generation.current !== current) return;
      setLive(result);
      setStatus(refreshedStatus(result));
    } catch (cause) {
      if (generation.current !== current) return;
      setError(cause instanceof Error ? cause.message : 'Refresh failed. Try again or disconnect to read the bundled snapshot.');
      setStatus('Refresh failed. The last successfully checked replies remain visible.');
    } finally {
      if (generation.current === current) {
        operation.current = null;
        setPhase('idle');
      }
    }
  }

  async function importIdentity(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const currentClient = client.current;
    if (!currentClient || busy) return;
    const key = privateKey.trim();
    setPrivateKey('');
    const current = generation.current;
    setPhase('identity');
    setError('');
    try {
      const address = await currentClient.importIdentity(key);
      await trustOwnKey(address);
      void refreshAddress();
      if (generation.current !== current) return;
      setIdentity(address);
      setStatus('Identity imported and saved in this browser. The private key was cleared from the form.');
    } catch (cause) {
      if (generation.current !== current) return;
      setError(cause instanceof Error ? cause.message : 'Could not import that identity. Check the private key and try again.');
    } finally {
      if (generation.current === current) setPhase('idle');
    }
  }

  async function forgetIdentity() {
    const currentClient = client.current;
    if (busy) return;
    if (
      !window.confirm(
        'Forget the identity saved on this site? If this is your only copy, you will lose access to this signing key. Published replies will remain public.',
      )
    )
      return;
    const current = generation.current;
    setPhase('identity');
    setError('');
    try {
      if (currentClient) await currentClient.forgetIdentity();
      else {
        const { forgetSavedDiscussionIdentity } = await import('../../lib/discussion-client');
        if (generation.current !== current) return;
        forgetSavedDiscussionIdentity();
      }
      void refreshAddress();
      if (generation.current !== current) return;
      setIdentity('');
      setPrivateKey('');
      setStatus('Saved identity forgotten. Replies already published remain public.');
    } catch (cause) {
      if (generation.current !== current) return;
      setError(cause instanceof Error ? cause.message : 'Could not forget the saved identity. Try again.');
    } finally {
      if (generation.current === current) setPhase('idle');
    }
  }

  async function publish(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (reply.error) {
      setError(reply.error);
      replyInput.current?.focus();
      return;
    }
    if (await publishContent(reply.content, 'reply')) {
      setText('');
      setQuestion(undefined);
    }
  }

  function deleteRun() {
    try {
      if (!sharedGateway) localStorage.removeItem(storageKey);
      setSaved(null);
      setStatus('Removed the saved copy. The form is still open.');
      setError('');
    } catch {
      setError('Could not remove this saved run. Check your browser’s storage settings.');
    }
  }

  async function publishReport(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (publication.current) return;
    const submitter = (event.nativeEvent as SubmitEvent).submitter;
    const publish = submitter instanceof HTMLButtonElement && submitter.value === 'publish';
    let content: string;
    try {
      if (!reportDraft.verdict) throw new Error('Select a run outcome.');
      const input: RunReportInput = {
        hardware: reportDraft.hardware,
        runtime: reportDraft.runtime,
        verdict: reportDraft.verdict,
        context_tokens: reportDraft.context_tokens === '' ? undefined : Number(reportDraft.context_tokens),
        prompt_tokens_per_second: reportDraft.prompt_tokens_per_second === '' ? undefined : Number(reportDraft.prompt_tokens_per_second),
        generation_tokens_per_second: reportDraft.generation_tokens_per_second === '' ? undefined : Number(reportDraft.generation_tokens_per_second),
        peak_memory_gib: reportDraft.peak_memory_gib === '' ? undefined : Number(reportDraft.peak_memory_gib),
        note: reportDraft.note.trim() || undefined,
        profile: reportDraft.profile,
      };
      content = encodeRunReport(input, reportFile);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Check the run-report fields and try again.');
      return;
    }
    if (!publish) {
      try {
        if (!sharedGateway) localStorage.setItem(storageKey, content);
        setSaved(readRunReport(content, reportFile));
        setStatus(sharedGateway ? 'Kept until you leave this page. Nothing has been published.' : 'Saved on this device. Nothing has been published.');
        setError('');
      } catch {
        setError('Could not save this run. Check your browser’s storage settings.');
      }
      return;
    }
    if (await publishContent(content, 'report')) setReportDraft(runReportDraft(saved ?? undefined));
  }

  async function publishContent(content: string, kind: 'reply' | 'report'): Promise<boolean> {
    const currentClient = client.current;
    if (!currentClient || !canPost || busy || publication.current || identity === null) return false;
    let signer = identity;
    // Someone who posts through their own node needs no account.
    if (import.meta.env.VITE_ACCOUNT_SERVICE && !endpoint.trim()) {
      const opened = generation.current;
      try {
        if (!(await requireAccount('post'))) return false;
        if (generation.current !== opened || publication.current) {
          setStatus('Your draft is kept. Connect again to publish it.');
          return false;
        }
        signer = await currentClient.identity('preview');
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : 'Sign-up could not open. Your draft is kept, so try again.');
        return false;
      }
    }
    publication.current = 'preflight';
    const current = generation.current;
    const controller = new AbortController();
    operation.current = controller;
    setPhase(kind === 'report' ? 'reporting' : 'posting');
    setError('');
    setStatus(kind === 'report' ? 'Signing and publishing your public run report…' : 'Signing and publishing your public reply…');
    try {
      // A returning user signs only with the address already shown in the composer.
      const author = signer || (await currentClient.identity('create'));
      if (generation.current !== current || controller.signal.aborted) return false;
      setIdentity(author);
      const reply = await currentClient.reply(content, {
        expectedAuthor: author,
        signal: controller.signal,
        onPublishAttempt: () => {
          publication.current = 'attempted';
        },
        onChallenge: ({ prompts }) =>
          new Promise<string[]>((resolve, reject) => {
            if (generation.current !== current || controller.signal.aborted) {
              reject(new Error('Cancelled.'));
              return;
            }
            challengeAnswer.current = { resolve, reject };
            setChallenge({ prompts, answers: prompts.map(() => '') });
            setStatus('The community requires a challenge answer before it accepts your reply.');
          }),
      });
      if (generation.current !== current) return false;
      setLive((previous) => (previous ? prependPublishedReply(previous, reply) : previous));
      if (target) {
        addReply(target.postCid, reply);
        void shareToProfile({ cid: reply.cid, hub: target.community });
      }
      setMode(null);
      setPrivateKey('');
      setStatus(kind === 'report' ? 'Run report published and verified.' : 'Reply published and verified.');
      return true;
    } catch (cause) {
      if (generation.current !== current) return false;
      setError(cause instanceof Error ? cause.message : 'The reply could not be verified. Refresh the thread before trying again.');
      setStatus(publication.current === 'preflight' ? 'Your draft is kept.' : 'Your draft is kept. Refresh before publishing again.');
      return false;
    } finally {
      if (generation.current === current) {
        operation.current = null;
        publication.current = null;
        challengeAnswer.current = null;
        setChallenge(null);
        setPhase('idle');
      }
    }
  }

  function answerChallenge(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!challenge) return;
    challengeAnswer.current?.resolve(challenge.answers);
    challengeAnswer.current = null;
    setChallenge(null);
    setStatus('Checking your challenge answer…');
  }

  // The feed may have read this thread already, with newer replies than the saved copy.
  const recent = selected && read(selected.community)?.threads.find(({ cid }) => cid === selected.postCid);
  const known = selected && { ...selected, replies: recent ? allReplies(recent, selected.replies) : selected.replies };
  const { rows, posts } = splitThread(
    open && live ? { ...live, replies: allReplies({ replies: live.replies, partial: live.truncated }, known!.replies) } : live,
    known,
    releaseCid,
    reportFile,
  );
  if (saved) rows.push({ key: 'saved-run', report: saved, source: sharedGateway ? 'Private, in memory' : 'Private, on this device', origin: 'private' });
  const reply = prepareReply(text, question, live ? rows : []);
  const composer = {
    question: question && { citation: reply.citation, confirmed: reply.confirmed },
    checkPeers: allowPublic && !endpoint,
    identity,
    privateKey,
    text,
    phase,
    challenge,
    replyInput,
    challengeInput,
    mode,
    canPost,
    sharedGateway,
    saved,
    onRestore: () => {
      if (saved) setReportDraft(runReportDraft(saved));
    },
    onForget: deleteRun,
    onImportIdentity: importIdentity,
    onPrivateKeyChange: setPrivateKey,
    onTextChange: setText,
    onPublish: publish,
    onAnswerChallenge: answerChallenge,
    onDisconnect: disconnect,
    reportFile,
    discussionHref: linked ? `${page ?? '#/release'}#discussion-title` : undefined,
    reportDraft,
    onReportChange: setReportDraft,
    onPublishReport: publishReport,
    onChallengeAnswer: (index: number, value: string) =>
      setChallenge((previous) =>
        previous ? { ...previous, answers: previous.answers.map((answer, answerIndex) => (answerIndex === index ? value : answer)) } : previous,
      ),
  };
  const messages = (
    <>
      <p className={styles.status} role='status'>
        {status}
      </p>
      {error ? (
        <p className={styles.error} role='alert'>
          {error}
        </p>
      ) : null}
    </>
  );

  const addDisabled = sending;

  function askAuthor(report: ReportReference) {
    changeMode('reply', report);
    requestAnimationFrame(() => {
      const field = replyInput.current;
      field?.focus({ preventScroll: true });
      field?.form?.scrollIntoView({ behavior: 'instant', block: 'center' });
    });
  }

  function shareRun() {
    changeMode('report');
    requestAnimationFrame(() => document.getElementById('run-report-hardware')?.focus());
  }

  const reports = (
    <section className={`${styles.discussion} ${styles.reports}`} aria-labelledby='run-reports'>
      <div className={styles.heading}>
        <div className={styles.threadHeading}>
          <h2 id='run-reports'>
            <SectionLink target='run-reports' page={page}>
              Run reports
            </SectionLink>
          </h2>
          {reportPage !== null && <ReportLink key={reportPage} page={reportPage ?? page ?? '#/release'} />}
        </div>
        <p>
          {variants ? null : `${quantization} · `}
          {snapshots !== null && !linked ? 'Save a private run for this file. No signed discussion is linked yet.' : 'Hardware and performance are self-reported.'}
          {saved && !sharedGateway && listed?.piecesRoot === reportFile.pieces_root && listed.quantization === quantization && (
            <>
              {' '}
              <a href='#/runs?view=mine'>Compare saved runs</a>
            </>
          )}
        </p>
        {variants && (
          <nav className={styles.variants} aria-label='Filter run reports by quantization'>
            {variants.map((variant) => (
              <a key={variant.page} href={`${variant.page}#run-reports`} aria-current={page === variant.page ? 'page' : undefined}>
                {variant.label}
              </a>
            ))}
          </nav>
        )}
      </div>
      {snapshotError ? (
        <p className={styles.error} role='alert'>
          The saved discussion could not be opened. Try reloading this page.
        </p>
      ) : null}
      <Bones name='release-reports' bones={releaseReports} loading={snapshots === null} label='Loading reports…'>
        <RunReportTable
          page={page ?? '#/release'}
          rows={rows}
          unread={!target ? undefined : live ? (live.truncated ? 'partial' : undefined) : busy || (checksItself && !opened) ? 'checking' : 'offline'}
          file={reportFile}
          addLabel={mode === 'report' ? 'Close' : saved ? 'Review saved run' : 'Add your run'}
          addExpanded={mode === 'report'}
          addDisabled={addDisabled}
          onAdd={() => changeMode(mode === 'report' ? null : 'report')}
          onAsk={sending || open ? undefined : askAuthor}
        >
          {mode === 'report' && (
            <div className={styles.reportForm} id='share-run'>
              {messages}
              <DiscussionComposer scope='report' {...composer} />
            </div>
          )}
        </RunReportTable>
      </Bones>
    </section>
  );
  // Offering the check for the moment before it starts by itself would make the page jump.
  const offerCheck = !online && allowPublic && !endpoint && !busy && (opened || !checksItself);
  const otherRuns = open ? posts.filter(({ report, other }) => report && other && others?.has(other.sha256)) : [];
  const conversation = linked && (
    <div className={aside ? styles.lead : styles.talk}>
      <section className={styles.discussion} aria-labelledby='discussion-title'>
        <div className={styles.threadHeading}>
          <h2 id='discussion-title'>
            <SectionLink target='discussion-title' page={page}>
              {open ? 'Signed runs of this file' : 'Conversation'}
            </SectionLink>
          </h2>
          {online && (
            <button className='button button-small' type='button' onClick={() => void refresh()} disabled={busy}>
              {phase === 'loading' ? 'Refreshing…' : 'Refresh'}
            </button>
          )}
        </div>
        {snapshots === null ? (
          <p>Opening the saved discussion…</p>
        ) : open ? (
          <p>
            This file has no thread of its own, so its runs go to one public thread in the ModelSwarm community.{' '}
            {posts.some(({ report, other }) => report && !other)
              ? 'Hardware and performance are reported by each author.'
              : live && !live.truncated
                ? 'Nobody has posted a run of this exact file yet.'
                : 'No run of this exact file has loaded so far.'}
          </p>
        ) : online ? (
          <p>Each reply is signed by its author. Hardware and performance are what they reported.</p>
        ) : live ? (
          <p>Each reply is signed by its author. These came through a read-only gateway.{!sharedGateway && ' Connect to peers to post.'}</p>
        ) : selected ? (
          <p>
            You’re reading a saved copy{selected.observedAt ? ` from ${formatDay(selected.observedAt)}` : ''}.{' '}
            {busy || (checksItself && !opened) ? null : allowPublic ? 'Live replies may have changed.' : 'Choose a node in discussion settings to read new replies.'}
          </p>
        ) : thread && community === thread.community && postCid === thread.post ? (
          <p>Open discussion settings to verify the linked community post and read its replies.</p>
        ) : (
          <p>No discussion is linked to this copy. Save a private run here or connect to a community in discussion settings.</p>
        )}
        {offerCheck && <p id='discussion-privacy'>Checking live replies connects to public peers, who can see your IP address.</p>}
        {allowPublic && <LiveNotice />}
        {sharedGateway && (
          <p id='discussion-signing-warning'>This gateway shares storage between sites. Open a trusted site or an isolated IPFS subdomain to sign posts.</p>
        )}
        <div className={styles.actions}>
          {!open && (canPost || question || !sharedGateway) && (
            <button
              type='button'
              className={mode === 'reply' ? 'button' : 'button button-create'}
              aria-expanded={mode === 'reply'}
              onClick={() => changeMode(mode === 'reply' ? null : 'reply')}
              disabled={sending}
            >
              {mode === 'reply' ? 'Close' : 'Write a reply'}
            </button>
          )}
          <button type='button' className='button' onClick={shareRun} disabled={addDisabled}>
            Share your run
          </button>
          {offerCheck && (
            <button id='check-live-replies' className='button' type='button' onClick={() => void connect()} aria-describedby='discussion-privacy'>
              Check live replies
            </button>
          )}
        </div>
        {mode !== 'report' && messages}
        <DiscussionComposer scope='reply' {...composer} />
        <Bones name='release-posts' bones={releasePosts} loading={snapshots === null} label='Loading replies…'>
          <DiscussionReplies
            posts={open ? posts.filter(({ report, other }) => report && !other) : posts}
            publisher={target?.publisher}
            you={you}
            onAsk={open ? null : sending ? undefined : askAuthor}
          />
          {otherRuns.length > 0 && (
            <>
              <h3>Runs of this model’s other files</h3>
              <DiscussionReplies posts={otherRuns} you={you} onAsk={null} pages={others} />
            </>
          )}
        </Bones>
        <DiscussionConnection
          allowCustom={publisher !== undefined}
          snapshots={snapshots ?? []}
          source={source}
          community={community}
          postCid={postCid}
          endpoint={endpoint}
          connected={connected}
          phase={phase}
          onSourceChange={(value) => {
            if (mode === 'reply') changeMode(null);
            setSource(value);
            onThreadChange?.(value === 'custom' ? undefined : snapshots?.[Number(value)]);
            setLive(null);
            setStatus('');
            setError('');
          }}
          onCommunityChange={(value) => {
            setSource('custom');
            setCommunity(value);
            onThreadChange?.();
          }}
          onPostCidChange={(value) => {
            setSource('custom');
            setPostCid(value);
            onThreadChange?.();
          }}
          onEndpointChange={setEndpoint}
          onConnect={connect}
          onDisconnect={disconnect}
          onForgetIdentity={sharedGateway ? undefined : forgetIdentity}
        />
      </section>
      {aside}
    </div>
  );

  return aside ? (
    <>
      {conversation}
      {reports}
    </>
  ) : (
    <>
      {reports}
      {conversation}
    </>
  );
}
