import { useState } from 'react';
import { curatedThread } from './data/curated-threads';
import release from './data/demo-release.json';
import { formatBytes } from './data/catalogue';
import { bundledModels } from './lib/bundled-hub';
import { savedRuns } from './lib/private-runs';
import { defaultHub } from './lib/social-state';
import { Footer } from './sections/footer';
import styles from './hubs.module.css';

const files = bundledModels.flatMap(({ repo, files: weights }) => weights.map((file) => ({ repo, file })));
const hubFor = (sha256: string) => (sha256 === release.weights.sha256 ? defaultHub : curatedThread(sha256)?.community);
// Files whose release a hub lists come first, because a run of them can be posted now.
files.sort((a, b) => Number(hubFor(b.file.sha256) !== undefined) - Number(hubFor(a.file.sha256) !== undefined));

function destination(sha256: string) {
  const hub = hubFor(sha256);
  return !hub ? 'Saves on this device until a hub lists this file' : hub === defaultHub ? 'Posts to the ModelSwarm hub' : 'Posts to a public hub';
}

// Where “Share a run” starts. A report belongs to one exact file, so the first question is which one.
export default function Share() {
  const [query, setQuery] = useState('');
  const [saved] = useState(() => savedRuns(window.location.pathname, (key) => localStorage.getItem(key)).rows);
  const words = query
    .toLowerCase()
    .split(/[\s/]+/)
    .filter(Boolean);
  const matches = files.filter(({ repo, file }) => words.every((word) => `${repo} ${file.path} ${file.quantization}`.toLowerCase().includes(word)));
  return (
    <>
      <main id='main' className={`wrap ${styles.main}`}>
        <header className={styles.head}>
          <h1>Share a run</h1>
          <p>
            Say how a model ran on your machine. A run that failed helps people too.{' '}
            {import.meta.env.VITE_ACCOUNT_SERVICE
              ? 'Saving a run is private and needs no account. You sign up when you first publish one.'
              : 'No account needed: your first post creates a key on this device.'}
          </p>
        </header>
        {saved.length > 0 && (
          <section className={styles.section} aria-labelledby='saved-runs'>
            <h2 id='saved-runs'>Saved on this device</h2>
            <ul className={styles.list}>
              {saved.map(({ key, name, file, report }) => (
                <li key={key}>
                  <div>
                    <h3>
                      {name.split('/').at(-1)} {file.quantization}
                    </h3>
                    <p>{report.hardware}</p>
                  </div>
                  <a className='button button-small' href={file.page + '#share-run'}>
                    Review
                  </a>
                </li>
              ))}
            </ul>
          </section>
        )}
        <section className={styles.section} aria-labelledby='pick-file'>
          <h2 id='pick-file'>Which file did you run?</h2>
          <label className={styles.field}>
            Search by model or quantization
            <input type='search' value={query} placeholder='qwen q4_k_m' autoComplete='off' spellCheck={false} onChange={(event) => setQuery(event.target.value)} />
          </label>
          <ul className={styles.list}>
            {matches.slice(0, 8).map(({ repo, file }) => (
              <li key={file.sha256}>
                <div>
                  <h3>
                    {repo.split('/').at(-1)} {file.quantization}
                  </h3>
                  <p>
                    {repo.split('/')[0]} · {formatBytes(file.bytes)} · {destination(file.sha256)}
                  </p>
                </div>
                <a className='button button-small' href={file.page + '#share-run'} aria-label={`Choose ${repo} ${file.quantization}`}>
                  Choose
                </a>
              </li>
            ))}
          </ul>
          <p role='status'>
            {matches.length ? `Showing ${Math.min(8, matches.length)} of ${matches.length} files.` : 'No listed file matches.'} <a href='#/hub'>Open another model</a>{' '}
            with its Hugging Face address.
          </p>
        </section>
      </main>
      <Footer />
    </>
  );
}
