import { savedAt } from '../../data/hubs';
import { canReadHubs, checkHubs, useHubs, useLiveCheck } from '../../lib/hub-reader';
import { noticeVersion } from '../../lib/social-state';
import { updateSocialState, useSocialState } from '../../lib/social-store';
import styles from './feed.module.css';

const time = new Intl.DateTimeFormat(undefined, { timeStyle: 'short' });
const day = new Date(savedAt).toLocaleDateString(undefined, { dateStyle: 'medium' });

// Shown until it is answered, because reading a hub or a model's file list tells other computers that this one is asking.
export function LiveNotice() {
  const { live, noted } = useSocialState();
  if (noted >= noticeVersion || !live || !canReadHubs) return null;
  return (
    <aside className={styles.notice} aria-label='About live posts'>
      <p>
        <strong>New posts load when you open ModelSwarm.</strong> There is no central server, so your browser asks other peers and public Bitsocial services. When you
        open a model, it asks Hugging Face for the file list. They can see your IP address.
      </p>
      <div>
        <button type='button' className='button button-small' onClick={() => updateSocialState({ noted: noticeVersion })}>
          Keep it on
        </button>
        <button type='button' className='button button-small button-quiet' onClick={() => updateSocialState({ noted: noticeVersion, live: false })}>
          Turn off
        </button>
      </div>
    </aside>
  );
}

// Where the posts on screen come from, and a way to read new ones. Showing this is what starts the check on opening.
export function LiveStatus() {
  const { live } = useSocialState();
  const { phase, checkedAt, readAt, followed, reached } = useHubs();
  useLiveCheck();
  if (!canReadHubs) return <p className={styles.status}>Saved posts from {day}. This copy works offline.</p>;
  const hubs = followed.length === 1 ? 'your community' : `${followed.length} communities`;
  const shown = readAt ? `Showing posts from ${time.format(readAt)}.` : `Showing posts saved on ${day}.`;
  const status = !followed.length
    ? 'You follow no communities.'
    : phase === 'checking'
      ? `Checking ${hubs} for new posts…`
      : phase === 'live' && reached
        ? `Live from ${reached < followed.length ? `${reached} of ` : ''}${hubs}. Checked at ${time.format(checkedAt)}.`
        : phase === 'failed'
          ? `Couldn’t reach ${hubs}. ${shown}`
          : shown;
  return (
    <div className={styles.live}>
      <p className={styles.status}>
        <span role='status'>{status}</span>{' '}
        {followed.length > 0 && phase !== 'checking' && (phase !== 'saved' || !live) && (
          <button type='button' className={styles.link} onClick={() => void checkHubs()}>
            Check now
          </button>
        )}
      </p>
      <LiveNotice />
    </div>
  );
}
