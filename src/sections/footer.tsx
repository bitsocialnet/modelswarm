import { bugReportingEnabled, openBugReport } from '../components/bug-report';
import { Logo } from '../components/logo/logo';
import { SwarmField } from '../components/swarm-field/swarm-field';
import { REPO } from '../data/content';
import styles from './footer.module.css';

const groups = [
  ['Explore', ['All models', '#/models'], ['Under 1 GB', '#/models?size=1000000000'], ['GGUF', '#/models?format=GGUF']],
  [
    'Community',
    ['Communities', '#/hubs'],
    ['Run reports', '#/runs'],
    ['Share a run', '#/share'],
    ['Discuss Qwen', '#/release#discussion-title'],
    ['Sign a release', '#/hub#publish'],
  ],
  ['Help', ['How it works', '#/how'], ['Compare projects', '#/how#compare'], ['Common questions', '#/how#faq'], ['Mirrors', '#/how#mirrors']],
  ['Project', ['Source code', REPO], ['Bitsocial', 'https://bitsocial.net']],
] as const;
export function Footer() {
  return (
    <footer className={styles.footer}>
      <SwarmField />
      <div className={`wrap ${styles.top}`}>
        <div className={styles.brand}>
          <a className={styles.mark} href='#/' aria-label='ModelSwarm home'>
            <Logo size={34} />
            <span>ModelSwarm</span>
          </a>
          <p>Open-weight AI models shared by a swarm of peers.</p>
        </div>
        <nav className={styles.groups} aria-label='Footer'>
          {groups.map(([name, ...links]) => (
            <div key={name} className={styles.group}>
              <h2 className={styles.groupName}>{name}</h2>
              <ul>
                {links.map(([label, href]) => (
                  <li key={label}>
                    <a href={href}>{label}</a>
                  </li>
                ))}
                {name === 'Help' && (
                  <li>
                    {bugReportingEnabled ? (
                      <button type='button' aria-haspopup='dialog' onClick={openBugReport}>
                        Report a bug
                      </button>
                    ) : (
                      <a href={REPO + '/issues'}>Report a problem</a>
                    )}
                  </li>
                )}
              </ul>
            </div>
          ))}
        </nav>
      </div>
      <div className={`wrap ${styles.bottom}`}>
        <p>Free software · GPL-3.0-or-later</p>
        <p>
          Releases and discussion powered by <a href='https://bitsocial.net'>Bitsocial</a>
        </p>
      </div>
    </footer>
  );
}
