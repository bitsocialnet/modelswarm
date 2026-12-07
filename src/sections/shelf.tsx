import { Suspense, use, useState } from 'react';
import { catalogueSnapshot, formatBytes, formatCount, formatLicense, formatSeeders, modelPage, type Model } from '../data/catalogue';
import { demoModel } from '../data/demo-model';
import { ArrowRightIcon, CheckIcon, DownloadIcon } from '../components/icons/icons';
import { SeederCells } from '../components/seeder-cells/seeder-cells';
import { RunReportsPlanned, SideBox } from '../components/side-box/side-box';
import styles from './shelf.module.css';

const SHOWN = 8;

const VIEWS: { label: string; pick: (model: Model) => boolean }[] = [
  { label: 'All', pick: () => true },
  { label: 'Under 1 GB', pick: (model) => model.bytes !== null && model.bytes <= 1_000_000_000 },
  { label: 'GGUF', pick: (model) => model.format === 'GGUF' },
  { label: 'Safetensors', pick: (model) => model.format === 'Safetensors' },
];

const bySeeders = (a: Model, b: Model) => (b.seeders ?? -1) - (a.seeders ?? -1) || a.name.localeCompare(b.name);

// Imported torrents that can be opened straight from the page.
const downloadable = (models: Model[]) => models.filter((model) => model.kind === 'import' && model.download);

// The catalogue's first screen: the most seeded models, and beside them what is signed, what is planned and what needs help.
export function Shelf() {
  return (
    <div className={`wrap ${styles.shelf}`}>
      <section className={styles.list} aria-labelledby='shelf-title'>
        <Suspense fallback={<List models={[]} loading />}>
          <LoadedList />
        </Suspense>
      </section>
      <aside className={styles.side} aria-label='Signed releases, run reports and models that need seeders'>
        <SideBox id='signed-title' title='Signed releases'>
          <p>Published from the publisher's own profile and checked against their signature piece by piece. One so far, the demo:</p>
          <a className={styles.signed} href={demoModel.page}>
            <strong>{demoModel.title}</strong>
            <span>
              <CheckIcon size={12} />
              Signed · {demoModel.format} {demoModel.quantization} · {demoModel.size}
            </span>
          </a>
        </SideBox>
        <RunReportsPlanned id='reports-title' lead="How a model ran on someone's machine, signed by whoever ran it and tied to the exact files:" />
        <Suspense fallback={null}>
          <NeedsSeeders />
        </Suspense>
      </aside>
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
  const shown = models.filter(VIEWS[view].pick).sort(bySeeders).slice(0, SHOWN);
  const observed = observedAt && new Date(observedAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

  return (
    <>
      <div className={styles.head}>
        <h2 id='shelf-title'>Most seeded</h2>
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
            : `Seeder counts from the Pirate Face index${observed ? ` on ${observed}` : ''}.`}
      </p>
      <ol className={styles.rows}>
        {shown.map((model, i) => (
          <li key={model.id} className={styles.row}>
            <span className={styles.rank}>{i + 1}</span>
            <div className={styles.name}>
              <a href={modelPage(model) ?? undefined}>
                <RepoName name={model.name} />
              </a>
              <p>
                {model.format} · {formatBytes(model.bytes)} · {formatLicense(model.license)}
              </p>
            </div>
            <Seeders count={model.seeders} />
            {model.download && (
              <a className={styles.download} href={model.download} aria-label={`Open ${model.name} in a torrent client`} title='Open in a torrent client'>
                <DownloadIcon size={16} />
              </a>
            )}
          </li>
        ))}
      </ol>
      {!loading && (
        <a className={`link-arrow ${styles.all}`} href='./catalogue.html'>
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
    <SideBox id='needs-title' title='Needs seeders'>
      <p>Already have these files? Open the magnet in your torrent client and keep seeding.</p>
      <ul className={styles.needs}>
        {low.map((model) => (
          <li key={model.id}>
            <a href={modelPage(model) ?? undefined}>{model.name}</a>
            <span data-none={model.seeders === 0}>{formatSeeders(model.seeders)}</span>
          </li>
        ))}
      </ul>
    </SideBox>
  );
}
