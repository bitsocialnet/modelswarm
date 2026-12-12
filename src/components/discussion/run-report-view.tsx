import type { RunReportFile, RunReportInput } from '../../lib/run-report';
import styles from './discussion.module.css';

const verdictLabels: Record<RunReportInput['verdict'], string> = { works: 'Works', slow: 'Slow', 'out-of-memory': 'Out of memory', crashes: 'Crashes' };
const measurements = [
  { key: 'generation_tokens_per_second', label: 'Generation', unit: 'tokens/s' },
  { key: 'peak_memory_gib', label: 'Peak memory', unit: 'GiB' },
  { key: 'context_tokens', label: 'Context', unit: 'tokens' },
  { key: 'prompt_tokens_per_second', label: 'Prompt processing', unit: 'tokens/s' },
] as const;

const number = new Intl.NumberFormat('en', { maximumFractionDigits: 3 });

export function RunReportView({ report, file, source }: { report: RunReportInput; file: RunReportFile; source: string }) {
  return (
    <div className={styles.runReport}>
      <div className={styles.reportHeadline}>
        <h3>{report.hardware}</h3>
        <span className='chip'>{verdictLabels[report.verdict]}</span>
      </div>
      <p className={styles.runtime}>{report.runtime}</p>
      {measurements.some(({ key }) => report[key] !== undefined) && (
        <dl className={styles.reportFacts}>
          {measurements.map(({ key, label, unit }) => {
            const value = report[key];
            if (value === undefined) return null;
            const useMiB = key === 'peak_memory_gib' && value < 1;
            return (
              <div key={key}>
                <dt>{label}</dt>
                <dd>
                  {number.format(useMiB ? Math.round(value * 1024) : value)} <span>{useMiB ? 'MiB' : unit}</span>
                </dd>
              </div>
            );
          })}
        </dl>
      )}
      {report.note ? <p className={styles.replyText}>{report.note}</p> : null}
      <details className={styles.fileMatch}>
        <summary>
          {source} · {file.quantization} · File details
        </summary>
        <p>This report matches the exact weights by both hashes. Performance varies with settings and workload.</p>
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
