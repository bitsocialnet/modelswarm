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
const subscribe = (update: () => void) =>
  window.modelSwarmDesktop?.subscribe((next) => {
    state = next;
    update();
  }) ?? (() => {});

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
