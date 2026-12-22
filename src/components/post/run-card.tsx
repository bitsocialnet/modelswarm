import type { ReactNode } from 'react';
import { verdictLabels, type RunReportInput } from '../../lib/run-report';
import { memory, number, passed, rate } from '../discussion/report-format';
import styles from './post.module.css';

// What a report says, in the order people ask: which machine, how fast, how much memory, did it work.
// `sameFile` is true only when all of the report's identifiers match the file it is shown with.
export function RunCard({ report, sameFile, children }: { report: RunReportInput; sameFile: boolean; children?: ReactNode }) {
  const numbers = [
    ['Speed', report.generation_tokens_per_second, rate],
    ['Prompt', report.prompt_tokens_per_second, rate],
    ['Memory', report.peak_memory_gib, memory],
    ['Context', report.context_tokens, (value: number) => number.format(value)],
  ] as const;
  return (
    <div className={styles.card}>
      {children}
      <p className={styles.machine}>
        {report.hardware} <code>{report.runtime}</code>
      </p>
      <dl className={styles.numbers}>
        {numbers.map(
          ([label, value, format]) =>
            value !== undefined && (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{format(value)}</dd>
              </div>
            ),
        )}
      </dl>
      <p>
        <span className={passed(report) ? undefined : styles.fault}>{report.profile?.sample_match === false ? 'Sample missed' : verdictLabels[report.verdict]}</span>
        {sameFile && <span className={styles.same}>✓ same file</span>}
      </p>
      {report.note && <p className={styles.note}>{report.note}</p>}
    </div>
  );
}
