import { isDesktop, hideDesktopActivity, useDesktopActivity, useDesktopSnapshot } from '../../lib/desktop';
import { Logo } from '../logo/logo';
import { ModelSearch } from '../model-search/model-search';
import styles from './topbar.module.css';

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

export function Topbar({ current, search = true }: { current?: 'models' | 'how' | 'runs'; search?: boolean }) {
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
          <a className={styles.link} href='#/runs' aria-current={current === 'runs' ? 'page' : undefined}>
            Run reports
          </a>
          <a className={styles.link} href='#/how' aria-current={current === 'how' ? 'page' : undefined}>
            How it works
          </a>
        </nav>
      </div>
      {isDesktop() && <DesktopActivity />}
    </header>
  );
}
