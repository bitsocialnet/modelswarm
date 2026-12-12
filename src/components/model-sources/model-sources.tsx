import { formatBytes, formatSeeders, type Model } from '../../data/catalogue';
import { DownloadIcon } from '../icons/icons';
import styles from './model-sources.module.css';

export function ModelSources({ model }: { model: Model }) {
  const { file, pirateFace, sourceObservedAt } = model;
  if (model.kind === 'demo') {
    if (!pirateFace) return null;
    return (
      <p className={styles.alternative}>
        Prefer a magnet link? <a href={pirateFace.magnet}>Get the same GGUF from Pirate Face peers</a>.
      </p>
    );
  }
  if (!file) return null;
  const files = [file, ...(model.otherFiles ?? [])];

  return (
    <div className={styles.sources}>
      <a className='button button-primary' href={file.https}>
        <DownloadIcon /> Download {file.quantization} · {formatBytes(file.bytes)}
      </a>
      <p>
        Single GGUF from Hugging Face.{' '}
        {model.name.includes('-VL-') && model.upstream && (
          <>
            For images, also get a matching <a href={model.upstream}>mmproj file</a>.
          </>
        )}
      </p>
      <details>
        <summary>Other sizes and torrent downloads</summary>
        <ul className={styles.files}>
          {files.map((item) => (
            <li key={item.path}>
              <a href={item.https}>
                {item.quantization} · {formatBytes(item.bytes)}
              </a>
              <span>{item.path}</span>
            </li>
          ))}
        </ul>
        <p>
          Each magnet opens a torrent. Select <strong>{file.path}</strong> in your client to skip the other files.
        </p>
        <ul className={styles.torrents}>
          {pirateFace && (
            <li>
              <a href={pirateFace.magnet}>Pirate Face magnet · {formatBytes(pirateFace.bytes)}</a>
              <span>{formatSeeders(pirateFace.seeders)}</span>
            </li>
          )}
          {model.download && (
            <li>
              <a href={model.download}>OpenFace magnet · {formatBytes(model.bytes)}</a>
              <span>{formatSeeders(model.seeders)}</span>
            </li>
          )}
        </ul>
        <p>Sizes cover the full torrent. Seeder counts as of {sourceObservedAt}.</p>
        <details>
          <summary>Check file hashes</summary>
          <ul className={styles.files}>
            {files.map((item) => (
              <li key={item.path}>
                {item.quantization} · SHA-256
                <span>
                  <code>{item.sha256}</code>
                </span>
              </li>
            ))}
          </ul>
        </details>
      </details>
    </div>
  );
}
