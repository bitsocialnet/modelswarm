import { useState } from 'react';
import type { RunSettings } from '../../../desktop/api';
import { formatBytes } from '../../data/catalogue';
import { type HubFile } from '../../lib/hub';
import { inventoryResults } from '../../lib/measured-runs';
import { estimate } from '../../lib/model-fit';
import styles from './run-setup.module.css';

type Props = {
  files: HubFile[];
  selected: HubFile;
  settings: RunSettings;
  budget?: number;
  recommendation?: HubFile;
  disabled: boolean;
  onChoose?: (file: HubFile, settings: RunSettings) => void;
};

export function FileComparison({ files, selected, settings, budget, recommendation, disabled, onChoose }: Props) {
  const [machine, setMachine] = useState('');
  const sizes =
    files.length <= 6
      ? files
      : [...new Set([selected, recommendation, ...['Q4_K_M', 'Q6_K', 'Q8_0'].map((name) => files.find((f) => f.quantization === name)), files[0]])].filter(
          (f): f is HubFile => !!f,
        );
  const tested = sizes.map((file) => ({ file, results: inventoryResults(file) }));
  const machines = [...new Set(tested.flatMap((item) => item.results.map((result) => result.hardware)))];
  const hardware = machines.includes(machine) ? machine : machines[0];
  const rows = tested
    .sort((a, b) => a.file.bytes - b.file.bytes)
    .map(({ file, results }) => ({
      file,
      fit: estimate(file, settings),
      measurement: results.find((result) => result.hardware === hardware),
    }));
  const sample = rows.find((row) => row.file === selected)?.measurement ?? rows.find((row) => row.measurement)?.measurement;
  return (
    <aside className={styles.compare} aria-label='File comparison'>
      <h3>{files.length > 1 ? 'Compare files' : 'Memory estimate'}</h3>
      <p>
        RAM at {settings.context.toLocaleString('en')} tokens · {settings.cacheType.toUpperCase()} cache
        {budget !== undefined ? ' · ' + Math.max(0, budget).toFixed(1) + ' GiB budget' : ''}
      </p>
      {machines.length > 1 && (
        <label className={styles.testDevice}>
          Speed measured on
          <select value={hardware} onChange={(event) => setMachine(event.target.value)}>
            {machines.map((item) => (
              <option key={item} value={item}>
                {item.split(' · ')[0]}
              </option>
            ))}
          </select>
        </label>
      )}
      <table>
        <thead>
          <tr>
            <th scope='col'>File</th>
            <th scope='col'>Download</th>
            <th scope='col'>Est. RAM</th>
            {sample && (
              <th scope='col' title='Generated tokens per second on the 8,192-token inventory test'>
                8K tok/s
              </th>
            )}
          </tr>
        </thead>
        <tbody>
          {rows.map(({ file, fit, measurement }) => {
            const active = file.path === selected.path;
            const over = budget !== undefined && fit.required > budget;
            return (
              <tr key={file.path} data-active={active || undefined}>
                <th scope='row'>
                  {onChoose && files.length > 1 ? (
                    <button type='button' disabled={disabled} aria-pressed={active} title={file.path} onClick={() => onChoose(file, settings)}>
                      {file.quantization}
                    </button>
                  ) : (
                    file.quantization
                  )}
                </th>
                <td>{formatBytes(file.bytes)}</td>
                <td>
                  {fit.required.toFixed(1)} GiB{over && <span className={styles.over}>Over</span>}
                </td>
                {sample && <td>{measurement?.generation_tokens_per_second?.toFixed(1) ?? '—'}</td>}
              </tr>
            );
          })}
        </tbody>
      </table>
      {files.length > sizes.length && (
        <p>
          Showing {sizes.length} of {files.length} sizes. Use the file menu for every option.
        </p>
      )}
      {sample && (
        <p>
          Generation speed on {sample.hardware} with the 8,192-token inventory test.{' '}
          {rows.every((row) => row.measurement?.profile?.sample_match !== false)
            ? 'The measured files returned the expected text.'
            : rows.some((row) => row.measurement?.profile?.sample_match)
              ? 'Some answers missed the expected text.'
              : 'None of the measured files returned the expected text.'}{' '}
          <a href={sample.page + '#run-reports'}>See test details</a>
        </p>
      )}
      <p>RAM includes the weights, context cache and estimated runtime overhead. Other apps can reduce available memory.</p>
    </aside>
  );
}
