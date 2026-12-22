import { updateAccountState } from '../../lib/account-store';
import { addressForKey } from '../../lib/discussion-client-protocol';

/** Downloads a private key as the plain text any Bitsocial app can import, and returns the file's name. */
export function saveKeyFile(key: string): string {
  const address = addressForKey(key);
  const name = `bitsocial-key-${address.slice(-6)}.txt`;
  const url = URL.createObjectURL(new Blob([key + '\n'], { type: 'text/plain' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  URL.revokeObjectURL(url);
  updateAccountState({ backedUp: address });
  return name;
}
