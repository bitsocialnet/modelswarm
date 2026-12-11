import { createHash, createPrivateKey, createPublicKey, randomUUID, sign } from 'node:crypto';
import { constants } from 'node:fs';
import { open, rename, unlink, writeFile } from 'node:fs/promises';
import { createAnchorIpnsRecord } from '@pkcprotocol/pkc-js';

export class ForgeError extends Error {}

const authKeyPattern = /^fk_[A-Za-z0-9_-]{43}$/;
const keyPrefix = Buffer.from('302e020100300506032b657004220420', 'hex');

async function savedCredential(path) {
  let file;
  try {
    file = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  } catch (error) {
    if (error.code === 'ENOENT') return undefined;
    throw new ForgeError('Cannot open the local Forge credential file.');
  }
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.size > 100 || stat.nlink !== 1 || (process.getuid && (stat.uid !== process.getuid() || (stat.mode & 0o077)))) {
      throw new ForgeError('The cached Forge credential must be a private regular file owned by you.');
    }
    const credential = (await file.readFile('utf8')).trim();
    if (!authKeyPattern.test(credential)) throw new ForgeError('Invalid cached Forge credential.');
    return credential;
  } finally {
    await file.close();
  }
}

async function post(origin, path, body) {
  const response = await fetch(origin + path, {
    method: 'POST', redirect: 'error',
    ...(body && { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
  });
  if (!response.ok) {
    const { code } = await response.json().catch(() => ({}));
    if (code === 'antispam_failed') throw new ForgeError('Forge requires a fresh MODELSWARM_FORGE_TURNSTILE_TOKEN.');
    throw new ForgeError(`Forge ${path} returned HTTP ${response.status}.`);
  }
  return response.json();
}

// Bind both the signature and its cached credential to this Forge service. The
// account key signs locally. Neither it nor the hub's anchor goes to Forge.
export async function connectForge(rpc, privateKey, keyFile, connect) {
  const base = new URL(rpc);
  if (base.pathname !== '/' || base.search) throw new ForgeError('Use the Forge WebSocket origin without a path or query.');
  const origin = base.origin.replace(/^ws/, 'http');
  const key = createPrivateKey({ key: Buffer.concat([keyPrefix, Buffer.from(privateKey, 'base64')]), format: 'der', type: 'pkcs8' });
  const publicKey = Buffer.from(createPublicKey(key).export({ format: 'jwk' }).x, 'base64url').toString('base64');
  const scope = createHash('sha256').update(origin + '\n' + publicKey).digest('hex');
  const cache = `${keyFile}.forge-${scope}.credential`;
  const cached = await savedCredential(cache);
  if (cached) {
    try {
      return await connect(`${base.origin}/${cached}`);
    } catch (error) {
      // Forge rejects an unknown credential with HTTP 401 on the WebSocket
      // upgrade. Origin restrictions and network failures must keep the cache.
      if (error?.message !== 'Unexpected server response: 401') throw error;
    }
  }
  const { challenge } = await post(origin, '/auth/key-challenge');
  if (typeof challenge !== 'string' || !challenge || challenge.length > 512) throw new ForgeError('Forge returned an invalid credential challenge.');
  const message = `forge-rpc-credential-v1\nservice: ${origin}\nchallenge: ${challenge}`;
  const signature = sign(null, Buffer.from(message), key).toString('base64');
  const result = await post(origin, '/auth/key-credential', {
    publicKey, challenge, signature, label: 'ModelSwarm', turnstileToken: process.env.MODELSWARM_FORGE_TURNSTILE_TOKEN,
  });
  if (typeof result.authKey !== 'string' || !authKeyPattern.test(result.authKey)) throw new ForgeError('Forge returned an invalid RPC credential.');
  const temp = `${cache}.${randomUUID()}.tmp`;
  try {
    await writeFile(temp, result.authKey + '\n', { flag: 'wx', mode: 0o600 });
    await rename(temp, cache);
  } finally {
    await unlink(temp).catch((error) => { if (error.code !== 'ENOENT') throw error; });
  }
  try {
    return await connect(`${base.origin}/${result.authKey}`);
  } catch (error) {
    if (error?.message === 'Unexpected server response: 401') throw new ForgeError('Forge rejected the newly issued credential. Check the Forge service account configuration.');
    throw error;
  }
}

export const discussionPages = () => ({ posts: [{ name: 'new', preloaded: true }], replies: [{ name: 'new', preloaded: true }] });

export async function hostOnForge(pkc, owner, anchor, title) {
  if (anchor.address === owner.address) throw new ForgeError('Choose a hub anchor key separate from the account key.');
  // An address lookup on this client returns an editable community only when
  // this Forge account owns it. This also reopens an interrupted pending claim.
  let hub = await pkc.createCommunity({ address: anchor.address });
  const existing = typeof hub.publishAnchorRecord === 'function';
  if (!existing) {
    hub = await pkc.createCommunity({
      anchor: { publicKey: anchor.address }, roles: { [owner.address]: { role: 'owner' } }, title,
      settings: { fetchThumbnailUrls: false, challenges: [], pages: discussionPages() },
    });
  }
  hub.on('error', () => {});
  const minter = hub.signer?.address;
  if (hub.address !== anchor.address || hub.anchor?.publicKey !== anchor.address || !minter || minter === anchor.address ||
      minter === owner.address || (!existing && hub.roles?.[owner.address]?.role !== 'owner')) {
    throw new ForgeError('Forge returned a different anchor, owner, or minter for this hub.');
  }
  if (hub.anchorRecordSequence === undefined) {
    const record = await createAnchorIpnsRecord({ anchorSigner: anchor, minterIpnsName: minter, sequence: 0 });
    const accepted = await hub.publishAnchorRecord(record);
    if (accepted.value !== '/ipns/' + minter || accepted.sequence !== '0' || accepted.anchorPublicKey !== anchor.address) {
      throw new ForgeError('Forge did not confirm the signed hub delegation.');
    }
  }
  if (existing) {
    const current = hub.settings?.pages ?? {};
    const pages = { ...current };
    for (const scope of ['posts', 'replies']) {
      const sorts = current[scope] ?? [];
      const chronological = sorts.find((sort) => sort.name === 'new');
      if (!chronological) pages[scope] = [...sorts, { name: 'new', preloaded: true }];
      else if (!chronological.preloaded) pages[scope] = sorts.map((sort) => sort === chronological ? { ...sort, preloaded: true } : sort);
    }
    if (pages.posts !== current.posts || pages.replies !== current.replies) await hub.edit({ settings: { ...hub.settings, pages } });
  }
  await hub.start();
  // pkc.destroy() detaches from the host's subscription without stopping the hub.
  return { community: anchor.address, minter, started: true };
}
