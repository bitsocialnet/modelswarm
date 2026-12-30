import type { ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import { useAccountState } from '../../lib/account-store';
import { isDesktop, hideDesktopActivity, useDesktopActivity, useDesktopSnapshot } from '../../lib/desktop';
import { useUnread } from '../../lib/hub-reader';
import { HomeIcon, HubsIcon, ModelsIcon, PlusIcon, RunsIcon, HelpIcon, YouIcon } from '../icons/icons';
import { Logo } from '../logo/logo';
import { ModelSearch } from '../model-search/model-search';
import styles from './shell.module.css';

function DesktopActivity() {
  const activity = useDesktopActivity();
  const state = useDesktopSnapshot();
  if (!activity || activity.hidden) return null;
  const { finished } = activity;
  const percent = state.total > 0 ? ' · ' + Math.floor((state.completed / state.total) * 100) + '%' : '';
  const status = finished?.result
    ? finished.result.answer
      ? 'Answer ready'
      : 'Run failed'
    : finished?.phase === 'paused'
      ? 'Paused'
      : finished
        ? 'Run stopped'
        : state.phase === 'downloading'
          ? 'Downloading' + percent
          : state.phase === 'pausing'
            ? 'Pausing'
            : state.phase === 'running'
              ? 'Generating'
              : 'Checking';
  return (
    <div className={styles.activity}>
      <div className={'wrap ' + styles.progress}>
        <span role='status'>{status}</span>
        <span title={activity.path}>{activity.path}</span>
        <a href={activity.link + '#last-run'}>{finished?.result ? 'View result' : 'Return to run'}</a>
        {finished && (
          <button type='button' onClick={hideDesktopActivity}>
            Hide
          </button>
        )}
      </div>
    </div>
  );
}

const places = {
  home: { label: 'Home', href: '#/', Icon: HomeIcon, paths: ['/'] },
  models: { label: 'Models', href: '#/models', Icon: ModelsIcon, paths: ['/models', '/model', '/hub', '/release'] },
  runs: { label: 'Run reports', href: '#/runs', Icon: RunsIcon, paths: ['/runs'] },
  hubs: { label: 'Communities', href: '#/hubs', Icon: HubsIcon, paths: ['/hubs'] },
  you: { label: 'You', href: '#/you', Icon: YouIcon, paths: ['/you'] },
  how: { label: 'How it works', href: '#/how', Icon: HelpIcon, paths: ['/how'] },
};

function Place({ to }: { to: keyof typeof places }) {
  const { pathname } = useLocation();
  const unread = useUnread();
  const { label, href, Icon, paths } = places[to];
  return (
    <a className={styles.link} href={href} aria-current={paths.includes(pathname) ? 'page' : undefined} title={label}>
      <Icon size={20} />
      <span className={styles.text}>{label}</span>
      {to === 'you' && unread > 0 && (
        <span className={styles.badge}>
          {unread}
          <span className='visually-hidden'> new {unread === 1 ? 'reply' : 'replies'}</span>
        </span>
      )}
    </a>
  );
}

function AccountLine() {
  const { session, ownKey } = useAccountState();
  return (
    <p className={styles.account}>
      {session ? (
        <>
          Logged in as <a href='#/you'>{session.email}</a>
        </>
      ) : ownKey ? (
        'You post with your own key, without an account.'
      ) : (
        'Browse without an account. You sign up when you first post.'
      )}
    </p>
  );
}

// The app around every page: a rail on wide screens, icons on medium ones, and a bar at the bottom of a phone.
export function Shell({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  return (
    <div className={styles.shell}>
      <header className={styles.rail}>
        <a className={styles.brand} href='#/' aria-label='ModelSwarm home'>
          <Logo size={30} />
          <span className={styles.text}>ModelSwarm</span>
        </a>
        {/* The catalogue has its own search field, and only one field on a page can own the "/" shortcut. */}
        <div className={styles.search}>{pathname !== '/models' && <ModelSearch id='shell-search' />}</div>
        <nav className={styles.nav} aria-label='Main'>
          <Place to='home' />
          <Place to='models' />
          <Place to='runs' />
          <Place to='hubs' />
          <Place to='you' />
        </nav>
        <a className={`button button-primary ${styles.share}`} href='#/share' title='Share a run'>
          <PlusIcon size={16} />
          <span className={styles.text}>Share a run</span>
        </a>
        {import.meta.env.VITE_ACCOUNT_SERVICE ? <AccountLine /> : <p className={styles.account}>No account needed. Your first post creates a key on this device.</p>}
        <nav className={`${styles.nav} ${styles.more}`} aria-label='Help'>
          <Place to='how' />
        </nav>
      </header>
      <div className={styles.page}>
        {isDesktop() && <DesktopActivity />}
        {children}
      </div>
      <nav className={styles.bar} aria-label='Main'>
        <Place to='home' />
        <Place to='models' />
        <a className={styles.add} href='#/share' aria-label='Share a run'>
          <PlusIcon size={20} />
        </a>
        <Place to='hubs' />
        <Place to='you' />
      </nav>
    </div>
  );
}
