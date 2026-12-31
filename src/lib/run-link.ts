import { parseRunReport } from './run-report.ts';

type Page = { location: { hash: string }; history: { replaceState: (state: unknown, title: string, url: string) => void } };

const address = /^#\/share\?run=([^&#]*)$/;

// `modelswarm run --share` opens #/share?run=<report>. The report moves from the address to the history entry
// before anything else reads the address, so page statistics, bookmarks and copied addresses never hold it.
// #share-run opens the page at the filled-in form.
export function takeRunLink({ location, history }: Page) {
  const run = address.exec(location.hash)?.[1];
  if (run !== undefined) history.replaceState({ usr: { run }, key: 'run-' + Date.now() }, '', '#/share#share-run');
}

/** The report in a history entry: undefined without one, null when the link was cut or changed. */
export function readRunLink(state: unknown) {
  if (state === null || typeof state !== 'object' || !('run' in state) || typeof state.run !== 'string') return undefined;
  try {
    const bytes = Uint8Array.from(atob(state.run.replaceAll('-', '+').replaceAll('_', '/')), (char) => char.charCodeAt(0));
    return parseRunReport(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    return null;
  }
}
