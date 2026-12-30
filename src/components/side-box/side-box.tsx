import { SectionLink } from '../section-head/section-head';
import type { ReactNode } from 'react';
import { doc } from '../../data/content';
import styles from './side-box.module.css';

// A titled panel for a page's side column.
export function SideBox({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section className={styles.box} aria-labelledby={id}>
      <h2 id={id}>
        <SectionLink target={id}>{title}</SectionLink>
      </h2>
      {children}
    </section>
  );
}

const REPORT_FIELDS = ['Hardware', 'Runtime', 'File', 'Tokens per second', 'Peak memory', 'Verdict'];

// Run reports are roadmap milestone 4: say what they will hold, with no example values.
export function RunReportsPlanned({ id, lead }: { id: string; lead: string }) {
  return (
    <SideBox id={id} title='Run reports'>
      <p>{lead}</p>
      <ul className={styles.fields} aria-label='What a run report records'>
        {REPORT_FIELDS.map((field) => (
          <li key={field}>{field}</li>
        ))}
      </ul>
      <p className={styles.planned}>
        Planned after the mirror community. <a href={doc('roadmap.md#4-run-reports-and-discussion')}>Roadmap</a>
      </p>
    </SideBox>
  );
}

export function DiscussionPlanned({ id }: { id: string }) {
  return (
    <SideBox id={id} title='Discussion'>
      <p>
        Threads about this model will show here from the communities that list it: benchmarks, fine-tune requests, license questions and whether it runs on your machine.
      </p>
      <p className={styles.planned}>
        Browser discussion for imported models is planned. The CLI can reply to a signed release shared in a community.{' '}
        <a href={doc('catalogue/README.md#publish-and-discuss-in-a-community')}>How to reply</a>
      </p>
    </SideBox>
  );
}
