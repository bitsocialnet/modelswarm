import { useEffect, useState, type FormEvent } from 'react';
import { accountSettingsUrl } from '@bitsocial/account-client';
import { deleteEarlier, logOut } from '../../lib/account-session';
import { accountStart } from '../../lib/account-state';
import { useAccountState } from '../../lib/account-store';
import { openAccount } from '../../lib/accounts';
import { addressForKey } from '../../lib/discussion-client-protocol';
import { refreshAddress } from '../../lib/hub-reader';
import { savedKey } from '../../lib/identity';
import { copyOwnPosts, setUpProfile, uncopiedPosts, useProfileSync } from '../../lib/profile-sync';
import { KeyAvatar } from '../key-avatar/key-avatar';
import { saveKeyFile } from './save-key';
import styles from './account.module.css';

// The account on You: who the reader is signed up as, their profile, their key and how to leave.
export default function AccountPanel({ address }: { address?: string }) {
  const state = useAccountState();
  const { session, earlier } = state;
  const known = accountStart(state, address) === 'login';
  const active = session !== undefined && session.address === address;
  return (
    <section className={styles.account} aria-labelledby='account'>
      <h2 id='account'>Account</h2>
      {active ? (
        <SignedIn address={address} />
      ) : (
        <>
          <p>
            {session
              ? `You’re logged in as ${session.email}, but your key is no longer in this browser. Log in again to post.`
              : known
                ? 'You’re logged out. Your key is still in this browser. Log in again to post.'
                : address
                  ? 'You have a key in this browser and no account. Sign up to use the same key in other browsers and to get a public profile.'
                  : 'You sign up when you first post. Reading, downloading and saving runs need no account.'}
          </p>
          <div className={styles.buttons}>
            {!known && (
              <button type='button' className='button button-small' onClick={() => void openAccount('signup')}>
                Sign up
              </button>
            )}
            <button type='button' className={`button button-small ${known ? '' : 'button-quiet'}`} onClick={() => void openAccount('login')}>
              Log in
            </button>
          </div>
          <button type='button' className={styles.link} onClick={() => void openAccount('key')}>
            Use my own key
          </button>
        </>
      )}
      {earlier.length > 0 && <EarlierKeys keys={earlier} />}
    </section>
  );
}

function SignedIn({ address }: { address: string }) {
  const { session, profile, backedUp } = useAccountState();
  const { phase, missing, problem } = useProfileSync();
  const [file, setFile] = useState('');
  const [leaving, setLeaving] = useState(false);
  const hosted = profile?.address === address;
  const left = uncopiedPosts().length;
  // The service is asked once about a login whose profile this browser does not know yet.
  useEffect(() => {
    if (!hosted && phase === 'idle' && !missing && !problem) void setUpProfile(false);
  }, [hosted, phase, missing, problem]);
  if (!session) return null;
  const settings = accountSettingsUrl(session.service);
  const status = {
    finding: 'Looking for your profile…',
    creating: 'Setting up your profile. You can go on posting meanwhile.',
    copying: 'Copying your posts to your profile…',
    idle: hosted
      ? left
        ? `${left} ${left === 1 ? 'post is' : 'posts are'} not on your profile yet.`
        : profile.copied.length
          ? 'Your posts are on your profile.'
          : 'Your profile is ready. What you post is copied to it.'
      : missing
        ? 'You have no public profile yet.'
        : '',
  }[phase];
  return (
    <>
      <p>
        {session.email} at {session.service.host}
      </p>
      <p role='status'>{status}</p>
      {problem && phase === 'idle' && <p className={styles.problem}>{problem}</p>}
      <div className={styles.buttons}>
        {hosted && (
          <a className='button button-small' href={`#/profile?key=${address}`}>
            See my profile
          </a>
        )}
        {phase === 'idle' && !hosted && session.service.node && (
          <button type='button' className='button button-small' onClick={() => void setUpProfile(true)}>
            Set up my profile
          </button>
        )}
        {phase === 'idle' && hosted && left > 0 && (
          <button type='button' className='button button-small button-quiet' onClick={() => void copyOwnPosts()}>
            Copy them now
          </button>
        )}
      </div>
      {(backedUp !== address || file) && (
        <>
          <p>
            {file
              ? `Saved as ${file}. Keep it private: anyone who has it can post as you.`
              : 'You haven’t saved a copy of your key. Without one, a forgotten password locks you out.'}
          </p>
          {!file && (
            <button
              type='button'
              className='button button-small'
              onClick={() => {
                const key = savedKey();
                if (key) setFile(saveKeyFile(key));
              }}
            >
              Save my key
            </button>
          )}
        </>
      )}
      {settings && (
        <a href={settings} target='_blank' rel='noreferrer'>
          Password and security settings
        </a>
      )}
      {leaving ? (
        <LogOut saved={backedUp === address} onCancel={() => setLeaving(false)} />
      ) : (
        <button type='button' className={styles.link} onClick={() => setLeaving(true)}>
          Log out
        </button>
      )}
    </>
  );
}

function LogOut({ saved, onCancel }: { saved: boolean; onCancel: () => void }) {
  const [remove, setRemove] = useState(false);
  const [busy, setBusy] = useState(false);
  async function leave(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    await logOut(remove);
    await refreshAddress();
  }
  return (
    <form className={styles.leave} onSubmit={(event) => void leave(event)}>
      <label className={styles.choice}>
        <input type='checkbox' checked={remove} onChange={(event) => setRemove(event.target.checked)} />
        <span>Also remove my key from this browser</span>
      </label>
      {remove && !saved && <p>You haven’t saved a copy. Your email and password will be the only way back.</p>}
      <div className={styles.buttons}>
        <button type='submit' className='button button-small' disabled={busy}>
          Log out
        </button>
        <button type='button' className='button button-small button-quiet' disabled={busy} onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}

function EarlierKeys({ keys }: { keys: readonly string[] }) {
  return (
    <>
      <h3>Earlier keys</h3>
      <p>These were in this browser before you changed to another key.</p>
      <ul className={styles.earlier}>
        {keys.map((key) => {
          const address = addressForKey(key);
          const tail = address.slice(-6);
          return (
            <li key={address}>
              <KeyAvatar value={address} size={32} />
              <a href={`#/profile?key=${address}`}>
                <code>…{tail}</code>
              </a>
              <button type='button' className='button button-small button-quiet' aria-label={`Save key ending in ${tail}`} onClick={() => saveKeyFile(key)}>
                Save
              </button>
              <button
                type='button'
                className='button button-small button-quiet'
                aria-label={`Delete key ending in ${tail}`}
                onClick={() => {
                  if (window.confirm(`Delete the key ending in ${tail}? Without a copy of it, nobody can ever post with it again.`)) deleteEarlier(key);
                }}
              >
                Delete
              </button>
            </li>
          );
        })}
      </ul>
    </>
  );
}
