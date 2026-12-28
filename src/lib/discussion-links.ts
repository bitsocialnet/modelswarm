import { hubPage, readHubSelection, type HubSelection, type SharedThread } from './hub.ts';

type Thread = { community: string; postCid: string };

export function initialThread(snapshots: readonly Thread[] | null, requested?: SharedThread) {
  if (!requested) return snapshots?.length === 0 ? 'custom' : '0';
  const index = snapshots?.findIndex(({ community, postCid }) => community === requested.community && postCid === requested.post) ?? -1;
  return index < 0 ? 'custom' : String(index);
}

// Call only for an exported snapshot or a crosspost whose signatures have been checked.
// Keep the original file pin and only copy the two public identifiers.
export function threadLink(selection: HubSelection, target?: Thread) {
  if (!selection.release || !target) return;
  const page = hubPage({ ...selection, thread: { community: target.community, post: target.postCid } });
  if (!readHubSelection(new URLSearchParams(page.slice(page.indexOf('?') + 1)))) return;
  const origin = hubPage(selection);
  if (page !== origin) return { origin, page };
}

export type ReportReference = { author: string; cid: string };

// Only pass rows parsed as exact-file reports from the current verified thread.
// A saved snapshot can start a draft but cannot authorize its destination.
export function prepareReply(text: string, question?: ReportReference, liveReports: readonly Partial<ReportReference>[] = []) {
  const citation = question ? `@${question.author} about your run ${question.cid}` : '';
  const confirmed = !question || liveReports.some(({ cid, author }) => cid === question.cid && author === question.author);
  const body = text.trim();
  const content = citation ? citation + '\n\n' + body : body;
  const error = !confirmed
    ? 'Verify this report in the live discussion before publishing.'
    : !body
      ? question
        ? 'Write a question before publishing.'
        : 'Write a reply before publishing.'
      : new TextEncoder().encode(content).length > 4096
        ? 'Your reply exceeds 4,096 UTF-8 bytes. Shorten it before publishing.'
        : '';
  return { citation, confirmed, error, content: error ? '' : content };
}

/** Markdown for a model card. It opens the page of one exact file at its reports. */
export const reportBadge = (page: string) => `[![ModelSwarm hardware results](https://modelswarm.org/hardware-results.svg)](https://modelswarm.org/${page}#run-reports)`;
