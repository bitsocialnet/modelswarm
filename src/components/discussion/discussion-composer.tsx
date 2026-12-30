import type { FormEvent, RefObject } from 'react';
import type { DiscussionPhase } from './discussion-connection';
import type { RunReportFile, RunReportInput } from '../../lib/run-report';
import { RunReportForm } from './run-report-form';
import type { RunReportDraft } from './run-report-form';
import styles from './discussion.module.css';

export type DiscussionChallengeForm = { prompts: string[]; answers: string[] };
export type ComposerMode = 'reply' | 'report' | null;
const newKeyText = import.meta.env.VITE_ACCOUNT_SERVICE
  ? 'You sign up when you publish. Your draft is kept meanwhile.'
  : 'No account needed. Publishing creates a signing key on this device.';
type ComposerProps = {
  /** The report form sits under the run reports table; replies sit in the conversation. */
  scope: 'report' | 'reply';
  mode: ComposerMode;
  canPost: boolean;
  sharedGateway: boolean;
  saved: RunReportInput | null;
  onRestore: () => void;
  onForget: () => void;
  identity: string | null;
  privateKey: string;
  text: string;
  question?: { citation: string; confirmed: boolean };
  /** Whether “Check live replies” is the way to connect, rather than a node in discussion settings. */
  checkPeers: boolean;
  phase: DiscussionPhase;
  challenge: DiscussionChallengeForm | null;
  replyInput: RefObject<HTMLTextAreaElement | null>;
  challengeInput: RefObject<HTMLInputElement | null>;
  onImportIdentity: (event: FormEvent<HTMLFormElement>) => Promise<void>;
  onPrivateKeyChange: (value: string) => void;
  onTextChange: (value: string) => void;
  onPublish: (event: FormEvent<HTMLFormElement>) => Promise<void>;
  onAnswerChallenge: (event: FormEvent<HTMLFormElement>) => void;
  onChallengeAnswer: (index: number, value: string) => void;
  onDisconnect: () => void;
  reportFile: RunReportFile;
  discussionHref?: string;
  reportDraft: RunReportDraft;
  onReportChange: (draft: RunReportDraft) => void;
  onPublishReport: (event: FormEvent<HTMLFormElement>) => Promise<void>;
};

export function DiscussionComposer({
  scope,
  identity,
  privateKey,
  text,
  question,
  checkPeers,
  phase,
  challenge,
  replyInput,
  challengeInput,
  mode,
  canPost,
  sharedGateway,
  saved,
  onRestore,
  onForget,
  onImportIdentity,
  onPrivateKeyChange,
  onTextChange,
  onPublish,
  onAnswerChallenge,
  onChallengeAnswer,
  onDisconnect,
  reportFile,
  discussionHref,
  reportDraft,
  onReportChange,
  onPublishReport,
}: ComposerProps) {
  const busy = phase !== 'idle';
  // A draft stays editable while the page reads or connects.
  const sending = phase === 'posting' || phase === 'reporting' || phase === 'identity';
  // Each scope shows the signing notice, identity import and challenge only for its own form.
  const active = scope === 'report' ? mode === 'report' : mode === 'reply';
  if (scope === 'report' && !active) return null;
  return (
    <div className={styles.composer}>
      {active && canPost && (
        <p>
          Posts are public.{' '}
          {identity === null ? (
            'Check your signing key before posting.'
          ) : identity ? (
            <>
              Signing as <code className={styles.identity}>{identity}</code>
            </>
          ) : (
            newKeyText
          )}
        </p>
      )}
      {mode === 'reply' && (
        <form id='write-reply' className={styles.replyForm} method='post' onSubmit={(event) => void onPublish(event)} aria-label='Reply to this release'>
          <div className={styles.field}>
            {question && (
              <>
                <p>This question will be public in the release discussion. The author may not receive a notification.</p>
                <code className={styles.identity}>{question.citation}</code>
              </>
            )}
            <label htmlFor='discussion-reply'>{question ? 'Your public question' : 'Your reply'}</label>
            <textarea
              ref={replyInput}
              id='discussion-reply'
              name='text'
              value={text}
              onChange={(event) => onTextChange(event.target.value)}
              rows={4}
              maxLength={4096}
              required
              disabled={sending}
              aria-describedby='discussion-reply-help'
            />
            <p id='discussion-reply-help'>
              Up to 4,096 UTF-8 bytes{question ? ' including the author and report reference' : ''}.
              {!sharedGateway &&
                (!canPost
                  ? busy
                    ? ' Connecting to the community. You can publish once it answers.'
                    : checkPeers
                      ? ' Press “Check live replies” before you publish. It connects to peers, who can see your IP address.'
                      : ' Connect in discussion settings before you publish.'
                  : question && !question.confirmed && ' This report is missing from the live discussion. Refresh to check again.')}
            </p>
          </div>
          <button className='button button-create' type='submit' disabled={busy || !canPost || identity === null || question?.confirmed === false}>
            {phase === 'posting' ? 'Publishing…' : question ? 'Publish question' : 'Publish reply'}
          </button>
        </form>
      )}
      {scope === 'report' && (
        <RunReportForm
          file={reportFile}
          discussionHref={discussionHref}
          draft={reportDraft}
          busy={sending}
          publishing={phase === 'reporting'}
          canPost={canPost}
          sharedGateway={sharedGateway}
          ready={!busy && identity !== null}
          saved={saved}
          onRestore={onRestore}
          onForget={onForget}
          onChange={onReportChange}
          onSubmit={onPublishReport}
        />
      )}
      {active && canPost && (
        <details className={styles.identityImport}>
          <summary>Import an existing identity</summary>
          <form className={styles.replyForm} method='post' onSubmit={(event) => void onImportIdentity(event)} aria-label='Import local signing identity'>
            <div className={styles.field}>
              <label htmlFor='discussion-private-key'>Ed25519 private key (required)</label>
              <input
                id='discussion-private-key'
                name='privateKey'
                type='password'
                value={privateKey}
                onChange={(event) => onPrivateKeyChange(event.target.value)}
                required
                disabled={busy}
                autoComplete='off'
                autoCapitalize='none'
                spellCheck={false}
                aria-describedby='discussion-private-key-help'
              />
              <p id='discussion-private-key-help'>
                Use the base64 privateKey from your PKC key file (32 bytes). Importing replaces the identity saved on this site origin. You will lose access to the old
                key unless you have another copy. Use an existing key only on a site origin you trust.
              </p>
            </div>
            <button className='button' type='submit' disabled={busy}>
              Import and save identity
            </button>
          </form>
        </details>
      )}
      {challenge && active ? (
        <form className={styles.challenge} method='post' onSubmit={onAnswerChallenge} aria-labelledby='discussion-challenge-title'>
          <h3 id='discussion-challenge-title'>One more step</h3>
          {challenge.prompts.map((prompt, index) => (
            <div className={styles.field} key={index}>
              <label htmlFor={`discussion-answer-${index}`} className={styles.replyText}>
                {prompt}
              </label>
              <input
                id={`discussion-answer-${index}`}
                name={`answer-${index}`}
                ref={index === 0 ? challengeInput : undefined}
                value={challenge.answers[index]}
                required
                autoComplete='off'
                onChange={(event) => onChallengeAnswer(index, event.target.value)}
              />
            </div>
          ))}
          <div className={styles.actions}>
            <button className='button' type='submit'>
              Submit challenge answers
            </button>
            <button className='button' type='button' onClick={onDisconnect}>
              Cancel reply and disconnect
            </button>
          </div>
        </form>
      ) : null}
    </div>
  );
}
