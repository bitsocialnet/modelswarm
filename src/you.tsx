import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { SignedPosts } from './components/feed/feed';
import { LiveStatus } from './components/feed/live-status';
import { KeyAvatar } from './components/key-avatar/key-avatar';
import { PersonName } from './components/person/person';
import { updateAccountState, useAccountState } from './lib/account-store';
import { trustOwnKey } from './lib/accounts';
import { isSharedGatewayPath } from './lib/discussion-origin';
import { feedItems, repliesTo } from './lib/hub-feed';
import { canReadHubs, checkHubs, recheckHubs, refreshAddress, useHubs } from './lib/hub-reader';
import { identityStorageKey, savedAddress, savedKey } from './lib/identity';
import { personFor } from './lib/people';
import { changedServices, defaultNetwork, encodeBackup, noticeVersion, readBackup, readNetwork, toggled } from './lib/social-state';
import { updateSocialState, useSocialState } from './lib/social-store';
import { Footer } from './sections/footer';
import styles from './hubs.module.css';

const AccountPanel = import.meta.env.VITE_ACCOUNT_SERVICE ? lazy(() => import('./components/account/account-panel')) : null;

function KeyPlace({ address }: { address: string }) {
  const { session } = useAccountState();
  return session?.address === address
    ? 'It is saved in this browser. Your account keeps another copy, locked with your password.'
    : 'It is saved in this browser and nowhere else.';
}

// This page is the key in this browser, what it posted, who answered, and how to take it elsewhere. A build that names
// an account service adds the account here. Without one there is no account.
export default function You() {
  const { hubs, address } = useHubs();
  const { people, live, seen } = useSocialState();
  const items = feedItems(hubs);
  const replies = address ? repliesTo(items, address) : [];
  const posts = items.filter(({ author }) => author === address);
  const newest = replies[0]?.timestamp ?? 0;
  useEffect(() => {
    if (newest > seen) updateSocialState({ seen: newest });
  }, [newest, seen]);

  return (
    <>
      <main id='main' className={`wrap ${styles.main}`}>
        <header className={styles.head}>
          <div className={styles.person}>
            <KeyAvatar value={address} size={72} />
            <h1>You</h1>
          </div>
          {address ? (
            <p>
              You post with the key <a href={`#/profile?key=${address}`}>…{address.slice(-6)}</a>.{' '}
              {import.meta.env.VITE_ACCOUNT_SERVICE ? <KeyPlace address={address} /> : 'It is saved in this browser and nowhere else.'}
            </p>
          ) : (
            <p>
              {import.meta.env.VITE_ACCOUNT_SERVICE
                ? 'You have no key yet. Your browser makes one when you sign up.'
                : 'You have no key yet, and you don’t need an account. Your first post creates a key on this device.'}
            </p>
          )}
        </header>
        <LiveStatus />
        <div className={styles.layout}>
          <div>
            <section className={styles.section} aria-labelledby='replies'>
              <h2 id='replies'>Replies to you</h2>
              {replies.length ? (
                <SignedPosts items={replies} label='Replies to you' />
              ) : (
                <p>When someone answers your post, it shows here and beside “You” in the menu.</p>
              )}
            </section>
            <section className={styles.section} aria-labelledby='your-posts'>
              <h2 id='your-posts'>Your posts</h2>
              {posts.length ? (
                <SignedPosts items={posts} label='Your posts' />
              ) : (
                <p>
                  Nothing in the communities you follow yet. <a href='#/share'>Share a run</a> or see the ones <a href='#/runs?view=mine'>saved on this device</a>.
                </p>
              )}
            </section>
          </div>
          <aside className={styles.side} aria-label={AccountPanel ? 'Account and settings' : 'Following and settings'}>
            {AccountPanel && (
              <Suspense fallback={null}>
                <AccountPanel address={address} />
              </Suspense>
            )}
            <h2>Following</h2>
            <p>Follows are saved on this device. Nobody else sees them.</p>
            {people.map((key) => (
              <div key={key} className={styles.person}>
                <KeyAvatar value={key} size={32} />
                <PersonName {...personFor(key)} />
                <button type='button' className='button button-small button-quiet' onClick={() => updateSocialState({ people: toggled(people, key) })}>
                  Unfollow
                </button>
              </div>
            ))}
            {!people.length && <p>Open someone’s profile to follow them.</p>}
            {canReadHubs && (
              <>
                <h2>Live posts</h2>
                <label className={styles.check}>
                  <input type='checkbox' checked={live} onChange={(event) => updateSocialState({ live: event.target.checked, noted: noticeVersion })} />
                  <span>Load new posts when I open ModelSwarm</span>
                </label>
                <p>
                  Other peers and public Bitsocial services can see your IP address while it checks. So can Hugging Face when you open a model, because its file list
                  comes from there. With this off, nothing loads until you press a button or search for a model’s address.
                </p>
                <Services />
              </>
            )}
            <BackUp />
          </aside>
        </div>
      </main>
      <Footer />
    </>
  );
}

