import { Fragment, useEffect, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import type { RunSettings } from '../../../desktop/api';
import { formatBytes } from '../../data/catalogue';
import { isDesktop, useDesktopBusy } from '../../lib/desktop';
import { bundledSnapshot } from '../../lib/bundled-hub';
import { type HubFile, type RuntimeName, hubPage, mtpName, runCommand } from '../../lib/hub';
import { contexts, defaults, deliveryFor, estimate, recommend, sampleFromLink, settingsFromLink, settingsPage } from '../../lib/model-fit';
import { cliSample, samples } from '../../lib/samples';
import prompts from '../../../cli/src/modelswarm/test-prompts.json';
import { cliInstall, doc } from '../../data/content';
import { MemoryControls, useDeviceMemory } from './memory-controls';
import { FileComparison } from './file-comparison';
import styles from './run-setup.module.css';

function pageUrl(page: string) {
  const { origin, pathname, protocol } = window.location;
  const base = protocol === 'http:' || protocol === 'https:' ? origin + pathname : 'https://modelswarm.org/';
  return base + page;
}

export function Copy({ text, children }: { text: string; children: ReactNode }) {
  const [result, setResult] = useState<{ text: string; ok: boolean }>();
  return (
    <span className={styles.copy}>
      <button
        type='button'
        className='button button-small'
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(text);
            setResult({ text, ok: true });
          } catch {
            setResult({ text, ok: false });
          }
        }}
      >
        {children}
      </button>
      <span role='status'>
        {result?.text === text && (result.ok ? 'Copied' : <input readOnly aria-label='Select and copy' onFocus={(e) => e.target.select()} value={text} />)}
      </span>
    </span>
  );
}

function TerminalCommand({ command, peers, reports }: { command: string; peers: boolean; reports: boolean }) {
  const [swarm, setSwarm] = useState(false);
  const [report, setReport] = useState(false);
  const text =
    command + (peers && swarm ? ' --swarm' : '') + (reports && report ? (command.includes(' --sample ') ? '' : ` --sample ${cliSample}`) + ' --report run.json' : '');
  return (
    <>
      {reports && (
        <label className={styles.swarm}>
          <input type='checkbox' checked={report} onChange={(event) => setReport(event.target.checked)} />
          <span>
            Ask it a test question and save speed and memory to run.json. You can <a href='#/share'>share that file</a> afterwards.
          </span>
        </label>
      )}
      {peers && (
        <label className={styles.swarm}>
          <input type='checkbox' checked={swarm} onChange={(event) => setSwarm(event.target.checked)} />
          <span>Use BitTorrent in this command. Peers can see your IP address and receive pieces during download.</span>
        </label>
      )}
      <code>
        {/* A line may end between options, never inside the two hyphens that start one. */}
        {text.split(/(--[a-z0-9-]+)/).map((part, index) => (index % 2 ? <span key={index}>{part}</span> : part))}
      </code>
      <Copy text={text}>Copy run command</Copy>
    </>
  );
}

const runtimes = {
  'llama.cpp': { name: 'llama.cpp', page: 'https://github.com/ggml-org/llama.cpp/releases' },
  ollama: { name: 'Ollama', page: 'https://ollama.com/download' },
  lmstudio: { name: 'LM Studio', page: 'https://lmstudio.ai/download' },
} satisfies Record<RuntimeName, { name: string; page: string }>;

function Install({ runtime, newer }: { runtime: RuntimeName; newer: boolean }) {
  const { name, page } = runtimes[runtime];
  return (
    <>
      {newer && <p>This file needs ModelSwarm CLI 0.3.0 or newer. Version 0.2.0 refuses it.</p>}
      <details>
        <summary>First time? Install two things</summary>
        <p>
          The command itself, with <a href='https://docs.astral.sh/uv/getting-started/installation/'>uv</a>. The <code>modelswarm</code> package on PyPI is a different
          project.
        </p>
        <code>{cliInstall}</code>
        <Copy text={cliInstall}>Copy install command</Copy>
        <p>
          And <a href={page}>{name}</a>, which runs the model{runtime === 'llama.cpp' && '. On a Mac you can use Homebrew'}.
        </p>
        {runtime === 'llama.cpp' && (
          <>
            <code>brew install llama.cpp</code>
            <Copy text='brew install llama.cpp'>Copy Homebrew command</Copy>
          </>
        )}
        <p>
          <a href={doc('cli/README.md')}>Read the CLI guide</a>
        </p>
      </details>
    </>
  );
}

type Workload = keyof typeof prompts;
type Props = {
  repo: string;
  revision: string;
  files: HubFile[];
  file: HubFile;
  page: string;
  curated?: boolean;
  choose?: (file: HubFile, settings: RunSettings, sample?: Workload) => void;
  /** Buttons to show beside “Copy setup link”. */
  actions?: ReactNode;
  children: (settings: RunSettings, onSample: (sample?: Workload) => void) => ReactNode;
};

