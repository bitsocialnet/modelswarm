import { useState, type ReactNode } from 'react';
import { ReportExchange } from './report-exchange';
import type { ReportReference } from '../../lib/discussion-links';
import { useDesktopBusy } from '../../lib/desktop';
import { settingsPage } from '../../lib/model-fit';
import { samples } from '../../lib/samples';
import { personFor, type Person } from '../../lib/people';
import { KeyAvatar } from '../key-avatar/key-avatar';
import { PersonName } from '../person/person';
import { memory, number, passed, rate } from './report-format';
import { verdictLabels, describeProfile, matchesRunReport, type RunReportFile, type RunReportInput } from '../../lib/run-report';
import styles from './run-report-table.module.css';

export type ReportRow = {
  key: string;
  report: RunReportInput;
  /** Where the row comes from: a signed or saved report, or the project's own test. */
  source: string;
  origin?: 'project' | 'private' | 'external' | 'imported';
  sourceUrl?: string;
  author?: string;
  cid?: string;
  date?: string;
};

type TableProps = {
  rows: ReportRow[];
  page: string;
  file: RunReportFile;
  /** Why an empty table may be missing runs: the community has not answered yet, was not asked or reached, or sent only part of the thread. */
  unread?: 'checking' | 'offline' | 'partial';
  addLabel: string;
  addExpanded: boolean;
  addDisabled: boolean;
  onAdd: () => void;
  onAsk?: (report: ReportReference) => void;
  /** The report form, shown inside the block under the table. */
  children?: ReactNode;
};

const filters = [
  { value: 'all', label: 'All' },
  { value: 'works', label: 'Works' },
  { value: 'problems', label: 'Problems' },
] as const;
type Filter = (typeof filters)[number]['value'];

const shortKey = (value: string) => `${value.slice(0, 12)}…${value.slice(-6)}`;

// Who ran it. Only a signed reply has a key; everything else gets the empty mark and says why.
function reporter({ origin, author, source }: ReportRow): Person & { note?: string } {
  if (author) return personFor(author, { project: origin === 'project' });
  if (origin === 'external') return { name: source.split(' · ')[0], note: 'External benchmark' };
  if (origin === 'private') return { name: 'You', note: 'Private run' };
  return { name: origin === 'project' ? 'ModelSwarm test' : 'Imported file', note: 'Not signed' };
}

