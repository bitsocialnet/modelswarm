import { useState } from 'react';
import type { CacheSharing } from '../../../desktop/api';
import { formatBytes } from '../../data/catalogue';
import { useDesktopSnapshot } from '../../lib/desktop';
import styles from './cache-sharing.module.css';

function CacheOptions({ sharing }: { sharing: CacheSharing }) {
  const { matches, selection, phase } = sharing;
  const [ids, setIds] = useState<string[]>(selection?.ids ?? []);
  const [uploadMiB, setUpload] = useState(selection?.uploadMiB ?? 2);
  const [storageGiB, setStorage] = useState(selection?.storageGiB ?? 16);
  const size = matches.reduce((bytes, match) => bytes + (ids.includes(match.id) ? match.bytes : 0), 0);
  const tooLarge = size > storageGiB * 2 ** 30;

  return (
    <>
      <fieldset className={styles.list} disabled={phase !== 'ready'}>
        <legend>Select files to share</legend>
        {matches.map((match) => (
          <label key={match.id} className={styles.file}>
            <input
              type='checkbox'
              checked={ids.includes(match.id)}
              onChange={(event) => setIds(event.target.checked ? [...ids, match.id] : ids.filter((id) => id !== match.id))}
            />
            <span>{match.name}</span>
            <span>
              {match.source} · {match.license} · {formatBytes(match.bytes)}
            </span>
          </label>
        ))}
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
          <span role='status' className={tooLarge ? styles.error : undefined}>
            {formatBytes(size)} selected{tooLarge && ' · Select fewer files or raise the limit.'}
          </span>
        </div>
      </fieldset>
      <p>Check each license before sharing. BitTorrent peers can see your IP address. Sharing continues until you stop or quit.</p>
      {phase === 'ready' && (
        <div>
          <button
            type='button'
            className='button button-primary'
            disabled={!ids.length || tooLarge}
            onClick={() => window.modelSwarmDesktop?.send({ action: 'share-cache', ids, uploadMiB, storageGiB })}
          >
            Start sharing
          </button>
        </div>
      )}
    </>
  );
}

export function CacheSharingPanel() {
  const { sharing } = useDesktopSnapshot();
  const busy = sharing && sharing.phase !== 'ready';
  return (
    <section className={styles.panel} aria-labelledby='cache-title'>
      <div className={styles.heading}>
        <div>
          <h2 id='cache-title'>Share models you already have</h2>
          <p>Check the default Hugging Face, LM Studio and Ollama folders on this Mac for matching GGUFs. Scanning stays offline.</p>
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
          <p role='status'>
            {sharing.phase === 'scanning' && 'Checking local files against the catalogue’s SHA-256 hashes…'}
            {sharing.phase === 'checking' && 'Verifying your selection and preparing the swarms…'}
            {sharing.phase === 'stopping' && 'Stopping…'}
            {sharing.phase === 'on' && `Sharing · ${formatBytes(sharing.uploaded)} uploaded`}
            {sharing.phase === 'ready' &&
              (sharing.error ? (
                <span className={styles.error}>{sharing.error}</span>
              ) : sharing.matches.length > 0 ? (
                'File hashes match the catalogue. Sharing uses temporary APFS snapshots.'
              ) : (
                'No matching files found in readable caches.'
              ))}
          </p>
          {sharing.matches.length > 0 && <CacheOptions sharing={sharing} />}
        </>
      )}
    </section>
  );
}
