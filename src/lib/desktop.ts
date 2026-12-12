import { useEffect, useSyncExternalStore } from 'react';
import type { DesktopState, ModelSwarmDesktop } from '../../desktop/api';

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

export function useDesktopState(id: string) {
  const current = useSyncExternalStore(subscribe, snapshot);
  const { id: active, phase } = current;
  useEffect(() => {
    if (active !== id && (!active || phase === 'unavailable' || phase === 'idle' || phase === 'paused' || phase === 'ready')) {
      window.modelSwarmDesktop?.send({ action: 'select', id });
    }
  }, [id, active, phase]);
  return current;
}
