import { useNavigate } from 'react-router-dom';
import { isDesktop } from '../lib/desktop';
import { useDeviceMemory } from '../components/run-setup/memory-controls';
import { ModelSearch } from '../components/model-search/model-search';
import { Signer } from '../components/person/person';
import { CheckIcon, ArrowRightIcon } from '../components/icons/icons';
import { catalogueFilter, catalogueSearch } from '../data/catalogue';
import { demoModel } from '../data/demo-model';
import { personFor } from '../lib/people';
import release from '../data/demo-release.json';
import run from '../data/qwen-llama-run.json';
import styles from './hero.module.css';

const publisher = personFor(release.publisher);

const quick = [
  { label: 'Under 1 GB', href: catalogueFilter({ size: 1_000_000_000 }) },
  { label: 'GGUF', href: catalogueFilter({ format: 'GGUF' }) },
  ...['Qwen', 'Gemma', 'MiniCPM', 'SmolLM'].map((label) => ({ label, href: catalogueSearch(label) })),
];

function MacFit() {
  const navigate = useNavigate();
  const { detect, chip, memory } = useDeviceMemory();
  if (chip && memory)
    return (
      <p className={styles.match}>
        <a className='button button-small' href='#/runs?view=fit'>
          Find models for this Mac <ArrowRightIcon size={14} />
        </a>
        <span>
          {chip} · {memory.gib} GiB
        </span>
      </p>
    );
  return (
    <div className={styles.match}>
      <button
        type='button'
        className='button button-small'
        aria-describedby='detect-info'
        onClick={() => {
          void detect();
          void navigate('/runs?view=fit');
        }}
      >
        Detect my Mac
      </button>
      <span id='detect-info'>
        Check chip and memory locally or <a href='#/runs?view=fit'>enter memory manually</a>.
      </span>
    </div>
  );
}

export function Hero() {
  const mac = isDesktop();
  return (
    <section className={styles.hero} aria-labelledby='hero-title'>
      <div className={`wrap ${styles.grid}`}>
        <div className={styles.copy}>
          <h1 id='hero-title' className={styles.title}>
            {mac ? (
              'Find a model for this Mac'
            ) : (
              <>
                Find an <span className={styles.nowrap}>open-weight</span> AI model that fits your hardware
              </>
            )}
          </h1>
          {mac ? <MacFit /> : <p className={styles.lede}>Compare measured runs, choose a file for your memory budget, and download it directly or peer to peer.</p>}
        </div>
        <ModelSearch id='hero-search' size='large' className={styles.search} />
        <nav className={styles.quick} aria-label='Quick searches'>
          {!mac && <a href='#/runs?view=fit'>Find a fit</a>}
          <a href='#/hub'>Open a release</a>
          {quick.map(({ label, href }) => (
            <a key={label} href={href}>
              {label}
            </a>
          ))}
        </nav>
        <aside className={styles.featured} aria-labelledby='featured-title'>
          <Signer {...publisher} size={40}>
            <span className='meta-verified'>
              <CheckIcon size={13} />
              Signed this copy
            </span>
          </Signer>
          <div className={styles.release}>
            <h2 id='featured-title'>
              <a href={demoModel.page}>{demoModel.title}</a>
            </h2>
            <p>
              Made by {demoModel.maker} · {demoModel.quantization} · {demoModel.size}
            </p>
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
            <a className='button button-primary button-small' href={mac ? demoModel.page + '#setup' : demoModel.page}>
              Try Qwen <ArrowRightIcon size={15} />
            </a>
            <a href='#/release#run-reports'>Run reports</a>
          </div>
        </aside>
      </div>
    </section>
  );
}