// An open discussion keeps the services it connected with. Leaving its page closes it, but another tab stays connected.
const otherTabs = ' Reload any other open ModelSwarm tab to change it there too.';

// The two kinds of public service the site asks for help. Anyone can run one, so nobody has to use ours.
function Services() {
  const { network } = useSocialState();
  const { routers, gateways } = { ...defaultNetwork, ...network };
  const [status, setStatus] = useState('');

  function save(form: FormData) {
    const lines = (name: string) => String(form.get(name)).split(/\s+/).filter(Boolean);
    const chosen = readNetwork({ routers: lines('routers'), gateways: lines('gateways') });
    if (!chosen) return setStatus('Nothing changed. Enter 1 to 12 routers and 1 to 12 gateways, each starting with https://.');
    const changed = changedServices(chosen);
    updateSocialState({ network: changed });
    recheckHubs();
    setStatus((changed ? 'Saved on this device.' : 'These are the defaults.') + otherTabs);
  }

  return (
    <details className={styles.services}>
      <summary>Connection settings</summary>
      <p>
        Routers tell your browser which peers have a community. Gateways fetch signed posts when peers cannot be reached. Neither can change a post, but both see your IP
        address and what you ask for. Your browser asks all the routers, and all the gateways when it needs one.
      </p>
      <form
        key={JSON.stringify(network)}
        onSubmit={(event) => {
          event.preventDefault();
          save(new FormData(event.currentTarget));
        }}
      >
        <label className={styles.field}>
          Routers, one on each line
          <textarea name='routers' rows={routers.length} defaultValue={routers.join('\n')} autoCapitalize='none' autoComplete='off' spellCheck={false} />
        </label>
        <label className={styles.field}>
          Fallback gateways, one on each line
          <textarea name='gateways' rows={gateways.length} defaultValue={gateways.join('\n')} autoCapitalize='none' autoComplete='off' spellCheck={false} />
        </label>
        <div className={styles.actions}>
          <button type='submit' className='button button-small'>
            Save settings
          </button>
          {network && (
            <button
              type='button'
              className='button button-small button-quiet'
              onClick={() => {
                updateSocialState({ network: undefined });
                recheckHubs();
                setStatus('Back to the defaults.' + otherTabs);
              }}
            >
              Use the defaults
            </button>
          )}
        </div>
      </form>
      <p role='status'>{status}</p>
    </details>
  );
}

function BackUp() {
  const { people, hubs, live } = useSocialState();
  const [status, setStatus] = useState('');
  const input = useRef<HTMLInputElement>(null);
  if (isSharedGatewayPath(window.location.pathname)) return null;
  // The stored key decides the wording, even before its address is known.
  const hasKey = savedKey() !== null;

  function save() {
    const privateKey = savedKey() ?? undefined;
    const url = URL.createObjectURL(new Blob([encodeBackup({ privateKey, people, hubs })], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'modelswarm-backup.json';
    link.click();
    URL.revokeObjectURL(url);
    if (import.meta.env.VITE_ACCOUNT_SERVICE && privateKey) void savedAddress().then((address) => address && updateAccountState({ backedUp: address }));
    setStatus(privateKey ? 'Saved. Keep the file private: anyone who has it can post as you.' : 'Saved.');
  }

  async function restore(file: File) {
    const backup = file.size <= 65_536 ? readBackup(await file.text()) : null;
    if (!backup) return setStatus('That is not a ModelSwarm backup.');
    const current = savedKey();
    if (backup.privateKey && backup.privateKey !== current) {
      if (current && !window.confirm('Replace the key in this browser? If you have no copy of it, you can never post with it again.'))
        return setStatus('Nothing changed.');
      try {
        localStorage.setItem(identityStorageKey, backup.privateKey);
      } catch {
        return setStatus('This browser does not allow the key to be saved.');
      }
      const address = await savedAddress();
      if (address) await trustOwnKey(address);
      await refreshAddress();
    }
    updateSocialState({ people: backup.people, hubs: backup.hubs });
    if (live) void checkHubs();
    setStatus(backup.privateKey ? 'Your key and follows are back.' : 'Your follows are back.');
  }

  return (
    <>
      <h2>Take it with you</h2>
      <p>
        {hasKey
          ? 'Clearing this browser deletes your key. Save it with your follows, then open the file in another browser or mirror. It is not encrypted.'
          : 'Save your follows to a file and open it in another browser or mirror.'}
      </p>
      <div className={styles.actions}>
        <button type='button' className='button button-small' onClick={save}>
          {hasKey ? 'Save key and follows' : 'Save follows'}
        </button>
        <button type='button' className='button button-small button-quiet' onClick={() => input.current?.click()}>
          Open a backup
        </button>
        <input
          ref={input}
          type='file'
          accept='.json,application/json'
          hidden
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (file) void restore(file);
          }}
        />
      </div>
      <p role='status'>{status}</p>
    </>
  );
}
