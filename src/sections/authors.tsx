import { doc } from '../data/content';
import { formatBytes } from '../data/catalogue';
import { demoModel } from '../data/demo-model';
import release from '../data/demo-release.json';
import { KeyAvatar } from '../components/key-avatar/key-avatar';
import { ArrowRightIcon, CheckIcon } from '../components/icons/icons';
import styles from './authors.module.css';

type Point = { title: string; body: string; today: boolean };

// Why an author would make ModelSwarm their official release channel. "today" separates what works
// now from what the roadmap still has to build, so the pitch never runs ahead of the software.
const POINTS: Point[] = [
  {
    title: 'Keep your release portable',
    body: 'Share a small .modelswarm file next to the weights you already host. Anyone with a copy can verify it offline.',
    today: true,
  },
  {
    title: 'Proof it’s yours',
    body: 'Sign the file hashes with your own key. Share your publisher ID on a page you control so readers can check who signed the release.',
    today: true,
  },
  {
    title: 'Collect feedback on a file',
    body: 'Link a community’s discussion to a signed release. Readers can compare results for the exact GGUF and report slow runs or failures. Try the public Qwen thread.',
    today: true,
  },
  {
    title: 'Publish from your machine',
    body: 'Signing needs no running node. Use a compatible provider to post to a community or host a Bitsocial profile.',
    today: true,
  },
];

const PLANNED = ['Sponsor links'];

const shortKey = (key: string) => `${key.slice(0, 12)}…${key.slice(-4)}`;

export function Authors() {
  return (
    <section className={styles.authors} aria-labelledby='authors-title'>
      <div className={`wrap ${styles.grid}`}>
        <div className={styles.copy}>
          <h2 id='authors-title'>Get feedback on the files you publish</h2>
          <p className={styles.lede}>Add a hardware results badge to your model card so readers can compare runs and share their settings.</p>
          <ul className={styles.points}>
            {POINTS.map((point) => (
              <li key={point.title}>
                <h3>{point.title}</h3>
                <p>{point.body}</p>
                <span className={styles.status} data-today={point.today}>
                  {point.today ? 'Works today' : 'Planned'}
                </span>
              </li>
            ))}
          </ul>
          <div className={styles.actions}>
            <a className='button button-primary' href='#/hub#publish'>
              Sign a release
            </a>
            <a className='link-arrow' href={doc('roadmap.md')}>
              Roadmap
              <ArrowRightIcon size={14} />
            </a>
          </div>
        </div>

        <figure className={styles.preview}>
          <div className={styles.profile}>
            <KeyAvatar value={release.publisher} size={44} />
            <div>
              <a href='./profile.html'>{demoModel.publisher}</a>
              <code>{shortKey(release.publisher)}</code>
            </div>
          </div>
          <div className={styles.release}>
            <div className={styles.releaseHead}>
              <a href={demoModel.page}>{demoModel.title}</a>
              <span className='chip chip-verified'>
                <CheckIcon size={12} />
                Signed
              </span>
            </div>
            <ul className={styles.files} aria-label='Files in this release'>
              {release.files.map((file) => (
                <li key={file.path}>
                  <span>{file.path}</span>
                  <span>{formatBytes(file.size)}</span>
                </li>
              ))}
            </ul>
          </div>
          <ul className={styles.planned} aria-label='Planned on every release'>
            {PLANNED.map((item) => (
              <li key={item}>
                {item}
                <span>Planned</span>
              </li>
            ))}
          </ul>
          <figcaption>
            The signed demo release, as its publisher’s profile holds it. <a href={demoModel.page}>Open the release</a>
          </figcaption>
        </figure>
      </div>
    </section>
  );
}
