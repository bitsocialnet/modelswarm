import type { FormEvent } from 'react';
import type { RunReportFile, RunReportInput } from '../../lib/run-report';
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
};

export const emptyRunReportDraft = (): RunReportDraft => ({
  hardware: '',
  runtime: '',
  verdict: '',
  context_tokens: '',
  prompt_tokens_per_second: '',
  generation_tokens_per_second: '',
  peak_memory_gib: '',
  note: '',
});

const measurements = [
  { key: 'context_tokens', id: 'context', label: 'Context length (tokens)', min: 1, step: 1 },
  { key: 'prompt_tokens_per_second', id: 'prompt-speed', label: 'Prompt processing (tokens/s)', min: 0, step: 'any' },
  { key: 'generation_tokens_per_second', id: 'generation-speed', label: 'Generation (tokens/s)', min: 0, step: 'any' },
  { key: 'peak_memory_gib', id: 'peak-memory', label: 'Peak memory (GiB)', min: 0, step: 'any' },
] as const;

export function RunReportForm({
  file,
  draft,
  busy,
  publishing,
  onChange,
  onSubmit,
}: {
  file: RunReportFile;
  draft: RunReportDraft;
  busy: boolean;
  publishing: boolean;
  onChange: (value: RunReportDraft) => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => Promise<void>;
}) {
  return (
    <details className={styles.reportForm}>
      <summary>Report a run of {file.quantization}</summary>
      <form className={styles.replyForm} method='post' onSubmit={(event) => void onSubmit(event)} aria-label='Publish a run report'>
        <p>
          Report your own run of <code>{file.path}</code> ({file.quantization}). This public reply includes the file’s SHA-256 and pieces root.
        </p>
        <div className={styles.field}>
          <label htmlFor='run-report-hardware'>Hardware (required)</label>
          <input
            id='run-report-hardware'
            name='hardware'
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
          </select>
        </div>
        <details
          className={styles.measurements}
          onInvalidCapture={(event) => {
            event.currentTarget.open = true;
          }}
        >
          <summary>Optional measurements</summary>
          <div className={styles.replyForm}>
            <p>Enter only measurements you took. Leave unknown values blank.</p>
            {measurements.map((measurement) => (
              <div className={styles.field} key={measurement.key}>
                <label htmlFor={`run-report-${measurement.id}`}>{measurement.label}</label>
                <input
                  id={`run-report-${measurement.id}`}
                  name={measurement.key}
                  type='number'
                  min={measurement.min}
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
        <button className='button' type='submit' disabled={busy}>
          {publishing ? 'Publishing run report…' : 'Publish run report'}
        </button>
      </form>
    </details>
  );
}
