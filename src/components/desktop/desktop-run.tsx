import type { RunSettings, HubTarget } from '../../../desktop/api';
import { useLocation, useSearchParams } from 'react-router-dom';
import promptsForTests from '../../../cli/src/modelswarm/test-prompts.json';
import { deliveryFor, sampleFromLink, settingsFromLink, settingsPage } from '../../lib/model-fit';
import { useRef, useState } from 'react';
import { isBusyPhase, isMacApp, useDesktopState, followRun, useDesktopActivity, type RunOrigin } from '../../lib/desktop';
import { demoModel } from '../../data/demo-model';
import type { WeightDownload } from '../../lib/model-sources';
import { reportFileFor } from '../../lib/run-report';
import { samples } from '../../lib/samples';
import { formatBytes } from '../../data/catalogue';
import release from '../../data/demo-release.json';
import styles from './desktop-run.module.css';

const demoFile = { path: release.weights.path, sha256: release.weights.sha256, pieces_root: demoModel.piecesRoot, quantization: demoModel.quantization };
const prompts = {
  checking: 'Checking local files…',
  idle: 'Download & run',
  downloading: 'Downloading…',
  pausing: 'Saving progress…',
  paused: 'Resume & run',
  ready: 'Run on this computer',
  running: 'Generating…',
};

