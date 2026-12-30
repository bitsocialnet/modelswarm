import { lazy, Suspense, use } from 'react';
import { useNavigate } from 'react-router-dom';
import { SuspenseBones } from './components/bones/bones';
import { KeyAvatar } from './components/key-avatar/key-avatar';
import { useDeviceMemory } from './components/run-setup/memory-controls';
import { SideBox } from './components/side-box/side-box';
import { catalogueSnapshot, formatSeeders, modelPage } from './data/catalogue';
import { isDesktop } from './lib/desktop';
import { useHubs } from './lib/hub-reader';
import { machines, type Machine } from './lib/social-state';
import { updateSocialState, useSocialState } from './lib/social-store';
import { LiveStatus } from './components/feed/live-status';
import { CrossIcon } from './components/icons/icons';
import { Footer } from './sections/footer';
import homeFeed from './bones/home-feed.bones.json';
import styles from './home.module.css';

const Feed = lazy(() => import('./components/feed/feed').then((module) => ({ default: module.Feed })));
const LocalModels = lazy(() => import('./sections/local-models'));

// The feed: what people signed, ran and asked. The introduction is for a first visit and closes for good.
export default function Home() {
  const { introduced } = useSocialState();
  const { address } = useHubs();
  return (
    <>
      <main id='main' className={`wrap ${styles.main}`}>
        <div className={styles.column}>
          <header className={introduced ? 'visually-hidden' : styles.intro}>
            <h1>Open-weight models, and the people running them</h1>
            <p>See who signed a model, how it ran on a machine like yours, and ask them about it. Every release, run and reply is signed by its author.</p>
            {!introduced && (
              <>
                <div className={styles.actions}>
                  <a className='button button-primary button-small' href={isDesktop() ? '#/release#setup' : '#/release#try'}>
                    {isDesktop() ? 'Run Qwen on this computer' : 'Try a model in your browser'}
                  </a>
                  <a className='button button-small' href='#/models'>
                    Find a model
                  </a>
                  <a className='button button-small button-quiet' href='#/how'>
                    How it works
                  </a>
                </div>
                <button type='button' className={styles.close} aria-label='Hide this introduction' onClick={() => updateSocialState({ introduced: true })}>
                  <CrossIcon size={16} />
                </button>
              </>
            )}
          </header>
          <div className={styles.composer}>
            <KeyAvatar value={address} size={40} />
            <a className={styles.prompt} href='#/share'>
              Ran a model? Say how it went.
            </a>
            <a className='button button-small' href='#/release#write-reply'>
              Ask a question
            </a>
          </div>
          {isDesktop() && window.modelSwarmDesktop?.available && (
            <Suspense fallback={null}>
              <LocalModels />
            </Suspense>
          )}
          <LiveStatus />
          <SuspenseBones name='home-feed' bones={homeFeed} label='Loading posts…'>
            <div>
              <Feed />
            </div>
          </SuspenseBones>
        </div>
        <aside className={styles.side} aria-label='For you'>
          <YourMachine />
          <Hubs />
          <Suspense fallback={null}>
            <NeedsSeeders />
          </Suspense>
        </aside>
      </main>
      <Footer />
    </>
  );
}

function YourMachine() {
  const { machine } = useSocialState();
  return (
    <SideBox id='machine' title='Your machine'>
      <p>Choose your hardware so runs like yours come first. It stays on this device.</p>
      <label className={styles.field}>
        <span className='visually-hidden'>Your hardware</span>
        <select value={machine ?? ''} onChange={(event) => updateSocialState({ machine: (event.target.value || undefined) as Machine | undefined })}>
          <option value=''>Any hardware</option>
          {Object.entries(machines).map(([key, label]) => (
            <option key={key} value={key}>
              {label}
            </option>
          ))}
        </select>
      </label>
      {isDesktop() ? <ComputerFit /> : <a href='#/runs?view=fit'>Find a model that fits your memory</a>}
    </SideBox>
  );
}

function ComputerFit() {
  const navigate = useNavigate();
  const { detect, chip, memory } = useDeviceMemory();
  if (chip && memory)
    return (
      <a href='#/runs?view=fit'>
        Find models for this computer ({chip}, {memory.gib} GiB)
      </a>
    );
  return (
    <button
      type='button'
      className='button button-small'
      onClick={() => {
        void detect();
        void navigate('/runs?view=fit');
      }}
    >
      Detect my hardware
    </button>
  );
}

function Hubs() {
  const { read, followed } = useHubs();
  return (
    <SideBox id='your-hubs' title='Your communities'>
      {followed.length ? (
        <ul className={styles.list}>
          {followed.map((address) => {
            const hub = read(address);
            const posts = hub?.threads.reduce((sum, thread) => sum + 1 + thread.replies.length, 0) ?? 0;
            return (
              <li key={address}>
                <a href={`#/hubs?hub=${address}`}>{hub?.title ?? `Community …${address.slice(-6)}`}</a>
                <span>{hub ? `${posts} ${posts === 1 ? 'post' : 'posts'}` : 'Not read yet'}</span>
              </li>
            );
          })}
        </ul>
      ) : (
        <p>You follow no communities.</p>
      )}
      <a href='#/hubs'>Add a community</a>
    </SideBox>
  );
}

function NeedsSeeders() {
  const snapshot = use(catalogueSnapshot());
  const low =
    snapshot?.models
      .filter((model) => model.kind === 'import' && model.download && model.seeders !== null && model.seeders <= 1)
      .sort((a, b) => (a.seeders ?? 0) - (b.seeders ?? 0) || a.name.localeCompare(b.name))
      .slice(0, 4) ?? [];
  if (!low.length) return null;
  return (
    <SideBox id='seeders' title='Could use a seeder'>
      <p>Have a copy? Leave its torrent open to share it.</p>
      <ul className={styles.list}>
        {low.map((model) => (
          <li key={model.id}>
            <a href={modelPage(model) ?? undefined}>{model.name}</a>
            <span>{model.seeders ? formatSeeders(model.seeders) : model.file ? 'Direct download works. No seeders.' : 'No seeders at the last check'}</span>
          </li>
        ))}
      </ul>
    </SideBox>
  );
}
