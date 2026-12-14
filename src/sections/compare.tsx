import { COMPARE_COLUMNS, COMPARE_ROWS } from '../data/content';
import { SectionHead } from '../components/section-head/section-head';
import section from './section.module.css';
import styles from './compare.module.css';

const OURS = COMPARE_COLUMNS.length - 1;

export function Compare() {
  return (
    <section id='compare' className={section.section} aria-labelledby='compare-title'>
      <div className='wrap'>
        <SectionHead
          source='how-it-could-work.md#compared-with-other-projects'
          id='compare-title'
          lede='Several catalogues can point to the same torrent. What changes is who signs the listing, how you find it and what you can learn before you download.'
        >
          Compared with what exists
        </SectionHead>
        <div className={styles.scroll} tabIndex={0} role='region' aria-labelledby='compare-title'>
          <table className={styles.table} aria-labelledby='compare-title'>
            <thead>
              <tr>
                <td />
                {COMPARE_COLUMNS.map((column, i) => (
                  <th key={column} scope='col' data-ours={i === OURS}>
                    {column}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {COMPARE_ROWS.map((row) => (
                <tr key={row.label}>
                  <th scope='row'>{row.label}</th>
                  {row.cells.map((cell, i) => (
                    <td key={COMPARE_COLUMNS[i]} data-ours={i === OURS} data-column={COMPARE_COLUMNS[i]}>
                      {cell}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className={styles.source}>
          Compared on 14 December 2026 using the guides for <a href='https://huggingface.co/docs/hub/models-downloading'>Hugging Face</a>,{' '}
          <a href='https://pirateface.co/how-it-works'>Pirate Face</a>, <a href='https://github.com/openface-ai/openface'>OpenFace</a> and{' '}
          <a href='https://github.com/nostrface/nostrface'>NostrFace</a>.
        </p>
        <div className={styles.why}>
          <h3 className={styles.whyTitle}>Why ModelSwarm?</h3>
          <dl className={styles.whyList}>
            <div className={styles.whyItem}>
              <dt>Choose a file for your machine</dt>
              <dd>
                Compare speed, memory use and failures on similar hardware. Each <a href='#/release#run-reports'>Qwen report</a> identifies the exact file tested.
              </dd>
            </div>
            <div className={styles.whyItem}>
              <dt>Check who signed it</dt>
              <dd>Match the signing key to one the publisher shares. A mirror can sign its own copy, so check whose key you’re looking at.</dd>
            </div>
            <div className={styles.whyItem}>
              <dt>Keep the conversation</dt>
              <dd>
                Two sites can show the same thread from a <a href='https://bitsocial.net'>Bitsocial</a> community. Each community sets its own rules.
              </dd>
            </div>
          </dl>
        </div>
      </div>
    </section>
  );
}