export function RunSetup({ repo, revision, files, file, page, curated, choose, actions, children }: Props) {
  const [params] = useSearchParams();
  const incoming = settingsFromLink(params);
  const [override, setOverride] = useState<{ key: string; settings: RunSettings }>();
  const sharedSample = sampleFromLink(params);
  const key = JSON.stringify([incoming, sharedSample]);
  const [preset, setPreset] = useState<{ key: string; name?: Workload }>();
  const sample = preset?.key === key ? preset.name : sharedSample;
  const [application, setApplication] = useState(0);
  // Applying a preset twice must replace later edits, even when the hash is identical.
  // Ordinary anchor navigation should leave the prompt and controls alone.
  useEffect(() => {
    const apply = () => {
      setOverride(undefined);
      setPreset(undefined);
      setApplication((count) => count + 1);
    };
    window.addEventListener('modelswarm:apply-settings', apply);
    return () => window.removeEventListener('modelswarm:apply-settings', apply);
  }, []);
  const select = choose && ((item: HubFile, next: RunSettings) => choose(item, next, sample));
  const presetSettings = override?.key === key ? override.settings : incoming;
  const device = useDeviceMemory(presetSettings?.gpuLayers);
  const settings = presetSettings ?? (device.kind === 'cpu' ? { ...defaults, gpuLayers: 0 } : defaults);
  const change = (next: Partial<RunSettings>) => setOverride({ key, settings: { ...settings, ...next } });
  const [runtime, setRuntime] = useState<RuntimeName>('llama.cpp');
  const busy = useDesktopBusy();
  const match = device.memory ? recommend(files, device.memory, settings) : undefined;
  const estimateForFile = estimate(file, settings);
  const overBudget = match && estimateForFile.required > match.budget;
  const overContext = estimateForFile.maxContext !== undefined && settings.context > estimateForFile.maxContext;
  const probe = deliveryFor(file);
  const pinned = { repo, revision, path: file.path, file: file.sha256 };
  const more = curated && probe && bundledSnapshot(pinned);
  const suggestion = match?.file;
  const selected = suggestion?.sha256 === file.sha256 && suggestion.path === file.path && match?.context === settings.context;
  // Only llama.cpp can open a split model.
  const app = file.parts ? 'llama.cpp' : runtime;
  const command = runCommand(repo, revision, file, settings, app, sample);
  const share = pageUrl(settingsPage(page, settings, sample) + '#setup');
  const label = file.quantization.length > 32 ? file.path.split('/').at(-1)! : file.quantization;
  const terminal = (
    <>
      {!file.parts && (
        <label>
          Runs with
          <select value={runtime} onChange={(event) => setRuntime(event.target.value as RuntimeName)}>
            {Object.entries(runtimes).map(([value, { name }]) => (
              <option key={value} value={value}>
                {name}
              </option>
            ))}
          </select>
        </label>
      )}
      {command && (
        <TerminalCommand
          key={file.https + file.sha256}
          command={command}
          peers={!file.parts && !!probe?.swarms?.length}
          reports={!file.parts && app === 'llama.cpp' && settings.context <= 131072}
        />
      )}
      {app !== 'llama.cpp' && <p>{runtimes[app].name} manages its own GPU and cache settings.</p>}
      <Install runtime={app} newer={!!file.parts || mtpName.test(file.path)} />
    </>
  );
  return (
    <div className={styles.setup} id='setup'>
      <div className={styles.layout}>
        <div className={styles.primary}>
          <fieldset disabled={busy}>
            <legend>Which file fits?</legend>
            <p>
              {repo} · {label}
            </p>
            <div className={styles.controls}>
              <MemoryControls
                device={device}
                onSelect={(kind) => {
                  if (kind === 'cpu') change({ gpuLayers: 0 });
                  else if (kind === 'gpu' && settings.gpuLayers === 0) change({ gpuLayers: 'auto' });
                }}
              >
                <label>
                  Context limit
                  <select value={settings.context} onChange={(e) => change({ context: Number(e.target.value) })}>
                    {[...new Set([...contexts, settings.context])]
                      .sort((a, b) => a - b)
                      .map((n) => (
                        <option key={n} value={n}>
                          {n.toLocaleString('en')} tokens
                        </option>
                      ))}
                  </select>
                </label>
              </MemoryControls>
            </div>
            <div role='status' className={styles.advice}>
              {device.chip && (
                <strong>
                  {device.chip} · {device.capacity} GiB.{' '}
                </strong>
              )}
              {device.notice ? (
                device.notice + ' '
              ) : !match ? (
                'Enter your memory to compare sizes locally. '
              ) : !suggestion ? (
                'No estimated match. Try a smaller model. '
              ) : selected ? (
                <strong>
                  {label} is our pick at {settings.context.toLocaleString('en')} tokens.{' '}
                </strong>
              ) : (
                <>
                  Suggested file ·{' '}
                  <button
                    type='button'
                    className={styles.pick}
                    onClick={() => {
                      change({ context: match.context! });
                      select?.(suggestion, { ...settings, context: match.context! });
                    }}
                  >
                    Use {suggestion.quantization} · {formatBytes(suggestion.bytes)}
                    {match.context !== settings.context ? ' at ' + match.context!.toLocaleString('en') + ' tokens' : ''}
                  </button>{' '}
                </>
              )}
              <span>
                {overBudget && <strong className={styles.warning}>Over budget. </strong>}
                {selected ? 'It' : label}
                {estimateForFile.rough ? ' roughly needs ' : ' needs an estimated '}
                {estimateForFile.required.toFixed(1)} GiB.
                {match && <> Your model budget is {match.budget.toFixed(1)} GiB.</>}
              </span>
              {overContext && (
                <strong className={styles.warning}>
                  This file lists a limit of {estimateForFile.maxContext?.toLocaleString('en')} tokens. Choose a shorter context.
                </strong>
              )}
            </div>
            <details>
              <summary>Estimate and llama.cpp settings</summary>
              <p>
                We preserve your context when possible, then prefer higher bit depths from 4 to 8. At the same bit depth we favor common formats. We budget for all
                weights, {estimateForFile.kv.toFixed(2)} GiB of context memory {estimateForFile.rough ? 'using a rough allowance' : 'based on the GGUF header'}
                {estimateForFile.recurrent > 0 && ', ' + (estimateForFile.recurrent * 1024).toFixed(2) + ' MiB of fixed recurrent state'} and runtime overhead. We reserve
                space for the system or GPU driver. Other apps, partial GPU offload and model architecture can change the result. Speed and quality vary.
              </p>
              <div className={styles.controls}>
                <label>
                  GPU layers
                  <select value={settings.gpuLayers} onChange={(e) => change({ gpuLayers: e.target.value === 'auto' ? 'auto' : Number(e.target.value) })}>
                    <option value='auto'>Automatic</option>
                    {[...new Set([0, 8, 16, 24, 32, 48, 64, 99, ...(typeof settings.gpuLayers === 'number' ? [settings.gpuLayers] : [])])].map((n) => (
                      <option key={n} value={n}>
                        {n === 0 ? 'CPU only' : n}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Key and value cache
                  <select value={settings.cacheType} onChange={(e) => change({ cacheType: e.target.value as RunSettings['cacheType'] })}>
                    <option value='f16'>F16</option>
                    <option value='q8_0'>Q8_0</option>
                    <option value='q4_0'>Q4_0</option>
                  </select>
                </label>
              </div>
              <p>Quantized caches need Flash Attention. {isDesktop() && 'Detection reads your chip and total memory on request.'}</p>
            </details>
            {select && files.length > 1 && (
              <label className={styles.variant}>
                Choose a file
                <select
                  id='weight'
                  value={file.path}
                  disabled={busy}
                  onChange={(e) =>
                    select(
                      files.find((item) => item.path === e.target.value)!,
                      settings,
                    )
                  }
                >
                  {files.map((item) => (
                    <option key={item.path} value={item.path}>
                      {item.quantization === 'GGUF' ? item.path : item.quantization} · {formatBytes(item.bytes)} · ~{estimate(item, settings).required.toFixed(1)} GiB in
                      memory
                    </option>
                  ))}
                </select>
              </label>
            )}
          </fieldset>
          {more && more.files.length > files.length && !busy && (
            <p>
              <a href={settingsPage(hubPage(pinned), settings, sample) + '#setup'}>Compare all {more.count} bundled GGUFs from this repository</a>
            </p>
          )}
          {incoming && key !== override?.key && <p>Settings loaded from this link. Review before running.</p>}
          {sample && !isDesktop() && (
            <p>
              {samples[sample].name} · <Copy text={prompts[sample]}>Copy test prompt</Copy>
            </p>
          )}
          <Fragment key={application}>{children(settings, (name) => setPreset({ key, name }))}</Fragment>
          {probe && (
            <p className={styles.probe}>
              {probe.available ? 'Hugging Face served the first 16 KiB' : 'Hugging Face could not be confirmed'} on {probe.checkedAt.slice(0, 10)}. Full downloads still
              need verification.
            </p>
          )}
          {!isDesktop() && (
            <section className={styles.terminal} aria-labelledby='terminal'>
              <h3 id='terminal'>Or let one command do it</h3>
              <p>It downloads the file, checks every byte against the published SHA-256 and starts the model offline.</p>
              {terminal}
            </section>
          )}
          <div className={styles.tools}>
            <Copy text={share}>Copy setup link</Copy>
            {actions}
            {isDesktop() && (
              <details>
                <summary>Run in another app</summary>
                {terminal}
              </details>
            )}
          </div>
        </div>
        {(files.length > 1 || isDesktop()) && (
          <FileComparison selected={file} files={files} settings={settings} budget={match?.budget} recommendation={suggestion} disabled={busy} onChoose={select} />
        )}
      </div>
    </div>
  );
}
