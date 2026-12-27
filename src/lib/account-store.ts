import { useSyncExternalStore } from 'react';
import { readAccountState, type AccountState } from './account-state.ts';
import { isSharedGatewayPath } from './discussion-origin.ts';

const storageKey = 'modelswarm.account.v1';
let saved: string | null = null;
let state: AccountState = { earlier: [] };
const listeners = new Set<() => void>();

// Read again every time, so a login or logout in another tab counts at once.
export function accountState(): AccountState {
  let text: string | null = null;
  try {
    // Every site on a path gateway shares one origin, so nothing is read from or written to its storage.
    if (!isSharedGatewayPath(window.location.pathname)) text = localStorage.getItem(storageKey);
  } catch {
    // Without storage nobody is signed in.
  }
  if (text !== saved) {
    saved = text;
    state = readAccountState(text);
  }
  return state;
}

/** Saves a change or throws. A token or a replaced key must never be lost without its owner knowing. */
export function updateAccountState(change: Partial<AccountState>) {
  if (isSharedGatewayPath(window.location.pathname)) throw new Error('This gateway shares storage between sites.');
  localStorage.setItem(storageKey, JSON.stringify({ ...accountState(), ...change }));
  for (const listener of listeners) listener();
}

function watchAccountState(listener: () => void) {
  const changed = ({ key }: StorageEvent) => {
    if (key === null || key === storageKey) listener();
  };
  listeners.add(listener);
  window.addEventListener('storage', changed);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', changed);
  };
}

export const useAccountState = () => useSyncExternalStore(watchAccountState, accountState);
