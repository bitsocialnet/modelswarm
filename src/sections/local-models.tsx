import { useEffect, useState } from 'react';
import { ArrowRightIcon } from '../components/icons/icons';
import { formatBytes } from '../data/catalogue';
import { importedModelPage } from '../data/catalogue-links';
import catalogue from '../data/openface.json';
import { useDesktopActivity } from '../lib/desktop';
import { pinPage, readPins, pinKey } from '../lib/saved-models';
import styles from './local-models.module.css';

const choices = [
  { ...catalogue.demo, page: '#/release' },
  ...catalogue.entries.flatMap((model) => model.files.map((file) => ({ ...file, page: importedModelPage(model, file.sha256) }))),
];

// Only the desktop app renders this section. Ask about the app's own
// downloads and links the user chose to save, never other runtime caches.
export default function LocalModels() {
  const [pins] = useState(() => {
    try {
      return readPins(localStorage.getItem(pinKey));
    } catch {
      return [];
    }
  });
  const [available, setAvailable] = useState<Record<string, number> | null>();
  const [all, setAll] = useState(false);
  const finished = useDesktopActivity()?.finished;
  useEffect(() => {
    let stale = false;
    void window.modelSwarmDesktop!.available(pins.map((pin) => pin.file.sha256)).then(
      (sizes) => {
        if (!stale) setAvailable(sizes);
      },
      () => {
        if (!stale) setAvailable(null);
      },
    );
    return () => {
      stale = true;
    };
  }, [finished, pins]);
  const files = new Map(
    [...pins.map((pin) => ({ ...pin.file, page: pinPage(pin) })), ...choices]
      .filter((file) => available?.[file.sha256] === file.bytes)
      .map((file) => [file.sha256, file]),
  );
  if (available === undefined || (!files.size && available && !pins.length)) return null;
  return (
    <section aria-labelledby='local-title' className={'wrap ' + styles.library}>
      <div className={styles.header}>
        <h2 id='local-title'>On this Mac</h2>
        {files.size > 0 && <p>File sizes match. ModelSwarm verifies each file before running it.</p>}
        {pins.length > 0 && <a href='#/hub'>Saved links ({pins.length})</a>}
      </div>
      {!available ? (
        <p role='status'>Couldn’t list local models. You can still open a file from search.</p>
      ) : files.size === 0 ? (
        <p>No matching downloads yet.</p>
      ) : (
        <ul>
          {[...files.values()].slice(0, all ? files.size : 3).map((file) => (
            <li key={file.sha256}>
              <a href={file.page + '#setup'}>
                <span>{file.path}</span>
                <span>{formatBytes(file.bytes)}</span>
                <ArrowRightIcon size={16} />
              </a>
            </li>
          ))}
        </ul>
      )}
      {files.size > 3 && (
        <button type='button' className='button button-small' aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? 'Show fewer' : 'Show all ' + files.size + ' files'}
        </button>
      )}
    </section>
  );
}