export function DesktopRun({
  selected,
  page = '#/release',
  settings,
  target,
  hub,
  onSample,
}: {
  onSample: (name?: keyof typeof promptsForTests) => void;
  selected?: WeightDownload;
  page?: string;
  settings?: RunSettings;
  target?: HubTarget;
  hub?: RunOrigin['hub'];
}) {
  const file = selected ? reportFileFor(selected) : demoFile;
  const id = selected && (target || selected.sha256 !== demoFile.sha256) ? selected.sha256 : 'demo';
  const { id: active, phase, completed, total, seed, uploaded, error, result: live, unit, source: transfer } = useDesktopState(id, target);
  const activity = useDesktopActivity();
  const { hash } = useLocation();
  const returned = hash === '#last-run' && activity?.page === page && activity.id === id ? activity.finished : undefined;
  const result = returned?.result ?? live;
  const source = returned?.result ? returned.source : transfer;
  const [params] = useSearchParams();
  const sample = sampleFromLink(params);
  const incoming = settingsFromLink(params);
  const reportPage = incoming ? settingsPage(page, incoming, sample) : page;
  const [draft, setDraft] = useState<{ sample?: string; prompt: string }>();
  const prompt = draft && draft.sample === sample ? draft.prompt : promptsForTests[sample ?? 'planet-v2'];
  const workload = (Object.keys(promptsForTests) as (keyof typeof promptsForTests)[]).find((key) => promptsForTests[key] === prompt);
  function setPrompt(value: string) {
    onSample((Object.keys(promptsForTests) as (keyof typeof promptsForTests)[]).find((key) => promptsForTests[key] === value));
    setPreviousRun(undefined);
    setDraft({ sample, prompt: value });
  }
  const canUsePeers = !target || !!(selected && deliveryFor(selected)?.swarms?.length);
  const [peers, setPeers] = useState(false);
  const [reuse, setReuse] = useState(false);
  const [previousRun, setPreviousRun] = useState<{ number: number; sample?: string }>();
  const showNewAnswer = useRef(false);
  const busy = isBusyPhase(phase);
  const cached = phase === 'ready' || phase === 'running';
  const send = window.modelSwarmDesktop?.send;
  const pause = phase === 'downloading' && (
    <button className='button' type='button' onClick={() => send?.({ action: 'pause' })}>
      Pause
    </button>
  );
  const size = selected ? formatBytes(selected.bytes) : demoModel.size;

  if (id !== active) {
    return (
      <div className={styles.runner} role='status'>
        {phase === 'downloading' || phase === 'pausing'
          ? 'Another file is downloading. Pause it to switch models.'
          : phase === 'running'
            ? 'Another model is running. Wait for it to finish.'
            : prompts.checking}
        <div className={styles.actions}>{pause}</div>
      </div>
    );
  }

  return (
    <div className={styles.runner} id={returned?.result ? undefined : 'last-run'}>
      {selected && <p>{selected.path}</p>}
      {phase === 'unavailable' ? (
        <div className={styles.actions}>
          <button type='button' className='button' onClick={() => send?.({ action: 'select', id, ...(target && id !== 'demo' ? { target } : {}) })}>
            Check again
          </button>
        </div>
      ) : (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (busy || !prompt.trim()) return;
            setPreviousRun({ number: live?.run ?? 0, sample });
            followRun({ id, target, page, path: file.path, link: settings ? settingsPage(page, settings, workload) : page, hub });
            showNewAnswer.current = true;
            send?.({
              action: 'run',
              id,
              prompt: prompt.trim(),
              peers: !cached && canUsePeers && peers,
              reuse: !cached && reuse,
              download: !cached,
              ...(file.pieces_root ? { expectedRoot: file.pieces_root } : {}),
              ...(settings ? { settings } : {}),
            });
          }}
        >
          <label htmlFor='desktop-prompt'>{selected ? 'Try a text prompt on this computer' : 'Ask Qwen on this computer'}</label>
          <textarea id='desktop-prompt' value={prompt} disabled={busy} onChange={(event) => setPrompt(event.target.value)} rows={2} maxLength={16384} required />
          <div className={styles.actions}>
            <label>
              Test prompt{' '}
              <select
                aria-label='Test prompt'
                disabled={busy}
                value={workload ?? ''}
                onChange={(event) => setPrompt(promptsForTests[event.target.value as keyof typeof promptsForTests] ?? '')}
              >
                <option value=''>Your own</option>
                <option value='planet-v2'>Short question</option>
                {workload === 'planet-v1' && <option value='planet-v1'>Short question (older wording)</option>}
                <option value='inventory-v1'>Inventory lookup · try 8K context</option>
              </select>
            </label>
          </div>
          <div className={styles.actions}>
            <button className='button button-primary' type='submit' disabled={busy || !prompt.trim()}>
              {prompts[phase]}
              {!cached && !busy && selected ? ' · ' + size : ''}
            </button>
            {pause}
            {phase === 'ready' && (
              <button type='button' className='button' onClick={() => send?.({ action: 'reveal', id })}>
                Show in folder
              </button>
            )}
            {cached && <span className={styles.verified}>✓ {size} verified</span>}
          </div>
        </form>
      )}
      {isMacApp() && !cached && phase !== 'checking' && phase !== 'unavailable' && (
        <label className={styles.check}>
          <input type='checkbox' checked={reuse} disabled={busy} onChange={(e) => setReuse(e.target.checked)} />
          <span>Check local ModelSwarm CLI, Hugging Face, OpenFace, Ollama, LM Studio and OpenAgents caches first. Matching files are reused without uploading.</span>
        </label>
      )}
      {canUsePeers && !cached && phase !== 'checking' && phase !== 'unavailable' && (
        <label className={styles.check}>
          <input type='checkbox' checked={peers} disabled={busy} onChange={(event) => setPeers(event.target.checked)} />
          <span>Use BitTorrent alongside HTTPS. Peers can see your IP address and download pieces from you during the transfer.</span>
        </label>
      )}
      <div role='status'>
        {phase === 'downloading' || phase === 'pausing' ? (
          <>
            {source && <span>{source}</span>}
            <progress aria-label={unit === 'bytes' ? 'Downloaded bytes' : 'Verified pieces'} value={total ? completed : undefined} max={total || 1} />
            {total ? (unit === 'bytes' ? formatBytes(completed) + ' of ' + formatBytes(total) : `${completed} of ${total} pieces verified`) : 'Preparing download…'}
          </>
        ) : phase === 'paused' ? (
          'Resume to recheck saved pieces and finish.'
        ) : phase === 'running' ? (
          'Running locally with llama.cpp…'
        ) : (
          'Your prompt stays on this computer.'
        )}
      </div>
      {(error || returned?.error) && (
        <p role='alert' className={styles.error}>
          {error ?? returned?.error}
        </p>
      )}
      {result && (returned?.result || (previousRun && previousRun.sample === sample && result.run > previousRun.number)) && (
        <div
          className={styles.output}
          id={returned?.result ? 'last-run' : undefined}
          aria-live='polite'
          ref={(element) => {
            if (element && showNewAnswer.current) {
              showNewAnswer.current = false;
              element.scrollIntoView({ block: 'nearest' });
            }
          }}
        >
          {returned?.result && (
            <strong>
              Last run · {result.metrics.profile.workload === 'inventory-v1' ? 'Inventory lookup' : result.metrics.profile.workload ? 'Short question' : 'Custom prompt'}
            </strong>
          )}
          {result.answer ? (
            <p className={styles.answer}>{result.answer}</p>
          ) : (
            <p className={styles.error} role='alert'>
              {result.verdict === 'out-of-memory'
                ? 'Out of memory. Try a smaller context or file.'
                : result.verdict === 'context-limit'
                  ? 'The prompt is too long. Increase the context limit or shorten the prompt.'
                  : result.verdict === 'runtime-error'
                    ? 'The runtime could not load this model or configuration. Check model support and cache settings.'
                    : result.verdict === 'timed-out'
                      ? 'The run stopped after three minutes. Try a smaller model.'
                      : result.verdict === 'crashes'
                        ? 'The runtime crashed before it could answer. Try another file or different settings.'
                        : 'No answer. Check runtime support and try another file or different settings.'}
            </p>
          )}
          {result.metrics.profile?.workload && result.metrics.profile.sample_match !== undefined && (
            <p>
              {result.metrics.profile.sample_match ? 'Answer contains' : 'Answer is missing'} the expected text “{samples[result.metrics.profile.workload].answer}”.
            </p>
          )}
          {source && <p>{source} · File verified</p>}
          <p>
            {result.metrics.hardware} · {result.metrics.runtime}
          </p>
          <p>
            {result.metrics.generation_tokens_per_second !== undefined && <>{result.metrics.generation_tokens_per_second} tokens/s · </>}
            {result.metrics.peak_memory_gib !== undefined && <>{result.metrics.peak_memory_gib} GiB peak memory · </>}
            {result.metrics.context_tokens} context
          </p>
          <a
            href={`${reportPage}#run-reports`}
            onClick={() => {
              window.dispatchEvent(new CustomEvent('modelswarm:review-report', { detail: { file, report: { ...result.metrics, verdict: result.verdict ?? 'works' } } }));
            }}
          >
            {selected ? 'Review run report' : 'Review run report before sharing'}
          </a>
        </div>
      )}
      {isMacApp() && selected && !target && phase === 'ready' && (
        <p>
          <a href='#/models#cache'>Share this file from your computer</a> by scanning for verified downloads and selecting it.
        </p>
      )}
      {((!selected && cached) || seed !== 'off') && (
        <label className={styles.check}>
          <input
            type='checkbox'
            disabled={seed === 'starting' || seed === 'stopping'}
            checked={seed === 'starting' || seed === 'on'}
            onChange={(event) => send?.({ action: 'seed', enabled: event.target.checked })}
          />
          <span>
            Seed Qwen until I quit. Your IP address is visible to peers. Upload limit 2 MiB/s.
            {seed === 'on' && <strong> {formatBytes(uploaded)} uploaded</strong>}
            {seed === 'starting' && ' Preparing…'}
          </span>
        </label>
      )}
    </div>
  );
}
