import type { ReactNode } from 'react';
import { demoModel } from '../../data/demo-model';
import release from '../../data/demo-release.json';
import bundledThread from '../../data/qwen-thread.json';
import { curatedThreads } from '../../data/curated-threads';
import { formatBytes, formatLicense, modelPage, type Model } from '../../data/catalogue';
import { bundledByHash, projectCopy, reportedFile } from '../../lib/bundled-hub';
import { isDesktop } from '../../lib/desktop';
import { hubPage } from '../../lib/hub';
import { seeditThread, type FeedItem, type HubSnapshot } from '../../lib/hub-feed';
import type { MeasuredGroup } from '../../lib/measured-feed';
import { isProjectReport, personFor } from '../../lib/people';
import { defaultHub } from '../../lib/social-state';
import { memory, rate } from '../discussion/report-format';
import { DownloadIcon, ReplyIcon } from '../icons/icons';
import { Post } from '../post/post';
import { Upvote } from '../post/actions';
import { RunCard } from '../post/run-card';
import styles from '../post/post.module.css';

const bundled = (item: FeedItem) => item.thread.release?.cid === release.release_cid;
const title = (item: FeedItem) => (bundled(item) ? demoModel.title : (item.thread.release?.name ?? item.thread.title ?? 'a post'));
// The pages that show the whole of a thread this copy bundles.
const pages = new Map(curatedThreads.map(({ postCid, file }) => [postCid, bundledByHash.get(file.sha256)?.file.page]));
pages.set(bundledThread.postCid, demoModel.page);
// Another hub can list the same release, with its own replies. Seedit cannot find ModelSwarm's own hub, so other
// threads there open on its page here.
function conversation({ hub, thread }: FeedItem) {
  if (hub !== defaultHub) return seeditThread(hub, thread.cid);
  const page = pages.get(thread.cid);
  return page ? page + '#discussion-title' : `#/hubs?hub=${hub}`;
}

// A copy the project signed so that readers have somewhere to report runs. The card names who published the files.
function CopyCard({ copy: { repo, files } }: { copy: NonNullable<ReturnType<typeof projectCopy>> }) {
  const [owner, name] = repo.split('/');
  const [smallest, ...others] = files.filter(({ curated }) => curated);
  return (
    <div className={styles.card}>
      <h3>
        <a href={smallest.page}>{name}</a>
      </h3>
      <p className={styles.quiet}>{owner} published these files. ModelSwarm signed a copy so you can share how they run. It did not make the model.</p>
      <ul className='meta' aria-label='Details'>
        <li>{[smallest, ...others].map(({ quantization }) => quantization).join(', ')}</li>
        <li>From {formatBytes(smallest.bytes)}</li>
      </ul>
      <div className={styles.buttons}>
        <a className='button button-small' href={smallest.page + '#run-reports'}>
          Run reports
        </a>
      </div>
    </div>
  );
}

function ReleaseCard({ item }: { item: Extract<FeedItem, { kind: 'release' }> }) {
  const copy = projectCopy(item.release);
  if (copy) return <CopyCard copy={copy} />;
  if (!bundled(item))
    return (
      <div className={styles.card}>
        <h3>{item.release.name}</h3>
        <p className={styles.quiet}>Version {item.release.version}. The signature is valid. Compare the key with the publisher’s own site before you trust the name.</p>
        <div className={styles.buttons}>
          <a className='button button-small' href={hubPage({ repo: item.release.name, revision: 'main' })}>
            Look for the files
          </a>
        </div>
      </div>
    );
  return (
    <div className={styles.card}>
      <h3>
        <a href={demoModel.page}>{demoModel.title}</a>
      </h3>
      <p className={styles.quiet}>
        Made by {demoModel.maker}. {demoModel.description}
      </p>
      <ul className='meta' aria-label='Details'>
        <li>
          {demoModel.format} · {demoModel.quantization}
        </li>
        <li>{demoModel.size}</li>
        <li>{demoModel.license}</li>
      </ul>
      <div className={styles.buttons}>
        <a className='button button-small button-primary' href={isDesktop() ? demoModel.page + '#setup' : demoModel.page + '#try'}>
          {isDesktop() ? 'Run Qwen' : 'Try in your browser'}
        </a>
        {!isDesktop() && (
          <a className='button button-small' href={demoModel.https}>
            <DownloadIcon size={14} />
            Download
          </a>
        )}
      </div>
    </div>
  );
}

/** The page of a file this copy does not list, where the reader has the model's file list open. */
export type FilePage = (sha256: string) => string | undefined;
type FeedPostProps = {
  item: FeedItem;
  /** The hub as last read, for whether it takes votes. */
  hub?: HubSnapshot;
  /** The reader's own public key. */
  you?: string;
  filePage?: FilePage;
};

