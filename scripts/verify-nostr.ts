import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { schnorr } from '@noble/curves/secp256k1.js';

// catalogue/nostrface.py restricts candidates to the pinned indexer and our curated revisions.
// Verify the signed NIP-01 serialization before interpreting any of the torrent or file tags.
const events = JSON.parse(readFileSync(0, 'utf8'));
if (!Array.isArray(events) || !events.length) throw new Error('Expected Nostr announcements');
for (const { id, pubkey, created_at, kind, tags, content, sig } of events) {
  if (
    kind !== 2003 ||
    !Number.isSafeInteger(created_at) ||
    created_at < 0 ||
    typeof content !== 'string' ||
    typeof pubkey !== 'string' ||
    !/^[0-9a-f]{64}$/.test(pubkey) ||
    typeof sig !== 'string' ||
    !/^[0-9a-f]{128}$/.test(sig) ||
    !Array.isArray(tags) ||
    !tags.every((tag) => Array.isArray(tag) && tag.length && tag.every((part) => typeof part === 'string'))
  ) {
    throw new Error('Malformed Nostr announcement');
  }
  const hash = createHash('sha256')
    .update(JSON.stringify([0, pubkey, created_at, kind, tags, content]))
    .digest();
  if (hash.toString('hex') !== id || !schnorr.verify(Buffer.from(sig, 'hex'), hash, Buffer.from(pubkey, 'hex'))) {
    throw new Error('Invalid Nostr announcement ID or Schnorr signature');
  }
}
