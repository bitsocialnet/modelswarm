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
    title: 'Nobody can delist it',
    body: 'A release is a signed post in your own Bitsocial profile. No hub, indexer or company can remove it from there, and anyone can list it.',
    today: true,
  },
  {
    title: 'Proof it’s yours',
    body: 'Your key signs every release, so people can tell your files from a re-upload, and the CLI checks each piece against your signature as it downloads.',
    today: true,
  },
  {
    title: 'Discussion and run reports',
    body: 'Each release gets its own thread, and the people running it report how it went on their hardware, all from their own Bitsocial profiles.',
    today: false,
  },
  {
    title: 'Easy to publish',
    body: 'The CLI signs and publishes from your machine today, with a Bitsocial node. Publishing without a node, and sponsor links on every release, come next.',
    today: false,
  },
];

const PLANNED = ['Discussion', 'Run reports', 'Sponsor links'];

const shortKey = (key: string) => `${key.slice(0, 12)}…${key.slice(-4)}`;

export function Authors() {
  return (
    <section className={styles.authors} aria-labelledby='authors-title'>
      <div className={`wrap ${styles.grid}`}>
        <div className={styles.copy}>
          <h2 id='authors-title'>Release your models where nobody can delist them</h2>
          <p className={styles.lede}>
            Make ModelSwarm your official release channel. Your releases live in your own profile, signed with your key, and the people using them gather around each one.
          </p>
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
            <a className='button button-primary' href={doc('cli/RELEASES.md#create-and-publish')}>
              Publishing guide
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
