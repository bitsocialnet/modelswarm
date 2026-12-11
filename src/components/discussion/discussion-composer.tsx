import type { FormEvent, RefObject } from 'react';
import type { DiscussionPhase } from './discussion-connection';
import type { RunReportFile } from '../../lib/run-report';
import { RunReportForm } from './run-report-form';
import type { RunReportDraft } from './run-report-form';
import styles from './discussion.module.css';

export type DiscussionChallengeForm = { prompts: string[]; answers: string[] };
type ComposerProps = {
  identity: string;
  privateKey: string;
  text: string;
  phase: DiscussionPhase;
  challenge: DiscussionChallengeForm | null;
  replyInput: RefObject<HTMLTextAreaElement | null>;
  challengeInput: RefObject<HTMLInputElement | null>;
  onCreateIdentity: () => Promise<void>;
  onImportIdentity: (event: FormEvent<HTMLFormElement>) => Promise<void>;
  onPrivateKeyChange: (value: string) => void;
  onTextChange: (value: string) => void;
  onPublish: (event: FormEvent<HTMLFormElement>) => Promise<void>;
  onAnswerChallenge: (event: FormEvent<HTMLFormElement>) => void;
  onChallengeAnswer: (index: number, value: string) => void;
  onDisconnect: () => void;
  reportFile: RunReportFile;
  reportDraft: RunReportDraft;
  onReportChange: (draft: RunReportDraft) => void;
  onPublishReport: (event: FormEvent<HTMLFormElement>) => Promise<void>;
};

export function DiscussionComposer({
  identity,
  privateKey,
  text,
  phase,
  challenge,
  replyInput,
  challengeInput,
  onCreateIdentity,
  onImportIdentity,
  onPrivateKeyChange,
  onTextChange,
  onPublish,
  onAnswerChallenge,
  onChallengeAnswer,
  onDisconnect,
  reportFile,
  reportDraft,
  onReportChange,
  onPublishReport,
}: ComposerProps) {
  const busy = phase !== 'idle';
  return (
    <div className={styles.composer}>
      <h3 id='discussion-reply-title'>Reply to this release</h3>
      {identity ? (
        <>
          <p>
            Signing as <code className={styles.identity}>{identity}</code>
          </p>
        </>
      ) : (
        <>
          <p>
            Create or load a local identity to sign replies. Its private key is saved in this browser on this site. Use your own device. Clearing site data removes the
            key.
          </p>
          <button className='button' type='button' onClick={() => void onCreateIdentity()} disabled={busy}>
            {phase === 'identity' ? 'Preparing identity…' : 'Create or load local identity'}
          </button>
        </>
      )}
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
              Use the base64 privateKey from your PKC key file (32 bytes). Importing replaces the identity saved on this site origin. You will lose access to the old key
              unless you have another copy. Use an existing key only on a site origin you trust.
            </p>
          </div>
          <button className='button' type='submit' disabled={busy}>
            Import and save identity
          </button>
        </form>
      </details>
      {identity ? (
        <form className={styles.replyForm} method='post' onSubmit={(event) => void onPublish(event)} aria-labelledby='discussion-reply-title'>
          <div className={styles.field}>
            <label htmlFor='discussion-reply'>Your reply (required)</label>
            <textarea
              ref={replyInput}
              id='discussion-reply'
              name='text'
              value={text}
              onChange={(event) => onTextChange(event.target.value)}
              rows={5}
              maxLength={4096}
              required
              disabled={busy}
              aria-describedby='discussion-reply-help'
            />
            <p id='discussion-reply-help'>Replies are public and signed by this browser identity. Maximum 4,096 UTF-8 bytes.</p>
          </div>
          <button className='button' type='submit' disabled={busy}>
            {phase === 'posting' ? 'Publishing…' : 'Publish reply'}
          </button>
        </form>
      ) : null}
      {identity ? (
        <RunReportForm file={reportFile} draft={reportDraft} busy={busy} publishing={phase === 'reporting'} onChange={onReportChange} onSubmit={onPublishReport} />
      ) : null}
      {challenge ? (
        <form className={styles.challenge} method='post' onSubmit={onAnswerChallenge} aria-labelledby='discussion-challenge-title'>
          <h3 id='discussion-challenge-title'>Hub challenge</h3>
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
