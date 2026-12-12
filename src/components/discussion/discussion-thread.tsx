import { useState, type ReactNode } from 'react';
import type { ReleaseDiscussionSnapshot } from '../../data/catalogue';
import measured from '../../data/qwen-llama-run.json';
import { demoModel } from '../../data/demo-model';
import type { DiscussionReply, DiscussionSnapshot } from '../../lib/discussion-client';
import { readRunReport, type RunReportFile } from '../../lib/run-report';
import { RunReportView } from './run-report-view';
import styles from './discussion.module.css';

type ThreadProps = {
  live: DiscussionSnapshot | null;
  snapshot?: ReleaseDiscussionSnapshot;
  releaseCid: string;
  reportFile: RunReportFile;
  children: ReactNode;
};

function timestamp(value: number) {
  const date = new Date(value * 1000);
  return Number.isFinite(date.getTime()) ? date.toLocaleString() : 'Time unavailable';
}

function Contribution({ reply, children }: { reply: DiscussionReply; children: ReactNode }) {
  return (
    <li>
      <article>
        {children}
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
  );
}

export function DiscussionThread({ live, snapshot, releaseCid, reportFile, children }: ThreadProps) {
  const replies = live?.replies ?? snapshot?.replies ?? [];
  const reports = [];
  const comments = [];
  for (const reply of replies) {
    const report = readRunReport(reply.text, reportFile);
    if (report) reports.push({ reply, report });
    else comments.push(reply);
  }
  const [filter, setFilter] = useState('');
  const words = filter.toLowerCase().trim().split(/\s+/);
  const matches = reports.filter(({ report }) => {
    const machine = (report.hardware + ' ' + report.runtime).toLowerCase();
    return words.every((word) => machine.includes(word));
  });
  const hasMeasurement =
    measured.releaseCid === releaseCid &&
    measured.sha256 === reportFile.sha256 &&
    reportFile.pieces_root === demoModel.piecesRoot &&
    reportFile.quantization === demoModel.quantization;
  return (
    <div className={styles.thread}>
      {reports.length > 0 ? (
        <>
          <div className={styles.reportTools}>
            <label className={styles.field}>
              <span className='visually-hidden'>Filter run reports by hardware or runtime</span>
              <input type='search' placeholder='Filter by hardware or runtime' value={filter} onChange={(e) => setFilter(e.target.value)} />
            </label>
            <span role='status'>
              {matches.length} of {reports.length}
            </span>
            <a href='#/release#discussion-title'>Join discussion</a>
          </div>
          {!matches.length && (
            <p>
              No matching reports.{' '}
              <button type='button' className='button button-small' onClick={() => setFilter('')}>
                Show all
              </button>
            </p>
          )}
          <ul className={styles.replies} aria-label='Community run reports'>
            {matches.map(({ reply, report }) => (
              <Contribution key={reply.cid} reply={reply}>
                <RunReportView report={report} file={reportFile} source={live ? 'Signed report' : 'Saved report'} />
              </Contribution>
            ))}
          </ul>
        </>
      ) : hasMeasurement ? (
        <RunReportView
          source={`ModelSwarm test · ${measured.date}`}
          file={reportFile}
          report={{
            hardware: measured.hardware,
            runtime: `llama.cpp ${measured.build} · ${measured.os}`,
            verdict: 'works',
            generation_tokens_per_second: measured.generationTokensPerSecond,
            peak_memory_gib: measured.maxResidentBytes / 1024 ** 3,
            note: `Short offline test, ${measured.generationSteps} decode steps in ${measured.generationMs} ms. Longer prompts may run at a different speed.`,
          }}
        />
      ) : (
        <p>No results yet for this file. Share how it ran on your hardware.</p>
      )}
      {children}
      {comments.length > 0 && (
        <ul className={styles.replies} aria-label='Discussion replies'>
          {comments.map((reply) => (
            <Contribution key={reply.cid} reply={reply}>
              <p className={styles.replyText}>{reply.text}</p>
            </Contribution>
          ))}
        </ul>
      )}
    </div>
  );
}
