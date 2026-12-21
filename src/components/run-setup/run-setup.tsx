import { Fragment, useEffect, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import type { RunSettings } from '../../../desktop/api';
import { formatBytes } from '../../data/catalogue';
import { isDesktop, useDesktopBusy } from '../../lib/desktop';
import { type HubFile, type RuntimeName, runCommand } from '../../lib/hub';
import { contexts, defaults, deliveryFor, estimate, recommend, sampleFromLink, settingsFromLink, settingsPage, type Memory } from '../../lib/model-fit';
import prompts from '../../../cli/src/modelswarm/test-prompts.json';
import { doc } from '../../data/content';
import { FileComparison } from './file-comparison';
import styles from './run-setup.module.css';

export function pageUrl(page: string) {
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

type Workload = keyof typeof prompts;
type Props = {
  repo: string;
  revision: string;
  files: HubFile[];
  file: HubFile;
  page: string;
  choose?: (file: HubFile, settings: RunSettings, sample?: Workload) => void;
  children: (settings: RunSettings, onSample: (sample?: Workload) => void) => ReactNode;
};

export function RunSetup({ repo, revision, files, file, page, choose, children }: Props) {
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
  const settings = (override?.key === key ? override.settings : incoming) ?? defaults;
  const change = (next: Partial<RunSettings>) => setOverride({ key, settings: { ...settings, ...next } });
  const [unified, setUnified] = useState(isDesktop);
  const [capacities, setCapacities] = useState<Partial<Record<Memory['kind'], string>>>({});
  // A CPU-only replay can't spend VRAM. Keep each memory pool's last value
  // separate so applying a preset never turns the GPU size into system RAM.
  const kind = unified ? 'unified' : settings.gpuLayers === 0 ? 'cpu' : 'gpu';
  const capacity = capacities[kind] ?? '';
  const [chip, setChip] = useState('');
  const [detectFailed, setDetectFailed] = useState(false);
  const [runtime, setRuntime] = useState<RuntimeName>('llama.cpp');
  const busy = useDesktopBusy();
  const gib = Number(capacity);
  const valid = gib >= 1 && gib <= 4096 && Number.isInteger(gib);
  const match = valid ? recommend(files, { kind, gib }, settings) : undefined;
  const estimateForFile = estimate(file, settings);
  const probe = deliveryFor(file);
  const suggestion = match?.file;
  const selected = suggestion?.sha256 === file.sha256 && suggestion.path === file.path && match?.context === settings.context;
  const command = runCommand(repo, revision, file, settings, runtime, sample);
  const share = pageUrl(settingsPage(page, settings, sample) + '#setup');
  const label = file.quantization.length > 32 ? file.path.split('/').at(-1)! : file.quantization;
  async function detect() {
    try {
      const hw = await window.modelSwarmDesktop!.hardware();
      setUnified(true);
      setCapacities((prev) => ({ ...prev, unified: String(hw.gib) }));
      setChip(hw.chip);
      setDetectFailed(false);
    } catch {
      setDetectFailed(true);
    }
  }
  return (
    <div className={styles.setup} id='setup'>
      <div className={styles.layout}>
        <div className={styles.primary}>
          <fieldset disabled={busy}>
            <legend>Which file fits?</legend>
            <div className={styles.controls}>
              <label>
                Memory
                <select
                  value={kind}
                  onChange={(e) => {
                    setChip('');
                    setUnified(e.target.value === 'unified');
                    if (e.target.value === 'cpu') change({ gpuLayers: 0 });
                    else if (e.target.value === 'gpu' && settings.gpuLayers === 0) change({ gpuLayers: 'auto' });
                  }}
                >
                  <option value='unified'>Unified memory</option>
                  <option value='gpu'>GPU memory</option>
                  <option value='cpu'>CPU memory</option>
                </select>
              </label>
              <label>
                Total GiB
                <input
                  type='number'
                  min={1}
                  max={4096}
                  step={1}
                  inputMode='numeric'
                  placeholder='e.g. 16'
                  value={capacity}
                  onChange={(e) => {
                    setChip('');
                    setCapacities({ ...capacities, [kind]: e.target.value });
                  }}
                />
              </label>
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
              {isDesktop() && (
                <button type='button' className='button button-small' onClick={() => void detect()}>
                  Detect my Mac
                </button>
              )}
            </div>
            <div role='status' className={styles.advice}>
              {chip && (
                <strong>
                  {chip} · {gib} GiB.{' '}
                </strong>
              )}
              {detectFailed && 'Couldn’t detect this Mac. Enter memory manually. '}
              {capacity && !valid ? (
                'Enter 1–4,096 whole GiB. '
              ) : !match ? (
                'Enter your memory to compare sizes locally. '
              ) : !suggestion ? (
                'Even the smallest file may exceed this budget. Try a smaller model. '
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
                Selected file{estimateForFile.rough ? ' roughly needs ' : ' needs an estimated '}
                {estimateForFile.required.toFixed(1)} GiB.
              </span>
              {estimateForFile.maxContext && estimateForFile.maxContext < settings.context && <strong> This exceeds the file’s stated context limit.</strong>}
            </div>
            <details>
              <summary>Estimate and llama.cpp settings</summary>
              <p>
                We keep your context when possible and prefer the largest 4–8 bit quantization that fits. We budget for all weights, {estimateForFile.kv.toFixed(2)} GiB
                of context memory {estimateForFile.rough ? 'using a rough allowance' : 'based on the GGUF header'} and runtime overhead.{' '}
                {match ? 'After reserving headroom, the budget is ' + match.budget.toFixed(1) + ' GiB. ' : ''}Other apps, partial GPU offload and model architecture can
                change the result. Speed and quality vary.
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
          {incoming && key !== override?.key && <p>Settings loaded from this link. Review before running.</p>}
          {sample && !isDesktop() && (
            <p>
              {sample === 'inventory-v1' ? 'Inventory lookup' : 'Planet question'} · <Copy text={prompts[sample]}>Copy test prompt</Copy>
            </p>
          )}
          <Fragment key={application}>{children(settings, (name) => setPreset({ key, name }))}</Fragment>
          {probe && (
            <p className={styles.probe}>
              {probe.available ? 'Hugging Face served the first 16 KiB' : 'Hugging Face could not be confirmed'} on {probe.checkedAt.slice(0, 10)}. Full downloads still
              need verification.
            </p>
          )}
          <div className={styles.tools}>
            <Copy text={share}>Copy setup link</Copy>
            <details>
              <summary>Run in another app</summary>
              <label>
                Local runtime
                <select value={runtime} onChange={(event) => setRuntime(event.target.value as RuntimeName)}>
                  <option value='llama.cpp'>llama.cpp</option>
                  <option value='ollama'>Ollama</option>
                  <option value='lmstudio'>LM Studio</option>
                </select>
              </label>
              {command && (
                <>
                  <code>{command}</code>
                  <Copy text={command}>Copy run command</Copy>
                </>
              )}
              <p>
                <a href={doc('cli/README.md')}>Install the CLI</a> and your runtime first. {runtime !== 'llama.cpp' && 'This app manages its own GPU and cache settings.'}
              </p>
            </details>
          </div>
        </div>
        {(files.length > 1 || isDesktop()) && (
          <FileComparison selected={file} files={files} settings={settings} budget={match?.budget} recommendation={suggestion} disabled={busy} onChoose={select} />
        )}
      </div>
    </div>
  );
}
