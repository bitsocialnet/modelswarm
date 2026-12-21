import { ModelSearch } from '../components/model-search/model-search';
import { KeyAvatar } from '../components/key-avatar/key-avatar';
import { CheckIcon, ArrowRightIcon } from '../components/icons/icons';
import { catalogueFilter, catalogueSearch } from '../data/catalogue';
import { demoModel } from '../data/demo-model';
import release from '../data/demo-release.json';
import run from '../data/qwen-llama-run.json';
import styles from './hero.module.css';

const quick = [
  { label: 'Under 1 GB', href: catalogueFilter({ size: 1_000_000_000 }) },
  { label: 'GGUF', href: catalogueFilter({ format: 'GGUF' }) },
  ...['Qwen', 'Gemma', 'MiniCPM', 'SmolLM'].map((label) => ({ label, href: catalogueSearch(label) })),
];

export function Hero() {
  return (
    <section className={styles.hero} aria-labelledby='hero-title'>
      <div className={`wrap ${styles.grid}`}>
        <div className={styles.copy}>
          <h1 id='hero-title' className={styles.title}>
            Find an <span className={styles.nowrap}>open-weight</span> AI model that fits your hardware
          </h1>
          <p className={styles.lede}>Compare measured runs, choose a file for your memory budget, and download it directly or peer to peer.</p>
        </div>
        <ModelSearch id='hero-search' size='large' placeholder='Search or paste a Hugging Face URL' className={styles.search} />
        <nav className={styles.quick} aria-label='Quick searches'>
          <a href='#/runs?view=fit'>Find a fit</a>
          <a href='#/hub'>Open a release</a>
          {quick.map(({ label, href }) => (
            <a key={label} href={href}>
              {label}
            </a>
          ))}
        </nav>
        <aside className={styles.featured} aria-labelledby='featured-title'>
          <div className={styles.publisher}>
            <KeyAvatar value={release.publisher} size={42} />
            <div>
              <h2 id='featured-title'>
                <a href={demoModel.page}>{demoModel.title}</a>
              </h2>
              <p>
                <a href='#/profile'>ModelSwarm</a> · {demoModel.quantization} · {demoModel.size}
              </p>
            </div>
          </div>
          {run.sha256 === release.weights.sha256 && run.releaseCid === release.release_cid && (
            <div className={styles.proof}>
              <p>
                <CheckIcon size={15} /> Offline test on {run.hardware.split(' · ')[0]}
              </p>
              <div>
                {Math.round(run.maxResidentBytes / 2 ** 20)} MiB peak · {Math.round(run.generationTokensPerSecond)} tokens/s
              </div>
            </div>
          )}
          <div className={styles.links}>
            <a className='button button-primary button-small' href={demoModel.page}>
              Try Qwen <ArrowRightIcon size={15} />
            </a>
            <a href='#/release#run-reports'>Run reports</a>
          </div>
        </aside>
      </div>
    </section>
  );
}
