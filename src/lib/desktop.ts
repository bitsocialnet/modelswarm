import type { HubSnapshot } from './hub';
import type { VerifiedBundle } from './verify-bundle';
import { sameTarget } from '../../desktop/target.mts';
import { useEffect, useSyncExternalStore } from 'react';
import type { DesktopState, ModelSwarmDesktop, HubTarget } from '../../desktop/api';

declare global {
  interface Window {
    modelSwarmDesktop?: ModelSwarmDesktop;
  }
}

export function isDesktop() {
  return typeof window !== 'undefined' && window.modelSwarmDesktop !== undefined;
}

let state: DesktopState = { id: '', phase: 'checking', completed: 0, total: 0, seed: 'off', uploaded: 0 };
const snapshot = () => state;
export type RunOrigin = {
  id: string;
  target?: HubTarget;
  page: string;
  link: string;
  path: string;
  hub?: { snapshot: HubSnapshot; bundle?: VerifiedBundle };
};
type Activity = RunOrigin & {
  hidden?: boolean;
  previous: number;
  finished?: Pick<DesktopState, 'phase' | 'result' | 'error' | 'source' | 'piecesRoot'>;
};

let activity: Activity | undefined;

// Keep one return link and receipt in this window. Never put private prompts,
// answers, Hub listings or release contents in history or browser storage.
export function followRun(origin: RunOrigin) {
  activity = { ...origin, previous: state.result?.run ?? 0 };
}

function finishRun(current: Activity | undefined, next: DesktopState): Activity | undefined {
  if (!current || current.finished || current.id !== next.id || !sameTarget(current.target, next.target) || isBusyPhase(next.phase)) return current;
  const { phase, result, source, error, piecesRoot } = next;
  // A subscription can replay the previous answer before the worker starts.
  if (!error && phase !== 'paused' && (!result || result.run <= current.previous)) return current;
  return { ...current, finished: { phase, result: result && result.run > current.previous ? result : undefined, source, error, piecesRoot } };
}

const listeners = new Set<() => void>();
let disconnect: (() => void) | undefined;
function subscribe(update: () => void) {
  listeners.add(update);
  disconnect ??= window.modelSwarmDesktop?.subscribe((next) => {
    state = next;
    activity = finishRun(activity, next);
    for (const listener of listeners) listener();
  });
  return () => {
    listeners.delete(update);
    if (!listeners.size) {
      disconnect?.();
      disconnect = undefined;
    }
  };
}

export function hideDesktopActivity() {
  if (activity?.finished) {
    activity = { ...activity, hidden: true };
    for (const listener of listeners) listener();
  }
}

const latest = () => activity;
export function useDesktopActivity() {
  return useSyncExternalStore(subscribe, latest);
}

export function useDesktopSnapshot() {
  return useSyncExternalStore(subscribe, snapshot);
}

export function isBusyPhase(phase: DesktopState['phase']) {
  return phase === 'checking' || phase === 'downloading' || phase === 'pausing' || phase === 'running';
}

// The launcher starts in 'checking' without a selected file. Browsing
// reports before the first selection must still allow setup links.
const busySnapshot = () => isDesktop() && !!state.id && isBusyPhase(state.phase);

export function useDesktopBusy() {
  return useSyncExternalStore(subscribe, busySnapshot);
}

export function useDesktopState(id: string, target?: HubTarget) {
  const current = useDesktopSnapshot();
  const { id: active, phase } = current;
  const matches = active === id && sameTarget(current.target, target);
  useEffect(() => {
    if (!matches && (!active || !isBusyPhase(phase))) {
      window.modelSwarmDesktop?.send({ action: 'select', id, ...(target ? { target } : {}) });
    }
  }, [id, active, phase, target, matches]);
  return !matches && current.id === id ? { ...current, id: '' } : current;
}
