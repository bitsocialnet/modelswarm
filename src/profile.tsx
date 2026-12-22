import { useState } from 'react';
import { SectionLink } from './components/section-head/section-head';
import { Topbar } from './components/topbar/topbar';
import { Footer } from './sections/footer';
import { KeyAvatar } from './components/key-avatar/key-avatar';
import { PersonName } from './components/person/person';
import { ArrowLeftIcon, DownloadIcon } from './components/icons/icons';
import { isDesktop } from './lib/desktop';
import { personFor } from './lib/people';
import { demoModel } from './data/demo-model';
import release from './data/demo-release.json';
import { Bones } from './components/bones/bones';
import profileHead from './bones/profile-head.bones.json';
import styles from './profile.module.css';

const publisher = personFor(release.publisher);

// The demo publisher's author community (BSIP-14), drawn from the static demo release. A live profile
// page would load the community at the key over a Bitsocial connection; this one only shows the shape.
export default function Profile() {
  const [copied, setCopied] = useState('');

  async function copyKey() {
    try {
      await navigator.clipboard.writeText(release.publisher);
      setCopied('Key copied.');
    } catch {
      setCopied('Copy failed. Select the key to copy it.');
    }
  }

  return (
    <>
      <Topbar />
      <main className={`wrap ${styles.main}`} id='main'>
        <Bones name='profile-head' bones={profileHead} loading={false} label='Opening the profile…'>
          <header className={styles.header}>
            <a className={styles.back} href='#/models'>
              <ArrowLeftIcon size={14} />
              Models
            </a>
            <KeyAvatar value={release.publisher} size={96} className={styles.avatar} />
            <div className={styles.headText}>
              <h1>{publisher.name}</h1>
              <p className={styles.bio}>
                Shares the original {demoModel.maker} files with a signature. The {demoModel.maker} team created the model.
              </p>
              <ul className='meta' aria-label='Profile'>
                <li>1 release</li>
              </ul>
            </div>
          </header>
        </Bones>

        <div className={styles.layout}>
          <section aria-labelledby='posts'>
            <h2 id='posts'>
              <SectionLink target='posts'>Posts</SectionLink>
            </h2>
            <article className={styles.post}>
              <KeyAvatar value={release.publisher} size={40} />
              <div>
                <header>
                  <PersonName {...publisher} href={undefined} />
                  <span>signed a release</span>
                </header>
                <div className={styles.release}>
                  <h3>
                    <a href={demoModel.page}>{demoModel.title}</a>
                  </h3>
                  <p>{demoModel.description}</p>
                  <ul className='meta' aria-label='Details'>
                    <li>
                      {demoModel.format} · {demoModel.quantization}
                    </li>
                    <li>{demoModel.size}</li>
                    <li>{demoModel.license}</li>
                    <li>{release.version}</li>
                  </ul>
                  <div className={styles.releaseActions}>
                    <a className='button button-small button-primary' href={isDesktop() ? demoModel.page : demoModel.https}>
                      <DownloadIcon size={14} />
                      {isDesktop() ? 'Run Qwen' : 'Download GGUF'}
                    </a>
                    <a className='button button-small' href={demoModel.page}>
                      Release page
                    </a>
                  </div>
                </div>
                <p className={styles.thread}>
                  <a href='#/release#discussion-title'>Read the conversation</a>
                </p>
              </div>
            </article>
            <p className={styles.end}>Only this key can post on this profile.</p>
          </section>
          <aside className={styles.side}>
            <h2 id='about'>
              <SectionLink target='about'>Is this really them?</SectionLink>
            </h2>
            <p>
              Every post here is signed by the same key. Anyone can use this name, so compare the key with{' '}
              <a href='https://github.com/bitsocialnet/modelswarm/blob/master/src/data/demo-release.json'>the one in the ModelSwarm repository</a>.
            </p>
            <code>{release.publisher}</code>
            <div className={styles.copy}>
              <button type='button' className='button button-small' onClick={() => void copyKey()}>
                Copy key
              </button>
              <span role='status'>{copied}</span>
            </div>
          </aside>
        </div>
      </main>
      <Footer />
    </>
  );
}
