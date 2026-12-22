import { useEffect, useRef, useState } from 'react';
import type { HubFile } from '../../lib/hub';
import styles from './run-setup.module.css';

type Result = { percent: number } | { error: true } | { sha256: string; piecesRoot: string };

export function FileCheck({ file, expected, onMatch }: { file: HubFile; expected?: string; onMatch: (root: string | undefined) => void }) {
  const task = useRef<Worker | undefined>(undefined);
  const [status, setStatus] = useState('');
  const [percent, setPercent] = useState<number>();
  useEffect(() => () => task.current?.terminate(), []);

  function finish(message: string) {
    task.current?.terminate();
    task.current = undefined;
    setPercent(undefined);
    setStatus(message);
  }

  function check(local: File) {
    onMatch(undefined);
    setStatus('');
    if (local.size !== file.bytes) return finish('Different file size. Choose ' + file.path + '.');
    const retry = () => finish('Could not read the whole file. Try the ModelSwarm CLI or select it again.');
    try {
      const worker = new Worker(new URL('../../lib/file-identity.worker.ts', import.meta.url), { type: 'module' });
      task.current = worker;
      setPercent(0);
      worker.onmessage = ({ data }: MessageEvent<Result>) => {
        if (task.current !== worker) return;
        if ('error' in data) return retry();
        if ('percent' in data) return setPercent(data.percent);
        if (data.sha256 !== file.sha256 || (expected && data.piecesRoot !== expected)) {
          finish('The file hashes do not match. Check the revision and file before running.');
          return;
        }
        onMatch(data.piecesRoot);
        finish(expected ? 'SHA-256 and pieces root match.' : 'SHA-256 matches. The local pieces root is ready for report comparisons.');
      };
      worker.onerror = () => {
        if (task.current === worker) retry();
      };
      worker.postMessage(local);
    } catch {
      retry();
    }
  }

  return (
    <details className={styles.fileCheck}>
      <summary>{expected ? 'Verify a downloaded file' : 'Verify a local file to compare reports'}</summary>
      <p>Choose {file.path}. This browser checks the file on your device. Nothing is uploaded.</p>
      <input
        aria-label='Verify a local GGUF'
        type='file'
        accept='.gguf'
        disabled={percent !== undefined}
        onChange={(event) => {
          const input = event.target.files?.[0];
          event.target.value = '';
          if (input) check(input);
        }}
      />
      {percent !== undefined && (
        <button type='button' className='button button-small' onClick={() => finish('Verification cancelled.')}>
          Cancel check
        </button>
      )}
      <p role='status'>{percent !== undefined ? 'Checking file · ' + percent + '%' : status}</p>
    </details>
  );
}
