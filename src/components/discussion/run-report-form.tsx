import type { FormEvent } from 'react';
import { describeProfile, type RunReportFile, type RunReportInput } from '../../lib/run-report';
import styles from './discussion.module.css';

export type RunReportDraft = {
  hardware: string;
  runtime: string;
  verdict: RunReportInput['verdict'] | '';
  context_tokens: string;
  prompt_tokens_per_second: string;
  generation_tokens_per_second: string;
  peak_memory_gib: string;
  note: string;
  profile?: RunReportInput['profile'];
};

export const runReportDraft = (report?: RunReportInput): RunReportDraft => ({
  hardware: report?.hardware ?? '',
  runtime: report?.runtime ?? '',
  verdict: report?.verdict ?? '',
  context_tokens: String(report?.context_tokens ?? ''),
  prompt_tokens_per_second: String(report?.prompt_tokens_per_second ?? ''),
  generation_tokens_per_second: String(report?.generation_tokens_per_second ?? ''),
  peak_memory_gib: String(report?.peak_memory_gib ?? ''),
  note: report?.note ?? '',
  profile: report?.profile,
});

const measurements = [
  { key: 'context_tokens', id: 'context', label: 'Context length (tokens)', min: 1, step: 1 },
  { key: 'prompt_tokens_per_second', id: 'prompt-speed', label: 'Prompt processing (tokens/s)', min: 0, step: 'any' },
  { key: 'generation_tokens_per_second', id: 'generation-speed', label: 'Generation (tokens/s)', min: 0, step: 'any' },
  { key: 'peak_memory_gib', id: 'peak-memory', label: 'Peak memory (GiB)', min: 0, step: 'any' },
] as const;

function privacyNotice(sharedGateway: boolean, discussionHref?: string) {
  if (sharedGateway) return 'On this gateway your draft lasts only until you leave the page.';
  if (discussionHref) return 'You can save a private copy before posting. Only publish hardware details you want others to see.';
  return 'Your measurements stay on this device.';
}

export function RunReportForm({
  file,
  discussionHref,
  draft,
  busy,
  publishing,
  canPost,
  sharedGateway,
  ready,
  saved,
  onRestore,
  onForget,
  onChange,
  onSubmit,
}: {
  file: RunReportFile;
  discussionHref?: string;
  draft: RunReportDraft;
  busy: boolean;
  publishing: boolean;
  canPost: boolean;
  sharedGateway: boolean;
  /** The hub has answered and the signing key is known, so a report can be published now. */
  ready: boolean;
  saved: RunReportInput | null;
  onRestore: () => void;
  onForget: () => void;
  onChange: (value: RunReportDraft) => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => Promise<void>;
}) {
  return (
    <div className={styles.reportForm}>
      <form
        className={styles.replyForm}
        method='post'
        onSubmit={(event) => void onSubmit(event)}
        aria-label={discussionHref ? 'Publish a run report' : 'Save a private run report'}
      >
        <p>
          Report your experience with <code>{file.path}</code>. {privacyNotice(sharedGateway, discussionHref)}
        </p>
        {saved && (
          <div className={styles.actions}>
            <button className='button button-small' type='button' disabled={busy} onClick={onRestore}>
              Load saved run
            </button>
            <button className='button button-small' type='button' disabled={busy} onClick={onForget}>
              Delete saved run
            </button>
          </div>
        )}
        <div className={styles.field}>
          <label htmlFor='run-report-hardware'>Hardware (required)</label>
          <input
            id='run-report-hardware'
            name='hardware'
            placeholder='GPU or chip and memory'
            value={draft.hardware}
            onChange={(event) => onChange({ ...draft, hardware: event.target.value })}
            required
            maxLength={200}
            disabled={busy}
          />
        </div>
        <div className={styles.field}>
          <label htmlFor='run-report-runtime'>Runtime and version (required)</label>
          <input
            id='run-report-runtime'
            name='runtime'
            placeholder='LM Studio, Ollama or llama.cpp'
            value={draft.runtime}
            onChange={(event) => onChange({ ...draft, runtime: event.target.value })}
            required
            maxLength={200}
            disabled={busy}
          />
        </div>
        <div className={styles.field}>
          <label htmlFor='run-report-verdict'>Outcome (required)</label>
          <select
            id='run-report-verdict'
            name='verdict'
            value={draft.verdict}
            onChange={(event) => onChange({ ...draft, verdict: event.target.value as RunReportDraft['verdict'] })}
            required
            disabled={busy}
          >
            <option value='' disabled>
              Choose an outcome
            </option>
            <option value='works'>Works</option>
            <option value='slow'>Slow</option>
            <option value='out-of-memory'>Out of memory</option>
            <option value='crashes'>Crashes</option>
            <option value='context-limit'>Prompt too long</option>
            <option value='timed-out'>Timed out</option>
            <option value='no-output'>No output</option>
            <option value='runtime-error'>Runtime error</option>
          </select>
        </div>
        <details
          className={styles.measurements}
          open={measurements.some(({ key }) => draft[key] !== '') || undefined}
          onInvalidCapture={(event) => {
            event.currentTarget.open = true;
          }}
        >
          <summary>Optional measurements</summary>
          <div className={styles.replyForm}>
            <p>Enter only measurements you took. Leave unknown values blank.</p>
            {draft.profile && (
              <div className={styles.settings}>
                <p>{describeProfile(draft.profile)}</p>
                <button type='button' className='button button-small' disabled={busy} onClick={() => onChange({ ...draft, profile: undefined })}>
                  Remove run settings
                </button>
              </div>
            )}
            {measurements.map((measurement) => (
              <div className={styles.field} key={measurement.key}>
                <label htmlFor={`run-report-${measurement.id}`}>{measurement.label}</label>
                <input
                  id={`run-report-${measurement.id}`}
                  name={measurement.key}
                  type='number'
                  min={measurement.min}
                  readOnly={measurement.key === 'context_tokens' && !!draft.profile}
                  max={measurement.key === 'context_tokens' ? Number.MAX_SAFE_INTEGER : undefined}
                  step={measurement.step}
                  value={draft[measurement.key]}
                  onChange={(event) => onChange({ ...draft, [measurement.key]: event.target.value })}
                  disabled={busy}
                />
              </div>
            ))}
          </div>
        </details>
        <div className={styles.field}>
          <label htmlFor='run-report-note'>Notes (optional)</label>
          <textarea
            id='run-report-note'
            name='note'
            value={draft.note}
            onChange={(event) => onChange({ ...draft, note: event.target.value })}
            rows={3}
            maxLength={500}
            disabled={busy}
          />
        </div>
        <div className={styles.actions}>
          <button className='button' type='submit' name='intent' value='save' disabled={busy}>
            {sharedGateway ? 'Keep for this page' : saved ? 'Replace saved run' : 'Save on this device'}
          </button>
          {canPost ? (
            <button className='button button-create' type='submit' name='intent' value='publish' disabled={busy || !ready}>
              {publishing ? 'Publishing…' : 'Publish run report'}
            </button>
          ) : !sharedGateway && discussionHref ? (
            <p>
              To publish, wait for the community to answer or <a href={discussionHref}>check live replies</a>.
            </p>
          ) : null}
        </div>
      </form>
    </div>
  );
}
