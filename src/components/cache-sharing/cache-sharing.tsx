import { SectionLink } from '../section-head/section-head';
import { useState } from 'react';
import type { CacheMatch, CacheSharing } from '../../../desktop/api';
import { formatBytes, formatSeeders } from '../../data/catalogue';
import { observedAt } from '../../data/openface.json';
import { useDesktopSnapshot } from '../../lib/desktop';
import { isEndangered, preservationCandidates } from '../../lib/preservation';
import styles from './cache-sharing.module.css';

function Match({ match }: { match: CacheMatch }) {
  return (
    <>
      <span>
        {match.name}
        {match.observedAt && isEndangered(match.seeders) && (
          <span className={styles.hint}>
            Endangered swarm · {formatSeeders(match.seeders)} on OpenFace · <time>{match.observedAt}</time>
          </span>
        )}
      </span>
      <span>
        {match.source} · {match.license} · {formatBytes(match.bytes)}
      </span>
    </>
  );
}

function Preservation({ storageGiB }: { storageGiB: number }) {
  const candidates = preservationCandidates();
  return (
    <div>
      <p>
        Download up to <span className={styles.data}>{storageGiB} GiB</span> from Hugging Face over HTTPS this session. ModelSwarm verifies each SHA-256 before sharing.
        These OpenFace archives had fewer than three seeders on <time>{observedAt}</time>. Counts may have changed.
      </p>
      <details>
        <summary>{candidates.length} eligible models · fewest seeders first</summary>
        <p>
          Only the first GGUF from each archive is eligible. Matches from the latest scan get space first. The app may still download a file added between scans. A failed
          download counts against the session limit.
        </p>
        <ol>
          {candidates.map(({ file, seeders, license }) => (
            <li className={styles.row} key={file.sha256}>
              <span>{file.path}</span>
              <span>
                {formatSeeders(seeders)} · {license} · {formatBytes(file.bytes)}
                {file.bytes > storageGiB * 2 ** 30 && ' · Over limit'}
              </span>
            </li>
          ))}
        </ol>
      </details>
    </div>
  );
}

function ManualFiles({ matches, selected, setIds }: { matches: CacheMatch[]; selected: ReadonlySet<string>; setIds: (ids: string[]) => void }) {
  if (!matches.length) return null;
  return (
    <fieldset className={styles.list}>
      <legend>Select files to share</legend>
      {matches.map((match) => (
        <label key={match.id} className={styles.file}>
          <input
            type='checkbox'
            checked={selected.has(match.id)}
            onChange={(event) => setIds(event.target.checked ? [...selected, match.id] : [...selected].filter((id) => id !== match.id))}
          />
          <Match match={match} />
        </label>
      ))}
    </fieldset>
  );
}

function CacheOptions({ sharing }: { sharing: CacheSharing }) {
  const { matches, selection } = sharing;
  const [mode, setMode] = useState<'manual' | 'auto' | 'preserve'>('manual');
  const [ids, setIds] = useState<string[]>(selection?.ids ?? []);
  const [uploadMiB, setUpload] = useState(selection?.uploadMiB ?? 2);
  const [storageGiB, setStorage] = useState(selection?.storageGiB ?? 16);
  const automatic = mode !== 'manual';
  const startLabels = { manual: 'Start sharing', auto: 'Start automatic sharing', preserve: 'Start sharing and downloading' };
  const preserve = mode === 'preserve';
  const selected = new Set(ids);
  const size = matches.reduce((bytes, match) => bytes + (selected.has(match.id) ? match.bytes : 0), 0);
  const tooLarge = size > storageGiB * 2 ** 30;

  return (
    <>
      <fieldset className={styles.list}>
        <legend>Sharing mode</legend>
        <div className={styles.controls}>
          <label>
            <input type='radio' name='cache-mode' checked={!automatic} onChange={() => setMode('manual')} />
            Choose files
          </label>
          <label>
            <input type='radio' name='cache-mode' checked={automatic} onChange={() => setMode('auto')} />
            Share matching files automatically
          </label>
        </div>
      </fieldset>
      {automatic ? (
        <p>
          Check the listed folders every minute and share verified matches while space remains, including files you add later.
          {preserve && ' If a check falls during a download, it waits until that file finishes.'}
        </p>
      ) : (
        <ManualFiles matches={matches} selected={selected} setIds={setIds} />
      )}
      <div className={styles.controls}>
        <label>
          Total upload
          <select value={uploadMiB} onChange={(event) => setUpload(Number(event.target.value))}>
            {[1, 2, 5, 10, 25, 50, 100].map((limit) => (
              <option key={limit} value={limit}>
                {limit} MiB/s
              </option>
            ))}
          </select>
        </label>
        <label>
          Shared file limit
          <select value={storageGiB} onChange={(event) => setStorage(Number(event.target.value))}>
            {[1, 2, 4, 8, 16, 32, 64, 128, 256, 512, 1024].map((limit) => (
              <option key={limit} value={limit}>
                {limit} GiB
              </option>
            ))}
          </select>
        </label>
        {!automatic && (
          <span role='status' className={tooLarge ? styles.error : undefined}>
            <span className={styles.data}>{formatBytes(size)}</span> selected{tooLarge && ' · Select fewer files or raise the limit.'}
          </span>
        )}
      </div>
      {automatic && (
        <>
          <label className={styles.preserve}>
            <input type='checkbox' checked={preserve} onChange={(event) => setMode(event.target.checked ? 'preserve' : 'auto')} />
            Preserve endangered models
          </label>
          {preserve ? <Preservation storageGiB={storageGiB} /> : <p>Leave this off to share cached files without downloading models.</p>}
        </>
      )}
      <p>
        Check licenses before sharing. BitTorrent peers can see your IP address. The disk limit counts the full size of temporary APFS clones
        {preserve && ' and downloads'} across all swarms. Stop sharing or quit to remove temporary files. Your originals stay untouched.
      </p>
      <div>
        <button
          type='button'
          className='button button-primary'
          disabled={sharing.blocked || (!automatic && (!ids.length || tooLarge))}
          onClick={() =>
            window.modelSwarmDesktop?.send({
              action: 'share-cache',
              uploadMiB,
              storageGiB,
              ...(automatic ? { ids: [], auto: true, preserve } : { ids }),
            })
          }
        >
          {startLabels[mode]}
        </button>
      </div>
    </>
  );
}

