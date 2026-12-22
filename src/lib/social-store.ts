import { useSyncExternalStore } from 'react';
import { isSharedGatewayPath } from './discussion-origin.ts';
import { readSocialState, type SocialState } from './social-state.ts';

const storageKey = 'modelswarm.social.v1';
let state: SocialState | undefined;
const listeners = new Set<() => void>();
// Every site on a path gateway shares one origin, so nothing is read from or written to its storage.
const persistent = () => !isSharedGatewayPath(window.location.pathname);

export function socialState(): SocialState {
  if (state) return state;
  let text: string | null = null;
  try {
    if (persistent()) text = localStorage.getItem(storageKey);
  } catch {
    // Follows last until the page closes.
  }
  return (state = readSocialState(text));
}

export function updateSocialState(change: Partial<SocialState>) {
  state = { ...socialState(), ...change };
  try {
    if (persistent()) localStorage.setItem(storageKey, JSON.stringify(state));
  } catch {
    // Follows last until the page closes.
  }
  for (const listener of listeners) listener();
}

/** Runs after a change here or in another tab. */
export function watchSocialState(listener: () => void) {
  const changed = (event: StorageEvent) => {
    if (event.key !== null && event.key !== storageKey) return;
    state = undefined;
    listener();
  };
  listeners.add(listener);
  window.addEventListener('storage', changed);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', changed);
  };
}

export const useSocialState = () => useSyncExternalStore(watchSocialState, socialState);
