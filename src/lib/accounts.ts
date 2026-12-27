import { useSyncExternalStore, type ComponentType } from 'react';
import { accountStart, mayPostAs } from './account-state';
import { accountState } from './account-store';
import type { SharedPost } from './profile-feed';
import { savedAddress } from './identity';

export type AccountDialogProps = {
  start: 'signup' | 'login' | 'key';
  /** What waits for an account. It happens as soon as there is one. */
  waiting?: 'post' | 'vote';
  /** The reader can post now. The dialog can stay open, to offer a copy of the key. */
  onReady: () => void;
  onClose: () => void;
};
type Request = AccountDialogProps & { Dialog: ComponentType<AccountDialogProps> };

let request: Request | undefined;
const listeners = new Set<() => void>();
function show(next: Request | undefined) {
  request = next;
  for (const listener of listeners) listener();
}
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
export const useAccountRequest = () => useSyncExternalStore(subscribe, () => request);

/** Opens sign-up, log-in or the reader's own key, and reports whether they can post afterwards. */
export async function openAccount(start: AccountDialogProps['start'], waiting?: AccountDialogProps['waiting']): Promise<boolean> {
  if (!import.meta.env.VITE_ACCOUNT_SERVICE) return true;
  const { AccountDialog } = await import('../components/account/account-dialog');
  return new Promise((resolve) => {
    request?.onClose();
    const opened: Request = {
      Dialog: AccountDialog,
      start,
      waiting,
      onReady: () => resolve(true),
      onClose: () => {
        resolve(false);
        if (request === opened) show(undefined);
      },
    };
    show(opened);
  });
}

/** Asks for an account before a first post or vote. Someone who signed up, or brought their own key, is not asked. */
export async function requireAccount(waiting: 'post' | 'vote'): Promise<boolean> {
  if (!import.meta.env.VITE_ACCOUNT_SERVICE) return true;
  const address = await savedAddress();
  return mayPostAs(accountState(), address) || openAccount(accountStart(accountState(), address), waiting);
}

/** Lets a key post without an account, because its owner put it here themself. */
export async function trustOwnKey(address: string) {
  if (!import.meta.env.VITE_ACCOUNT_SERVICE) return;
  const { markOwnKey } = await import('./account-session');
  markOwnKey(address);
}

/** Copies a new post to its author's profile, with any others that are not there yet. */
export async function shareToProfile(post: SharedPost) {
  if (!import.meta.env.VITE_ACCOUNT_SERVICE || !accountState().session) return;
  const { copyOwnPosts } = await import('./profile-sync');
  await copyOwnPosts([post]);
}
