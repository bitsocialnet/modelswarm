import type { ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import styles from './section-head.module.css';

export function SectionLink({ target, children, page }: { target: string; children: ReactNode; page?: string }) {
  const { pathname, search } = useLocation();
  return (
    <a href={`${page ?? `#${pathname}${search}`}#${target}`} className={styles.link}>
      {children}
      <span aria-hidden='true'>#</span>
    </a>
  );
}

type Props = { id: string; children: ReactNode; lede?: ReactNode; source?: string; anchor?: string };

export function SectionHead({ id, children, lede, anchor }: Props) {
  return (
    <header className={styles.head}>
      <h2 id={id} className={styles.title}>
        {anchor ? <SectionLink target={anchor}>{children}</SectionLink> : children}
      </h2>
      {lede && <p className={styles.lede}>{lede}</p>}
    </header>
  );
}
