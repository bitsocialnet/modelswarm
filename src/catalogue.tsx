import { SectionLink } from './components/section-head/section-head';
import { CacheSharingPanel } from './components/cache-sharing/cache-sharing';
import { hubQuery } from './lib/hub';
import { isDesktop } from './lib/desktop';
import { isEndangered } from './lib/preservation';
import { Suspense, use, useDeferredValue, useMemo, useRef, useState } from 'react';
import { Topbar } from './components/topbar/topbar';
import { Footer } from './sections/footer';

import { ArrowRightIcon, DownloadIcon, SeedIcon } from './components/icons/icons';
import { useSearchParams } from 'react-router-dom';
import { catalogueSnapshot, demoEntry, formatBytes, formatCount, modelPage, type CommunityFile, type ImportCoverage, type Model } from './data/catalogue';
import { groupVariants, selectModels } from './data/catalogue-selection';
import { communityHttpsLink, communityTorrentLink } from './lib/community-links';
import { Bones } from './components/bones/bones';
import modelsHead from './bones/models-head.bones.json';
import modelsList from './bones/models-list.bones.json';
import styles from './catalogue.module.css';

const pageSize = 30;
const catalogue = catalogueSnapshot();

const START = [
  { label: 'New to local models?', text: 'Which file to download', href: '#/how#faq' },
  { label: 'Run one now', text: 'Try Qwen in your browser', href: '#/release' },
  { label: 'Have a model?', text: 'Open a Hub URL or signed release', href: '#/hub' },
];

