import { useEffect, useRef, useState } from 'react';
import { demoModel } from '../../data/demo-model';
import release from '../../data/demo-release.json';
import prompts from '../../../cli/src/modelswarm/test-prompts.json';
import { ModelFileError, verifiedWeights } from '../../lib/browser-run';
import type { RunReportInput } from '../../lib/run-report';
import type { loadQwen } from './runtime';
import styles from '../desktop/desktop-run.module.css';

const file = { path: release.weights.path, sha256: release.weights.sha256, pieces_root: demoModel.piecesRoot, quantization: demoModel.quantization };
const status = {
  idle: 'Your prompt stays on this device. Download from Hugging Face or choose the same Q4_K_M file. If memory is tight, close other tabs first.',
  downloading: 'Downloading and checking SHA-256…',
  checking: 'Checking SHA-256…',
  loading: 'File verified. Loading Qwen in this tab…',
  generating: 'Qwen is answering…',
  ready: '✓ File verified. Qwen is ready for another question.',
};
type Phase = keyof typeof status;
type Session = { controller: AbortController; generate?: Awaited<ReturnType<typeof loadQwen>> };

export function BrowserRun() {
  const [prompt, setPrompt] = useState(prompts['planet-v2']);
  const [phase, setPhase] = useState<Phase>('idle');
  const [percent, setPercent] = useState(0);
  const [error, setError] = useState('');
  const [answer, setAnswer] = useState('');
  const [report, setReport] = useState<RunReportInput>();
  const session = useRef<Session | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const ready = phase === 'ready';
  const busy = phase !== 'idle' && !ready;

  useEffect(
    () => () => {
      session.current?.controller.abort();
      session.current = null;
    },
    [],
  );

  function unload() {
    session.current?.controller.abort();
    session.current = null;
    setPhase('idle');
    setAnswer('');
    setReport(undefined);
  }

  async function run(source?: File) {
    if (busy || !prompt.trim()) return;
    if (typeof WebAssembly === 'undefined' || typeof Worker === 'undefined' || typeof TransformStream === 'undefined') {
      setError('This browser cannot run Qwen. Try a current desktop browser or download the GGUF for a local app.');
      return;
    }
    const controller = session.current?.controller ?? new AbortController();
    let generate = session.current?.generate;
    session.current = { controller, generate };
    const { signal } = controller;
    setError('');
    setAnswer('');
    setReport(undefined);
    setPercent(0);
    let failure = source ? 'Could not read that file. Choose the Qwen Q4_K_M file again.' : 'Download failed. Try again or use a local GGUF.';
    try {
      if (!generate) {
        setPhase(source ? 'checking' : 'downloading');
        const weights = await verifiedWeights(source ?? demoModel.https, release.weights, signal, setPercent);
        signal.throwIfAborted();
        setPhase('loading');
        failure = 'Could not load Qwen. Try a current desktop browser with more free memory.';
        const { loadQwen } = await import('./runtime');
        generate = await loadQwen(weights, signal);
        signal.throwIfAborted();
        session.current = { controller, generate };
      }
      setPhase('generating');
      failure = 'Qwen could not answer. Try a shorter question or free up memory.';
      const result = await generate(prompt.trim(), setAnswer);
      signal.throwIfAborted();
      setReport(result);
      setPhase('ready');
    } catch (cause) {
      if (signal.aborted) return;
      unload();
      setError(cause instanceof ModelFileError ? cause.message : failure);
    }
  }

  return (
    <div className={styles.runner}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void run();
        }}
      >
        <label htmlFor='qwen-prompt'>Ask Qwen in this browser</label>
        <textarea
          id='qwen-prompt'
          rows={2}
          value={prompt}
          onChange={(event) => {
            setPrompt(event.target.value);
            setReport(undefined);
            setAnswer('');
          }}
          maxLength={500}
          required
          disabled={busy}
        />
        <div className={styles.actions}>
          {!busy && (
            <button type='submit' className='button button-primary' disabled={!prompt.trim()}>
              {ready ? 'Run again' : `Download & run · ${demoModel.size}`}
            </button>
          )}
          {phase === 'idle' ? (
            <>
              <button type='button' className='button' disabled={!prompt.trim()} onClick={() => picker.current?.click()}>
                Use a local GGUF
              </button>
              <input
                type='file'
                accept='.gguf'
                id='qwen-file'
                hidden
                ref={picker}
                onChange={(event) => {
                  const source = event.target.files?.[0];
                  event.target.value = '';
                  if (source) void run(source);
                }}
              />
            </>
          ) : (
            <button type='button' className='button' onClick={unload}>
              {busy ? 'Cancel' : 'Unload model'}
            </button>
          )}
        </div>
      </form>
      <div role='status' className={ready ? styles.verified : undefined}>
        {status[phase]}
      </div>
      {(phase === 'downloading' || phase === 'checking') && (
        <label>
          {percent}%<progress value={percent} max={100} aria-label='Model file progress' />
        </label>
      )}
      {error && (
        <p role='alert' className={styles.error}>
          {error}
        </p>
      )}
      {answer && (
        <div className={styles.output}>
          <p className={styles.answer}>{answer}</p>
          {report && (
            <>
              <p>
                Generated on your CPU
                {report.generation_tokens_per_second !== undefined && <> · {report.generation_tokens_per_second} tokens/s</>}
              </p>
              <a
                href='#/release#run-reports'
                onClick={() => {
                  window.dispatchEvent(new CustomEvent('modelswarm:review-report', { detail: { file, report } }));
                }}
              >
                Review run report before sharing
              </a>
            </>
          )}
        </div>
      )}
    </div>
  );
}
