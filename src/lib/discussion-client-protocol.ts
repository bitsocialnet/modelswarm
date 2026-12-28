import { publicKeyFromRaw } from '@libp2p/crypto/keys';
import { peerIdFromPublicKey, peerIdFromString } from '@libp2p/peer-id';
import { ed25519 } from '@noble/curves/ed25519.js';
import { Buffer } from 'buffer';
import { encode } from 'cborg';
import { CID } from 'multiformats/cid';
import { of as ipfsHash } from 'typestub-ipfs-only-hash';

export type DiscussionTarget = {
  community: string;
  postCid: string;
  /** The release the thread crossposts. An open thread takes reports on any file and has neither. */
  releaseCid?: string;
  publisher?: string;
};
export type DiscussionReply = { cid: string; author: string; text: string; timestamp: number };

// The same immutable wire boundary as cli/src/modelswarm/bridge/protocol.mjs.
// The browser pins an already-known release, so it does not reimplement release discovery/schema parsing.
const publicationFields = new Set([
  'content',
  'communityPublicKey',
  'timestamp',
  'protocolVersion',
  'title',
  'author',
  'communityName',
  'flairs',
  'spoiler',
  'nsfw',
  'link',
  'linkWidth',
  'linkHeight',
  'linkHtmlTagName',
  'quotedCids',
  'gallery',
  'crosspost',
  'parentCid',
  'postCid',
]);
const communityFields = new Set(['depth', 'thumbnailUrl', 'thumbnailUrlWidth', 'thumbnailUrlHeight', 'previousCid', 'pseudonymityMode']);
const runtimeAuthorFields = new Set(['address', 'publicKey', 'shortAddress', 'community', 'nameResolved']);
const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { ignoreBOM: true });
const bytes = (value: string) => encoder.encode(value).byteLength;
const wellFormed = (value: string) => decoder.decode(encoder.encode(value)) === value;

export class DiscussionError extends Error {}
const invalid = (message: string): never => {
  throw new DiscussionError(message);
};

function object(value: unknown): asserts value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalid('Invalid signed discussion record.');
}

export function validateIdentity(value: string): string {
  try {
    const peer = peerIdFromString(value);
    if (peer.type === 'Ed25519' && peer.toString() === value && value.length <= 128) return value;
  } catch {
    /* Report only a bounded, app-owned message. */
  }
  return invalid('Enter a canonical Ed25519 public key.');
}

export function validateCid(value: string): string {
  try {
    const cid = CID.parse(value);
    if (value.length <= 128 && cid.code === 0x70 && cid.multihash.code === 0x12 && cid.multihash.digest.byteLength === 32) return value;
  } catch {
    /* Do not echo endpoint-controlled input. */
  }
  return invalid('Enter a DAG-PB SHA-256 IPFS CID.');
}

export function sameCid(left: string, right: string): boolean {
  try {
    return CID.parse(left).toV1().equals(CID.parse(right).toV1());
  } catch {
    return false;
  }
}

export function validateTarget(target: DiscussionTarget): void {
  validateIdentity(target.community);
  validateCid(target.postCid);
  if (target.publisher === undefined && target.releaseCid === undefined) return;
  validateIdentity(target.publisher ?? '');
  validateCid(target.releaseCid ?? '');
}

export function validateReply(text: string): void {
  if (typeof text !== 'string' || !wellFormed(text) || !text.trim() || bytes(text) > 4096) {
    invalid('Reply must contain between 1 and 4,096 UTF-8 bytes.');
  }
}

function base64(value: unknown, length: number): Uint8Array {
  if (typeof value !== 'string') return invalid('Invalid discussion signature.');
  const decoded = Buffer.from(value, 'base64');
  if (decoded.byteLength !== length || decoded.toString('base64').replace(/=+$/, '') !== value) {
    return invalid('Invalid discussion signature.');
  }
  return decoded;
}

