import { StrictMode, Suspense, use, useDeferredValue, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/oxanium/index.css';
import '@fontsource-variable/red-hat-mono/index.css';
import './index.css';
import { Topbar } from './components/topbar/topbar';
import { Footer } from './sections/footer';
import { ModelCard } from './components/model-card/model-card';
import { ArrowRightIcon, DownloadIcon, SeedIcon } from './components/icons/icons';
import { doc } from './data/content';
import { catalogueSnapshot, demoEntry, formatBytes, formatCount, modelPage, type CommunityFile, type ImportCoverage, type Model } from './data/catalogue';
import { groupVariants, selectModels, starterModel, starterPicks } from './data/catalogue-selection';
import { communityHttpsLink, communityTorrentLink } from './lib/community-links';
import styles from './catalogue.module.css';

const pageSize = 30;
const catalogue = catalogueSnapshot();

const SOURCE = {
  demo: 'Signed demo',
  import: 'Pirate Face index',
  community: 'Signed release',
};

function Catalogue() {
  return (
    <>
      <a className='skip' href='#main'>
        Skip to content
      </a>
      <Topbar current='models' search={false} />
      <main id='main'>
        <div className={`wrap ${styles.introWrap}`}>
          <header className={styles.intro}>
            <div>
              <h1>Open-weight models</h1>
              <p>Find weights for running AI locally and download them from BitTorrent swarms.</p>
            </div>
            <div className={styles.introLinks}>
              <a className='link-arrow' href='#model-search'>
                Search models
                <ArrowRightIcon size={14} />
              </a>
              <a className='link-arrow' href='#self-host'>
                Run your own catalogue
                <ArrowRightIcon size={14} />
              </a>
            </div>
          </header>
        </div>
        <section className={`wrap ${styles.browse}`} aria-labelledby='browse-title'>
          <Suspense fallback={<ModelDirectory models={[demoEntry]} loading />}>
            <LoadedDirectory />
          </Suspense>
        </section>
        <section className={`wrap ${styles.explain}`} id='self-host' aria-labelledby='self-host-title'>
          <h2 id='self-host-title'>Your catalogue. The same swarms.</h2>
          <div className={styles.explainGrid}>
            <div>
              <h3>Keep seeding</h3>
              <p>
                Imported magnets retain their original infohashes. If your torrent client already has the files, leave it seeding. Anyone opening the same magnet can join
                that swarm.
              </p>
            </div>
            <div>
              <h3>Run your own instance</h3>
              <p>Host the static site and build your own index from public torrent snapshots and the Bitsocial communities you choose.</p>
            </div>
            <div>
              <h3>Publish and discuss</h3>
              <p>
                Publishers sign releases from their own Bitsocial profiles. Communities can share those releases, set their own rules and discuss them using their own
                nodes.
              </p>
            </div>
          </div>
          <div className={styles.explainLinks}>
            <a className='button' href={doc('catalogue/README.md')}>
              Self-hosting guide
            </a>
            <a href='./how.html'>How ModelSwarm works</a>
          </div>
        </section>
      </main>
      <Footer />
    </>
  );
}

function LoadedDirectory() {
  const snapshot = use(catalogue);
  return (
    <ModelDirectory
      models={snapshot?.models ?? [demoEntry]}
      observedAt={snapshot?.observedAt}
      indexBuild={snapshot?.indexBuild}
      coverage={snapshot?.coverage}
      failed={!snapshot}
    />
  );
}

// A search or filter started from another page arrives in the query string: ?q=, ?format=, ?size= (bytes) and ?sort=.
const params = new URLSearchParams(window.location.search);
const initialQuery = params.get('q') ?? '';
const initialFormat = params.get('format') ?? '';
const initialLimit = params.get('size') ?? '';
const initialOrder = params.get('sort') === 'seeders' || params.get('sort') === 'size' ? params.get('sort')! : 'catalogue';
const preset = Boolean(initialQuery || initialFormat || initialLimit || initialOrder !== 'catalogue');

function ModelDirectory({
  models,
  observedAt,
  indexBuild,
  coverage,
  loading,
  failed,
}: {
  models: Model[];
  observedAt?: string;
  indexBuild?: string;
  coverage?: ImportCoverage;
  loading?: boolean;
  failed?: boolean;
}) {
  const [query, setQuery] = useState(initialQuery);
  const [format, setFormat] = useState(initialFormat);
  const [limit, setLimit] = useState(initialLimit);
  const [order, setOrder] = useState(initialOrder);
  const [visible, setVisible] = useState(pageSize);
  const deferredQuery = useDeferredValue(query);
  const formats = useMemo(() => Array.from(new Set(models.map((model) => model.format))).sort(), [models]);
  const { groups, count } = useMemo(() => {
    const matches = selectModels(models, { query: deferredQuery, format, limit, order });
    return { groups: Array.from(groupVariants(matches)), count: matches.length };
  }, [models, deferredQuery, format, limit, order]);

  return (
    <>
      {!loading && !preset && <StarterPicks models={models} />}
      <div className={styles.directoryHeading}>
        <h2 id='browse-title'>Browse all models</h2>
        <p role='status'>{loading ? 'Loading index…' : `${formatCount(count)} ${count === 1 ? 'result' : 'results'}`}</p>
      </div>
      <search className={styles.filters} aria-label='Model catalogue'>
        <label className={styles.search}>
          <span>Search models</span>
          <input
            id='model-search'
            type='search'
            value={query}
            placeholder='Model, variant, publisher or license'
            disabled={loading}
            onChange={(event) => {
              setQuery(event.target.value);
              setVisible(pageSize);
            }}
          />
        </label>
        <label>
          <span>Format</span>
          <select
            value={format}
            disabled={loading}
            onChange={(event) => {
              setFormat(event.target.value);
              setVisible(pageSize);
            }}
          >
            <option value=''>All formats</option>
            {formats.map((value) => (
              <option key={value}>{value}</option>
            ))}
          </select>
        </label>
        <label>
          <span>Download size</span>
          <select
            value={limit}
            disabled={loading}
            onChange={(event) => {
              setLimit(event.target.value);
              setVisible(pageSize);
            }}
          >
            <option value=''>Any size</option>
            <option value='1000000000'>Up to 1 GB</option>
            <option value='10000000000'>Up to 10 GB</option>
            <option value='50000000000'>Up to 50 GB</option>
          </select>
        </label>
        <label>
          <span>Sort by</span>
          <select
            value={order}
            disabled={loading}
            onChange={(event) => {
              setOrder(event.target.value);
              setVisible(pageSize);
            }}
          >
            <option value='catalogue'>Default</option>
            <option value='seeders'>Most seeders</option>
            <option value='size'>Smallest first</option>
          </select>
        </label>
      </search>
      {failed && (
        <p className={styles.note} role='status'>
          The index could not load. Reload to try again.
        </p>
      )}
      {(indexBuild || coverage) && (
        <p className={styles.note}>
          Pirate Face snapshot
          {indexBuild && (
            <>
              {' '}
              from <time dateTime={indexBuild}>{indexBuild}</time>
            </>
          )}
          .
          {coverage && (
            <>
              {' '}
              Checked {formatCount(coverage.checked)} of {formatCount(coverage.inventory)} torrents for public download.
              {coverage.unresolved > 0 && <> {formatCount(coverage.unresolved)} remain unresolved.</>}
            </>
          )}
        </p>
      )}
      <p className={styles.note}>Seeder counts reflect the last observation{observedAt ? ` (${observedAt.slice(0, 10)})` : ''}.</p>
      {count ? (
        <>
          <div className={styles.columnHeads} aria-hidden='true'>
            <span>Model / source</span>
            <span>Format</span>
            <span>Size</span>
            <span>Seeders</span>
            <span>Download</span>
          </div>
          <ul className={styles.results} aria-label='Models'>
            {groups
              .slice(0, visible)
              .map(({ key, name, models }) =>
                name && models.length > 1 ? <VariantGroup key={key} name={name} models={models} /> : <ModelRow key={models[0].id} model={models[0]} />,
              )}
          </ul>
          {visible < groups.length && (
            <button className={`${styles.more} button`} type='button' onClick={() => setVisible((count) => count + pageSize)}>
              Show more models
            </button>
          )}
        </>
      ) : (
        <p className={styles.empty}>No models match. Try a shorter search or change the filters.</p>
      )}
    </>
  );
}

function VariantGroup({ name, models }: { name: string; models: Model[] }) {
  const [open, setOpen] = useState(false);
  const [visible, setVisible] = useState(pageSize);
  return (
    <li className={styles.variantGroup}>
      <details
        onToggle={(event) => {
          // Nested release details also dispatch toggle; only the outer disclosure controls row rendering.
          if (event.target === event.currentTarget) setOpen(event.currentTarget.open);
        }}
      >
        <summary>
          <strong>{name}</strong>{' '}
          <span>
            {formatCount(models.length)}
            {models.every((model) => model.format === 'GGUF') ? ' GGUF' : ''} variants
          </span>
        </summary>
        {open && (
          <>
            <ul className={styles.results} aria-label={`${name} variants`}>
              {models.slice(0, visible).map((model) => (
                <ModelRow key={model.id} model={model} groupName={name} />
              ))}
            </ul>
            {visible < models.length && (
              <button className={`${styles.more} button`} type='button' onClick={() => setVisible((count) => count + pageSize)}>
                Show more variants
              </button>
            )}
          </>
        )}
      </details>
    </li>
  );
}

function StarterPicks({ models }: { models: Model[] }) {
  const picks = useMemo(
    () =>
      starterPicks.flatMap((pick) => {
        const model = starterModel(models, pick);
        return model ? [{ pick, model }] : [];
      }),
    [models],
  );

  return (
    <section className={styles.starters} aria-labelledby='starter-title'>
      <h2 id='starter-title'>Start with a small model</h2>
      <div className={styles.starterGrid}>
        {picks.map(({ pick, model }) => (
          <ModelCard key={model.id} model={model} name={pick.name} description={pick.description} format={pick.format} />
        ))}
      </div>
    </section>
  );
}

function TorrentAction({ model }: { model: Model }) {
  if (!model.download) return null;
  const isFile = model.kind === 'demo';
  return (
    <div className={styles.torrentAction}>
      <a className='button' href={model.download} download={isFile || undefined}>
        <DownloadIcon size={14} />
        {isFile ? 'Download .torrent' : 'Open in torrent client'}
      </a>
      {isFile && <span>Open the file in a BitTorrent v2 client.</span>}
    </div>
  );
}

function ModelRow({ model, groupName }: { model: Model; groupName?: string }) {
  const discussion = useRef<HTMLDetailsElement>(null);
  const page = modelPage(model);
  const repositoryGroup = groupName === model.name;
  const name = repositoryGroup ? (model.variant ?? `Torrent ${model.infohash?.slice(0, 8) ?? ''}`.trim()) : model.name;
  return (
    <li className={styles.row}>
      <div className={styles.rowGrid}>
        <div className={styles.modelName}>
          <h3>{page ? <a href={page}>{name}</a> : name}</h3>
          <p>
            <span className={model.kind === 'import' ? undefined : styles.verified}>{SOURCE[model.kind]}</span>
            {' · '}
            {model.license}
          </p>
        </div>
        <p className={styles.metric}>
          <span>Format</span>
          {model.format}
        </p>
        <p className={styles.metric}>
          <span>Size</span>
          {formatBytes(model.bytes)}
        </p>
        <p className={`${styles.metric} ${styles.seeders}`}>
          <span>Seeders</span>
          {model.seeders !== null && <SeedIcon size={13} />}
          {model.seeders === null ? 'Unknown' : formatCount(model.seeders)}
        </p>
        <div className={styles.download}>
          {model.community && (
            <a
              className='button'
              href={`#${model.id}`}
              onClick={() => {
                if (discussion.current) discussion.current.open = true;
              }}
            >
              View files
            </a>
          )}
          <TorrentAction model={model} />
        </div>
      </div>
      {model.kind === 'import' && <ImportDetails model={model} showVariant={!repositoryGroup} />}
      {model.community && (
        <details className={styles.details} id={model.id} ref={discussion}>
          <summary>Files and discussion ({model.community.replies.length})</summary>
          <p>
            Version {model.community.version} · Signed by <code>{model.community.publisher}</code>
          </p>
          <p>
            Release CID <code>{model.community.releaseCid}</code>
          </p>
          <ul>
            {model.community.files.map((file) => (
              <CommunityFileRow key={file.path} file={file} />
            ))}
          </ul>
          <p>
            Community key <code>{model.community.key}</code>
          </p>
          <p>
            Community post <code>{model.community.postCid}</code>
          </p>
          {model.community.replies.map((reply) => (
            <blockquote key={reply.cid}>
              <p>{reply.text}</p>
              <footer>{reply.author}</footer>
            </blockquote>
          ))}
          <a href={doc('catalogue/README.md#publish-and-discuss-in-a-community')}>Reply from your node</a>
        </details>
      )}
    </li>
  );
}

function ImportDetails({ model, showVariant }: { model: Model; showVariant: boolean }) {
  const upstream = model.upstream?.startsWith('https://') ? model.upstream : undefined;
  return (
    <details className={styles.details}>
      <summary>Release details</summary>
      <p>Magnet indexed by Pirate Face. Check publisher provenance and terms{upstream && ' at the original source'} before relying on the files.</p>
      {model.peerOnly && (
        <p>
          <a href={model.peerOnly}>Open peer-only magnet</a> · Uses DHT without Pirate Face’s tracker
        </p>
      )}
      {model.trackedMagnet && (
        <p>
          <a href={model.trackedMagnet}>Open with Pirate Face’s tracker</a>
        </p>
      )}
      {model.infohash && (
        <p>
          BitTorrent v1 infohash <code>{model.infohash}</code>
        </p>
      )}
      {model.variant && showVariant && <p>Files include {model.variant}.</p>}
      {model.revision && (
        <p>
          Source revision <code>{model.revision}</code>
        </p>
      )}
      <p>
        <a href={`https://pirateface.co/${model.name.split('/').map(encodeURIComponent).join('/')}`}>Pirate Face listing</a>
        {upstream && (
          <>
            {' '}
            · <a href={upstream}>Original source</a>
          </>
        )}
      </p>
    </details>
  );
}

function CommunityFileRow({ file }: { file: CommunityFile }) {
  const https = file.flagged ? null : communityHttpsLink(file.https);
  const torrent = file.flagged ? null : communityTorrentLink(file.torrent);
  return (
    <li>
      <strong>{file.path}</strong> · {formatBytes(file.bytes)}
      {file.flagged && <> · Download via CLI with explicit approval</>}
      {torrent && (
        <>
          {' '}
          ·{' '}
          <a href={torrent} download>
            Download .torrent
          </a>{' '}
          (open in a BitTorrent v2 client)
        </>
      )}
      {https && (
        <>
          {' '}
          · <a href={https.href}>HTTPS ({https.hostname})</a>
        </>
      )}
      <p>
        SHA-256 <code>{file.sha256}</code>
      </p>
    </li>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Catalogue />
  </StrictMode>,
);
