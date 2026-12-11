import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { loadReleaseDiscussions } from '../../data/catalogue';
import type { ReleaseDiscussionSnapshot } from '../../data/catalogue';
import type { DiscussionClient, DiscussionTarget } from '../../lib/discussion-client';
import { prependPublishedReply, type DiscussionSnapshot } from '../../lib/discussion-snapshot';
import { DiscussionThread } from './discussion-thread';
import { DiscussionConnection } from './discussion-connection';
import type { DiscussionPhase } from './discussion-connection';
import { DiscussionComposer } from './discussion-composer';
import type { DiscussionChallengeForm } from './discussion-composer';
import { encodeRunReport } from '../../lib/run-report';
import type { RunReportFile, RunReportInput } from '../../lib/run-report';
import { emptyRunReportDraft } from './run-report-form';
import styles from './discussion.module.css';

type ReleaseIdentity = Pick<DiscussionTarget, 'publisher' | 'releaseCid'> & { reportFile: RunReportFile };
type ChallengeAnswer = { resolve: (answers: string[]) => void; reject: (reason: Error) => void };

function refreshedStatus({ truncated }: DiscussionSnapshot) {
  return truncated ? 'Thread refreshed with a partial list of verified replies.' : 'Thread refreshed. Release association and reply signatures checked.';
}

