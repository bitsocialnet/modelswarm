import { useLayoutEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { ArrowRightIcon, CheckIcon, ChevronDownIcon, CrossIcon } from '../components/icons/icons';
import { SectionLink } from '../components/section-head/section-head';
import { importedModelPage } from '../data/catalogue-links';
import { competitors, modelSwarm, topics, type Finding, type Project, type Topic } from '../data/comparisons';
import curated from '../data/openface.json';
import section from './section.module.css';
import styles from './compare.module.css';

const example = curated.entries.find((entry) => entry.name === 'unsloth/SmolLM2-360M-Instruct-GGUF');
const overview = ['availability', 'publishing', 'downloads', 'discussion', 'reports'] as const;
const [hub, ...indexes] = competitors;
const groups = [
  { name: hub.name, tab: hub.name, subtitle: 'Hosted model repositories', findings: hub.findings },
  {
    name: 'Torrent catalogues',
    tab: 'Torrents',
    subtitle: indexes.map((p) => p.name).join(', '),
    findings: {
      availability: { rating: 'Neutral', text: 'Saved magnets, indexes or relays' },
      publishing: { rating: 'Neutral', text: 'Index review or signed listings' },
      downloads: { rating: 'Strength', text: 'BitTorrent, some with web seeds' },
      discussion: { rating: 'Neutral', text: 'Site operators or Nostr relays' },
      reports: { rating: 'Neutral', text: 'Estimates or comments vary by site' },
    },
  },
  { name: modelSwarm.name, tab: modelSwarm.name, subtitle: 'A site anyone can mirror', findings: modelSwarm.findings },
] satisfies { name: string; tab: string; subtitle: string; findings: Record<(typeof overview)[number], Finding> }[];

function Result({ rating, text }: Finding) {
  return (
    <span className={styles.result} data-rating={rating}>
      {rating === 'Strength' ? <CheckIcon /> : rating === 'Limitation' ? <CrossIcon /> : <span aria-hidden='true'>−</span>}
      <span>
        <span className='visually-hidden'>{rating}. </span>
        {text}
      </span>
    </span>
  );
}

function Overview() {
  const strip = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState(groups.length - 1);

  useLayoutEffect(() => {
    const element = strip.current!;
    const mobile = window.matchMedia('(max-width: 50rem)');
    function start() {
      if (mobile.matches) element.scrollTo({ left: element.scrollWidth, behavior: 'instant' });
    }
    start();
    mobile.addEventListener('change', start);
    return () => mobile.removeEventListener('change', start);
  }, []);

  return (
    <>
      <div className={styles.switcher} role='group' aria-label='Show comparison'>
        {groups.map(({ name, tab }, i) => (
          <button
            type='button'
            key={name}
            aria-pressed={active === i}
            onClick={() => {
              const element = strip.current!;
              element.scrollTo({ left: (i * (element.scrollWidth - element.clientWidth)) / (groups.length - 1) });
            }}
          >
            {tab}
          </button>
        ))}
      </div>
      <div
        className={styles.cards}
        ref={strip}
        onScroll={({ currentTarget }) => {
          const range = currentTarget.scrollWidth - currentTarget.clientWidth;
          if (range) setActive(Math.round((groups.length - 1) * Math.min(1, Math.max(0, currentTarget.scrollLeft / range))));
        }}
      >
        {groups.map(({ name, subtitle, findings }) => (
          <article className={styles.card} data-ours={name === modelSwarm.name} key={name}>
            <h3>{name}</h3>
            <p>{subtitle}</p>
            <dl>
              {overview.map((topic) => (
                <div key={topic}>
                  <dt>{topics[topic]}</dt>
                  <dd>
                    <Result {...findings[topic]} />
                  </dd>
                </div>
              ))}
            </dl>
          </article>
        ))}
      </div>
      <div className={styles.dots} aria-hidden='true'>
        {groups.map(({ name }, i) => (
          <span key={name} data-current={i === active} />
        ))}
      </div>
    </>
  );
}

function ComparisonRow({ project, topic }: { project: Project; topic: Topic }) {
  const [expanded, setExpanded] = useState(false);
  const pair = [project, modelSwarm];
  return (
    <tbody>
      <tr>
        <th scope='row'>
          {topics[topic]}
          <button type='button' className={styles.more} aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
            {expanded ? 'Show less' : 'Learn more'}
            <span className='visually-hidden'> about {topics[topic]}</span>
            <ChevronDownIcon size={14} />
          </button>
        </th>
        {pair.map(({ name, findings }) => (
          <td key={name}>
            <span className={styles.mobileName} aria-hidden='true'>
              {name}
            </span>
            <Result {...findings[topic]} />
          </td>
        ))}
      </tr>
      {expanded && (
        <tr className={styles.explanation}>
          <td colSpan={3}>
            {pair.map(({ name, findings, guide }) => (
              <p key={name}>
                <strong>{name}</strong> {findings[topic].detail}{' '}
                <a href={findings[topic].source ?? guide} target='_blank' rel='noreferrer'>
                  Source
                  <span className='visually-hidden'>
                    {' '}
                    for {name} on {topics[topic]}
                  </span>
                </a>
              </p>
            ))}
          </td>
        </tr>
      )}
    </tbody>
  );
}

function ComparisonDialog({ project, onDismiss }: { project: Project; onDismiss: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal();
    // WebKit versions without closedby need a backdrop fallback. Ignore drags and dialog padding.
    let outside = false;
    function onPointer(event: PointerEvent) {
      const box = element.getBoundingClientRect();
      const backdrop = event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom;
      if (event.type === 'pointerdown') outside = backdrop;
      else if (outside && backdrop) element.close();
    }
    if (!('closedBy' in HTMLDialogElement.prototype)) {
      element.addEventListener('pointerdown', onPointer);
      element.addEventListener('pointerup', onPointer);
    }
    return () => {
      element.removeEventListener('pointerdown', onPointer);
      element.removeEventListener('pointerup', onPointer);
      element.close();
    };
  }, []);

  return (
    <dialog
      ref={dialog}
      closedby='any'
      className={styles.dialog}
      aria-labelledby='comparison-title'
      onClose={({ currentTarget }) => {
        // A route change or a Strict Mode remount can also queue a native close event.
        if (currentTarget.isConnected && !currentTarget.open) onDismiss();
      }}
    >
      <div className={styles.dialogHead}>
        <div>
          <span className={styles.eyebrow}>Full comparison</span>
          <h2 id='comparison-title'>{project.name} vs ModelSwarm</h2>
        </div>
        <form method='dialog'>
          <button type='submit' aria-label='Close comparison'>
            <CrossIcon size={22} />
          </button>
        </form>
      </div>
      <table className={styles.table} aria-labelledby='comparison-title'>
        <thead>
          <tr>
            <th scope='col'>Topic</th>
            <th scope='col'>{project.name}</th>
            <th scope='col'>ModelSwarm</th>
          </tr>
        </thead>
        {(Object.keys(topics) as Topic[]).map((topic) => (
          <ComparisonRow project={project} topic={topic} key={topic} />
        ))}
      </table>
    </dialog>
  );
}

