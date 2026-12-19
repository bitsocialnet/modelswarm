import { SectionLink } from './components/section-head/section-head';
import { useRef, useState, type KeyboardEvent } from 'react';
import { Topbar } from './components/topbar/topbar';
import { Footer } from './sections/footer';
import { KeyAvatar } from './components/key-avatar/key-avatar';
import { ArrowRightIcon, CheckIcon, DownloadIcon, KeyIcon } from './components/icons/icons';

import { isDesktop } from './lib/desktop';
import { demoModel } from './data/demo-model';
import release from './data/demo-release.json';
import { Bones } from './components/bones/bones';
import profileHead from './bones/profile-head.bones.json';
import styles from './profile.module.css';

const TABS = ['Releases', 'Discussion', 'Identity'] as const;
type Tab = (typeof TABS)[number];

const short = (value: string) => `${value.slice(0, 12)}…${value.slice(-6)}`;

// The demo publisher's author community (BSIP-14), drawn from the static demo release. A live profile
// page would load the community at the key over a Bitsocial connection; this one only shows the shape.
export default function Profile() {
  const [tab, setTab] = useState<Tab>('Releases');
  const [copied, setCopied] = useState('');
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);

  async function copyKey() {
    try {
      await navigator.clipboard.writeText(release.publisher);
      setCopied('Key copied.');
    } catch {
      setCopied('Copy failed. Select the key under Identity to copy it.');
    }
  }

  // Arrow keys move between tabs, as in a native tab list.
  function onTabKey(event: KeyboardEvent, index: number) {
    const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    const next = (index + step + TABS.length) % TABS.length;
    setTab(TABS[next]);
    tabRefs.current[next]?.focus();
  }

  return (
    <>
      <Topbar />
      <main className={`wrap ${styles.main}`} id='main'>
        <Bones name='profile-head' bones={profileHead} loading={false} label='Opening the profile…'>
          <header className={styles.header}>
            <KeyAvatar value={release.publisher} size={96} className={styles.avatar} />
            <div className={styles.headText}>
              <p className={styles.crumbs}>
                <a href='#/models'>Models</a>
                <span aria-hidden='true'>/</span>
                <span>Publishers</span>
              </p>
              <h1>{demoModel.publisher}</h1>
              <p className={styles.handle}>
                <span>Signing key</span>
                <span aria-hidden='true'>·</span>
                <button type='button' className={styles.key} onClick={() => void copyKey()} title='Copy the signing key'>
                  <KeyIcon size={13} />
                  {short(release.publisher)}
                </button>
                <span className={styles.copied} role='status'>
                  {copied}
                </span>
              </p>
              <ul className={`meta ${styles.chips}`} aria-label='Profile'>
                <li className='meta-verified'>
                  <CheckIcon size={13} />
                  Author community
                </li>
                <li>Publisher</li>
                <li>1 release</li>
              </ul>
            </div>
            <div className={styles.headActions}>
              <a className='button' href='#/release#run-reports'>
                Run reports
              </a>
            </div>
          </header>
        </Bones>

        <div className={styles.layout}>
          <div className={styles.primary}>
            <div className={styles.tabs} role='tablist' aria-label='Profile sections'>
              {TABS.map((name, i) => (
                <button
                  key={name}
                  ref={(node) => {
                    tabRefs.current[i] = node;
                  }}
                  id={`tab-${name}`}
                  type='button'
                  role='tab'
                  aria-selected={tab === name}
                  aria-controls={`panel-${name}`}
                  tabIndex={tab === name ? 0 : -1}
                  onClick={() => setTab(name)}
                  onKeyDown={(event) => onTabKey(event, i)}
                >
                  {name}
                  {name === 'Releases' && <span className={styles.count}>1</span>}
                </button>
              ))}
            </div>

            <div id={`panel-${tab}`} role='tabpanel' aria-labelledby={`tab-${tab}`} className={styles.panel} tabIndex={0}>
              {tab === 'Releases' && (
                <ul className={styles.releases}>
                  <li>
                    <div className={styles.releaseHead}>
                      <h2>
                        <a href={demoModel.page}>{demoModel.title}</a>
                      </h2>
                      <span className='chip chip-verified'>{release.version}</span>
                    </div>
                    <p className={styles.dim}>{demoModel.description}</p>
                    <ul className={styles.releaseChips} aria-label='Details'>
                      <li className='chip'>
                        {demoModel.format} · {demoModel.quantization}
                      </li>
                      <li className='chip'>{demoModel.size}</li>
                      <li className='chip'>{demoModel.license}</li>
                    </ul>
                    <p className={styles.cid}>release CID {short(release.release_cid)}</p>
                    <div className={styles.releaseActions}>
                      <a className='button button-small button-primary' href={isDesktop() ? demoModel.page : demoModel.https}>
                        <DownloadIcon size={14} />
                        {isDesktop() ? 'Run Qwen' : 'Download GGUF'}
                      </a>
                      <a className='link-arrow' href={demoModel.page}>
                        Release page
                        <ArrowRightIcon size={14} />
                      </a>
                    </div>
                  </li>
                </ul>
              )}

              {tab === 'Discussion' && (
                <p>
                  See how the signed Qwen file ran on other computers. <a href='#/release#run-reports'>Open the discussion</a>
                </p>
              )}
              {tab === 'Identity' && (
                <p>
                  The signing key for this profile is <code className={styles.cid}>{release.publisher}</code>. Compare it with a key the publisher shares elsewhere before
                  relying on a release.
                </p>
              )}
            </div>
          </div>
          <aside className={styles.side}>
            <h2 id='about'>
              <SectionLink target='about'>About this publisher</SectionLink>
            </h2>
            <p className={styles.dim}>ModelSwarm shared the original Qwen files with a signature from this profile. The Qwen team created the model.</p>
            <a href={demoModel.modelCard}>Original Qwen files</a>
          </aside>
        </div>
      </main>
      <Footer />
    </>
  );
}
