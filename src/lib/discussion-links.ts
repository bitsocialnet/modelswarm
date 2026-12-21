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
