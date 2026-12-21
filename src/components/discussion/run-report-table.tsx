import { useState, type ReactNode } from 'react';
import { matchesRunReport, type RunReportFile, type RunReportInput } from '../../lib/run-report';
import styles from './run-report-table.module.css';

export type ReportRow = {
  key: string;
  report: RunReportInput;
  /** Where the row comes from: a signed or saved report, or the project's own test. */
  source: string;
  origin?: 'project' | 'private';
  author?: string;
  cid?: string;
  date?: string;
};

type TableProps = {
  rows: ReportRow[];
  file: RunReportFile;
  addLabel: string;
  addExpanded: boolean;
  addDisabled: boolean;
  onAdd: () => void;
  /** The report form, shown inside the block under the table. */
  children?: ReactNode;
};

const verdictLabels: Record<RunReportInput['verdict'], string> = {
  works: 'Works',
  slow: 'Slow',
  'out-of-memory': 'Out of memory',
  crashes: 'Crashes',
  'context-limit': 'Prompt too long',
  'timed-out': 'Timed out',
  'no-output': 'No output',
  'runtime-error': 'Runtime error',
};
const filters = [
  { value: 'all', label: 'All' },
  { value: 'works', label: 'Works' },
  { value: 'problems', label: 'Problems' },
] as const;
type Filter = (typeof filters)[number]['value'];

const number = new Intl.NumberFormat('en', { maximumFractionDigits: 2 });
const shortKey = (value: string) => `${value.slice(0, 12)}…${value.slice(-6)}`;

function memory(gib: number | undefined) {
  if (gib === undefined) return '—';
  return gib < 1 ? `${number.format(Math.round(gib * 1024))} MiB` : `${number.format(gib)} GiB`;
}

function rate(value: number | undefined) {
  return value === undefined ? '—' : `${number.format(value)} tok/s`;
}

