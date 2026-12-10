import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/oxanium/index.css';
import '@fontsource-variable/red-hat-mono/index.css';
import './index.css';
import { Topbar } from './components/topbar/topbar';
import { PullTerminal } from './components/pull-terminal/pull-terminal';
import { ArrowRightIcon } from './components/icons/icons';
import { doc } from './data/content';
import { Swarm } from './sections/swarm';
import { Proofs } from './sections/proofs';
import { Handles } from './sections/handles';
import { Assembly } from './sections/assembly';
import { Thesis } from './sections/thesis';
import { Compare } from './sections/compare';
import { Roadmap } from './sections/roadmap';
import { Join } from './sections/join';
import { Footer } from './sections/footer';
import styles from './how.module.css';

// The engineering detail the home page leaves out, one click from it.
function How() {
  return (
    <>
      <a className='skip' href='#main'>
        Skip to content
      </a>
      <Topbar current='how' />
      <main id='main'>
        <header className={`wrap ${styles.intro}`}>
          <div className={styles.copy}>
            <h1>How ModelSwarm works</h1>
            <p>
              Publishers sign each release from their own profile. Hubs that anyone can start list and discuss those releases. The files come from a BitTorrent swarm, and
              your client checks every piece against the publisher's signature as it arrives.
            </p>
            <p className={styles.links}>
              <a className='link-arrow' href={doc('how-it-could-work.md')}>
                Read the full design
                <ArrowRightIcon size={14} />
              </a>
              <a className='link-arrow' href={doc('README.md#getting-started')}>
                Install the CLI
                <ArrowRightIcon size={14} />
              </a>
            </p>
          </div>
          <PullTerminal />
        </header>
        <Swarm />
        <Proofs />
        <Handles />
        <Assembly />
        <Thesis />
        <Compare />
        <Roadmap />
        <Join />
      </main>
      <Footer />
    </>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <How />
  </StrictMode>,
);
