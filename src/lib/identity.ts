import { isSharedGatewayPath } from './discussion-origin.ts';

// The one signing key a reader can keep in this browser, as a base64 Ed25519 seed.
export const identityStorageKey = 'modelswarm.discussion.identity.v1';

export function savedKey(): string | null {
  if (isSharedGatewayPath(window.location.pathname)) return null;
  try {
    return localStorage.getItem(identityStorageKey);
  } catch {
    return null;
  }
}

// The public half of the saved key. The curve code loads only for someone who has one.
export async function savedAddress(): Promise<string | undefined> {
  const key = savedKey();
  if (!key) return;
  try {
    const { addressForKey } = await import('./discussion-client-protocol.ts');
    return addressForKey(key);
  } catch {
    return;
  }
}
