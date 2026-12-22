import type { ReleaseDiscussionSnapshot } from '../../data/catalogue';
import measured from '../../data/qwen-llama-run.json';
import smol from '../../data/smollm2-runs.json';
import { demoModel } from '../../data/demo-model';
import type { DiscussionReply, DiscussionSnapshot } from '../../lib/discussion-client';
import type { ReportReference } from '../../lib/discussion-links';
import { personFor } from '../../lib/people';
import { readLocalRun, readRunReport, verdictLabels, type RunReportFile, type RunReportInput } from '../../lib/run-report';
import { KeyAvatar } from '../key-avatar/key-avatar';
import { PersonName } from '../person/person';
import { memory, number, passed, rate } from './report-format';
import { measuredRuns } from '../../lib/measured-runs';
import type { ReportRow } from './run-report-table';
import styles from './discussion.module.css';

// Identify the two published project measurements by immutable CID, never by text in an author's note.
const projectReports = new Set(['QmPviQ82Sh58cw1gn3b5Szy3UzhZ3amFc2ukNALBi9jFLx', 'QmTZiaraqtMd8BRPdVTPw62A4dFnmKYE6RBWcVz6Yk8g9x']);

function timestamp(value: number) {
  const date = new Date(value * 1000);
  return Number.isFinite(date.getTime()) ? date.toLocaleString() : 'Time unavailable';
}

export type ThreadPost = DiscussionReply & { report?: RunReportInput };

// Every signed reply is a post. One that parses as a run report for this exact file is a table row too.
// Match project trials and signed replies to the same file before comparing them.
export function splitThread(live: DiscussionSnapshot | null, snapshot: ReleaseDiscussionSnapshot | undefined, releaseCid: string | undefined, reportFile: RunReportFile) {
  const replies = live?.replies ?? snapshot?.replies ?? [];
  const rows: ReportRow[] = measuredRuns(reportFile);
  const posts: ThreadPost[] = [];
  for (const reply of replies) {
    const report = readRunReport(reply.text, reportFile) ?? undefined;
    posts.push({ ...reply, report });
    if (report)
      rows.push({
        key: reply.cid,
        report,
        origin: projectReports.has(reply.cid) ? 'project' : undefined,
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

// What a report says, in the order people ask: which machine, how fast, how much memory, did it work.
function RunPost({ report }: { report: RunReportInput }) {
  const numbers = [
    ['Speed', report.generation_tokens_per_second, rate],
    ['Prompt', report.prompt_tokens_per_second, rate],
    ['Memory', report.peak_memory_gib, memory],
    ['Context', report.context_tokens, (value: number) => number.format(value)],
  ] as const;
  return (
    <div className={styles.run}>
      <p className={styles.machine}>
        {report.hardware} <code>{report.runtime}</code>
      </p>
      <dl className={styles.numbers}>
        {numbers.map(
          ([label, value, format]) =>
            value !== undefined && (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{format(value)}</dd>
              </div>
            ),
        )}
      </dl>
      <p>
        <span className={passed(report) ? styles.works : styles.fault}>{report.profile?.sample_match === false ? 'Sample missed' : verdictLabels[report.verdict]}</span>
        <span className={styles.same}>✓ same file</span>
      </p>
      {report.note && <p className={styles.runNote}>{report.note}</p>}
    </div>
  );
}

type RepliesProps = {
  posts: ThreadPost[];
  /** The key that signed the release, marked when it replies. */
  publisher?: string;
  onAsk?: (report: ReportReference) => void;
};

export function DiscussionReplies({ posts, publisher, onAsk }: RepliesProps) {
  if (!posts.length) return null;
  return (
    <ul className={styles.replies} aria-label='Discussion replies'>
      {posts.map(({ cid, author, text, timestamp: posted, report }) => {
        const date = new Date(posted * 1000);
        const valid = Number.isFinite(date.getTime());
        return (
          <li key={cid}>
            <article className={styles.post}>
              <KeyAvatar value={author} size={40} />
              <div>
                <header>
                  <PersonName {...personFor(author, projectReports.has(cid))} />
                  <span>
                    {report ? 'ran this file' : 'replied'}
                    {author === publisher && ' · signed this release'}
                    {valid && (
                      <>
                        {' · '}
                        <time dateTime={date.toISOString()} title={timestamp(posted)}>
                          {date.toLocaleDateString(undefined, { dateStyle: 'medium' })}
                        </time>
                      </>
                    )}
                  </span>
                </header>
                {report ? <RunPost report={report} /> : <p className={styles.replyText}>{text}</p>}
                <div className={styles.postActions}>
                  {report && (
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
                </div>
              </div>
            </article>
          </li>
        );
      })}
    </ul>
  );
}
