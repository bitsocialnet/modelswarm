import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { SignedPosts, Tabs, tabs, type Tab } from './components/feed/feed';
import { KeyAvatar } from './components/key-avatar/key-avatar';
import { CheckIcon } from './components/icons/icons';
import release from './data/demo-release.json';
import { feedItems, tally } from './lib/hub-feed';
import { LiveStatus } from './components/feed/live-status';
import { useHubs } from './lib/hub-reader';
import { isProjectReport, personFor } from './lib/people';
import { withProfile } from './lib/profile-feed';
import { useProfile, type LoadedProfile } from './lib/profile-reader';
import { defaultHubOwner, isKey, toggled } from './lib/social-state';
import { updateSocialState, useSocialState } from './lib/social-store';
import { Footer } from './sections/footer';
import { Bones } from './components/bones/bones';
import profileHead from './bones/profile-head.bones.json';
import styles from './profile.module.css';

const sources: Record<LoadedProfile['phase'], string> = {
  loading: 'Looking for their own profile too…',
  found: 'Posts from their own profile and the communities you follow.',
  missing: 'No profile of their own was found. These posts are from the communities you follow.',
};

// Anyone's signed posts, gathered from the hubs this reader follows and, in a build with accounts, from the profile
// they keep at their own key. Without a key it is the publisher of the
// bundled release, whose address older links already use.
export default function Profile() {
  const [params] = useSearchParams();
  const key = params.get('key') ?? release.publisher;
  if (!isKey(key))
    return (
      <main id='main' className={`wrap ${styles.main}`}>
        <h1>No one here</h1>
        <p>This link does not hold a valid key.</p>
        <a href='#/'>Back to the feed</a>
      </main>
    );
  return <Person key={key} publicKey={key} />;
}

function Person({ publicKey }: { publicKey: string }) {
  const [copied, setCopied] = useState('');
  const [tab, setTab] = useState<Tab>('all');
  const { people } = useSocialState();
  const { hubs, address } = useHubs();
  const profile = useProfile(publicKey);
  const posts = withProfile(
    feedItems(hubs).filter(({ author }) => author === publicKey),
    profile?.posts ?? [],
    hubs,
  );
  const known = publicKey === release.publisher;
  // One of the project's tests is signed with the community's key, and that key does more than test.
  const { name } = personFor(publicKey, { project: publicKey !== defaultHubOwner && posts.some(({ id }) => isProjectReport(id)) });
  const following = people.includes(publicKey);
  const counts = tally(posts);
  const facts = [
    [counts.release, 'release', 'releases'],
    [counts.run, 'run', 'runs'],
    [counts.thread, 'thread', 'threads'],
    [counts.reply, 'reply', 'replies'],
  ] as const;
  const shown = posts.filter(({ kind }) => tab === 'all' || kind === tab);

  async function copyKey() {
    try {
      await navigator.clipboard.writeText(publicKey);
      setCopied('Key copied.');
    } catch {
      setCopied('Copy failed. Select the key to copy it.');
    }
  }

  return (
    <>
      <main className={`wrap ${styles.main}`} id='main'>
        <Bones name='profile-head' bones={profileHead} loading={false} label='Opening the profile…'>
          <header className={styles.header}>
            <KeyAvatar value={publicKey} size={96} className={styles.avatar} />
            <div className={styles.headText}>
              <h1>{name ?? 'Unnamed'}</h1>
              <p className={styles.bio}>
                {known
                  ? 'Signs copies of models that other people made, so anyone can check the files and share how they run. This is not the makers’ account.'
                  : publicKey === defaultHubOwner
                    ? 'Runs the ModelSwarm community and starts its threads. Any runs here are the project’s own tests.'
                    : 'This person has not proven a name, so their key is the only way to recognize them.'}
              </p>
              <ul className='meta' aria-label='Profile'>
                <li>
                  <code>…{publicKey.slice(-6)}</code>
                </li>
                {facts.map(
                  ([count, one, many]) =>
                    count > 0 && (
                      <li key={one}>
                        {count} {count === 1 ? one : many}
                      </li>
                    ),
                )}
              </ul>
              <div className={styles.follow}>
                {publicKey === address ? (
                  <a className='button button-small' href='#/you'>
                    This is you
                  </a>
                ) : (
                  <button
                    type='button'
                    className={`button ${following ? '' : 'button-create'}`}
                    aria-pressed={following}
                    onClick={() => updateSocialState({ people: toggled(people, publicKey) })}
                  >
                    {following && <CheckIcon size={14} />}
                    {following ? 'Following' : 'Follow'}
                  </button>
                )}
                <p>{following ? 'Their posts have a tab in your feed. ' : ''}Follows stay on this device.</p>
              </div>
            </div>
          </header>
        </Bones>

        <div className={styles.live}>
          <LiveStatus />
          {profile && <p className={styles.source}>{sources[profile.phase]}</p>}
        </div>
        <div className={styles.layout}>
          <section aria-labelledby='posts'>
            <h2 id='posts' className='visually-hidden'>
              Posts
            </h2>
            <Tabs options={{ ...tabs, all: 'Posts' }} value={tab} label='Show' onChange={setTab} />
            {shown.length ? (
              <SignedPosts items={shown} label={tabs[tab]} />
            ) : (
              <p className={styles.end}>Nothing here from this key{profile?.phase === 'found' ? '' : ' in the communities you follow'}.</p>
            )}
          </section>
          <aside className={styles.side}>
            <h2 id='about'>Is this really them?</h2>
            <p>
              Every post here is signed by the same key. Anyone can use a name, so compare the key with{' '}
              {known ? (
                <>
                  <a href='https://github.com/bitsocialnet/modelswarm/blob/master/src/data/demo-release.json'>the one in the ModelSwarm repository</a>.
                </>
              ) : (
                'one they published on a site you trust.'
              )}
            </p>
            <code>{publicKey}</code>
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