function validateJson(value: unknown, depth = 0): void {
  if (depth > 32) invalid('Discussion record is nested too deeply.');
  if (typeof value === 'string' && !wellFormed(value)) invalid('Invalid discussion text.');
  if (typeof value === 'number' && !Number.isFinite(value)) invalid('Invalid discussion number.');
  if (value && typeof value === 'object') {
    for (const [key, child] of Object.entries(value)) {
      if (['__proto__', 'constructor', 'prototype'].includes(key)) invalid('Invalid discussion property.');
      validateJson(child, depth + 1);
    }
  }
}

// The public key for a saved seed. Bad input throws a message that never repeats the seed.
export function addressForKey(seed: string): string {
  return peerIdFromPublicKey(publicKeyFromRaw(ed25519.getPublicKey(base64(seed, 32)))).toString();
}

async function verifyPublication(raw: string, cid: string, community: string, depth: number, required: string[]) {
  validateCid(cid);
  if (typeof raw !== 'string' || !wellFormed(raw) || bytes(raw) > 40 * 1024) {
    return invalid('Discussion record exceeds 40 KiB or is not valid text.');
  }
  if (!sameCid(await ipfsHash(raw), cid)) invalid('Discussion record bytes do not match their CID.');
  let comment: unknown;
  try {
    comment = JSON.parse(raw);
  } catch {
    return invalid('Discussion record is not valid JSON.');
  }
  validateJson(comment);
  object(comment);
  if (Object.keys(comment).some((key) => key !== 'signature' && !publicationFields.has(key) && !communityFields.has(key))) {
    invalid('Unsupported discussion record fields.');
  }
  if (comment.depth !== depth || comment.communityPublicKey !== community) invalid('Discussion belongs to a different community or thread.');
  if (
    typeof comment.timestamp !== 'number' ||
    !Number.isSafeInteger(comment.timestamp) ||
    comment.timestamp < 0 ||
    typeof comment.protocolVersion !== 'string' ||
    !/^\d+\.\d+\.\d+$/.test(comment.protocolVersion)
  ) {
    invalid('Invalid discussion timestamp or protocol version.');
  }
  if (comment.author !== undefined) {
    object(comment.author);
    if (Object.keys(comment.author).some((key) => runtimeAuthorFields.has(key))) invalid('Unsigned author labels cannot establish identity.');
  }
  const signature = comment.signature;
  object(signature);
  const keys = ['type', 'publicKey', 'signature', 'signedPropertyNames'];
  if (signature.type !== 'ed25519' || Object.keys(signature).length !== keys.length || keys.some((key) => !Object.hasOwn(signature, key))) {
    invalid('Invalid discussion signature.');
  }
  const signed = signature.signedPropertyNames;
  if (
    !Array.isArray(signed) ||
    signed.some((key: unknown) => typeof key !== 'string') ||
    new Set(signed).size !== signed.length ||
    required.some((key) => !signed.includes(key))
  )
    invalid('Discussion signature does not cover required fields.');
  const names = signed as string[];
  if (
    names.some((key) => !publicationFields.has(key) || !Object.hasOwn(comment, key) || comment[key] === null) ||
    Object.keys(comment).some((key) => publicationFields.has(key) && !names.includes(key))
  ) {
    invalid('Discussion contains unsigned publication fields.');
  }
  const publicKey = base64(signature.publicKey, 32);
  const signedObject = Object.fromEntries(names.map((key) => [key, comment[key]]));
  // Match the CLI's strict native Ed25519 verification, rejecting noncanonical ZIP215 signatures.
  if (!ed25519.verify(base64(signature.signature, 64), encode(signedObject), publicKey, { zip215: false })) {
    invalid('Discussion signature verification failed.');
  }
  return { comment, author: peerIdFromPublicKey(publicKeyFromRaw(publicKey)).toString() };
}