export function Compare() {
  const { hash, state } = useLocation();
  const navigate = useNavigate();
  const project = competitors.find((item) => hash === `#${item.id}-comparison`);
  const trigger = useRef<HTMLAnchorElement>(null);

  function dismiss() {
    if (typeof state?.comparisonOrigin === 'string') {
      void navigate(-1);
    } else {
      // A shared link can open in a fresh tab with no prior page or focused invoker.
      void navigate({ hash: 'compare' }, { replace: true });
      trigger.current?.focus();
    }
  }

  return (
    <section id='compare' className={`${section.section} ${styles.compare}`} aria-labelledby='compare-title'>
      <div className='wrap'>
        <SectionLink target='compare' label>
          Comparison
        </SectionLink>
        <h2 id='compare-title'>Why ModelSwarm?</h2>
        <p className={styles.lede}>
          If modelswarm.org disappears, your copy still works. <a href='#/how#mirrors'>Host the site yourself</a>, search the catalogue and{' '}
          {example ? (
            <a href={`${importedModelPage(example, example.files[0].sha256)}#run-reports`}>compare saved runs</a>
          ) : (
            <a href='#/release#run-reports'>read saved Qwen reports</a>
          )}{' '}
          offline.
        </p>
        <Overview />
        <nav className={styles.picker} aria-label='Detailed comparisons'>
          <span>Compare ModelSwarm with</span>
          {competitors.map(({ id, name }) => (
            <Link
              key={id}
              ref={id === project?.id ? trigger : undefined}
              className='button button-small'
              to={{ hash: `${id}-comparison` }}
              state={{ comparisonOrigin: hash }}
              aria-haspopup='dialog'
            >
              {name} <ArrowRightIcon size={14} />
            </Link>
          ))}
        </nav>
        {project && <ComparisonDialog key={project.id} project={project} onDismiss={dismiss} />}
      </div>
    </section>
  );
}
