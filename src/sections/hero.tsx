import { doc } from '../data/content';
import { demoModel } from '../data/demo-model';
import { PullTerminal } from '../components/pull-terminal/pull-terminal';
import { SplitDownload } from '../components/split-download/split-download';
import { SeederStrip } from '../components/seeder-strip/seeder-strip';
import { ArrowRightIcon } from '../components/icons/icons';
import styles from './hero.module.css';

export function Hero() {
  return (
    <section className={styles.hero} aria-labelledby='hero-title'>
      <div className='wrap'>
        <div className={styles.console}>
          <div className={styles.body}>
            <div className={styles.copy}>
              <h1 id='hero-title' className={styles.title}>
                Find, discuss and download <span className={styles.nowrap}>open-weight</span> AI models, peer to peer
              </h1>
              <p className={styles.lede}>
                Publish without a Hugging Face account and without anyone's permission. No company owns ModelSwarm or can shut it down. The name comes from BitTorrent
                swarms: everyone who downloads a model shares its files with the next person.
              </p>
              <div className={styles.download}>
                <SplitDownload />
                <a className={styles.model} href={demoModel.page}>
                  <strong>{demoModel.title}</strong>
                  <span>
                    {demoModel.format} · {demoModel.size} · <span className={styles.signed}>signed release</span>
                  </span>
                </a>
              </div>
              <p className={styles.links}>
                <a className='link-arrow' href='./catalogue.html'>
                  Browse all models
                  <ArrowRightIcon size={14} />
                </a>
                <a className='link-arrow' href={doc('catalogue/README.md')}>
                  Self-host the catalogue
                  <ArrowRightIcon size={14} />
                </a>
              </p>
            </div>
            <PullTerminal />
          </div>
          <SeederStrip />
        </div>
      </div>
    </section>
  );
}
