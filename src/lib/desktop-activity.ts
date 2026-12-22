import type { HubSnapshot } from './hub.ts';
import type { VerifiedBundle } from './verify-bundle.ts';
import type { DesktopState, HubTarget } from '../../desktop/api.d.ts';
import { sameTarget } from '../../desktop/target.mts';

export type RunOrigin = {
  id: string;
  target?: HubTarget;
  page: string;
  link: string;
  path: string;
  hub?: { snapshot: HubSnapshot; bundle?: VerifiedBundle };
};
export type Activity = RunOrigin & {
  hidden?: boolean;
  attempt: number;
  previous: number;
  finished?: Pick<DesktopState, 'phase' | 'result' | 'error' | 'source' | 'piecesRoot'>;
};

export function isBusyPhase(phase: DesktopState['phase']) {
  return phase === 'checking' || phase === 'downloading' || phase === 'pausing' || phase === 'running';
}

export function startRun(origin: RunOrigin, state: DesktopState): Activity {
  return { ...origin, attempt: state.attempt + 1, previous: state.result?.run ?? 0 };
}

export function finishRun(current: Activity | undefined, next: DesktopState): Activity | undefined {
  if (!current || current.finished || current.id !== next.id || !sameTarget(current.target, next.target) || isBusyPhase(next.phase)) return current;
  // A queued cache or seed update can still carry the previous pause or error.
  if (next.attempt !== current.attempt) return current;
  const { phase, result, source, error, piecesRoot } = next;
  // A subscription can replay the previous answer before the worker starts.
  if (!error && phase !== 'paused' && (!result || result.run <= current.previous)) return current;
  return { ...current, finished: { phase, result: result && result.run > current.previous ? result : undefined, source, error, piecesRoot } };
}
