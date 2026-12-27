import type { HubRelease } from '../lib/discussion-client-protocol.ts';
import type { RunReportFile } from '../lib/run-report.ts';
import index from './curated-threads.json' with { type: 'json' };

export type CuratedThread = {
  publisher: string;
  releaseCid: string;
  community: string;
  postCid: string;
  author: string;
  timestamp: number;
  release: Pick<HubRelease, 'name' | 'version' | 'timestamp'>;
  replies: { author: string; cid: string; text: string; timestamp: number }[];
  observedAt: string;
  file: RunReportFile;
};

/** The public hub threads that take reports on a curated file, one entry for each file a signed release names. */
export const curatedThreads: CuratedThread[] = index.entries;

// The first entry of a file wins, because its discussion opens that one.
const byFile = new Map(curatedThreads.toReversed().map((entry) => [entry.file.sha256, entry]));
/** The thread a run of this file can be posted to, if a public hub lists it. */
export const curatedThread = (sha256: string) => byFile.get(sha256);
