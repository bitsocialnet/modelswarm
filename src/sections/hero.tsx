import { ModelSearch } from '../components/model-search/model-search';
import { catalogueFilter, catalogueSearch } from '../data/catalogue';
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
      <div className='wrap'>
        <h1 id='hero-title' className={styles.title}>
          Find, discuss and download <span className={styles.nowrap}>open-weight</span> AI models, peer to peer
        </h1>
        <p className={styles.lede}>
          Publish without a Hugging Face account or anyone's permission. No company owns ModelSwarm or can shut it down. The name comes from BitTorrent swarms: people
          downloading a model can share its pieces with each other, and it stays available while someone seeds it.
        </p>
        <ModelSearch id='hero-search' size='large' placeholder='Search models' className={styles.search} />
        <nav className={styles.quick} aria-label='Quick searches'>
          {QUICK.map((link) => (
            <a key={link.label} href={link.href}>
              {link.label}
            </a>
          ))}
        </nav>
      </div>
    </section>
  );
}
