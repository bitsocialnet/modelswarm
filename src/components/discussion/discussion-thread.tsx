import type { ReleaseDiscussionSnapshot } from '../../data/catalogue';
import measured from '../../data/qwen-llama-run.json';
import smol from '../../data/smollm2-runs.json';
import { demoModel } from '../../data/demo-model';
import type { DiscussionReply, DiscussionSnapshot } from '../../lib/discussion-client';
import type { ReportReference } from '../../lib/discussion-links';
import { reportedFile } from '../../lib/bundled-hub';
import { isProjectReport, personFor } from '../../lib/people';
import { parseRunReport, readLocalRun, readRunReport, type RunReportFile, type RunReportInput } from '../../lib/run-report';
import { Post, Posts } from '../post/post';
import { RunCard } from '../post/run-card';
import postStyles from '../post/post.module.css';
import { measuredRuns } from '../../lib/measured-runs';
import type { ReportRow } from './run-report-table';
import styles from './discussion.module.css';

function timestamp(value: number) {
  const date = new Date(value * 1000);
  return Number.isFinite(date.getTime()) ? date.toLocaleString() : 'Time unavailable';
}

export type ThreadPost = DiscussionReply & {
  report?: RunReportInput;
  /** The file a report names when it is another one, because a release of several files has one thread. */
  other?: RunReportFile;
};

// Every signed reply is a post. One that parses as a run report for this exact file is a table row too.
// Match project trials and signed replies to the same file before comparing them.
export function splitThread(live: DiscussionSnapshot | null, snapshot: ReleaseDiscussionSnapshot | undefined, releaseCid: string | undefined, reportFile: RunReportFile) {
  const replies = live?.replies ?? snapshot?.replies ?? [];
  const rows: ReportRow[] = measuredRuns(reportFile);
  const posts: ThreadPost[] = [];
  for (const reply of replies) {
    const report = readRunReport(reply.text, reportFile) ?? undefined;
    const elsewhere = report ? null : parseRunReport(reply.text);
    posts.push({ ...reply, report: report ?? elsewhere?.report, other: elsewhere?.file });
    if (report)
      rows.push({
        key: reply.cid,
        report,
        origin: isProjectReport(reply.cid) ? 'project' : undefined,
        source: live ? 'Signed report' : 'Saved report',
        author: reply.author,
        cid: reply.cid,
        date: timestamp(reply.timestamp),
      });
  }
  for (const test of smol.runs) {
    const report = readLocalRun(test, reportFile);
    if (report) {
      rows.push({
        key: 'smollm2-' + test.file.sha256,
        origin: 'project',
        source: `ModelSwarm test · ${smol.date}`,
        report: {
          ...report,
          note: 'One offline run per file with the same short prompt. Peak memory is the process’s resident size. Longer prompts can change both measurements.',
        },
      });
    }
  }
  const hasMeasurement =
    measured.releaseCid === releaseCid &&
    measured.sha256 === reportFile.sha256 &&
    reportFile.pieces_root === demoModel.piecesRoot &&
    reportFile.quantization === demoModel.quantization;
  if (!rows.length && hasMeasurement) {
    rows.push({
      key: 'modelswarm-test',
      origin: 'project',
      source: `ModelSwarm test · ${measured.date}`,
      report: {
        hardware: measured.hardware,
        runtime: `llama.cpp ${measured.build} · ${measured.os}`,
        verdict: 'works',
        generation_tokens_per_second: measured.generationTokensPerSecond,
        peak_memory_gib: measured.maxResidentBytes / 1024 ** 3,
        note: `Short offline test, ${measured.generationSteps} decode steps in ${measured.generationMs} ms. Longer prompts may run at a different speed.`,
      },
    });
  }
  return { rows, posts };
}

type RepliesProps = {
  posts: ThreadPost[];
  /** The key that signed the release, marked when it replies. */
  publisher?: string;
  /** The reader's own public key. */
  you?: string;
  /** Null where a question could not be shown with the report it is about. */
  onAsk?: ((report: ReportReference) => void) | null;
  /** The pages of files this copy does not list, by SHA-256. */
  pages?: ReadonlyMap<string, string>;
};

function OtherFile({ file, pages }: { file: RunReportFile; pages: RepliesProps['pages'] }) {
  const listed = reportedFile(file)?.file.page;
  const page = listed ? listed + '#run-reports' : pages?.get(file.sha256);
  return <h3>{page ? <a href={page}>{file.path}</a> : file.path}</h3>;
}

export function DiscussionReplies({ posts, publisher, you, onAsk, pages }: RepliesProps) {
  if (!posts.length) return null;
  return (
    <Posts label='Discussion replies'>
      {posts.map(({ cid, author, text, timestamp: posted, report, other }) => (
        <li key={cid}>
          <Post
            person={personFor(author, { you, project: isProjectReport(cid) })}
            action={(other ? 'ran another file' : report ? 'ran this file' : 'replied') + (author === publisher ? ' · signed this release' : '')}
            date={posted}
            actions={
              <>
                {report && !other && onAsk !== null && (
                  <button type='button' className='button button-small' disabled={!onAsk} onClick={() => onAsk?.({ author, cid })}>
                    Ask author
                  </button>
                )}
                <details className={styles.signature}>
                  <summary>Signature</summary>
                  <dl className={styles.identifiers}>
                    <div>
                      <dt>Author</dt>
                      <dd>
                        <code>{author}</code>
                      </dd>
                    </div>
                    <div>
                      <dt>Reply CID</dt>
                      <dd>
                        <code>{cid}</code>
                      </dd>
                    </div>
                  </dl>
                </details>
              </>
            }
          >
            {report ? (
              <RunCard report={report} sameFile={!other}>
                {other && <OtherFile file={other} pages={pages} />}
              </RunCard>
            ) : (
              <p className={postStyles.text}>{text}</p>
            )}
          </Post>
        </li>
      ))}
    </Posts>
  );
}