// Portable releases are signed locally before publication. No hub or gateway
// supplies community metadata, parent fields or user-facing author labels.
export async function verifyPublisherRecord(raw: string, cid: string, publisher: string) {
  validateIdentity(publisher);
  const fields = ['communityPublicKey', 'timestamp', 'protocolVersion', 'content', 'title'];
  const { comment, author } = await verifyPublication(raw, cid, publisher, 0, fields);
  // PKC crossposts identify the original by its compact, key-sorted JSON.
  const keys = [...fields, 'depth', 'signature', 'publicKey', 'signedPropertyNames', 'type'].sort();
  if (
    author !== publisher ||
    Object.keys(comment).length !== fields.length + 2 ||
    JSON.stringify(comment, keys) !== raw ||
    typeof comment.content !== 'string' ||
    typeof comment.title !== 'string'
  ) {
    return invalid('Expected a signed release from this publisher.');
  }
  return { title: comment.title, content: comment.content };
}

export async function verifyDiscussionThread(raw: string, target: DiscussionTarget): Promise<void> {
  const { publisher, releaseCid } = target;
  if (publisher === undefined || releaseCid === undefined) {
    if ((await verifyHubPost(raw, target.postCid, target.community)).release) invalid('This thread belongs to one release.');
    return;
  }
  const { comment } = await verifyPublication(raw, target.postCid, target.community, 0, ['communityPublicKey', 'timestamp', 'protocolVersion', 'crosspost']);
  object(comment.crosspost);
  if (
    Object.keys(comment.crosspost).length !== 2 ||
    typeof comment.crosspost.cid !== 'string' ||
    !Object.hasOwn(comment.crosspost, 'comment') ||
    !sameCid(comment.crosspost.cid, releaseCid)
  ) {
    invalid('This discussion does not crosspost the selected release.');
  }
  const original = await verifyPublication(JSON.stringify(comment.crosspost.comment), releaseCid, publisher, 0, [
    'communityPublicKey',
    'timestamp',
    'protocolVersion',
    'content',
  ]);
  if (original.author !== publisher) invalid('Crossposted release is not signed by the selected publisher.');
}

export async function verifyDiscussionReply(raw: string, cid: string, target: DiscussionTarget): Promise<DiscussionReply> {
  const { comment, author } = await verifyPublication(raw, cid, target.community, 1, [
    'communityPublicKey',
    'timestamp',
    'protocolVersion',
    'content',
    'parentCid',
    'postCid',
  ]);
  if (
    typeof comment.parentCid !== 'string' ||
    typeof comment.postCid !== 'string' ||
    !sameCid(comment.parentCid, target.postCid) ||
    !sameCid(comment.postCid, target.postCid)
  )
    invalid('Reply belongs to a different thread.');
  const text = comment.content;
  if (typeof text !== 'string') return invalid('Reply is not plain text.');
  validateReply(text);
  return { cid, author, text, timestamp: comment.timestamp as number };
}

export type HubRelease = { cid: string; publisher: string; name: string; version: string; timestamp: number };
export type HubPost = { cid: string; hub: string; author: string; timestamp: number; title?: string; text?: string; release?: HubRelease };

const repository = /^[A-Za-z0-9][\w.-]{0,95}\/[A-Za-z0-9][\w.-]{0,95}$/;

// A top-level post in any hub: a crossposted release or plain text. A release counts only when the key that
// owns the profile it came from also signed it. Whoever listed it in the hub is a different person.
export async function verifyHubPost(raw: string, cid: string, hub: string): Promise<HubPost> {
  const required = ['communityPublicKey', 'timestamp', 'protocolVersion'];
  const { comment, author } = await verifyPublication(raw, cid, hub, 0, required);
  const post = { cid, hub, author, timestamp: comment.timestamp as number };
  if (comment.crosspost === undefined) {
    const { title, content: text } = comment;
    if ((title !== undefined && typeof title !== 'string') || (text !== undefined && typeof text !== 'string') || !(title || text))
      return invalid('Post is not plain text.');
    return { ...post, ...(title ? { title } : {}), ...(text ? { text } : {}) };
  }
  object(comment.crosspost);
  const { cid: releaseCid, comment: original } = comment.crosspost;
  object(original);
  if (typeof releaseCid !== 'string' || typeof original.communityPublicKey !== 'string') return invalid('Invalid crossposted release.');
  const publisher = validateIdentity(original.communityPublicKey);
  const signed = await verifyPublication(JSON.stringify(original), releaseCid, publisher, 0, [...required, 'content']);
  if (signed.author !== publisher || typeof signed.comment.content !== 'string') return invalid('Crossposted release is not signed by its publisher.');
  return { ...post, release: readRelease(signed.comment, releaseCid, publisher) };
}

