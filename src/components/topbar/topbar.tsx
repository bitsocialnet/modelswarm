import { REPO, doc } from '../../data/content';
import { Logo } from '../logo/logo';
import { ModelSearch } from '../model-search/model-search';
import { GitHubMark } from '../icons/icons';
import styles from './topbar.module.css';

type Page = 'models' | 'how';

const LINKS: { href: string; label: string; page?: Page; secondary?: boolean }[] = [
  { href: './catalogue.html', label: 'Models', page: 'models' },
  { href: './how.html', label: 'How it works', page: 'how' },
  { href: './#faq', label: 'FAQ', secondary: true },
];

// Pages with their own model search (the home hero, the catalogue) leave the bar's out.
export function Topbar({ current, search = true }: { current?: Page; search?: boolean }) {
  return (
    <header className={styles.topbar}>
      <div className={`wrap ${styles.inner}`}>
        <a className={styles.brand} href='./' aria-label='ModelSwarm home'>
          <Logo size={30} />
          <span>ModelSwarm</span>
        </a>
        {search && <ModelSearch id='topbar-search' className={styles.search} />}
        <nav className={styles.nav} aria-label='Main'>
          {LINKS.map((link) => (
            <a
              key={link.href}
              className={link.secondary ? styles.secondary : styles.link}
              href={link.href}
              aria-current={link.page && link.page === current ? 'page' : undefined}
            >
              {link.label}
            </a>
          ))}
          <a className={styles.secondary} href={REPO}>
            <GitHubMark />
            GitHub
          </a>
          <a className={styles.install} href={doc('README.md#getting-started')}>
            Install the CLI
          </a>
        </nav>
      </div>
    </header>
  );
}
