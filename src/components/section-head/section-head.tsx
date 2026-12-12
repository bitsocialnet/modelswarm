import type { ReactNode } from 'react';
import styles from './section-head.module.css';
export function SectionHead({ id, children, lede }: { id: string; children: ReactNode; lede?: ReactNode; source?: string }) {
  return (
    <header className={styles.head}>
      <h2 id={id} className={styles.title}>
        {children}
      </h2>
      {lede && <p className={styles.lede}>{lede}</p>}
    </header>
  );
}
