import { SectionLink } from './components/section-head/section-head';
import { use, useEffect, useState } from 'react';
import { Footer } from './sections/footer';
import { ArrowLeftIcon, ArrowRightIcon, DownloadIcon } from './components/icons/icons';
import { Signer } from './components/person/person';
import { SeederCells } from './components/seeder-cells/seeder-cells';
import { SideBox } from './components/side-box/side-box';
import { ModelSources } from './components/model-sources/model-sources';
import { isDesktop, useDesktopBusy } from './lib/desktop';
import { isEndangered } from './lib/preservation';
import { ReleaseDiscussion } from './components/discussion/discussion';
import { reportFileFor } from './lib/run-report';
import { findWeight, importedModelPage } from './data/catalogue-links';
import { curatedThread } from './data/curated-threads';
import { personFor } from './lib/people';
import { settingsPage } from './lib/model-fit';
import { formatDay } from './lib/day';
import { RunSetup } from './components/run-setup/run-setup';
import { DesktopRun } from './components/desktop/desktop-run';
import { openFaceListing, type WeightDownload } from './lib/model-sources';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { catalogueSearch, catalogueSnapshot, findImport, formatBytes, formatLicense, formatSeeders, isTrackerlessMagnet, type Model } from './data/catalogue';
import { SuspenseBones } from './components/bones/bones';
import modelPage from './bones/model-page.bones.json';
import styles from './model-page.module.css';

export default function ModelPage() {
  return (
    <>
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
  const selected = findWeight(model, params.get('file'));
  if (params.has('file') && (!selected || params.getAll('file').length !== 1)) {
    return (
      <section className={styles.missing}>
        <h1>File unavailable</h1>
        <p>This exact GGUF isn’t in the selected archive. Check the original link or choose another file.</p>
        <a className='link-arrow' href={importedModelPage(model)}>
          View this archive <ArrowRightIcon size={14} />
        </a>
      </section>
    );
  }
  return <Imported key={model.id} model={model} file={selected} observedAt={model.sourceObservedAt ?? snapshot.observedAt} />;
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

function Imported({ model, file, observedAt }: { model: Model; file?: WeightDownload; observedAt?: string }) {
  const navigate = useNavigate();
  const busy = useDesktopBusy();
  const page = importedModelPage(model, file?.sha256);
  const weights = model.file ? [model.file, ...(model.otherFiles ?? [])] : [];
  const variant = file?.quantization ?? model.variant;
  useEffect(() => {
    document.title = `${model.name}${variant ? ` · ${variant}` : ''} · ModelSwarm`;
  }, [model.name, variant]);
  const source = model.source ?? 'Pirate Face';
  const slash = model.name.indexOf('/');
  const owner = slash > 0 ? model.name.slice(0, slash) : null;
  const repo = model.name.slice(slash + 1);
  const observed = observedAt && formatDay(observedAt);
  const listing = model.file ? openFaceListing(model.name) : `https://pirateface.co/${model.name.split('/').map(encodeURIComponent).join('/')}`;
  const upstream = model.upstream?.startsWith('https://') ? model.upstream : undefined;
  // Someone else can sign a copy so that runs have a thread. The page keeps that apart from the people behind the model.
  const thread = (file ? [file] : weights).map(({ sha256 }) => curatedThread(sha256)).find(Boolean);
  const signer = thread && personFor(thread.publisher);
  const signerLink = signer && <a href={signer.href}>{signer.name ?? `the key …${thread.publisher.slice(-6)}`}</a>;

  return (
    <>
      <header className={styles.intro}>
        <a className={styles.back} href='#/models'>
          <ArrowLeftIcon size={14} />
          Models
        </a>
        <Signer name={owner ?? 'Unknown publisher'}>
          {signerLink ? (
            <span>
              Not signed by {owner ?? 'its publisher'}. A copy is signed by {signerLink}.
            </span>
          ) : (
            <span>Not signed. Listed by {source}.</span>
          )}
          {owner && <a href={catalogueSearch(owner)}>More from {owner}</a>}
        </Signer>
        <h1>{repo}</h1>
        {model.description && <p className={styles.description}>{model.description}</p>}
        <ul className='meta' aria-label='Details'>
          <li>{model.format}</li>
          <li>{formatBytes(file?.bytes ?? model.bytes)}</li>
          <li>{formatLicense(model.license)}</li>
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
        {file ? (
          <>
            <a href={`${page}#run-reports`}>View run reports</a>
            <RunSetup
              curated
              repo={model.name}
              revision={model.revision!}
              files={weights}
              file={file}
              page={page}
              choose={(item, settings, sample) => void navigate(settingsPage(importedModelPage(model, item.sha256), settings, sample).slice(1) + '#setup')}
            >
              {(settings, onSample) =>
                isDesktop() ? (
                  <DesktopRun key={file.sha256} onSample={onSample} settings={settings} selected={file} page={page} />
                ) : (
                  <ModelSources key={file.sha256} model={model} selectedFile={file} />
                )
              }
            </RunSetup>
          </>
        ) : (
          <TorrentDownload model={model} />
        )}
      </header>

      {file && (
        <div className={styles.flow}>
          <ReleaseDiscussion
            page={page}
            reportFile={reportFileFor(file)}
            variants={busy ? undefined : weights.map((item) => ({ page: importedModelPage(model, item.sha256), label: item.quantization }))}
          />
        </div>
      )}
      <div className={styles.layout}>
        <div className={styles.primary}>
          <section className={styles.section} aria-labelledby='source'>
            <h2 id='source'>
              <SectionLink target='source'>Where it comes from</SectionLink>
            </h2>
            <p>{source} indexed this torrent. Check the original publisher and license before you use or redistribute the files.</p>
            {signerLink && (
              <p>
                {signerLink} signed a copy of this file list so you can share how the files run. It did not make the model, and {owner ?? 'the publisher'} has not signed
                it.
              </p>
            )}
            {isEndangered(model.seeders) && (
              <p>
                <strong>Endangered swarm</strong> · {formatSeeders(model.seeders)} on {source}
                {observed ? ` on ${observed}` : ' at the last check'}. Other torrents and direct downloads can still be available.
              </p>
            )}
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
              {variant && (
                <div>
                  <dt>{file ? 'Selected file' : 'Files include'}</dt>
                  <dd>{file?.path ?? variant}</dd>
                </div>
              )}
              {thread && (
                <div>
                  <dt>Copy signed by</dt>
                  <dd>
                    <code>{thread.publisher}</code>
                  </dd>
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
          {!file && (
            <SideBox id='signed' title='Looking for run reports?'>
              <p>The signed Qwen release has results from local runs and a public discussion.</p>
              <a href='#/release#run-reports'>View Qwen reports</a>
            </SideBox>
          )}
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
