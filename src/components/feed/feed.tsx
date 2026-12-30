import { use, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import { catalogueSnapshot } from '../../data/catalogue';
import { projectCopy } from '../../lib/bundled-hub';
import { feedItems, ranOn, type FeedItem } from '../../lib/hub-feed';
import { useHubs } from '../../lib/hub-reader';
import { measuredGroups } from '../../lib/measured-feed';
import { useSocialState } from '../../lib/social-store';
import { Posts } from '../post/post';
import { FeedPost, ListingPost, MeasuredPost, type FilePage } from './feed-post';
import styles from './feed.module.css';

export const tabs = { all: 'Everything', release: 'Releases', run: 'Runs', question: 'Discussion' } as const;
export type Tab = keyof typeof tabs;

export function Tabs<T extends string>({ options, value, label, onChange }: { options: Record<T, string>; value: T; label: string; onChange: (value: T) => void }) {
  return (
    <div className={styles.tabs} role='group' aria-label={label}>
      {(Object.keys(options) as T[]).map((key) => (
        <button key={key} type='button' aria-pressed={key === value} onClick={() => onChange(key)}>
          {options[key]}
        </button>
      ))}
    </div>
  );
}

function Section({ id, title, text, children }: { id: string; title: string; text: string; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className={styles.section}>
      <h2 id={id}>{title}</h2>
      <p>{text}</p>
      {children}
    </section>
  );
}

/** The signed posts among `items`, each with what its hub allows. A long list starts with the `first` of them. */
export function SignedPosts({ items, label, first = items.length, filePage }: { items: FeedItem[]; label: string; first?: number; filePage?: FilePage }) {
  const { read, address } = useHubs();
  const [more, setMore] = useState(0);
  const rest = items.length - first - more;
  return (
    <>
      <Posts label={label}>
        {items.slice(0, first + more).map((item) => (
          <li key={item.id}>
            <FeedPost item={item} hub={read(item.hub)} you={address} filePage={filePage} />
          </li>
        ))}
      </Posts>
      {rest > 0 && (
        <button type='button' className='button button-small' onClick={() => setMore(more + 20)}>
          Show {Math.min(rest, 20)} more of {rest}
        </button>
      )}
    </>
  );
}

// People first: signed posts from the hubs a reader follows. Below them, clearly apart, what nobody has signed.
export function Feed() {
  const [params, setParams] = useSearchParams();
  const { hubs, followed } = useHubs();
  const { people, machine } = useSocialState();
  const [more, setMore] = useState(false);
  const options = { ...tabs, ...(people.length ? { following: 'Following' } : {}) } as Record<Tab | 'following', string>;
  const requested = params.get('show') as Tab | 'following' | null;
  const tab = requested && Object.hasOwn(options, requested) ? requested : 'all';
  const items = feedItems(hubs);
  // The project signs copies of other people's models so that runs have a thread. They are listings, not news, and
  // would bury what people posted, so only Releases shows them.
  const copies = new Set(items.flatMap((item) => (item.kind === 'release' && projectCopy(item.release)?.repo) || []));
  const listing = (item: FeedItem) => item.kind === 'release' && projectCopy(item.release) !== undefined;
  const shown = items.filter((item) => (tab === 'following' ? people.includes(item.author) : tab === 'all' ? !listing(item) : item.kind === tab));
  // Runs on hardware like the reader's come first. The rest keep their order.
  const near = (match: boolean) => (match ? 0 : 1);
  if (machine) shown.sort((a, b) => near(a.kind === 'run' && ranOn(a.report, machine)) - near(b.kind === 'run' && ranOn(b.report, machine)));
  const matched = (group: (typeof measuredGroups)[number]) => near(group.results.some((result) => result.profile?.sample_match !== false));
  const measured = measuredGroups.toSorted((a, b) => (machine ? near(ranOn(a.results[0], machine)) - near(ranOn(b.results[0], machine)) : 0) || matched(a) - matched(b));
  const limit = more ? measured.length : 3;

  return (
    <>
      <Tabs options={options} value={tab} label='Show' onChange={(value) => setParams(value === 'all' ? {} : { show: value }, { replace: true })} />
      {shown.length > 0 ? (
        <SignedPosts items={shown} label={options[tab]} />
      ) : (
        <p className={styles.empty}>
          {tab === 'question' ? (
            <>
              No discussion yet. <a href='#/release#write-reply'>Ask the first question</a> about Qwen.
            </>
          ) : tab === 'following' ? (
            'Nothing from the people you follow in these communities yet.'
          ) : followed.length ? (
            'No posts in your communities yet.'
          ) : (
            <>
              You follow no communities. <a href='#/hubs'>Choose a community</a>
            </>
          )}
        </p>
      )}
      {(tab === 'all' || tab === 'run') && (
        <Section id='measured' title='Tested by ModelSwarm' text='Our own measurements, so you have something to compare with. They are not signed posts.'>
          <Posts label='Tested by ModelSwarm'>
            {measured.slice(0, limit).map((group) => (
              <li key={group.id}>
                <MeasuredPost group={group} />
              </li>
            ))}
          </Posts>
          {limit < measured.length && (
            <button type='button' className='button button-small' onClick={() => setMore(true)}>
              Show {measured.length - limit} more tests
            </button>
          )}
        </Section>
      )}
      {(tab === 'all' || tab === 'release') && <Listings limit={tab === 'all' ? 3 : 8} except={tab === 'all' ? undefined : copies} />}
      <p className={styles.end}>
        You’re up to date{followed.length > 0 && ` with ${followed.length} ${followed.length === 1 ? 'community' : 'communities'}`}.{' '}
        <a href='#/hubs'>{followed.length === 1 ? 'Follow another community' : 'Choose communities'}</a>
      </p>
    </>
  );
}

function Listings({ limit, except }: { limit: number; except?: Set<string> }) {
  const snapshot = use(catalogueSnapshot());
  const models = snapshot?.models.filter((model) => model.kind === 'import' && model.file && !except?.has(model.name)).slice(0, limit) ?? [];
  if (!models.length) return null;
  return (
    <Section
      id='unsigned'
      title='Waiting for a signature'
      text='Listed by OpenFace with a hash for every file. The people who made these models have not signed them here.'
    >
      <Posts label='Waiting for a signature'>
        {models.map((model) => (
          <li key={model.id}>
            <ListingPost model={model} />
          </li>
        ))}
      </Posts>
      <a className='button button-small' href='#/models'>
        Browse all models
      </a>
    </Section>
  );
}
