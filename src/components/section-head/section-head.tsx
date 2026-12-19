import type { ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import styles from './section-head.module.css';

export function SectionLink({ target, children, page, label = false }: { target: string; children: ReactNode; page?: string; label?: boolean }) {
  const { pathname, search } = useLocation();
  return (
    <a href={`${page ?? `#${pathname}${search}`}#${target}`} className={label ? styles.label : styles.link}>
      {children}
      <span aria-hidden='true'>#</span>
    </a>
  );
}

type Props = { id: string; children: ReactNode; lede?: ReactNode; source?: string; anchor?: string; label?: string };

export function SectionHead({ id, children, lede, anchor, label }: Props) {
  return (
    <header className={styles.head}>
      {anchor && (
        <div>
          <SectionLink target={anchor} label>
            {label}
          </SectionLink>
        </div>
      )}
      <h2 id={id} className={styles.title}>
        {children}
      </h2>
      {lede && <p className={styles.lede}>{lede}</p>}
    </header>
  );
}
