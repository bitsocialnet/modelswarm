import { doc } from '../../data/content';
import type { ReleaseDiscussionSnapshot } from '../../data/catalogue';
import type { DiscussionSnapshot, DiscussionTarget } from '../../lib/discussion-client';
import { readRunReport } from '../../lib/run-report';
import type { RunReportFile } from '../../lib/run-report';
import { RunReportView } from './run-report-view';
import styles from './discussion.module.css';

const shortKey = (value: string) => `${value.slice(0, 12)}…${value.slice(-6)}`;

function timestamp(value: number) {
  const date = new Date(value * 1000);
  return Number.isFinite(date.getTime()) ? date.toLocaleString() : 'Time unavailable';
}

export function DiscussionThread({
  live,
  snapshot,
  target,
  snapshotUnavailable,
  reportFile,
}: {
  live: DiscussionSnapshot | null;
  snapshot?: ReleaseDiscussionSnapshot;
  target: DiscussionTarget;
  snapshotUnavailable: boolean;
  reportFile: RunReportFile;
}) {
  const replies = (live?.replies ?? snapshot?.replies ?? []).map((reply) => ({ ...reply, report: readRunReport(reply.text, reportFile) }));
  const reportCount = replies.filter((reply) => reply.report !== null).length;
  return (
    <div className={styles.thread} aria-label='Release thread'>
      <section className={styles.reportSummary} aria-labelledby='run-reports'>
        <h3 id='run-reports'>Run reports · {reportFile.quantization}</h3>
        {live || snapshot ? (
          <p>
            {reportCount
              ? `${reportCount} matching ${reportCount === 1 ? 'report' : 'reports'} in this ${live ? 'verified response' : 'exported snapshot'}.`
              : `No matching run reports in this ${live ? 'verified response' : 'exported snapshot'}.`}{' '}
            Matching reports identify this GGUF by its SHA-256 and pieces root. Measurements are the author’s observations.
          </p>
        ) : (
          <p>
            {snapshotUnavailable ? 'The bundled discussion is unavailable.' : 'No discussion snapshot for this release is bundled with this copy.'} Connect to a real hub
            crosspost to read replies and run reports. <a href={doc('catalogue/README.md#publish-and-discuss-in-a-community')}>Find or create a hub thread</a>
          </p>
        )}
      </section>
      {live || snapshot ? <h3>{live ? 'Live replies' : 'Bundled discussion'}</h3> : null}
      {live ? (
        <p>Replies checked through your RPC node. Only direct replies to this hub crosspost are shown.</p>
      ) : snapshot ? (
        <p>Exported snapshot{snapshot.observedAt ? ` · ${snapshot.observedAt}` : ' · export time not recorded'}. Connect to check the current thread.</p>
      ) : null}
      {live?.truncated ? <p>This reply list is partial. Some replies and run reports may be missing.</p> : null}
      {target.community && target.postCid ? (
        <dl className={styles.identifiers}>
          <div>
            <dt>Hub address</dt>
            <dd>
              <code>{target.community}</code>
            </dd>
          </div>
          <div>
            <dt>Crosspost CID</dt>
            <dd>
              <code>{target.postCid}</code>
            </dd>
          </div>
        </dl>
      ) : null}
      {replies.length ? (
        <ol className={styles.replies}>
          {replies.map((reply) => (
            <li key={reply.cid}>
              <article aria-label={`Reply by ${reply.author}`}>
                <header>
                  <code title={reply.author}>{shortKey(reply.author)}</code>
                  <span>{timestamp(reply.timestamp)}</span>
                </header>
                {reply.report ? <RunReportView report={reply.report} file={reportFile} live={live !== null} /> : <p className={styles.replyText}>{reply.text}</p>}
                <details>
                  <summary>Reply identifiers</summary>
                  <dl className={styles.identifiers}>
                    <div>
                      <dt>Author</dt>
                      <dd>
                        <code>{reply.author}</code>
                      </dd>
                    </div>
                    <div>
                      <dt>Reply CID</dt>
                      <dd>
                        <code>{reply.cid}</code>
                      </dd>
                    </div>
                  </dl>
                </details>
              </article>
            </li>
          ))}
        </ol>
      ) : live || snapshot ? (
        <p>No replies are included in this {live ? 'verified response' : 'snapshot'}.</p>
      ) : null}
    </div>
  );
}
