import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';

const leafSize = 16 * 1024;
const readSize = 128 * leafSize;

// BEP 52 hashes 16 KiB leaves, padding the tree with zero digests. Keep just
// the last unpaired node at each level, even for a multi-gigabyte GGUF.
export async function fileIdentity(file: Blob, progress: (percent: number) => void) {
  if (file.size < 24 || file.size > 2 ** 40) throw new Error('Unsupported file size');
  const digest = sha256.create();
  const levels: (Uint8Array | undefined)[] = [];
  const pair = new Uint8Array(64);
  function append(node: Uint8Array, level = 0) {
    while (levels[level]) {
      pair.set(levels[level]!, 0);
      pair.set(node, 32);
      node = sha256(pair);
      levels[level] = undefined;
      level++;
    }
    levels[level] = node;
  }
  let previous = -1;
  for (let start = 0; start < file.size; start += readSize) {
    const part = new Uint8Array(await file.slice(start, start + readSize).arrayBuffer());
    if (part.length !== Math.min(readSize, file.size - start)) throw new Error('Incomplete file');
    digest.update(part);
    for (let offset = 0; offset < part.length; offset += leafSize) append(sha256(part.subarray(offset, offset + leafSize)));
    const percent = Math.floor((100 * (start + part.length)) / file.size);
    if (percent !== previous) progress(percent);
    previous = percent;
  }
  let padding: Uint8Array = new Uint8Array(32);
  for (let level = 0; level < levels.length - 1; level++) {
    if (levels[level]) append(padding, level);
    pair.set(padding, 0);
    pair.set(padding, 32);
    padding = sha256(pair);
  }
  return { sha256: bytesToHex(digest.digest()), piecesRoot: bytesToHex(levels.at(-1)!) };
}
