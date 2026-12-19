import { SectionLink } from '../components/section-head/section-head';
import { isDesktop } from '../lib/desktop';
import { Suspense, use, useState } from 'react';
import { catalogueSnapshot, formatBytes, formatCount, formatLicense, formatSeeders, modelPage, type Model } from '../data/catalogue';
import { ArrowRightIcon, DownloadIcon } from '../components/icons/icons';
import { SeederCells } from '../components/seeder-cells/seeder-cells';
import { SideBox } from '../components/side-box/side-box';
import { Bones, SuspenseBones } from '../components/bones/bones';
import homeModels from '../bones/home-models.bones.json';
import homeSide from '../bones/home-side.bones.json';
import styles from './shelf.module.css';

const SHOWN = 8;

const VIEWS: { label: string; pick: (model: Model) => boolean }[] = [
  { label: 'Featured', pick: (model) => Boolean(model.file) },
  { label: 'Under 1 GB', pick: (model) => (model.file?.bytes ?? model.bytes ?? Infinity) <= 1_000_000_000 },
  { label: 'GGUF', pick: (model) => model.format === 'GGUF' },
  { label: 'Safetensors', pick: (model) => model.format === 'Safetensors' },
];

const bySeeders = (a: Model, b: Model) => (b.seeders ?? -1) - (a.seeders ?? -1) || a.name.localeCompare(b.name);

// Imported torrents that can be opened straight from the page.
const downloadable = (models: Model[]) => models.filter((model) => model.kind === 'import' && model.download);

// The most seeded models, and beside them the ones that need seeders.
export function Shelf() {
  return (
    <div className={`wrap ${styles.shelf}`}>
      <section id='explore' className={styles.list} aria-labelledby='shelf-title'>
        <Suspense fallback={<List models={[]} loading />}>
          <LoadedList />
        </Suspense>
      </section>
      {/* Holds the side column while the index loads; NeedsSeeders renders the aside only when it has models to list. */}
      <SuspenseBones name='home-side' bones={homeSide} label='Loading models that need seeders…' className={styles.side}>
        <NeedsSeeders />
      </SuspenseBones>
    </div>
  );
}

function LoadedList() {
  const snapshot = use(catalogueSnapshot());
  return <List models={snapshot ? downloadable(snapshot.models) : []} total={snapshot?.models.length} observedAt={snapshot?.observedAt} failed={!snapshot} />;
}

type ListProps = { models: Model[]; total?: number; observedAt?: string; loading?: boolean; failed?: boolean };

function List({ models, total, observedAt, loading, failed }: ListProps) {
  const [view, setView] = useState(0);
  const options = models.filter(VIEWS[view].pick);
  const shown = (view ? options.sort(bySeeders) : options).slice(0, SHOWN);
  const curated = models.find((model) => model.file)?.sourceObservedAt;

  return (
    <>
      <div className={styles.head}>
        <h2 id='shelf-title'>
          <SectionLink target='explore'>Explore models</SectionLink>
        </h2>
        <div className={styles.views} role='group' aria-label='Show'>
          {VIEWS.map((option, i) => (
            <button key={option.label} type='button' aria-pressed={view === i} disabled={loading} onClick={() => setView(i)}>
              {option.label}
            </button>
          ))}
        </div>
      </div>
      <p className={styles.note} role='status'>
        {loading
          ? 'Loading the index…'
          : failed
            ? 'The index could not load. Reload to try again.'
            : !view
              ? 'Pick a quantization and download just the file you need.'
              : `Seeder snapshots · OpenFace ${curated ?? ''} · Pirate Face ${observedAt?.slice(0, 10) ?? ''}`}
      </p>
      <Bones name='home-models' bones={homeModels} loading={Boolean(loading)} label='Loading models…'>
        <ol className={styles.rows}>
          {shown.map((model, i) => (
            <li key={model.id} className={styles.row}>
              <span className={styles.rank}>{i + 1}</span>
              <div className={styles.name}>
                <a href={modelPage(model) ?? undefined}>
                  <RepoName name={model.name} />
                </a>
                <p>
                  {model.format} · {formatBytes(model.file?.bytes ?? model.bytes)} · {formatLicense(model.license)}
                </p>
              </div>
              {model.file ? (
                <span className={styles.seeders}>
                  Direct download
                  <small>
                    {1 + (model.otherFiles?.length ?? 0)} {model.otherFiles?.length ? 'files' : 'file'} · {model.pirateFace ? '2 torrents' : '1 torrent'}
                  </small>
                </span>
              ) : (
                <Seeders count={model.seeders} />
              )}
              {model.download && (
                <a
                  className={styles.download}
                  href={model.file || isDesktop() ? (modelPage(model) ?? undefined) : model.download}
                  aria-label={`Download options for ${model.name}`}
                  title={model.file || isDesktop() ? 'Choose a file' : 'Open magnet'}
                >
                  <DownloadIcon size={16} />
                </a>
              )}
            </li>
          ))}
        </ol>
      </Bones>
      {!loading && (
        <a className={`link-arrow ${styles.all}`} href='#/models'>
          {total ? `Browse all ${formatCount(total)} models` : 'Browse all models'}
          <ArrowRightIcon size={14} />
        </a>
      )}
    </>
  );
}

// "owner/repo", with the owner quieter and a break allowed after the slash before anywhere else.
function RepoName({ name }: { name: string }) {
  const slash = name.indexOf('/');
  if (slash < 0) return name;
  return (
    <>
      <span className={styles.owner}>{name.slice(0, slash + 1)}</span>
      <wbr />
      {name.slice(slash + 1)}
    </>
  );
}

function Seeders({ count }: { count: number | null }) {
  return (
    <span className={styles.seeders}>
      <SeederCells count={count} />
      {formatSeeders(count)}
    </span>
  );
}

function NeedsSeeders() {
  const snapshot = use(catalogueSnapshot());
  const low = snapshot
    ? downloadable(snapshot.models)
        .filter((model) => model.seeders !== null && model.seeders <= 1)
        .sort((a, b) => (a.seeders ?? 0) - (b.seeders ?? 0) || a.name.localeCompare(b.name))
        .slice(0, 4)
    : [];
  if (!low.length) return null;
  return (
    <aside className={styles.side} aria-label='Models that need seeders'>
      <SideBox id='needs-title' title='Help keep models online'>
        <p>These torrents had few or no seeders at the last check. Have a copy? Open a listing to help.</p>
        <ul className={styles.needs}>
          {low.map((model) => (
            <li key={model.id}>
              <a href={modelPage(model) ?? undefined}>{model.name}</a>
              <span data-none={model.seeders === 0}>{formatSeeders(model.seeders)}</span>
            </li>
          ))}
        </ul>
      </SideBox>
    </aside>
  );
}
