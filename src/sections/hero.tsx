import { ModelSearch } from '../components/model-search/model-search';
import { KeyAvatar } from '../components/key-avatar/key-avatar';
import { SplitDownload } from '../components/split-download/split-download';
import { CheckIcon } from '../components/icons/icons';
import { catalogueFilter, catalogueSearch } from '../data/catalogue';
import { demoModel } from '../data/demo-model';
import release from '../data/demo-release.json';
import styles from './hero.module.css';

// Each opens the catalogue already filtered; the query names match what the bundled index holds.
const QUICK = [
  { label: 'Under 1 GB', href: catalogueFilter({ size: 1_000_000_000, sort: 'seeders' }) },
  { label: 'GGUF', href: catalogueFilter({ format: 'GGUF', sort: 'seeders' }) },
  { label: 'Safetensors', href: catalogueFilter({ format: 'Safetensors', sort: 'seeders' }) },
  { label: 'Qwen', href: catalogueSearch('qwen') },
  { label: 'BERT', href: catalogueSearch('bert') },
  { label: 'Most seeded', href: catalogueFilter({ sort: 'seeders' }) },
];

export function Hero() {
  return (
    <section className={styles.hero} aria-labelledby='hero-title'>
      <div className={`wrap ${styles.grid}`}>
        <div className={styles.copy}>
          <h1 id='hero-title' className={styles.title}>
            Find, discuss and download <span className={styles.nowrap}>open-weight</span> AI models, peer to peer
          </h1>
          <p className={styles.lede}>
            The name comes from BitTorrent swarms: people downloading a model share its pieces with each other, and it stays available while anyone seeds it. No company
            owns ModelSwarm or can delist what you publish.
          </p>
          <p className={styles.note}>
            <CheckIcon size={13} />
            No account needed. Downloads open in your BitTorrent client.
          </p>
        </div>
        <ModelSearch id='hero-search' size='large' placeholder='Search models' className={styles.search} />
        <nav className={styles.quick} aria-label='Quick searches'>
          {QUICK.map((link) => (
            <a key={link.label} href={link.href}>
              {link.label}
            </a>
          ))}
        </nav>
        {/* After the search in the DOM so focus follows the stacked order; the grid areas place it beside the copy on wide screens. */}
        <Featured />
      </div>
    </section>
  );
}

// The one signed release so far, downloadable straight from the first screen.
function Featured() {
  return (
    <aside className={styles.featured} aria-labelledby='featured-title'>
      <div className={styles.publisher}>
        <KeyAvatar value={release.publisher} size={40} />
        <div>
          <h2 id='featured-title'>
            <a href={demoModel.page}>{demoModel.title}</a>
          </h2>
          <p>
            Signed by <a href='./profile.html'>{demoModel.publisher}</a>
          </p>
        </div>
      </div>
      <ul className={styles.facts} aria-label='Release details'>
        <li className='chip chip-verified'>
          <CheckIcon size={12} />
          Signed release
        </li>
        <li className='chip'>
          {demoModel.format} {demoModel.quantization}
        </li>
        <li className='chip'>{demoModel.size}</li>
        <li className='chip'>{demoModel.license}</li>
      </ul>
      <p className={styles.featuredNote}>
        The first signed release. The CLI checks each of its {demoModel.pieces} pieces against the publisher's signature as it downloads.
      </p>
      <SplitDownload size='small' />
    </aside>
  );
}
