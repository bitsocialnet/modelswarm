import { importedModelPage } from '../data/catalogue-links';
import curated from '../data/openface.json';
import { COMPARE_COLUMNS, COMPARE_ROWS } from '../data/content';
import { SectionHead } from '../components/section-head/section-head';
import section from './section.module.css';
import styles from './compare.module.css';

const example = curated.entries.find((entry) => entry.name === 'unsloth/SmolLM2-360M-Instruct-GGUF');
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
          We checked <a href='https://huggingface.co/docs/hub/models-downloading'>Hugging Face</a>, <a href='https://pirateface.co/how-it-works'>Pirate Face</a>,{' '}
          <a href='https://github.com/openface-ai/openface'>OpenFace</a> and <a href='https://github.com/nostrface/nostrface'>NostrFace</a> on 14 December 2026 and{' '}
          <a href='https://bitface.co/'>Bit Face</a> on 19 December 2026.
        </p>
        <div className={styles.why}>
          <h3 className={styles.whyTitle}>Why ModelSwarm?</h3>
          <dl className={styles.whyList}>
            <div className={styles.whyItem}>
              <dt>Choose a file for your machine</dt>
              <dd>
                Compare speed, memory use and failures on similar hardware.{' '}
                {example ? (
                  <a href={`${importedModelPage(example, example.files[0].sha256)}#run-reports`}>See three SmolLM2 files tested on the same Mac.</a>
                ) : (
                  <a href='#/release#run-reports'>See the Qwen reports.</a>
                )}
              </dd>
            </div>
            <div className={styles.whyItem}>
              <dt>Recognize the publisher</dt>
              <dd>Check the publisher’s key once, then look for it on later releases. A mirror can sign a copy with its own key.</dd>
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
