import { finishRun, isBusyPhase, startRun, type Activity, type RunOrigin } from './desktop-activity';
import { sameTarget } from '../../desktop/target.mts';
import { useEffect, useSyncExternalStore } from 'react';
import type { DesktopState, ModelSwarmDesktop, HubTarget } from '../../desktop/api';

export { isBusyPhase, type RunOrigin };

declare global {
  interface Window {
    modelSwarmDesktop?: ModelSwarmDesktop;
  }
}

export function isDesktop() {
  return typeof window !== 'undefined' && window.modelSwarmDesktop !== undefined;
}

// Only macOS shares memory with its graphics chip and makes copy-on-write clones of another app's model files.
export const isMacApp = () => isDesktop() && window.modelSwarmDesktop!.platform === 'darwin';

let state: DesktopState = { attempt: 0, id: '', phase: 'checking', completed: 0, total: 0, seed: 'off', uploaded: 0 };
const snapshot = () => state;
let activity: Activity | undefined;

// Keep one return link and receipt in this window. Never put private prompts,
// answers, Hub listings or release contents in history or browser storage.
export function followRun(origin: RunOrigin) {
  activity = startRun(origin, state);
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
