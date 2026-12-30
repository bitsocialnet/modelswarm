import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { SignedPosts } from './components/feed/feed';
import { LiveStatus } from './components/feed/live-status';
import { ArrowLeftIcon } from './components/icons/icons';
import { feedItems, seeditHub, type HubSnapshot } from './lib/hub-feed';
import { checkHubs, useHubs } from './lib/hub-reader';
import { defaultHub, isKey, maxHubs, toggled } from './lib/social-state';
import { socialState, updateSocialState } from './lib/social-store';
import { Footer } from './sections/footer';
import styles from './hubs.module.css';

const name = (address: string, hub?: HubSnapshot) => hub?.title ?? `Community …${address.slice(-6)}`;

// Follows or unfollows a hub, and says what happens next.
function follow(address: string) {
  const { hubs, live } = socialState();
  const following = hubs.includes(address);
  if (!following && hubs.length >= maxHubs) return `You can follow up to ${maxHubs} communities. Unfollow one first.`;
  updateSocialState({ hubs: toggled(hubs, address) });
  if (following) return '';
  if (!live) return 'Added. Press Check now to read its posts.';
  void checkHubs();
  return 'Added.';
}

function facts(hub: HubSnapshot) {
  const releases = hub.threads.filter(({ release }) => release).length;
  const posts = hub.threads.length - releases;
  const replies = hub.threads.reduce((sum, thread) => sum + thread.replies.length, 0);
  return [
    ...(releases ? [`${releases} ${releases === 1 ? 'release' : 'releases'}`] : []),
    ...(posts ? [`${posts} ${posts === 1 ? 'post' : 'posts'}`] : []),
    `${replies} ${replies === 1 ? 'reply' : 'replies'}`,
    ...(hub.people ? [`${hub.people.ever} ${hub.people.ever === 1 ? 'person has' : 'people have'} posted`] : []),
    ...(hub.people?.week ? [`${hub.people.week} this week`] : []),
  ];
}

// Public forums that list releases. Each is run by its owner's node, so a hub has its own rules and moderators.
export default function Hubs() {
  const [params] = useSearchParams();
  const requested = params.get('hub');
  const { followed, read } = useHubs();
  if (isKey(requested)) return <Hub key={requested} address={requested} hub={read(requested)} followed={followed.includes(requested)} />;
  return (
    <>
      <main id='main' className={`wrap ${styles.main}`}>
        <header className={styles.head}>
          <h1>Communities</h1>
          <p>A community is a forum that lists releases. Its owner sets the rules, and no single site controls it. The communities you follow fill your feed.</p>
        </header>
        <LiveStatus />
        <ul className={styles.list} aria-label='Communities you follow'>
          {followed.map((address) => {
            const hub = read(address);
            return (
              <li key={address}>
                <div>
                  <h2>
                    <a href={`#/hubs?hub=${address}`}>{name(address, hub)}</a>
                  </h2>
                  <p>{hub ? hub.description : 'Nothing could be read from this community yet.'}</p>
                  {hub && (
                    <ul className='meta' aria-label='Activity'>
                      {facts(hub).map((fact) => (
                        <li key={fact}>{fact}</li>
                      ))}
                    </ul>
                  )}
                </div>
                <button type='button' className='button button-small' aria-pressed onClick={() => follow(address)}>
                  Following
                </button>
              </li>
            );
          })}
        </ul>
        {!followed.length && <p className={styles.empty}>You follow no communities, so your feed is empty. Add one by its address.</p>}
        <AddHub followed={followed} />
      </main>
      <Footer />
    </>
  );
}

function AddHub({ followed }: { followed: string[] }) {
  const [address, setAddress] = useState('');
  const [status, setStatus] = useState('');
  return (
    <section className={styles.add} aria-labelledby='add-hub'>
      <h2 id='add-hub'>Follow another community</h2>
      <p>
        Paste the address its owner shares. It starts with 12D3KooW. Any Bitsocial community works, and you can{' '}
        <a href='https://github.com/bitsocialnet/bitsocial-cli'>run your own</a>.
      </p>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          const value = address.trim();
          if (!isKey(value)) setStatus('That is not a community address. It has 52 characters and starts with 12D3KooW.');
          else if (followed.includes(value)) setStatus('You already follow this community.');
          else {
            setStatus(follow(value));
            if (socialState().hubs.includes(value)) setAddress('');
          }
        }}
      >
        <label htmlFor='hub-address'>Community address</label>
        <div>
          <input id='hub-address' value={address} onChange={(event) => setAddress(event.target.value)} autoComplete='off' autoCapitalize='none' spellCheck={false} />
          <button type='submit' className='button button-create'>
            Follow
          </button>
        </div>
        <p role='status'>{status}</p>
      </form>
    </section>
  );
}

function Hub({ address, hub, followed }: { address: string; hub?: HubSnapshot; followed: boolean }) {
  const items = hub ? feedItems([hub]) : [];
  const [status, setStatus] = useState('');
  return (
    <>
      <main id='main' className={`wrap ${styles.main}`}>
        <header className={styles.head}>
          <a className={styles.back} href='#/hubs'>
            <ArrowLeftIcon size={14} />
            Communities
          </a>
          <h1>{name(address, hub)}</h1>
          {hub?.description && <p>{hub.description}</p>}
          {hub && (
            <ul className='meta' aria-label='Activity'>
              {facts(hub).map((fact) => (
                <li key={fact}>{fact}</li>
              ))}
            </ul>
          )}
          <div className={styles.actions}>
            <button type='button' className={`button button-small ${followed ? '' : 'button-create'}`} aria-pressed={followed} onClick={() => setStatus(follow(address))}>
              {followed ? 'Following' : 'Follow'}
            </button>
            {address !== defaultHub && (
              <a className='button button-small button-quiet' href={seeditHub(address)}>
                Open in Seedit
              </a>
            )}
            <span role='status'>{status}</span>
          </div>
        </header>
        <LiveStatus />
        <div className={styles.layout}>
          <section aria-labelledby='hub-posts'>
            <h2 id='hub-posts'>Posts</h2>
            {items.length ? (
              <SignedPosts items={items} label={'Posts in ' + name(address, hub)} />
            ) : (
              <p className={styles.empty}>
                {hub ? 'No posts to show yet.' : followed ? 'Nothing has been read from this community yet.' : 'Follow this community to read its posts.'}
              </p>
            )}
            {hub && (!hub.complete || hub.skipped.length > 0) && (
              <p className={styles.empty}>Some posts are not shown: there are more than fit here, or they could not be checked.</p>
            )}
          </section>
          <aside className={styles.side}>
            <h2>Posting here</h2>
            {hub?.rules.map((rule) => (
              <p key={rule}>{rule}</p>
            ))}
            {hub && !hub.votes && <p>This community does not take votes from readers.</p>}
            <h2>Address</h2>
            <p>Share it so others can follow this community.</p>
            <code>{address}</code>
          </aside>
        </div>
      </main>
      <Footer />
    </>
  );
}
