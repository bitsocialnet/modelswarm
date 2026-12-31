import { formatBytes, formatSeeders, type Model } from '../../data/catalogue';
import { demoModel } from '../../data/demo-model';
import release from '../../data/demo-release.json';
import { nostrFaceListings, type WeightDownload } from '../../lib/model-sources';
import { formatDay } from '../../lib/day';
import { DownloadIcon } from '../icons/icons';
import styles from './model-sources.module.css';

const demoFile = {
  path: release.weights.path,
  bytes: release.weights.size,
  sha256: release.weights.sha256,
  piecesRoot: demoModel.piecesRoot,
  https: demoModel.https,
};

function NostrFaceSources({ file, openFace, pirateFace }: { file: typeof demoFile; openFace?: string | null; pirateFace?: string }) {
  return nostrFaceListings(file, { openFace, pirateFace }).map((source) => (
    <div key={source.eventId}>
      <p>
        {source.magnet ? (
          <>
            <a href={source.magnet}>NostrFace magnet · {formatBytes(source.bytes)}</a>. Select <strong>{file.path}</strong> to download just this file.{' '}
            <a href={source.url}>View the archive</a>
          </>
        ) : (
          <>
            The <a href={source.url}>NostrFace listing</a> points to the same torrent as {source.shared}.
          </>
        )}
      </p>
      <details>
        <summary>Signed by the indexer · checked on {formatDay(source.observedAt)}</summary>
        <p>The NostrFace indexer signed this listing. Check the original model card for authorship.</p>
        <ul className={styles.files}>
          <li>
            Indexer key
            <span>
              <code>{source.indexer}</code>
            </span>
          </li>
          <li>
            Nostr event ID
            <span>
              <code>{source.eventId}</code>
            </span>
          </li>
        </ul>
      </details>
    </div>
  ));
}

export function ModelSources({ model, selectedFile }: { model: Model; selectedFile?: WeightDownload }) {
  const { file, sourceObservedAt } = model;
  // The Pirate Face archive was checked for the primary GGUF only. Some contain just that file.
  const pirateFace = !selectedFile || selectedFile.sha256 === file?.sha256 ? model.pirateFace : undefined;
  if (model.kind === 'demo') {
    return (
      <div className={styles.sources}>
        {pirateFace && (
          <p>
            Prefer a magnet link? <a href={pirateFace.magnet}>Get the same GGUF from Pirate Face peers</a>.
          </p>
        )}
        <NostrFaceSources file={demoFile} pirateFace={pirateFace?.magnet} />
      </div>
    );
  }
  if (!file) return null;
  const files = [file, ...(model.otherFiles ?? [])];
  const selected = selectedFile ?? file;

  return (
    <div className={styles.sources}>
      <a className='button button-primary' href={selected.https}>
        <DownloadIcon /> Download {selected.quantization} · {formatBytes(selected.bytes)}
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
          Each magnet opens a torrent. Select <strong>{selected.path}</strong> in your client to skip the other files.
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
        <NostrFaceSources file={selected} openFace={model.download} pirateFace={pirateFace?.magnet} />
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
