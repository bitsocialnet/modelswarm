import type { ReactNode } from 'react';
import type { Person } from '../../lib/people';
import { KeyAvatar } from '../key-avatar/key-avatar';
import { PersonName } from '../person/person';
import styles from './post.module.css';

type PostProps = {
  person: Person;
  /** What they did, after their name: “ran this file”, “signed a release”. */
  action: ReactNode;
  /** Seconds since 1970, or a day such as 2026-12-21. */
  date?: number | string;
  children: ReactNode;
  /** Replies, votes and links under the content. */
  actions?: ReactNode;
};

function Posted({ date }: { date: number | string }) {
  const posted = new Date(typeof date === 'number' ? date * 1000 : date + 'T00:00:00');
  if (!Number.isFinite(posted.getTime())) return null;
  return (
    <>
      {' · '}
      <time dateTime={typeof date === 'number' ? posted.toISOString() : date} title={typeof date === 'number' ? posted.toLocaleString() : undefined}>
        {posted.toLocaleDateString(undefined, { dateStyle: 'medium' })}
      </time>
    </>
  );
}

// The one layout for everything a person did: who, what and when on a line, then the content.
export function Post({ person, action, date, children, actions }: PostProps) {
  return (
    <article className={styles.post}>
      <KeyAvatar value={person.publicKey} size={40} />
      <div>
        <header>
          <PersonName {...person} />
          <span>
            {action}
            {date !== undefined && <Posted date={date} />}
          </span>
        </header>
        {children}
        {actions && <div className={styles.actions}>{actions}</div>}
      </div>
    </article>
  );
}

/** A list of posts, divided by rules. */
export function Posts({ label, children }: { label: string; children: ReactNode }) {
  return (
    <ul className={styles.posts} aria-label={label}>
      {children}
    </ul>
  );
}
