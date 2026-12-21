import type { ReleaseDiscussionSnapshot } from '../../data/catalogue';
import measured from '../../data/qwen-llama-run.json';
import smol from '../../data/smollm2-runs.json';
import { demoModel } from '../../data/demo-model';
import type { DiscussionReply, DiscussionSnapshot } from '../../lib/discussion-client';
import { readLocalRun, readRunReport, type RunReportFile } from '../../lib/run-report';
import { measuredRuns } from '../../lib/measured-runs';
import type { ReportRow } from './run-report-table';
import styles from './discussion.module.css';

// Identify the two published project measurements by immutable CID, never by text in an author's note.
const projectReports = new Set(['QmPviQ82Sh58cw1gn3b5Szy3UzhZ3amFc2ukNALBi9jFLx', 'QmTZiaraqtMd8BRPdVTPw62A4dFnmKYE6RBWcVz6Yk8g9x']);

function timestamp(value: number) {
  const date = new Date(value * 1000);
  return Number.isFinite(date.getTime()) ? date.toLocaleString() : 'Time unavailable';
}

// Replies that parse as run reports for this exact file become table rows; everything else is conversation.
// Match project trials and signed replies to the same file before comparing them.
export function splitThread(live: DiscussionSnapshot | null, snapshot: ReleaseDiscussionSnapshot | undefined, releaseCid: string | undefined, reportFile: RunReportFile) {
  const replies = live?.replies ?? snapshot?.replies ?? [];
  const rows: ReportRow[] = measuredRuns(reportFile);
  const comments: DiscussionReply[] = [];
  for (const reply of replies) {
    const report = readRunReport(reply.text, reportFile);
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
    else comments.push(reply);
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
  return { rows, comments };
}

export function DiscussionReplies({ comments }: { comments: DiscussionReply[] }) {
  if (!comments.length) return null;
  return (
    <ul className={styles.replies} aria-label='Discussion replies'>
      {comments.map((reply) => (
        <li key={reply.cid}>
          <article>
            <p className={styles.replyText}>{reply.text}</p>
            <details className={styles.signature}>
              <summary>
                {reply.author.slice(0, 12)}…{reply.author.slice(-6)} · {timestamp(reply.timestamp)}
              </summary>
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
    </ul>
  );
}