export function ReleaseDiscussion({ publisher, releaseCid, reportFile }: ReleaseIdentity) {
  const [snapshots, setSnapshots] = useState<ReleaseDiscussionSnapshot[] | null>(null);
  const [snapshotError, setSnapshotError] = useState(false);

  useEffect(() => {
    let active = true;
    void loadReleaseDiscussions(publisher, releaseCid).then(
      (result) => {
        if (active) setSnapshots(result);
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
  }, [publisher, releaseCid]);

  return (
    <section className={styles.discussion} aria-labelledby='discussion-title'>
      <h2 id='discussion-title'>Discussion</h2>
      <p>Replies to this signed release live in a Bitsocial hub. Choose your own RPC node to read the thread and publish a reply.</p>
      {snapshotError ? (
        <p className={styles.error} role='alert'>
          The bundled discussion could not be read. You can still connect to a hub below.
        </p>
      ) : null}
      {snapshots === null ? (
        <p role='status'>Reading bundled discussion…</p>
      ) : (
        <DiscussionWorkspace publisher={publisher} releaseCid={releaseCid} reportFile={reportFile} snapshots={snapshots} snapshotUnavailable={snapshotError} />
      )}
    </section>
  );
}

function DiscussionWorkspace({
  publisher,
  releaseCid,
  snapshots,
  snapshotUnavailable,
  reportFile,
}: ReleaseIdentity & { snapshots: ReleaseDiscussionSnapshot[]; snapshotUnavailable: boolean }) {
  const [source, setSource] = useState(snapshots.length ? '0' : 'custom');
  const [community, setCommunity] = useState('');
  const [postCid, setPostCid] = useState('');
  const [endpoint, setEndpoint] = useState('');
  const [connected, setConnected] = useState(false);
  const [live, setLive] = useState<DiscussionSnapshot | null>(null);
  const [identity, setIdentity] = useState('');
  const [privateKey, setPrivateKey] = useState('');
  const [text, setText] = useState('');
  const [reportDraft, setReportDraft] = useState(emptyRunReportDraft);
  const [phase, setPhase] = useState<DiscussionPhase>('idle');
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [challenge, setChallenge] = useState<DiscussionChallengeForm | null>(null);
  const client = useRef<DiscussionClient | null>(null);
  const operation = useRef<AbortController | null>(null);
  const publication = useRef<'preflight' | 'attempted' | null>(null);
  const generation = useRef(0);
  const challengeAnswer = useRef<ChallengeAnswer | null>(null);
  const challengeInput = useRef<HTMLInputElement | null>(null);
  const replyInput = useRef<HTMLTextAreaElement | null>(null);
  const selected = source === 'custom' ? undefined : snapshots[Number(source)];
  const target: DiscussionTarget = { publisher, releaseCid, community: selected?.community ?? community.trim(), postCid: selected?.postCid ?? postCid.trim() };
  const busy = phase !== 'idle';
  const awaitingChallenge = challenge !== null;

  useEffect(() => {
    if (awaitingChallenge) challengeInput.current?.focus();
  }, [awaitingChallenge]);

  useEffect(
    () => () => {
      generation.current += 1;
      operation.current?.abort();
      challengeAnswer.current?.reject(new Error('Cancelled.'));
      if (client.current) void client.current.close().catch(() => {});
    },
    [],
  );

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
    setIdentity('');
    setPrivateKey('');
    setPhase('idle');
    setError('');
  }

  function disconnect() {
    const wasPosting = publication.current === 'attempted';
    clearSession();
    setEndpoint('');
    setStatus(
      wasPosting
        ? 'Disconnected. A reply already sent may still be published. Reconnect and refresh before trying again.'
        : 'Disconnected. RPC credentials are cleared. Your saved local identity stays in this browser.',
    );
  }

  async function connect(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    clearSession();
    const current = generation.current;
    const controller = new AbortController();
    operation.current = controller;
    setPhase('connecting');
    setStatus('Connecting to your RPC node…');
    try {
      const { connectDiscussion } = await import('../../lib/discussion-client');
      if (generation.current !== current) return;
      const next = await connectDiscussion(endpoint.trim(), target, () => {
        if (generation.current !== current) return;
        setIdentity('');
        setStatus('The saved identity changed. Create or load an identity to sign replies.');
      });
      if (generation.current !== current) {
        await next.close();
        return;
      }
      client.current = next;
      setConnected(true);
      setPhase('loading');
      setStatus('Checking the hub crosspost and its replies…');
      const result = await next.load({ signal: controller.signal });
      if (generation.current !== current) return;
      setLive(result);
      setStatus(refreshedStatus(result));
    } catch (cause) {
      if (generation.current !== current) return;
      const previous = client.current;
      client.current = null;
      if (previous) void previous.close().catch(() => {});
      setConnected(false);
      setError(cause instanceof Error ? cause.message : 'Could not connect. Check the RPC URL and hub crosspost, then try again.');
      setStatus('The live thread is unavailable. Any bundled snapshot remains visible.');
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
      const result = await currentClient.load({ signal: controller.signal });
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

  async function createIdentity() {
    const currentClient = client.current;
    if (!currentClient || busy) return;
    const current = generation.current;
    setPhase('identity');
    setError('');
    try {
      const address = await currentClient.identity();
      if (generation.current !== current) return;
      setIdentity(address);
      setStatus('Local identity ready. Its private key is saved only in this browser and is never sent to the RPC node.');
    } catch (cause) {
      if (generation.current !== current) return;
      setError(cause instanceof Error ? cause.message : 'Could not create a browser identity. Try again.');
    } finally {
      if (generation.current === current) setPhase('idle');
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
    if (!text.trim()) {
      setError('Write a reply before publishing.');
      replyInput.current?.focus();
      return;
    }
    if (new TextEncoder().encode(text.trim()).length > 4096) {
      setError('Your reply exceeds 4,096 UTF-8 bytes. Shorten it before publishing.');
      replyInput.current?.focus();
      return;
    }
    if (await publishContent(text.trim(), 'reply')) setText('');
  }

  async function publishReport(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || publication.current) return;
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
      };
      content = encodeRunReport(input, reportFile);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Check the run-report fields and try again.');
      return;
    }
    if (await publishContent(content, 'report')) setReportDraft(emptyRunReportDraft());
  }

  async function publishContent(content: string, kind: 'reply' | 'report'): Promise<boolean> {
    const currentClient = client.current;
    if (!currentClient || !identity || !live || busy || publication.current) return false;
    publication.current = 'preflight';
    const current = generation.current;
    const controller = new AbortController();
    operation.current = controller;
    setPhase(kind === 'report' ? 'reporting' : 'posting');
    setError('');
    setStatus(kind === 'report' ? 'Signing and publishing your public run report…' : 'Signing and publishing your public reply…');
    try {
      const reply = await currentClient.reply(content, {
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
            setStatus('The hub requires a challenge answer before it accepts your reply.');
          }),
      });
      if (generation.current !== current) return false;
      setLive((previous) => (previous ? prependPublishedReply(previous, reply) : previous));
      setStatus(kind === 'report' ? 'Run report published and read back with its signature verified.' : 'Reply published and read back with its signature verified.');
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

  return (
    <>
      <DiscussionThread live={live} snapshot={selected} target={target} reportFile={reportFile} snapshotUnavailable={snapshotUnavailable} />
      <DiscussionConnection
        snapshots={snapshots}
        source={source}
        community={community}
        postCid={postCid}
        endpoint={endpoint}
        connected={connected}
        phase={phase}
        onSourceChange={(value) => {
          setSource(value);
          setStatus('');
          setError('');
        }}
        onCommunityChange={setCommunity}
        onPostCidChange={setPostCid}
        onEndpointChange={setEndpoint}
        onConnect={connect}
        onRefresh={refresh}
        onDisconnect={disconnect}
        onForgetIdentity={forgetIdentity}
      />
      <p className={styles.status} role='status'>
        {status}
      </p>
      {error ? (
        <p className={styles.error} role='alert'>
          {error}
        </p>
      ) : null}
      {connected && live ? (
        <DiscussionComposer
          identity={identity}
          privateKey={privateKey}
          text={text}
          phase={phase}
          challenge={challenge}
          replyInput={replyInput}
          challengeInput={challengeInput}
          onCreateIdentity={createIdentity}
          onImportIdentity={importIdentity}
          onPrivateKeyChange={setPrivateKey}
          onTextChange={setText}
          onPublish={publish}
          onAnswerChallenge={answerChallenge}
          onDisconnect={disconnect}
          reportFile={reportFile}
          reportDraft={reportDraft}
          onReportChange={setReportDraft}
          onPublishReport={publishReport}
          onChallengeAnswer={(index, value) =>
            setChallenge((previous) =>
              previous ? { ...previous, answers: previous.answers.map((answer, answerIndex) => (answerIndex === index ? value : answer)) } : previous,
            )
          }
        />
      ) : null}
    </>
  );
}
