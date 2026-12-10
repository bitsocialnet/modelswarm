import { doc } from '../data/content';
import { ArrowRightIcon } from '../components/icons/icons';
import styles from './explainer.module.css';

// The short explanation after the catalogue; the detail is on the How it works page.
const POINTS = [
  {
    title: 'Why “swarm”',
    body: 'People downloading a model can share its pieces with each other, as in a BitTorrent swarm, and it stays available while someone seeds it. Popular models get faster, and no single server pays for the bandwidth.',
  },
  {
    title: 'Checked as it arrives',
    body: "A signed release lists the hash of every piece. Your client checks each one as it lands and fetches a bad piece again from another peer, so a stranger's copy is still the publisher's file.",
  },
  {
    title: 'Nobody runs the list',
    body: 'This catalogue is one of many possible. Anyone can host one from the same torrents and hubs, and the swarms are the same ones Pirate Face uses.',
    link: { label: 'Run your own catalogue', href: doc('catalogue/README.md') },
  },
  {
    title: 'Publish yours',
    body: 'Sign a release from your own profile with the CLI: no Hugging Face account, nobody to ask. Publishing without running a node comes later.',
    link: { label: 'Publishing guide', href: doc('cli/RELEASES.md#create-and-publish') },
  },
];

export function Explainer() {
  return (
    <section className={styles.explainer} aria-labelledby='explainer-title'>
      <div className='wrap'>
        <div className={styles.head}>
          <h2 id='explainer-title'>A model hub nobody owns</h2>
          <a className='link-arrow' href='./how.html'>
            How it works
            <ArrowRightIcon size={14} />
          </a>
        </div>
        <ul className={styles.points}>
          {POINTS.map((point) => (
            <li key={point.title}>
              <h3>{point.title}</h3>
              <p>{point.body}</p>
              {point.link && (
                <a className='link-arrow' href={point.link.href}>
                  {point.link.label}
                  <ArrowRightIcon size={13} />
                </a>
              )}
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