function sharingStatus(sharing: CacheSharing) {
  if (sharing.error) return <span className={styles.error}>{sharing.error}</span>;
  switch (sharing.phase) {
    case 'scanning':
      return 'Checking local files against the catalogue’s SHA-256 hashes…';
    case 'checking':
      return 'Verifying files and preparing the swarms…';
    case 'stopping':
      return 'Stopping…';
    case 'on':
      if (sharing.activity?.fetching)
        return (
          <>
            Downloading and verifying <span className={styles.data}>{sharing.activity.fetching}</span>…
          </>
        );
      if (sharing.activity?.scanning) return 'Checking for new files…';
      if (sharing.activity?.checking) return 'Verifying file pieces before sharing…';
      if (!sharing.activity?.active.length) return 'Automatic sharing is on. Waiting for matching files that fit the limit.';
      return sharing.selection?.auto ? 'Automatic sharing is on.' : 'Sharing selected files.';
    case 'ready':
      if (sharing.selection)
        return (
          <>
            Sharing stopped · <span className={styles.data}>{formatBytes(sharing.uploaded)}</span> uploaded. Scan again to refresh matches.
          </>
        );
      return sharing.matches.length ? 'File hashes match the catalogue.' : 'No matching files found. Automatic sharing can check for new files.';
  }
}

function Session({ sharing }: { sharing: CacheSharing }) {
  const { activity, selection, uploaded } = sharing;
  if (!activity || !selection) return null;
  const size = activity.active.reduce((total, match) => total + match.bytes, 0);
  return (
    <div>
      <p className={styles.data}>
        {formatBytes(uploaded)} uploaded · {selection.uploadMiB} MiB/s total limit
        {!activity.active.length && ` · ${selection.storageGiB} GiB shared file limit`}
        {selection.preserve && ` · ${formatBytes(activity.downloaded)} downloaded of ${selection.storageGiB} GiB`}
      </p>
      {activity.failed > 0 && (
        <p>
          <span className={styles.error}>
            {activity.failed} {activity.failed === 1 ? 'download' : 'downloads'} failed. Check your connection and free disk space.
          </span>
        </p>
      )}
      {activity.active.length > 0 && (
        <details open>
          <summary className={styles.data}>
            {formatBytes(size)} shared of {selection.storageGiB} GiB · {activity.swarms} {activity.swarms === 1 ? 'swarm' : 'swarms'}
          </summary>
          <ul>
            {activity.active.map((match) => (
              <li className={styles.row} key={match.id}>
                <Match match={match} />
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

export function CacheSharingPanel() {
  const { sharing } = useDesktopSnapshot();
  const busy = sharing && sharing.phase !== 'ready' && sharing.phase !== 'failed';
  return (
    <section id='cache' className={styles.panel} aria-labelledby='cache-title'>
      <div className={styles.heading}>
        <div>
          <h2 id='cache-title'>
            <SectionLink target='cache'>Share models you already have</SectionLink>
          </h2>
          {busy ? (
            <p>{sharing.phase === 'scanning' ? 'Scanning stays offline.' : 'Stop here or quit the app to end this session. Sharing won’t restart automatically.'}</p>
          ) : (
            <p>
              Check ModelSwarm downloads and the default ModelSwarm CLI, Hugging Face, OpenFace, LM Studio, Ollama and OpenAgents folders on this computer. The scan stays
              offline.
            </p>
          )}
        </div>
        {busy ? (
          <button type='button' className='button' disabled={sharing.phase === 'stopping'} onClick={() => window.modelSwarmDesktop?.send({ action: 'stop-cache' })}>
            {sharing.phase === 'scanning' ? 'Cancel scan' : 'Stop sharing'}
          </button>
        ) : (
          <button type='button' className='button' onClick={() => window.modelSwarmDesktop?.send({ action: 'scan-cache' })}>
            {sharing ? 'Scan again' : 'Scan caches'}
          </button>
        )}
      </div>
      {sharing && (
        <>
          <p role='status'>{sharingStatus(sharing)}</p>
          {sharing.phase === 'ready' && <CacheOptions sharing={sharing} />}
          {sharing.phase === 'on' && <Session sharing={sharing} />}
        </>
      )}
    </section>
  );
}
