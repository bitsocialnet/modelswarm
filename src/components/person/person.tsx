import type { ReactNode } from 'react';
import type { Person } from '../../lib/people';
import { KeyAvatar } from '../key-avatar/key-avatar';
import styles from './person.module.css';

// A person is a name next to the end of their key, because anyone can pick the same name.
export function PersonName({ publicKey, name, href }: Person) {
  return (
    <span className={styles.who}>
      {href ? (
        <a className={styles.name} href={href}>
          {name ?? 'Unnamed'}
        </a>
      ) : (
        <span className={styles.name}>{name ?? 'Unnamed'}</span>
      )}
      {publicKey && (
        <code className={styles.tail} title={publicKey}>
          …{publicKey.slice(-6)}
        </code>
      )}
    </span>
  );
}

type SignerProps = Person & {
  /** What they did with the file, or that nobody has signed it. */
  children: ReactNode;
  size?: number;
  className?: string;
};

// The line above a model's title: whose signature this is, or an empty mark when there is none.
export function Signer({ children, size = 48, className, ...person }: SignerProps) {
  return (
    <div className={`${styles.signer} ${className ?? ''}`} role='group' aria-label={person.publicKey ? 'Signed by' : 'Not signed'}>
      <KeyAvatar value={person.publicKey} size={size} />
      <div>
        <PersonName {...person} />
        <p className={styles.status}>{children}</p>
      </div>
    </div>
  );
}