export function RunReportTable({ rows: sourceRows, file, page, unread, addLabel, addExpanded, addDisabled, onAdd, onAsk, children }: TableProps) {
  const desktopBusy = useDesktopBusy();
  const [query, setQuery] = useState('');
  const [maxPeak, setMaxPeak] = useState('');
  const [context, setContext] = useState('');
  const [sample, setSample] = useState('');
  const [imported, setImported] = useState<RunReportInput[]>([]);
  const rows: ReportRow[] = [
    ...sourceRows,
    ...imported.map((report, index) => ({ report, key: 'imported-' + index, source: 'Imported JSON · unsigned', origin: 'imported' as const })),
  ];
  const limits = [...new Set(rows.flatMap((r) => (r.report.context_tokens ? [r.report.context_tokens] : [])))].sort((a, b) => a - b);
  const [filter, setFilter] = useState<Filter>('all');
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const matching = rows.filter(
    ({ report }) =>
      matchesRunReport(report, query, maxPeak) && (!context || report.context_tokens === Number(context)) && (!sample || report.profile?.workload === sample),
  );
  // Fastest first; reports without a speed go last in their original order.
  const sorted = matching.sort((a, b) => (b.report.generation_tokens_per_second ?? -1) - (a.report.generation_tokens_per_second ?? -1));
  const shown = sorted.filter(({ report }) => filter === 'all' || (filter === 'works' ? passed(report) : !passed(report)));
  const fastest = Math.max(0, ...shown.map(({ report }) => report.generation_tokens_per_second ?? 0));
  const works = matching.filter(({ report }) => passed(report)).length;
  const counts: Record<Filter, number> = { all: matching.length, works, problems: matching.length - works };

  function clearFilters() {
    setQuery('');
    setMaxPeak('');
    setContext('');
    setSample('');
    setFilter('all');
  }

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
        {rows.length === 0 && (
          <div className={styles.first}>
            <KeyAvatar size={40} />
            <div>
              <h3>{unread === 'checking' ? 'Looking for runs…' : unread ? 'No runs to show yet' : 'Be the first to run this'}</h3>
              <p>
                {unread === 'checking'
                  ? 'Asking the community who ran this file. You can add your own run meanwhile.'
                  : unread === 'partial'
                    ? 'Only part of the thread could be read, so there may be some. Say what happened on your machine, even if it failed.'
                    : unread
                      ? 'This page hasn’t read the live replies, so there may be some. Say what happened on your machine, even if it failed.'
                      : 'Nobody has reported a run of this file yet. Say what happened on your machine, even if it failed.'}
              </p>
            </div>
            <button type='button' className='button button-create' aria-expanded={addExpanded} onClick={onAdd} disabled={addDisabled}>
              {addLabel}
            </button>
          </div>
        )}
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
            {limits.length > 1 && (
              <select aria-label='Context limit' value={context} onChange={(event) => setContext(event.target.value)}>
                <option value=''>Any context</option>
                {limits.map((n) => (
                  <option key={n} value={n}>
                    {number.format(n)} tokens
                  </option>
                ))}
              </select>
            )}
            {rows.some((r) => r.report.profile?.workload) && (
              <select aria-label='Test prompt filter' value={sample} onChange={(event) => setSample(event.target.value)}>
                <option value=''>Any prompt</option>
                {Object.entries(samples).map(([id, { name }]) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </select>
            )}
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
        {rows.length > 0 && (
          <div className={styles.scroller}>
            <table className={styles.table}>
              <caption className='visually-hidden'>Run reports for {file.path}</caption>
              <thead>
                <tr>
                  <th scope='col' className='label'>
                    Who
                  </th>
                  <th scope='col' className='label'>
                    Hardware and app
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
                {shown.map((row) => {
                  const { key, report, origin, source, sourceUrl, author, cid, date } = row;
                  const { note, ...person } = reporter(row);
                  const expanded = open.has(key);
                  const profile = report.profile;
                  const setup =
                    profile && report.context_tokens
                      ? settingsPage(page, { context: report.context_tokens, gpuLayers: profile.gpu_layers, cacheType: profile.cache_type }, profile.workload) + '#setup'
                      : undefined;
                  const speed = report.generation_tokens_per_second;
                  const detailsId = `report-details-${key}`;
                  return [
                    <tr key={key} className={styles.row} data-open={expanded || undefined}>
                      <td className={styles.who}>
                        <span>
                          <KeyAvatar value={person.publicKey} size={32} />
                          <span>
                            <PersonName {...person} />
                            {note && <small className={styles.origin}>{note}</small>}
                          </span>
                        </span>
                      </td>
                      <th scope='row' className={styles.hardware}>
                        {report.hardware}
                        <span className={styles.app}>{report.runtime}</span>
                      </th>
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
                        {profile?.prompt_tokens !== undefined && <small className={styles.origin}>{number.format(profile.prompt_tokens)} in</small>}
                      </td>
                      <td className={styles.result}>
                        <span className={!passed(report) ? styles.fault : undefined}>
                          {profile?.sample_match === false ? 'Sample missed' : verdictLabels[report.verdict]}
                        </span>
                        <span className={styles.same}>{origin === 'external' ? 'SHA-256 + size' : '✓ same file'}</span>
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
                            {profile && <p>{describeProfile(profile)}</p>}
                            {author && cid && (
                              <p>
                                <button type='button' className='button button-small' disabled={!onAsk} onClick={() => onAsk?.({ author, cid })}>
                                  Ask author
                                </button>
                              </p>
                            )}
                            {setup &&
                              (desktopBusy ? (
                                <p>Finish the current run to use these settings.</p>
                              ) : (
                                <p>
                                  <a
                                    className='button button-small'
                                    href={setup}
                                    onClick={(event) => {
                                      if (!event.defaultPrevented && event.button === 0 && !event.altKey && !event.shiftKey && !event.metaKey && !event.ctrlKey)
                                        window.dispatchEvent(new Event('modelswarm:apply-settings'));
                                    }}
                                  >
                                    Use these settings
                                  </a>
                                </p>
                              ))}
                            {origin === 'imported' && (
                              <p>
                                <button
                                  type='button'
                                  className='button button-small'
                                  disabled={addDisabled}
                                  onClick={() => {
                                    window.dispatchEvent(new CustomEvent('modelswarm:review-report', { detail: { file, report } }));
                                    requestAnimationFrame(() => document.getElementById('run-report-hardware')?.focus());
                                  }}
                                >
                                  Review as my run
                                </button>{' '}
                                Use only for your own measurements.
                              </p>
                            )}
                            <dl>
                              <div>
                                <dt>Source</dt>
                                <dd>
                                  {sourceUrl ? (
                                    <>
                                      <a href={sourceUrl}>{source}</a> · <a href='https://creativecommons.org/licenses/by/4.0/'>CC BY 4.0</a> · <code>{key}</code>
                                    </>
                                  ) : (
                                    source
                                  )}
                                </dd>
                              </div>
                              {date && (
                                <div>
                                  <dt>{cid ? 'Posted' : 'Measured'}</dt>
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
                {!shown.length && (
                  <tr className={styles.empty}>
                    <td colSpan={8}>
                      No reports match.{' '}
                      <button type='button' className='button button-small' onClick={clearFilters}>
                        Show all
                      </button>
                    </td>
                  </tr>
                )}
                <tr className={styles.add}>
                  <td className={styles.placeholder}>You</td>
                  <td className={styles.placeholder}>Your machine and app</td>
                  <td colSpan={5} className={styles.invite}>
                    {rows.some(({ origin }) => origin === 'private')
                      ? 'Your saved run is private. Sharing the link only shows public results.'
                      : 'Ran this file? Save your result for comparison, even if the run failed.'}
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
        )}
        {children}
      </div>
      <ReportExchange
        file={file}
        saved={sourceRows.find((r) => r.origin === 'private')?.report}
        count={imported.length}
        onCompare={(extra) => {
          clearFilters();
          setImported(extra.length ? [...imported, ...extra] : []);
          setOpen(new Set());
        }}
      />
      <details className={styles.identity}>
        <summary>“Same file” matches SHA-256, pieces root and quantization. Context is the limit. Speed depends on the actual prompt and settings.</summary>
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