export function RunReportTable({ rows, file, addLabel, addExpanded, addDisabled, onAdd, children }: TableProps) {
  const [query, setQuery] = useState('');
  const [maxPeak, setMaxPeak] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const matching = rows.filter(({ report }) => matchesRunReport(report, query, maxPeak));
  // Fastest first; reports without a speed go last in their original order.
  const sorted = matching.sort((a, b) => (b.report.generation_tokens_per_second ?? -1) - (a.report.generation_tokens_per_second ?? -1));
  const shown = sorted.filter(({ report }) => filter === 'all' || (filter === 'works' ? report.verdict === 'works' : report.verdict !== 'works'));
  const fastest = Math.max(0, ...shown.map(({ report }) => report.generation_tokens_per_second ?? 0));
  const works = matching.filter(({ report }) => report.verdict === 'works').length;
  const counts: Record<Filter, number> = { all: matching.length, works, problems: matching.length - works };

  function toggle(key: string) {
    setOpen((previous) => {
      const next = new Set(previous);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  // One wrapper, so the skeleton captured from it has the same height as the loaded table.
  return (
    <div className={styles.wrapper}>
      <div className={styles.block}>
        {rows.length > 0 && (
          <div className={styles.tools}>
            <label className={styles.search}>
              <span className='visually-hidden'>Filter run reports by hardware or app</span>
              <input type='search' placeholder='Filter by hardware or app' value={query} onChange={(event) => setQuery(event.target.value)} />
            </label>
            <select aria-label='Maximum reported peak memory' value={maxPeak} onChange={(event) => setMaxPeak(event.target.value)}>
              <option value=''>Any peak memory</option>
              {[1, 2, 4, 8, 12, 16, 24, 32, 48, 64, 96, 128].map((size) => (
                <option key={size} value={size}>
                  Up to {size} GiB
                </option>
              ))}
            </select>
            <div className={styles.segments} role='group' aria-label='Show reports'>
              {filters.map(({ value, label }) => (
                <button key={value} type='button' aria-pressed={filter === value} onClick={() => setFilter(value)}>
                  {label} <span>{counts[value]}</span>
                </button>
              ))}
            </div>
            <span className={styles.sort} role='status'>
              {shown.length === rows.length ? 'Fastest first' : `${shown.length} of ${rows.length} · fastest first`}
            </span>
          </div>
        )}
        <div className={styles.scroller}>
          <table className={styles.table}>
            <caption className='visually-hidden'>Run reports for {file.path}</caption>
            <thead>
              <tr>
                <th scope='col' className='label'>
                  Hardware
                </th>
                <th scope='col' className='label'>
                  App
                </th>
                <th scope='col' className='label'>
                  Speed
                </th>
                <th scope='col' className='label'>
                  Prompt
                </th>
                <th scope='col' className='label'>
                  Memory
                </th>
                <th scope='col' className='label'>
                  Context
                </th>
                <th scope='col' className='label'>
                  Result
                </th>
                <th scope='col'>
                  <span className='visually-hidden'>Details</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {shown.map(({ key, report, origin, source, author, cid, date }) => {
                const expanded = open.has(key);
                const speed = report.generation_tokens_per_second;
                const detailsId = `report-details-${key}`;
                return [
                  <tr key={key} className={styles.row} data-open={expanded || undefined}>
                    <th scope='row' className={styles.hardware}>
                      {report.hardware}
                      {origin && <small className={styles.origin}>{origin === 'project' ? 'ModelSwarm test' : 'Your private run'}</small>}
                    </th>
                    <td className={styles.app}>{report.runtime}</td>
                    <td className={styles.metric} data-label='Speed'>
                      <span className={styles.speed}>
                        <span>{rate(speed)}</span>
                        {speed !== undefined && fastest > 0 && (
                          <span className={styles.bar} aria-hidden='true'>
                            <span style={{ inlineSize: `${Math.max(4, (speed / fastest) * 100)}%` }} />
                          </span>
                        )}
                      </span>
                    </td>
                    <td className={styles.metric} data-label='Prompt'>
                      {rate(report.prompt_tokens_per_second)}
                    </td>
                    <td className={styles.metric} data-label='Memory'>
                      {memory(report.peak_memory_gib)}
                    </td>
                    <td className={styles.metric} data-label='Context'>
                      {report.context_tokens === undefined ? '—' : number.format(report.context_tokens)}
                    </td>
                    <td className={styles.result}>
                      <span className={report.verdict === 'out-of-memory' || report.verdict === 'crashes' ? styles.fault : undefined}>
                        {verdictLabels[report.verdict]}
                      </span>
                      <span className={styles.same}>✓ same file</span>
                    </td>
                    <td className={styles.toggle}>
                      <button
                        type='button'
                        aria-expanded={expanded}
                        aria-controls={expanded ? detailsId : undefined}
                        aria-label={`${expanded ? 'Hide' : 'Show'} details for ${report.hardware}`}
                        onClick={() => toggle(key)}
                      >
                        <span aria-hidden='true'>{expanded ? '−' : '+'}</span>
                      </button>
                    </td>
                  </tr>,
                  expanded && (
                    <tr key={`${key}-details`} id={detailsId} className={styles.detailsRow}>
                      <td colSpan={8}>
                        <div className={styles.details}>
                          <p>{report.note ?? 'No notes.'}</p>
                          <dl>
                            <div>
                              <dt>Source</dt>
                              <dd>{source}</dd>
                            </div>
                            {date && (
                              <div>
                                <dt>Posted</dt>
                                <dd>{date}</dd>
                              </div>
                            )}
                            {author && (
                              <div>
                                <dt>Author</dt>
                                <dd>
                                  <code title={author}>{shortKey(author)}</code>
                                </dd>
                              </div>
                            )}
                            {cid && (
                              <div>
                                <dt>Reply CID</dt>
                                <dd>
                                  <code>{cid}</code>
                                </dd>
                              </div>
                            )}
                          </dl>
                        </div>
                      </td>
                    </tr>
                  ),
                ];
              })}
              {rows.length > 0 && !shown.length && (
                <tr className={styles.empty}>
                  <td colSpan={8}>
                    No reports match.{' '}
                    <button
                      type='button'
                      className='button button-small'
                      onClick={() => {
                        setQuery('');
                        setMaxPeak('');
                        setFilter('all');
                      }}
                    >
                      Show all
                    </button>
                  </td>
                </tr>
              )}
              <tr className={styles.add}>
                <td className={styles.placeholder}>Your machine</td>
                <td className={styles.placeholder}>Your app</td>
                <td colSpan={5} className={styles.invite}>
                  {rows.some(({ origin }) => origin === 'private')
                    ? 'Your saved run is private. Sharing the link only shows public results.'
                    : rows.length
                      ? 'Ran this file? Save your result for comparison, even if the run failed.'
                      : 'No reports for this file yet. You can record a failed run too.'}
                </td>
                <td className={styles.addCell}>
                  <button type='button' className='button button-create button-small' aria-expanded={addExpanded} onClick={onAdd} disabled={addDisabled}>
                    {addLabel}
                  </button>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        {children}
      </div>
      <details className={styles.identity}>
        <summary>“Same file” means the report names this file’s SHA-256, pieces root and quantization. Speed depends on settings and prompt length.</summary>
        <dl>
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
