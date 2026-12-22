import { useRef, useState } from 'react';
import { encodeRunReport, readRunReport, type RunReportFile, type RunReportInput } from '../../lib/run-report';
import { Copy } from '../run-setup/run-setup';
import styles from './run-report-table.module.css';

type Props = {
  file: RunReportFile;
  saved?: RunReportInput;
  count: number;
  onCompare: (reports: RunReportInput[]) => void;
};

export function ReportExchange({ file, saved, count, onCompare }: Props) {
  const [message, setMessage] = useState('');
  const [pending, setPending] = useState(false);
  const paste = useRef<HTMLTextAreaElement>(null);
  const maximum = 8;
  let exportText: string | undefined;
  if (saved) {
    try {
      exportText = encodeRunReport(saved, file);
    } catch {
      // An alias can have a longer filename than the one in a saved 4 KiB report.
    }
  }

  async function compare(files: File[] | string) {
    setPending(true);
    setMessage('');
    try {
      const values = typeof files === 'string' ? [files] : files;
      if (!values.length) return;
      if (count + values.length > maximum) throw new Error('Compare up to eight imported reports. Clear the comparison to start again.');
      const reports = await Promise.all(
        values.map(async (input) => {
          const error = 'Check that each report is valid JSON for this file and quantization, at most 4,096 bytes.';
          if (typeof input !== 'string' && input.size > 4096) throw new Error(error);
          const report = readRunReport(typeof input === 'string' ? input : await input.text(), file);
          if (!report) throw new Error(error);
          return report;
        }),
      );
      onCompare(reports);
      if (paste.current) paste.current.value = '';
      setMessage(reports.length === 1 ? 'One report added to the table.' : reports.length + ' reports added to the table.');
    } catch (e) {
      setMessage(e instanceof Error ? e.message : 'Could not read this report.');
    } finally {
      setPending(false);
    }
  }
  return (
    <details className={styles.identity}>
      <summary>Compare reports from another device</summary>
      <div className={styles.exchange}>
        <p>
          Open a ModelSwarm CLI report or paste a saved run. Both file hashes and the quantization must match. Imported results are self-reported, unsigned and kept only
          on this page.
        </p>
        <label>
          Open report files
          <input
            type='file'
            multiple
            accept='.json,application/json'
            disabled={pending}
            onChange={(e) => {
              const files = Array.from(e.target.files ?? []);
              e.target.value = '';
              if (files.length) void compare(files);
            }}
          />
        </label>
        <label>
          Paste report JSON
          <textarea ref={paste} rows={2} disabled={pending} autoComplete='off' spellCheck={false} />
        </label>
        <div>
          <button type='button' className='button button-small' disabled={pending} onClick={() => void compare(paste.current?.value ?? '')}>
            Compare pasted report
          </button>
          {count > 0 && (
            <button
              type='button'
              className='button button-small'
              disabled={pending}
              onClick={() => {
                onCompare([]);
                setMessage('Imported results cleared.');
              }}
            >
              Clear imported results ({count})
            </button>
          )}
        </div>
        <p role='status'>{pending ? 'Checking file identities…' : message}</p>
        {saved && (
          <>
            <p>Your saved run includes the hardware, notes and measurements you entered. Review those before sending a copy.</p>
            {exportText ? <Copy text={exportText}>Copy saved report JSON</Copy> : <p>Shorten the saved note to fit this file’s report.</p>}
          </>
        )}
      </div>
    </details>
  );
}
