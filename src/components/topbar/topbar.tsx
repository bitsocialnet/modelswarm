import { Logo } from '../logo/logo';
import { ModelSearch } from '../model-search/model-search';
import styles from './topbar.module.css';

export function Topbar({ current, search = true }: { current?: 'models' | 'how' | 'release'; search?: boolean }) {
  return (
    <header className={styles.topbar}>
      <div className={`wrap ${styles.inner}`}>
        <a className={styles.brand} href='#/' aria-label='ModelSwarm home'>
          <Logo size={30} />
          <span>ModelSwarm</span>
        </a>
        {search && <ModelSearch id='topbar-search' className={styles.search} />}
        <nav className={styles.nav} aria-label='Main'>
          <a className={styles.link} href='#/models' aria-current={current === 'models' ? 'page' : undefined}>
            Models
          </a>
          <a className={styles.link} href='#/release#run-reports' aria-current={current === 'release' ? 'page' : undefined}>
            Run reports
          </a>
          <a className={styles.link} href='#/how' aria-current={current === 'how' ? 'page' : undefined}>
            How it works
          </a>
        </nav>
      </div>
    </header>
  );
}