function readRelease({ content, timestamp }: Record<string, unknown>, cid: string, publisher: string): HubRelease {
  let release: unknown;
  try {
    release = JSON.parse(content as string);
  } catch {
    return invalid('Post is not a release.');
  }
  object(release);
  const { schema, name, version } = release;
  if (schema !== 'modelswarm/release/v0' || typeof name !== 'string' || !repository.test(name) || typeof version !== 'string' || !/^[\w.-]{1,128}$/.test(version))
    return invalid('Post is not a release.');
  return { cid, publisher, name, version, timestamp: timestamp as number };
}

/** A post in a person's own profile, or the original of a copy kept there. A reply names its thread. */
export type ProfilePost = HubPost & { thread?: string };

/** A plain post or reply that `author` signed in any hub, with the exact record a crosspost embeds. */
export async function verifyOwnPost(raw: string, cid: string, author: string): Promise<{ post: ProfilePost; comment: Record<string, unknown> }> {
  if (raw.length > 40 * 1024) return invalid('Discussion record exceeds 40 KiB.');
  let record: unknown;
  try {
    record = JSON.parse(raw);
  } catch {
    return invalid('Discussion record is not valid JSON.');
  }
  object(record);
  const { communityPublicKey, depth } = record;
  if (typeof communityPublicKey !== 'string' || typeof depth !== 'number' || !Number.isSafeInteger(depth) || depth < 0) return invalid('Invalid post.');
  const hub = validateIdentity(communityPublicKey);
  const place = depth ? ['content', 'parentCid', 'postCid'] : [];
  const { comment, author: signer } = await verifyPublication(raw, cid, hub, depth, ['communityPublicKey', 'timestamp', 'protocolVersion', ...place]);
  // A hub that hides who posted signs with another key and says so. Neither may be linked to a person.
  if (signer !== author || comment.pseudonymityMode !== undefined) return invalid('This post is not signed by its author.');
  const { title, content: text, crosspost, postCid } = comment;
  if (crosspost !== undefined || (title !== undefined && typeof title !== 'string') || (text !== undefined && typeof text !== 'string') || !(title || text))
    return invalid('Post is not plain text.');
  const post = { cid, hub, author, timestamp: comment.timestamp as number, ...(title ? { title } : {}), ...(text ? { text } : {}) };
  return { post: depth ? { ...post, thread: validateCid(postCid as string) } : post, comment };
}

/** One entry of the profile at `owner`: a copy of a post they signed elsewhere, or something they posted there. */
export async function verifyProfileEntry(raw: string, cid: string, owner: string): Promise<ProfilePost> {
  const { comment, author } = await verifyPublication(raw, cid, owner, 0, ['communityPublicKey', 'timestamp', 'protocolVersion']);
  if (author !== owner) return invalid('Only its owner can post to a profile.');
  if (comment.crosspost !== undefined) {
    object(comment.crosspost);
    const { cid: original, comment: record } = comment.crosspost;
    if (typeof original !== 'string') return invalid('Invalid copy of a post.');
    return (await verifyOwnPost(JSON.stringify(record), original, owner)).post;
  }
  const { post } = await verifyOwnPost(raw, cid, owner);
  try {
    return { cid, hub: owner, author: owner, timestamp: post.timestamp, release: readRelease(comment, cid, owner) };
  } catch {
    return post;
  }
}