export default function Catalogue() {
  return (
    <>
      <Topbar current='models' search={false} />
      <main id='main'>
        <div className='wrap'>
          <Bones name='models-head' bones={modelsHead} loading={false} label='Opening models…'>
            <div className={styles.introWrap}>
              <header className={styles.intro}>
                <div className={styles.introCopy}>
                  <h1>Explore models</h1>
                  <p>
                    Search open-weight AI models by name, format and size. Download a single file directly, or get it with BitTorrent from people who already have it.
                  </p>
                </div>
                <ul className={styles.introLinks} aria-label='Getting started'>
                  {START.map(({ label, text, href }) => (
                    <li key={href}>
                      <span>{label}</span>
                      <a className='link-arrow' href={href}>
                        {text}
                        <ArrowRightIcon size={14} />
                      </a>
                    </li>
                  ))}
                </ul>
              </header>
            </div>
          </Bones>
          {isDesktop() && <CacheSharingPanel />}
        </div>
        <section id='browse' className={`wrap ${styles.browse}`} aria-labelledby='browse-title'>
          <Suspense fallback={<ModelDirectory models={[demoEntry]} loading />}>
            <LoadedDirectory />
          </Suspense>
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
  const [params, setParams] = useSearchParams();
  const query = params.get('q') ?? '';
  // Keep a pasted URL out of the catalogue and the browser history. Only
  // navigate after parsing the supported model, revision and path fields.
  const [address, setAddress] = useState('');
  const value = address || query;
  const hub = hubQuery(value.trim());
  const format = params.get('format') ?? '';
  const limit = params.get('size') ?? '';
  const order = params.get('sort') ?? 'catalogue';
  const preset = Boolean(value || format || limit || order !== 'catalogue');
  function change(name: string, value: string) {
    const next = new URLSearchParams(params);
    if (value && !(name === 'sort' && value === 'catalogue')) next.set(name, value);
    else next.delete(name);
    setParams(next, { replace: true });
    setVisible(pageSize);
  }
  const [visible, setVisible] = useState(pageSize);
  const deferredQuery = useDeferredValue(query);
  const formats = useMemo(() => Array.from(new Set(models.map((model) => model.format))).sort(), [models]);
  const { groups, count } = useMemo(() => {
    const matches = selectModels(models, { query: deferredQuery, format, limit, order });
    return { groups: Array.from(groupVariants(matches)), count: matches.length };
  }, [models, deferredQuery, format, limit, order]);

  return (
    <>
      <div className={styles.directoryHeading}>
        <h2 id='browse-title'>
          <SectionLink target='browse'>All models</SectionLink>
        </h2>
        <p role='status'>
          {preset && (
            <button
              type='button'
              className={styles.reset}
              onClick={() => {
                setAddress('');
                setParams({}, { replace: true });
                setVisible(pageSize);
              }}
            >
              Clear filters
            </button>
          )}
          {loading ? 'Loading index…' : `${formatCount(count)} ${count === 1 ? 'result' : 'results'}`}
        </p>
      </div>
      <search className={styles.filters} aria-label='Model catalogue'>
        <label className={styles.search}>
          <span>Search models</span>
          <input
            id='model-search'
            type='search'
            value={value}
            placeholder='Model, publisher or Hugging Face URL'
            autoComplete='off'
            spellCheck={false}
            autoCapitalize='none'
            onKeyDown={(event) => {
              if (event.key === 'Enter' && hub) window.location.assign(hub);
            }}
            disabled={loading}
            onChange={(event) => {
              const text = event.target.value;
              if (/^[a-z][\w+.-]*:/i.test(text.trim())) {
                setAddress(text);
                if (query) change('q', '');
                return;
              }
              setAddress('');
              change('q', text);
            }}
          />
        </label>
        <label>
          <span>Format</span>
          <select
            value={format}
            disabled={loading}
            onChange={(event) => {
              change('format', event.target.value);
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
              change('size', event.target.value);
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
              change('sort', event.target.value);
            }}
          >
            <option value='catalogue'>Default</option>
            <option value='seeders'>Most seeders</option>
            <option value='size'>Smallest first</option>
          </select>
        </label>
      </search>
      {hub ? (
        <p className={styles.note}>
          <a href={hub}>Open this model on the Hub page</a>
        </p>
      ) : (
        address && (
          <p className={styles.note} role='status'>
            Enter a public Hugging Face model or file URL without credentials.
          </p>
        )
      )}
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
      <p className={styles.note}>
        Seeder counts are snapshots{observedAt ? ' · Pirate Face ' + observedAt.slice(0, 10) : ''}
        {models.find((m) => m.file)?.sourceObservedAt ? ' · OpenFace ' + models.find((m) => m.file)?.sourceObservedAt : ''}. An endangered swarm had fewer than three
        seeders at the last check. Other sources may still have the file.
      </p>
      {count ? (
        <>
          <div className={styles.columnHeads} aria-hidden='true'>
            <span>Model / source</span>
            <span>Format</span>
            <span>Size</span>
            <span>Seeders</span>
            <span>Download</span>
          </div>
          <Bones name='models-list' bones={modelsList} loading={Boolean(loading)} label='Loading models…'>
            <ul className={styles.results} aria-label='Models'>
              {groups
                .slice(0, visible)
                .map(({ key, name, models }) =>
                  name && models.length > 1 ? <VariantGroup key={key} name={name} models={models} /> : <ModelRow key={models[0].id} model={models[0]} />,
                )}
            </ul>
          </Bones>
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

function TorrentAction({ model }: { model: Model }) {
  if (model.kind === 'demo' || model.file || (isDesktop() && model.kind === 'import'))
    return (
      <a className='button' href={modelPage(model) ?? undefined}>
        {model.kind === 'demo' ? 'Try Qwen' : model.file ? 'Choose file' : 'View options'}
      </a>
    );
  if (!model.download) return null;

  return (
    <div className={styles.torrentAction}>
      <a className='button' href={model.download}>
        <DownloadIcon size={14} />
        Open magnet
      </a>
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
            <span className={model.kind === 'import' ? undefined : styles.verified}>{model.kind === 'import' ? (model.source ?? 'Pirate Face') : 'Signed release'}</span>
            {' · '}
            {model.license}
            {(model.file || model.kind === 'demo') && <> · Direct download</>}
            {model.kind === 'import' && isEndangered(model.seeders) && <> · Endangered swarm</>}
          </p>
        </div>
        <p className={styles.metric}>
          <span>Format</span>
          {model.format}
        </p>
        <p className={styles.metric}>
          <span>Size</span>
          {formatBytes(model.file?.bytes ?? model.bytes)}
        </p>
        <p className={`${styles.metric} ${styles.seeders}`}>
          <span>Seeders</span>
          {model.seeders !== null && <SeedIcon size={13} />}
          {model.seeders === null ? '—' : formatCount(model.seeders)}
        </p>
        <div className={styles.download}>
          {model.community && (
            <a
              className='button'
              href={'#' + location.hash.slice(1).split('#')[0] + '#' + model.id}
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
      {model.kind === 'import' && !model.file && !isDesktop() && <ImportDetails model={model} showVariant={!repositoryGroup} />}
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