export function FeedPost({ item, hub, you, filePage }: FeedPostProps) {
  const person = personFor(item.author, { you, project: isProjectReport(item.id) });
  const thread = conversation(item);
  const replies = item.thread.replies.length;
  let action: ReactNode;
  let content: ReactNode;
  if (item.kind === 'release') {
    action = projectCopy(item.release) ? 'signed a copy' : 'signed a release';
    content = <ReleaseCard item={item} />;
  } else if (item.kind === 'run') {
    // The file decides the name, not the thread: anyone can reply to a release with a report about another file.
    const listed = reportedFile(item.file);
    const page = listed ? listed.file.page + '#run-reports' : filePage?.(item.file.sha256);
    const name = listed ? (listed.file.page === demoModel.page ? demoModel.title : listed.name) : item.file.path;
    action = 'ran a model';
    content = (
      <RunCard report={item.report} sameFile={listed !== undefined}>
        <h3>
          {page ? <a href={page}>{name}</a> : name} <span className={styles.quiet}>{item.file.quantization}</span>
        </h3>
      </RunCard>
    );
  } else {
    action =
      item.id === item.thread.cid ? (
        'posted'
      ) : (
        <>
          replied to <a href={thread}>{title(item)}</a>
        </>
      );
    content = (
      <>
        {item.title && <h3>{item.title}</h3>}
        {item.text && <p className={styles.text}>{item.text}</p>}
      </>
    );
  }
  return (
    <Post
      person={person}
      action={action}
      date={item.timestamp}
      actions={
        <>
          <Upvote item={item} open={hub?.votes === true} />
          <a href={thread}>
            <ReplyIcon size={14} />
            {item.id === item.thread.cid && replies ? `${replies} ${replies === 1 ? 'reply' : 'replies'}` : 'Conversation'}
          </a>
        </>
      }
    >
      {content}
      {item.unconfirmed && <p className={styles.quiet}>From their profile. The community it was posted to has not confirmed it here.</p>}
    </Post>
  );
}

// The project's own tests. Nobody signed them, so they get the empty mark and say so.
export function MeasuredPost({ group }: { group: MeasuredGroup }) {
  const page = group.results[0].page;
  return (
    <Post person={{ name: 'ModelSwarm test' }} action='measured this · not signed' date={group.date} actions={<a href={page + '#run-reports'}>All runs of this model</a>}>
      <div className={styles.card}>
        <h3>
          <a href={page}>
            {group.name
              .split('/')
              .at(-1)!
              .replace(/-GGUF$/i, '')}
          </a>
        </h3>
        <p className={styles.machine}>
          {group.hardware} <code>{group.runtime}</code>
        </p>
        <table className={styles.files}>
          <caption className='visually-hidden'>Speed and memory by file</caption>
          <thead>
            <tr>
              <th scope='col'>File</th>
              <th scope='col'>Speed</th>
              <th scope='col'>Memory</th>
              <th scope='col'>Answer</th>
            </tr>
          </thead>
          <tbody>
            {group.results.map((result) => (
              <tr key={result.quantization}>
                <th scope='row'>
                  <a href={result.page}>{result.quantization}</a>
                </th>
                <td>{rate(result.generation_tokens_per_second)}</td>
                <td>{memory(result.peak_memory_gib)}</td>
                <td className={result.profile?.sample_match === false ? styles.fault : undefined}>{result.profile?.sample_match === false ? 'Missed' : 'Matched'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Post>
  );
}

// A model someone else indexed. The empty mark is an invitation to the people who made it.
export function ListingPost({ model }: { model: Model }) {
  const [owner, name = owner] = model.name.split('/');
  const page = modelPage(model) ?? '#/models';
  return (
    <Post
      person={{ name: owner }}
      action='has not signed this here yet'
      actions={
        <>
          <a href={page + '#run-reports'}>Run reports</a>
          <a href='#/hub#publish'>This is my model</a>
        </>
      }
    >
      <div className={styles.card}>
        <h3>
          <a href={page}>{name}</a>
        </h3>
        {model.description && <p className={styles.quiet}>{model.description}</p>}
        <ul className='meta' aria-label='Details'>
          <li>{model.format}</li>
          <li>From {formatBytes(Math.min(...[model.file, ...(model.otherFiles ?? [])].map((file) => file?.bytes ?? Infinity)))}</li>
          <li>{formatLicense(model.license)}</li>
        </ul>
        <div className={styles.buttons}>
          <a className='button button-small' href={page}>
            Choose a file
          </a>
        </div>
      </div>
    </Post>
  );
}
