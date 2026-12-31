import { useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import prompts from '../cli/src/modelswarm/test-prompts.json';
import { MemoryControls, useDeviceMemory } from './components/run-setup/memory-controls';
import { Footer } from './sections/footer';
import { formatBytes } from './data/catalogue';
import { compareFit, compareTests, machines, tests, workloadFor } from './lib/compare-models';
import { isDesktop, useDesktopBusy } from './lib/desktop';
import { contexts, memoryBudget } from './lib/model-fit';
import { groupRuns, importRuns, savedRuns, type PrivateRun } from './lib/private-runs';
import { verdictLabels } from './lib/run-report';
import { samples } from './lib/samples';
import controls from './components/run-setup/run-setup.module.css';
import styles from './runs.module.css';

type Row = Pick<PrivateRun, 'name' | 'file' | 'setup'> & { origin?: PrivateRun['origin'] };
type Trial = Row & Pick<PrivateRun, 'key' | 'report'>;

function Model({ row }: { row: Row }) {
  const [owner, title = owner] = row.name.split('/');
  return (
    <th scope='row' className={styles.model}>
      <a href={row.file.page + '#run-reports'} aria-label={'Run reports for ' + row.name + ' ' + row.file.quantization}>
        {title.replace(/-GGUF$/i, '')}
      </a>
      <span>
        {owner} · {row.file.quantization}
        {row.origin && (row.origin === 'saved' ? ' · Saved here' : ' · Imported')}
      </span>
    </th>
  );
}

function Setup({ row, busy, label }: { row: Row; busy: boolean; label: string }) {
  return (
    <td className={styles.action}>
      {!row.setup ? (
        'No settings'
      ) : busy ? (
        'Run in progress'
      ) : (
        <a className='button button-small' aria-label={label + ' for ' + row.name + ' ' + row.file.quantization} href={row.setup}>
          {label}
        </a>
      )}
    </td>
  );
}

function useFilters() {
  const [params, setParams] = useSearchParams();
  function change(key: string, value: string) {
    const next = new URLSearchParams(params);
    next.set(key, value);
    setParams(next, { replace: true });
  }
  return { params, change };
}

function TrialTable({ rows, label }: { rows: Trial[]; label: string }) {
  const busy = useDesktopBusy();
  const fastest = Math.max(1, ...rows.map((row) => row.report.generation_tokens_per_second ?? 0));
  return (
    <table className={styles.table} aria-label={label}>
      <thead>
        <tr>
          <th scope='col'>Model and file</th>
          <th scope='col'>Answer</th>
          <th scope='col'>Generation</th>
          <th scope='col'>Prompt tokens</th>
          <th scope='col'>Peak RAM</th>
          <th scope='col'>Download</th>
          <th scope='col'>
            <span className='visually-hidden'>Replay</span>
          </th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => {
          const { key, report, file } = row;
          const matched = report.profile?.sample_match;
          const speed = report.generation_tokens_per_second;
          return (
            <tr key={key}>
              <Model row={row} />
              <td data-label='Answer' className={matched ? undefined : styles.miss}>
                {matched === undefined ? verdictLabels[report.verdict] : matched ? 'Matched' : 'Missed'}
                {matched !== undefined && report.verdict === 'slow' && ' · Slow'}
              </td>
              <td data-label='Generation' className={styles.speed}>
                {speed === undefined ? (
                  '—'
                ) : (
                  <>
                    {speed.toFixed(1)} tok/s
                    {report.profile?.workload && <span style={{ width: (speed / fastest) * 100 + '%' }} />}
                  </>
                )}
              </td>
              <td data-label='Prompt tokens'>{report.profile?.prompt_tokens?.toLocaleString('en') ?? '—'}</td>
              <td data-label='Peak RAM'>{report.peak_memory_gib === undefined ? '—' : report.peak_memory_gib.toFixed(2) + ' GiB'}</td>
              <td data-label='Download'>{formatBytes(file.bytes)}</td>
              <Setup row={row} busy={busy} label='Use settings' />
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

function Measured() {
  const { params, change } = useFilters();
  const sample = params.get('test') === 'planet-v1' ? 'planet-v1' : 'inventory-v1';
  const machine = machines[Number(params.get('machine'))] ?? machines[0];
  const order = params.get('sort');
  const sort = order === 'size' || order === 'peak' ? order : 'answer';
  const test = tests[sample];
  const rows = compareTests(machine.key, sample, sort);
  const matches = rows.filter((row) => row.matched).length;
  return (
    <>
      <div className={controls.controls}>
        <label>
          Test machine
          <select value={machines.indexOf(machine)} onChange={(e) => change('machine', e.target.value)}>
            {machines.map((m, i) => (
              <option key={m.key} value={i}>
                {m.hardware.split(' · ')[0]}
              </option>
            ))}
          </select>
        </label>
        <label>
          Sample prompt
          <select value={sample} onChange={(e) => change('test', e.target.value)}>
            {Object.entries(tests).map(([name, t]) => (
              <option key={name} value={name}>
                {t.name} · {t.context.toLocaleString('en')} tokens
              </option>
            ))}
          </select>
        </label>
        <label>
          Sort by
          <select value={sort} onChange={(e) => change('sort', e.target.value)}>
            <option value='answer'>Answer, then speed</option>
            <option value='peak'>Lowest peak RAM</option>
            <option value='size'>Smallest download</option>
          </select>
        </label>
      </div>
      <div className={styles.summary}>
        <p role='status'>
          <strong>
            {matches} of {rows.length}
          </strong>{' '}
          included “{test.answer}”.
        </p>
        <details>
          <summary>Prompt and test method</summary>
          <p>
            We used {machine.runtime}, {machine.gpuLayers === 0 ? 'CPU only' : 'automatic GPU offload'}, a {machine.cacheType.toUpperCase()} cache, temperature{' '}
            {machine.temperature} and up to {machine.maxTokens} output tokens. The limit includes input and output. Prompt tokens vary by tokenizer.
          </p>
          <p>
            For three comparable runs we show the middle run by generation speed. Peak RAM is the process’s maximum resident size. The answer check only looks for the
            expected text. Try other prompts before choosing a model.
          </p>
          <pre tabIndex={0}>{prompts[sample]}</pre>
        </details>
      </div>
      <p>
        {machine.hardware} · {machine.runtime}
      </p>
      <TrialTable rows={rows} label={'Run reports on ' + machine.hardware} />
      <p>These are ModelSwarm tests on the machine shown. Open a model to see its individual reports, compare other sources or add your own run.</p>
    </>
  );
}

function groupTitle({ report }: PrivateRun) {
  const { profile, context_tokens: context } = report;
  return [
    profile?.workload ? samples[profile.workload].name : 'Other prompts',
    context ? context.toLocaleString('en') + ' tokens' : 'Unknown context',
    report.hardware,
    report.runtime,
    profile?.backend,
    profile && profile.cache_type.toUpperCase() + ' cache',
    profile && 'GPU layers ' + profile.gpu_layers,
    profile?.threads && profile.threads + ' threads',
    profile?.effective_context && profile.effective_context !== context && profile.effective_context.toLocaleString('en') + ' allocated',
  ]
    .filter(Boolean)
    .join(' · ');
}

function YourRuns() {
  const picker = useRef<HTMLInputElement>(null);
  const [saved] = useState(() => savedRuns(window.location.pathname, (key) => localStorage.getItem(key)));
  const [rows, setRows] = useState(saved.rows);
  const [selected, setSelected] = useState(0);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState('');
  const groups = groupRuns(rows);
  const group = groups[selected] ?? groups[0];
  const workload = group?.[0]?.report.profile?.workload;
  const imported = rows.length - saved.rows.length;

  async function compare(files: File[]) {
    setPending(true);
    try {
      const result = await importRuns(rows, files);
      setRows(result.rows);
      if (result.added) {
        const first = result.rows[rows.length];
        setSelected(groupRuns(result.rows).findIndex((runs) => runs.includes(first)));
      }
      setMessage(
        [
          result.added + ' added.',
          result.duplicates && result.duplicates + ' already here.',
          result.rejected && result.rejected + ' skipped. Check the report format, size and file identity.',
        ]
          .filter(Boolean)
          .join(' '),
      );
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not open these reports.');
    } finally {
      setPending(false);
    }
  }

  return (
    <>
      <p>Compare saved runs and CLI reports for catalogue files. Unsigned imports disappear when you leave this view. {saved.notice}</p>
      <div className={controls.tools}>
        <button type='button' className='button button-small' disabled={pending} onClick={() => picker.current?.click()}>
          Open report files
        </button>
        <span hidden>
          <input
            ref={picker}
            aria-label='Open report files'
            type='file'
            multiple
            accept='.json,application/json'
            disabled={pending}
            onChange={(event) => {
              const files = Array.from(event.target.files ?? []);
              event.target.value = '';
              if (files.length) void compare(files);
            }}
          />
        </span>
        {imported > 0 && (
          <button
            className='button button-small'
            disabled={pending}
            onClick={() => {
              setRows(saved.rows);
              setSelected(0);
              setMessage('Cleared imported reports.');
            }}
          >
            Clear imports ({imported})
          </button>
        )}
        <span role='status'>{pending ? 'Checking reports…' : message || 'Up to 32 JSON files, 4,096 bytes each.'}</span>
      </div>
      {group ? (
        <>
          {groups.length > 1 && (
            <label className={styles.group}>
              Test group
              <select value={selected} onChange={(event) => setSelected(Number(event.target.value))}>
                {groups.map((runs, index) => (
                  <option key={runs[0].key} value={index}>
                    {runs.length} {runs.length === 1 ? 'run' : 'runs'} · {groupTitle(runs[0])}
                  </option>
                ))}
              </select>
            </label>
          )}
          <div className={styles.summary}>
            {workload ? (
              <strong>
                {group.filter(({ report }) => report.profile?.sample_match).length} of {group.length} reported “{samples[workload].answer}”.
              </strong>
            ) : (
              <strong>Prompts may differ.</strong>
            )}
            {groups.length > 1 ? (
              <details>
                <summary>Test settings</summary>
                <p>{groupTitle(group[0])}</p>
              </details>
            ) : (
              <span>{groupTitle(group[0])}</span>
            )}
          </div>
          <TrialTable rows={group} label='Your run reports' />
          <p>
            {workload
              ? 'The sample checks for expected words. An answer can include them and still be wrong.'
              : 'These reports have no shared sample. If you use their settings, choose your own prompt.'}
          </p>
        </>
      ) : (
        <p className={styles.empty}>
          No matching runs yet. <a href='#/runs'>Try a measured sample</a> and save your result, or use <code>--report run.json</code> with <code>modelswarm run</code>.
        </p>
      )}
    </>
  );
}

const pageSize = 20;

function Fit() {
  const { params, change } = useFilters();
  const device = useDeviceMemory();
  const memory = device.memory;
  const busy = useDesktopBusy();
  const raw = Number(params.get('ctx'));
  const context = contexts.includes(raw) ? raw : 8192;
  const [filter, setFilter] = useState('');
  const [visible, setVisible] = useState(pageSize);
  const sample = workloadFor(context);
  const mode = !memory || params.get('files') === 'all' ? 'all' : params.get('files') === 'tested' && sample ? 'tested' : 'picks';
  const choices = compareFit(context, memory, mode);
  const needle = filter.trim().toLowerCase();
  const rows = choices.filter(({ name, file }) => (name + ' ' + file.quantization).toLowerCase().includes(needle));
  const shorter = rows.filter((row) => row.limit < context).length;
  return (
    <>
      <div className={controls.controls}>
        <MemoryControls device={device}>
          <label>
            Context limit
            <select value={context} onChange={(e) => change('ctx', e.target.value)}>
              {contexts.map((c) => (
                <option key={c} value={c}>
                  {c.toLocaleString('en')} tokens
                </option>
              ))}
            </select>
          </label>
        </MemoryControls>
        <label>
          Show
          <select value={mode} disabled={!memory} onChange={(e) => change('files', e.target.value)}>
            <option value='picks'>One pick per model</option>
            {sample && <option value='tested'>Tested files that fit</option>}
            <option value='all'>All files</option>
          </select>
        </label>
        <label className={styles.filter}>
          Filter files
          <input type='search' placeholder='Model or quantization' value={filter} onChange={(e) => setFilter(e.target.value)} />
        </label>
      </div>
      <div className={styles.summary}>
        <p role='status'>
          {device.chip && <strong>{device.chip} · </strong>}
          {device.notice ? (
            device.notice
          ) : memory ? (
            <>
              <strong>{memoryBudget(memory).toFixed(1)} GiB</strong> after reserving headroom.{' '}
              {mode === 'tested'
                ? rows.length + ' tested files fit at this limit.'
                : mode === 'all'
                  ? rows.filter((row) => row.fits).length + ' of ' + rows.length + ' files fit at this limit.'
                  : rows.length + (rows.length === 1 ? ' pick.' : ' picks.') + (shorter ? ' ' + shorter + ' at a shorter context.' : '')}
            </>
          ) : (
            <>
              Enter your memory to see a pick per model. {rows.length} {rows.length === 1 ? 'file' : 'files'} listed.
            </>
          )}
        </p>
        <details>
          <summary>How we estimate fit</summary>
          <p>
            We estimate the space for weights, the F16 context cache, any recurrent state and runtime overhead. We reserve room for the system or graphics driver. Other
            apps can reduce what’s available.
          </p>
          <p>
            We prefer higher bit depths from 4 to 8 and favor common formats at the same bit depth. If none fit, we show a shorter context when possible. Choose “All
            files” to keep the original limit on every row.
          </p>
        </details>
      </div>
      <p>
        Memory stays in this tab until reload. {isDesktop() && 'Detection reads your chip and total memory on request. '}
        {sample && (
          <>
            {' '}
            <a href={'#/runs?test=' + sample}>Sample results</a> show whether our test machines returned “{tests[sample].answer}” at this limit. A dash means untested.
          </>
        )}
      </p>
      {rows.length ? (
        <table className={styles.table} aria-label='Estimated model fit'>
          <thead>
            <tr>
              <th scope='col'>Model and file</th>
              <th scope='col'>Download</th>
              <th scope='col'>Est. memory</th>
              <th scope='col'>Context limit</th>
              <th scope='col'>Fit</th>
              {sample && <th scope='col'>{tests[sample].name}</th>}
              <th scope='col'>
                <span className='visually-hidden'>Set up</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.slice(0, visible).map((row) => (
              <tr key={row.file.page}>
                <Model row={row} />
                <td data-label='Download'>{formatBytes(row.file.bytes)}</td>
                <td data-label='Est. memory'>
                  {row.cost.rough && '≈ '}
                  {row.cost.required.toFixed(2)} GiB
                </td>
                <td data-label='Context limit'>{row.limit.toLocaleString('en')} tokens</td>
                <td data-label='Fit' className={row.limit < context || row.fits === false || row.exceedsContext ? styles.miss : undefined}>
                  {row.exceedsContext
                    ? 'Context too long'
                    : row.limit < context
                      ? 'Shorter context'
                      : row.selected
                        ? 'Our pick'
                        : row.fits === false
                          ? 'Over budget'
                          : row.fits
                            ? 'Fits'
                            : '—'}
                </td>
                {sample && (
                  <td data-label={tests[sample].name} className={row.result === 'Matched' ? undefined : styles.miss}>
                    {row.result ?? '—'}
                  </td>
                )}
                <Setup row={row} busy={busy} label={mode === 'tested' ? 'Try sample' : 'Set up'} />
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className={styles.empty}>
          {needle
            ? 'No matching files. Try clearing the filter.'
            : mode === 'tested'
              ? 'No tested file fits at this limit. Choose “All files” to see other options.'
              : 'No file fits this budget. Choose “All files” to compare memory needs.'}
        </p>
      )}
      {rows.length > visible && (
        <div className={styles.pager}>
          <button type='button' className='button button-small' onClick={() => setVisible((count) => count + pageSize)}>
            Show more files
          </button>
          <span>
            {visible} of {rows.length} shown
          </span>
        </div>
      )}
    </>
  );
}

export default function Runs() {
  const [params] = useSearchParams();
  const view = params.get('view');
  const fit = view === 'fit';
  const personal = view === 'mine';
  return (
    <>
      <main id='main' className={'wrap ' + styles.page}>
        <h1>Run reports</h1>
        <p className={styles.lede}>
          Compare the same prompt across models or choose a GGUF for your hardware. Runs that people shared are in <a href='#/?show=run'>the feed</a>.
        </p>
        <nav className={styles.tabs} aria-label='Compare models'>
          <a href='#/runs' aria-current={!fit && !personal ? 'page' : undefined}>
            Measured runs
          </a>
          <a href='#/runs?view=fit' aria-current={fit ? 'page' : undefined}>
            Find a fit
          </a>
          <a href='#/runs?view=mine' aria-current={personal ? 'page' : undefined}>
            Your runs
          </a>
        </nav>
        <section className={controls.setup + ' ' + styles.results} aria-label={fit ? 'Find a fit' : personal ? 'Your runs' : 'Measured runs'}>
          {fit ? <Fit /> : personal ? <YourRuns /> : <Measured />}
        </section>
      </main>
      <Footer />
    </>
  );
}
