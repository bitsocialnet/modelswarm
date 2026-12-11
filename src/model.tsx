import { StrictMode, Suspense, use, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/oxanium/index.css';
import '@fontsource-variable/red-hat-mono/index.css';
import './index.css';
import { Topbar } from './components/topbar/topbar';
import { Footer } from './sections/footer';
import { ArrowRightIcon, DownloadIcon } from './components/icons/icons';
import { SeederCells } from './components/seeder-cells/seeder-cells';
import { DiscussionPlanned, RunReportsPlanned } from './components/side-box/side-box';
import { catalogueSearch, catalogueSnapshot, findImport, formatBytes, formatLicense, formatSeeders, isTrackerlessMagnet, type Model } from './data/catalogue';
import styles from './model-page.module.css';

// Legacy links select a repository; new links also identify the exact torrent variant.
const params = new URLSearchParams(window.location.search);
const name = params.get('m') ?? '';
const infohash = params.get('hash');

function ModelPage() {
  return (
    <>
      <a className='skip' href='#main'>
        Skip to content
      </a>
      <Topbar current='models' />
      <main className={`wrap ${styles.main}`} id='main'>
        <Suspense fallback={<p className={styles.status}>Loading the index…</p>}>
          <Loaded />
        </Suspense>
      </main>
      <Footer />
    </>
  );
}

function Loaded() {
  const snapshot = use(catalogueSnapshot());
  if (!snapshot) return <p className={styles.status}>The index could not load. Reload to try again.</p>;
  const model = findImport(snapshot.models, name, infohash);
  if (!model) return <NotFound />;
  return <Imported model={model} observedAt={snapshot.observedAt} />;
}

function NotFound() {
  return (
    <div className={styles.missing}>
      <h1>No matching torrent here</h1>
      <p>
        {name ? `This catalogue's index has no ${infohash ? 'matching torrent variant' : 'torrent'} for “${name}”.` : 'This link does not name a model.'} The index may
        have changed since the link was made.
      </p>
      <div className={styles.actions}>
        <a className='button' href={name ? catalogueSearch(name.split('/').pop() ?? name) : './catalogue.html'}>
          Search the catalogue
        </a>
      </div>
    </div>
  );
}

function Imported({ model, observedAt }: { model: Model; observedAt?: string }) {
  useEffect(() => {
    document.title = `${model.name}${model.variant ? ` · ${model.variant}` : ''} · ModelSwarm`;
  }, [model.name, model.variant]);
  const slash = model.name.indexOf('/');
  const owner = slash > 0 ? model.name.slice(0, slash) : null;
  const repo = model.name.slice(slash + 1);
  const observed = observedAt?.slice(0, 10);
  const listing = `https://pirateface.co/${model.name.split('/').map(encodeURIComponent).join('/')}`;
  const upstream = model.upstream?.startsWith('https://') ? model.upstream : undefined;

  return (
    <>
      <header className={styles.intro}>
        <p className={styles.crumbs}>
          <a href='./catalogue.html'>Models</a>
          {owner && (
            <>
              <span aria-hidden='true'>/</span>
              <a href={catalogueSearch(owner)}>{owner}</a>
            </>
          )}
        </p>
        <h1>{repo}</h1>
        <ul className={styles.chips} aria-label='Details'>
          <li className='chip'>Pirate Face index</li>
          <li className='chip'>{model.format}</li>
          <li className='chip'>{formatBytes(model.bytes)}</li>
          <li className='chip'>{formatLicense(model.license)}</li>
        </ul>
        <div className={styles.swarm}>
          <SeederCells count={model.seeders} size='large' />
          <p>
            <strong>{formatSeeders(model.seeders)}</strong>
            {observed && <span> at the last observation, {observed}</span>}
          </p>
        </div>
        <TorrentDownload model={model} />
      </header>

      <div className={styles.layout}>
        <div className={styles.primary}>
          <section className={styles.section} aria-labelledby='source'>
            <h2 id='source'>Where it comes from</h2>
            <p>
              Pirate Face indexed this torrent. It is not a signed release, so check the publisher and the license terms{upstream && ' at the original source'} before you
              rely on it.
            </p>
            <dl className={styles.facts}>
              {upstream && (
                <div>
                  <dt>Original source</dt>
                  <dd>
                    <a href={upstream}>
                      {upstream.startsWith('https://huggingface.co/') ? 'Hugging Face' : 'View source'}
                      {model.revision ? `, revision ${model.revision.slice(0, 7)}` : ''}
                    </a>
                  </dd>
                </div>
              )}
              <div>
                <dt>Index listing</dt>
                <dd>
                  <a href={listing}>Pirate Face</a>
                </dd>
              </div>
              <div>
                <dt>Format</dt>
                <dd>{model.format}</dd>
              </div>
              {model.variant && (
                <div>
                  <dt>Files include</dt>
                  <dd>{model.variant}</dd>
                </div>
              )}
              {model.infohash && (
                <div>
                  <dt>BitTorrent v1 infohash</dt>
                  <dd>
                    <code>{model.infohash}</code>
                  </dd>
                </div>
              )}
              <div>
                <dt>Download size</dt>
                <dd>{formatBytes(model.bytes)}</dd>
              </div>
              <div>
                <dt>License</dt>
                <dd>{formatLicense(model.license)}</dd>
              </div>
              {model.revision && (
                <div>
                  <dt>Source revision</dt>
                  <dd>
                    <code>{model.revision}</code>
                  </dd>
                </div>
              )}
            </dl>
          </section>
          <section className={styles.section} aria-labelledby='verify'>
            <h2 id='verify'>Signed releases go further</h2>
            <p>
              When a publisher signs a release from their own profile, your client checks every piece against their signature as it arrives, and the files cannot be
              swapped by whoever hosts the list.
            </p>
            <a className='link-arrow' href='./release.html'>
              See the signed demo release
              <ArrowRightIcon size={14} />
            </a>
          </section>
        </div>
        <div className={styles.side}>
          <RunReportsPlanned id='reports-title' lead={`How ${repo} ran on people's machines, signed by whoever ran it and tied to the exact files:`} />
          <DiscussionPlanned id='discussion-title' />
        </div>
      </div>
    </>
  );
}

function TorrentDownload({ model }: { model: Model }) {
  return (
    <>
      {model.download && (
        <div className={styles.actions}>
          <a className='button button-primary' href={model.download}>
            <DownloadIcon />
            Open in torrent client
          </a>
          {model.peerOnly && (
            <a className='button' href={model.peerOnly}>
              Peer-only magnet
            </a>
          )}
          {model.trackedMagnet && (
            <a className='button' href={model.trackedMagnet}>
              With Pirate Face’s tracker
            </a>
          )}
        </div>
      )}
      <p className={styles.downloadHelp}>
        The magnet keeps Pirate Face's infohash, so your client joins the same swarm and keeps it alive while it seeds.
        {model.peerOnly && ' The peer-only magnet finds peers through the DHT, without Pirate Face’s tracker.'}
        {isTrackerlessMagnet(model.download) && ' The default magnet finds peers through the DHT, without a tracker.'}
      </p>
    </>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ModelPage />
  </StrictMode>,
);
