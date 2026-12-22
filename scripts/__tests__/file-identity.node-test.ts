import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { fileIdentity } from '../../src/lib/file-identity.ts';

// Generated independently with libtorrent 2.1.1's create_file_torrent and
// layout().root(0) for a GGUF v3 header followed by zeros to these lengths.
const vectors = [
  [24, 'a4e5e156ddec27e286f75328784d7106b60a4eb1d246e950a001a3f944fbda99'],
  [16384, '59cdeef3868562de374bb0f0c2f3c49b95505427200eb98d9e2336de10e43e03'],
  [16385, 'f29729f971021379b6a749c6aa88b3f0feeec6da545808f01faad31910ee8a23'],
  [65561, '03a201d92e3d6c58d44cb27412231fd58529ffef6b06d25118ad9c2c8f8797e6'],
  [3145737, '2bd425e4db8350dbd32de642c2f32c478b6b4bda87b0a1faae38f2fa8f4b65f0'],
  [4194304, '639e76c51ba2d14f20e682c41b6ba00bc0d2f970f198925b9abed0ca828c0fba'],
] as const;

test('local file checks agree with the CLI at leaf, tree and read boundaries', async () => {
  for (const [size, piecesRoot] of vectors) {
    const bytes = new Uint8Array(size);
    bytes.set([71, 71, 85, 70, 3]);
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    const seen: number[] = [];
    assert.deepEqual(await fileIdentity(new Blob([bytes]), (p) => seen.push(p)), { sha256, piecesRoot });
    assert.equal(seen.at(-1), 100);
    assert.deepEqual(
      seen,
      [...new Set(seen)].sort((a, b) => a - b),
    );
  }
  await assert.rejects(
    fileIdentity(new Blob([]), () => {}),
    /size/,
  );
});
