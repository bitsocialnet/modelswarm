import type { RunReportFile, RunReportInput } from '../../lib/run-report';
import styles from './discussion.module.css';

const verdictLabels: Record<RunReportInput['verdict'], string> = { works: 'Works', slow: 'Slow', 'out-of-memory': 'Out of memory', crashes: 'Crashes' };
const measurements = [
  { key: 'context_tokens', label: 'Context length', unit: 'tokens' },
  { key: 'prompt_tokens_per_second', label: 'Prompt processing', unit: 'tokens/s' },
  { key: 'generation_tokens_per_second', label: 'Generation', unit: 'tokens/s' },
  { key: 'peak_memory_gib', label: 'Peak memory', unit: 'GiB' },
] as const;

export function RunReportView({ report, file, live }: { report: RunReportInput; file: RunReportFile; live: boolean }) {
  return (
    <div className={styles.runReport}>
      <p className={styles.reportLabel}>
        {live ? 'Signed run report' : 'Exported run report'} · {file.quantization}
      </p>
      <dl className={styles.reportFacts}>
        <div>
          <dt>Hardware</dt>
          <dd>{report.hardware}</dd>
        </div>
        <div>
          <dt>Runtime</dt>
          <dd>{report.runtime}</dd>
        </div>
        <div>
          <dt>Outcome</dt>
          <dd>{verdictLabels[report.verdict]}</dd>
        </div>
        {measurements.map((measurement) =>
          report[measurement.key] !== undefined ? (
            <div key={measurement.key}>
              <dt>{measurement.label}</dt>
              <dd>
                {report[measurement.key]} {measurement.unit}
              </dd>
            </div>
          ) : null,
        )}
      </dl>
      {report.note ? <p className={styles.replyText}>{report.note}</p> : null}
      <details>
        <summary>Matching release file</summary>
        <dl className={styles.identifiers}>
          <div>
            <dt>File</dt>
            <dd>
              <code>{file.path}</code>
            </dd>
          </div>
          <div>
            <dt>SHA-256</dt>
            <dd>
              <code>{file.sha256}</code>
            </dd>
          </div>
          <div>
            <dt>Pieces root</dt>
            <dd>
              <code>{file.pieces_root}</code>
            </dd>
          </div>
        </dl>
      </details>
    </div>
  );
}
