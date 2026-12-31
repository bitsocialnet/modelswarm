import { useRef, useState } from 'react';
import { ReleaseDiscussion } from './components/discussion/discussion';
import { openThread } from './data/catalogue';
import { curatedThread } from './data/curated-threads';
import release from './data/demo-release.json';
import { formatBytes } from './data/catalogue';
import { bundledModels } from './lib/bundled-hub';
import { savedRuns } from './lib/private-runs';
import { parseRunReport } from './lib/run-report';
import { cliSample } from './data/content';
import { defaultHub } from './lib/social-state';
import { Footer } from './sections/footer';
import styles from './hubs.module.css';

const files = bundledModels.flatMap(({ repo, files: weights }) => weights.map((file) => ({ repo, file })));
const hubFor = (sha256: string) => (sha256 === release.weights.sha256 ? defaultHub : (curatedThread(sha256)?.community ?? openThread?.community));
// Files whose release a hub lists come first, because a run of them can be posted now.
files.sort((a, b) => Number(hubFor(b.file.sha256) !== undefined) - Number(hubFor(a.file.sha256) !== undefined));

function destination(sha256: string) {
  const hub = hubFor(sha256);
  return !hub ? 'Saves on this device until a community lists this file' : hub === defaultHub ? 'Posts to the ModelSwarm community' : 'Posts to a public community';
}

// Where “Share a run” starts. A report belongs to one exact file, so the first question is which one.
export default function Share() {
  const [query, setQuery] = useState('');
  const [saved] = useState(() => savedRuns(window.location.pathname, (key) => localStorage.getItem(key)).rows);
  const words = query
    .toLowerCase()
    .split(/[\s/]+/)
    .filter(Boolean);
  const picker = useRef<HTMLInputElement>(null);
  const [run, setRun] = useState<NonNullable<ReturnType<typeof parseRunReport>> & { opened: number }>();
  const [problem, setProblem] = useState('');
  const latest = useRef(0);
  async function open(file: File) {
    const opened = ++latest.current;
    const text = file.size <= 4096 ? await file.text().catch(() => undefined) : '';
    // A slow read must not replace a report chosen after it.
    if (opened !== latest.current) return;
    const parsed = text ? parseRunReport(text) : null;
    setRun(parsed ? { ...parsed, opened } : undefined);
    setProblem(
      parsed
        ? ''
        : text === undefined
          ? `Couldn’t read ${file.name}. Check that it is still there, then open it again.`
          : `${file.name} is not a ModelSwarm report. Choose the .json file that “modelswarm run” saved.`,
    );
  }
  // Qwen has its own release thread. Any other file finds its thread by hash.
  const thread = run?.file.sha256 === release.weights.sha256 ? { publisher: release.publisher, releaseCid: release.release_cid } : {};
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
        <section className={styles.section} aria-labelledby='open-report'>
          <h2 id='open-report'>Open a report from the terminal</h2>
          <p>
            Add <code>--sample {cliSample} --report run.json</code> to <code>modelswarm run</code>. The file holds the exact hashes and what was measured, so there is
            nothing to retype. It works for any GGUF, listed here or not. Opening it uploads nothing.
          </p>
          <button type='button' className='button button-primary' onClick={() => picker.current?.click()}>
            {run ? 'Open another report' : 'Open report file'}
          </button>
          <input
            ref={picker}
            type='file'
            accept='.json,application/json'
            aria-label='Open report file'
            hidden
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = '';
              if (file) void open(file);
            }}
          />
          {problem && <p role='alert'>{problem}</p>}
        </section>
        {run && (
          <div className={styles.opened}>
            <ReleaseDiscussion key={run.opened} {...thread} page='#/share' reportPage={null} reportFile={run.file} draft={run.report} />
          </div>
        )}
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
          <h2 id='pick-file'>Or fill it in by hand</h2>
          <label className={styles.field}>
            Which file did you run?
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
