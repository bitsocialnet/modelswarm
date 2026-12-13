import { use, useEffect, useState } from 'react';
import { Topbar } from './components/topbar/topbar';
import { Footer } from './sections/footer';
import { ArrowRightIcon, DownloadIcon } from './components/icons/icons';
import { SeederCells } from './components/seeder-cells/seeder-cells';
import { SideBox } from './components/side-box/side-box';
import { ModelSources } from './components/model-sources/model-sources';
import { isDesktop } from './lib/desktop';
import { DesktopRun } from './components/desktop/desktop-run';
import { openFaceListing } from './lib/model-sources';
import { useSearchParams } from 'react-router-dom';
import { catalogueSearch, catalogueSnapshot, findImport, formatBytes, formatLicense, formatSeeders, isTrackerlessMagnet, type Model } from './data/catalogue';
import { SuspenseBones } from './components/bones/bones';
import modelPage from './bones/model-page.bones.json';
import styles from './model-page.module.css';

export default function ModelPage() {
  return (
    <>
      <Topbar current='models' />
      <main className={`wrap ${styles.main}`} id='main'>
        <SuspenseBones name='model-page' bones={modelPage} label='Loading the model…'>
          <Loaded />
        </SuspenseBones>
      </main>
      <Footer />
    </>
  );
}

function Loaded() {
  const [params] = useSearchParams();
  const name = params.get('m') ?? '';
  const infohash = params.get('hash');
  const snapshot = use(catalogueSnapshot());
  if (!snapshot) return <p className={styles.status}>The index could not load. Reload to try again.</p>;
  const model = findImport(snapshot.models, name, infohash);
  if (!model) return <NotFound name={name} infohash={infohash} />;
  return <Imported key={model.id} model={model} observedAt={model.sourceObservedAt ?? snapshot.observedAt} />;
}

function NotFound({ name, infohash }: { name: string; infohash: string | null }) {
  return (
    <div className={styles.missing}>
      <h1>No matching torrent here</h1>
      <p>
        {name ? `This catalogue's index has no ${infohash ? 'matching torrent variant' : 'torrent'} for “${name}”.` : 'This link does not name a model.'} The index may
        have changed since the link was made.
      </p>
      <div className={styles.actions}>
        <a className='button' href={name ? catalogueSearch(name.split('/').pop() ?? name) : '#/models'}>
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
  const source = model.source ?? 'Pirate Face';
  const slash = model.name.indexOf('/');
  const owner = slash > 0 ? model.name.slice(0, slash) : null;
  const repo = model.name.slice(slash + 1);
  const observed = observedAt?.slice(0, 10);
  const listing = model.file ? openFaceListing(model.name) : `https://pirateface.co/${model.name.split('/').map(encodeURIComponent).join('/')}`;
  const upstream = model.upstream?.startsWith('https://') ? model.upstream : undefined;

  return (
    <>
      <header className={styles.intro}>
        <p className={styles.crumbs}>
          <a href='#/models'>Models</a>
          {owner && (
            <>
              <span aria-hidden='true'>/</span>
              <a href={catalogueSearch(owner)}>{owner}</a>
            </>
          )}
        </p>
        <h1>{repo}</h1>
        {model.description && <p className={styles.description}>{model.description}</p>}
        <ul className={styles.chips} aria-label='Details'>
          <li className='chip'>{source}</li>
          <li className='chip'>{model.format}</li>
          <li className='chip'>{formatBytes(model.file?.bytes ?? model.bytes)}</li>
          <li className='chip'>{formatLicense(model.license)}</li>
        </ul>
        {!model.file && (
          <div className={styles.swarm}>
            <SeederCells count={model.seeders} size='large' />
            <p>
              <strong>{formatSeeders(model.seeders)}</strong>
              {observed && <span> at the last observation, {observed}</span>}
            </p>
          </div>
        )}
        {model.file ? isDesktop() ? <DesktopRun key={model.id} model={model} /> : <ModelSources model={model} /> : <TorrentDownload model={model} />}
      </header>

      <div className={styles.layout}>
        <div className={styles.primary}>
          <section className={styles.section} aria-labelledby='source'>
            <h2 id='source'>Where it comes from</h2>
            <p>{source} indexed this torrent. Check the original publisher and license before you use or redistribute the files.</p>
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
                  <a href={listing}>{source}</a>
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
                <dt>Whole torrent</dt>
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
        </div>
        <aside className={styles.side}>
          <SideBox id='next' title='After downloading'>
            <p>
              {model.format === 'GGUF'
                ? 'Load the GGUF in a compatible app such as LM Studio or llama.cpp. Each quantization is a different file.'
                : 'Check the model card for supported runtimes and memory requirements.'}
            </p>
            {upstream && (
              <a className='link-arrow' href={upstream}>
                View original files <ArrowRightIcon size={14} />
              </a>
            )}
          </SideBox>
          <SideBox id='signed' title='Looking for run reports?'>
            <p>The signed Qwen release has results from local runs and a public discussion.</p>
            <a href='#/release#run-reports'>View Qwen reports</a>
          </SideBox>
        </aside>
      </div>
    </>
  );
}

function TorrentDownload({ model }: { model: Model }) {
  const [copy, setCopy] = useState<'copied' | 'manual'>();
  const magnet = model.download;
  async function copyMagnet(link: string) {
    try {
      await navigator.clipboard.writeText(link);
      setCopy('copied');
    } catch {
      setCopy('manual');
    }
  }

  if (isDesktop() && magnet) {
    return (
      <div className={styles.actions}>
        <button type='button' className='button' onClick={() => void copyMagnet(magnet)}>
          Copy magnet
        </button>
        <p className={styles.downloadHelp} role='status'>
          {copy === 'copied' && 'Copied. '}For this archive, paste the magnet into your torrent client.
        </p>
        {copy === 'manual' && <input aria-label='Magnet link' readOnly value={magnet} onFocus={(e) => e.target.select()} />}
      </div>
    );
  }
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
