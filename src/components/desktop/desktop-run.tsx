import { useRef, useState } from 'react';
import { useDesktopState } from '../../lib/desktop';
import { demoModel } from '../../data/demo-model';
import { formatBytes, type Model } from '../../data/catalogue';
import release from '../../data/demo-release.json';
import styles from './desktop-run.module.css';

const file = { path: release.weights.path, sha256: release.weights.sha256, pieces_root: demoModel.piecesRoot, quantization: demoModel.quantization };
const prompts = {
  checking: 'Checking local files…',
  idle: 'Download & run',
  downloading: 'Downloading…',
  pausing: 'Saving progress…',
  paused: 'Resume & run',
  ready: 'Run on this Mac',
  running: 'Generating…',
};

export function DesktopRun({ model }: { model?: Model }) {
  const files = model?.file ? [model.file, ...(model.otherFiles ?? [])] : [];
  const [index, setIndex] = useState(0);
  const selected = files[index];
  const id = selected?.sha256 ?? 'demo';
  const { id: active, phase, completed, total, seed, uploaded, error, result } = useDesktopState(id);
  const [prompt, setPrompt] = useState('Which planet is the largest in our solar system? Answer in one sentence.');
  const [peers, setPeers] = useState(false);
  const [previousRun, setPreviousRun] = useState<number>();
  const showNewAnswer = useRef(false);
  const busy = phase === 'checking' || phase === 'downloading' || phase === 'pausing' || phase === 'running';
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
    <div className={styles.runner}>
      {selected && (
        <>
          {files.length > 1 && (
            <label>
              Choose a file
              <select value={index} onChange={(event) => setIndex(Number(event.target.value))} disabled={busy}>
                {files.map((item, number) => (
                  <option key={item.sha256} value={number}>
                    {item.quantization} · {formatBytes(item.bytes)}
                  </option>
                ))}
              </select>
            </label>
          )}
          <p>{selected.path}</p>
        </>
      )}
      {phase === 'unavailable' ? (
        <div className={styles.actions}>
          <button type='button' className='button' onClick={() => send?.({ action: 'select', id })}>
            Check again
          </button>
        </div>
      ) : selected && !cached ? (
        <>
          <div className={styles.actions}>
            <button className='button button-primary' type='button' disabled={busy} onClick={() => send?.({ action: 'download', id })}>
              {busy ? prompts[phase] : (phase === 'paused' ? 'Resume ' : 'Download ') + size}
            </button>
            {pause}
          </div>
          <p>Downloads only this file from Hugging Face and checks it against the catalogue’s SHA-256. You choose when to run it.</p>
        </>
      ) : (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (busy || !prompt.trim()) return;
            setPreviousRun(result?.run ?? 0);
            showNewAnswer.current = true;
            send?.({ action: 'run', id, prompt: prompt.trim(), peers });
          }}
        >
          <label htmlFor='desktop-prompt'>{selected ? 'Try a text prompt on this Mac' : 'Ask Qwen on this Mac'}</label>
          <textarea
            id='desktop-prompt'
            value={prompt}
            disabled={busy}
            onChange={(event) => {
              setPreviousRun(undefined);
              setPrompt(event.target.value);
            }}
            rows={2}
            maxLength={500}
            required
          />
          <div className={styles.actions}>
            <button className='button button-primary' type='submit' disabled={busy || !prompt.trim()}>
              {prompts[phase]}
            </button>
            {pause}
            {phase === 'ready' && (
              <button type='button' className='button' onClick={() => send?.({ action: 'reveal', id })}>
                Show in Finder
              </button>
            )}
            {cached && <span className={styles.verified}>✓ {size} verified</span>}
          </div>
        </form>
      )}
      {!selected && !cached && phase !== 'checking' && phase !== 'unavailable' && (
        <label className={styles.check}>
          <input type='checkbox' checked={peers} disabled={busy} onChange={(event) => setPeers(event.target.checked)} />
          <span>Use BitTorrent alongside HTTPS. Peers can see your IP address and download pieces from you during the transfer.</span>
        </label>
      )}
      <div role='status'>
        {phase === 'downloading' || phase === 'pausing' ? (
          <>
            <progress aria-label='Verified pieces' value={total ? completed : undefined} max={total || 1} />
            {total ? `${completed} of ${total} pieces verified` : 'Preparing download…'}
          </>
        ) : phase === 'paused' ? (
          'Resume to recheck saved pieces and finish.'
        ) : phase === 'running' ? (
          'Running locally with llama.cpp…'
        ) : (
          'Your prompt stays on this Mac.'
        )}
      </div>
      {error && (
        <p role='alert' className={styles.error}>
          {error}
        </p>
      )}
      {previousRun !== undefined && result && result.run > previousRun && (
        <div
          className={styles.output}
          aria-live='polite'
          ref={(element) => {
            if (element && showNewAnswer.current) {
              showNewAnswer.current = false;
              element.scrollIntoView({ block: 'nearest' });
            }
          }}
        >
          <p className={styles.answer}>{result.answer}</p>
          <p>
            {result.metrics.hardware} · {result.metrics.runtime}
          </p>
          <p>
            {result.metrics.generation_tokens_per_second !== undefined && <>{result.metrics.generation_tokens_per_second} tokens/s · </>}
            {result.metrics.peak_memory_gib} GiB peak memory · {result.metrics.context_tokens} context
          </p>
          {!selected && (
            <a
              href='#/release#discussion-title'
              onClick={() => {
                window.dispatchEvent(new CustomEvent('modelswarm:review-report', { detail: { file, report: { ...result.metrics, verdict: 'works' } } }));
              }}
            >
              Review run report before sharing
            </a>
          )}
        </div>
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
