import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import { Buffer } from 'buffer';
import { of as ipfsHash } from 'typestub-ipfs-only-hash';
import { verifyPublisherRecord } from './discussion-client-protocol.ts';
import { commit, runnablePath, validRepo } from './hub.ts';

export const MAX_BUNDLE_BYTES = 24 * 1024 * 1024;
const digest = /^[a-f0-9]{64}$/;
const formats = new Set(['gguf', 'safetensors', 'json', 'text', 'code', 'pickle', 'unknown']);
const modelPart = /^[A-Za-z0-9](?:[A-Za-z0-9._-]{0,94}[A-Za-z0-9])?$/;
const controls = /[\p{Cc}\p{Cf}\p{Cs}]/u;
const reserved = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?$/i;
type BundleFile = {
  path: string;
  bytes: number;
  format: string;
  sha256: string;
  piecesRoot: string | null;
  revision?: string;
};
export type VerifiedBundle = {
  cid: string;
  publisher: string;
  name: string;
  version: string;
  license: string;
  manifestSha256: string;
  files: BundleFile[];
};

function invalid(): never {
  throw new Error('Invalid signed release bundle.');
}

// The CLI writes sorted, compact JSON in the envelope, release and manifest.
// Compare the exact text as well to exclude duplicate keys and ambiguous encodings.
function fields(value: unknown, names: string[]): asserts value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalid();
  const actual = Object.keys(value);
  if (actual.length !== names.length || names.some((key, index) => key !== actual[index])) invalid();
}

function parse(text: string, newline = true): unknown {
  try {
    const value: unknown = JSON.parse(text);
    if (JSON.stringify(value) + (newline ? '\n' : '') !== text) invalid();
    return value;
  } catch {
    return invalid();
  }
}

// Syntax only. No request, redirect or DNS lookup is performed by the importer.
function httpsReference(value: unknown, limit: number): asserts value is string {
  if (typeof value !== 'string' || value.length > limit || !value.startsWith('https://') || controls.test(value) || /[\\?#]/.test(value)) invalid();
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return invalid();
  }
  if (url.username || url.password || url.hostname === 'localhost' || /^(127\.|\[::1\]$)/.test(url.hostname)) invalid();
}

function fileInfo(value: unknown, repo: string): BundleFile {
  fields(value, ['format', 'path', 'pieces_root', 'sha256', 'size', 'sources', 'torrent']);
  const { path, format, size, pieces_root: piecesRoot, sha256: hash, sources } = value;
  if (typeof path !== 'string' || Buffer.byteLength(path) > 1024 || controls.test(path) || /[\\<>:"|?*]/.test(path)) invalid();
  const parts = path.split('/');
  if (
    parts.length > 32 ||
    parts.some((part) => !part || Buffer.byteLength(part) > 255 || /[. ]$/.test(part) || reserved.test(part) || /^\.(?:git|hg|svn|modelswarm|pad)$/i.test(part))
  )
    invalid();
  if (typeof format !== 'string' || !formats.has(format) || typeof hash !== 'string' || !digest.test(hash)) invalid();
  if (typeof size !== 'number' || !Number.isSafeInteger(size) || size < 0 || size > 2 ** 40 || !Array.isArray(sources) || sources.length > 16) invalid();
  if (piecesRoot !== null && (typeof piecesRoot !== 'string' || !digest.test(piecesRoot))) invalid();
  if (size === 0) {
    if (piecesRoot !== null || value.torrent !== null || sources.length || hash !== bytesToHex(sha256(new Uint8Array()))) invalid();
  } else {
    if (piecesRoot === null) invalid();
    fields(value.torrent, ['infohash_v2', 'metadata']);
    const { infohash_v2: infohash, metadata } = value.torrent;
    if (typeof infohash !== 'string' || !digest.test(infohash) || typeof metadata !== 'string' || !metadata) invalid();
  }
  const file: BundleFile = { path, bytes: size, format, sha256: hash, piecesRoot };
  // Only expose a revision for a matching, pinned Hub file. Never pass
  // publisher-provided network URLs, commands or torrent data to the UI.
  const prefix = 'https://huggingface.co/' + repo + '/resolve/';
  const runnable = format === 'gguf' && size >= 24 && validRepo(repo) && runnablePath(path);
  for (const source of sources) {
    fields(source, ['type', 'url']);
    if (source.type !== 'http') invalid();
    httpsReference(source.url, 8192);
    if (!runnable || !source.url.startsWith(prefix)) continue;
    const revision = source.url.slice(prefix.length, prefix.length + 40);
    if (commit.test(revision) && source.url === prefix + revision + '/' + path) {
      file.revision ??= revision;
    }
  }
  return file;
}

// Verify the local signature and the exact manifest it covers. Transfer checks,
// torrent structure and the downloaded bytes are still the client's job.
export async function verifyBundle(raw: string, expectedPublisher?: string): Promise<VerifiedBundle> {
  if (typeof raw !== 'string' || Buffer.byteLength(raw) > MAX_BUNDLE_BYTES) invalid();
  const bundle = parse(raw);
  fields(bundle, ['cid', 'manifest', 'publisher', 'record', 'schema']);
  const { cid, manifest, publisher, record, schema } = bundle;
  if (schema !== 'modelswarm/bundle/v0' || typeof cid !== 'string' || typeof publisher !== 'string' || typeof manifest !== 'string' || typeof record !== 'string')
    invalid();
  if (expectedPublisher !== undefined && publisher !== expectedPublisher) throw new Error('This release belongs to a different publisher.');
  const { content, title } = await verifyPublisherRecord(record, cid, publisher);
  const release = parse(content, false);
  fields(release, ['manifest', 'modelCard', 'name', 'schema', 'version']);
  fields(release.manifest, ['sha256', 'url']);
  if (release.schema !== 'modelswarm/release/v0' || typeof release.modelCard !== 'string' || Buffer.byteLength(release.modelCard) > 24 * 1024) invalid();
  const bytes = Buffer.from(manifest, 'base64');
  if (bytes.length > 16 * 1024 * 1024 || bytes.toString('base64') !== manifest) invalid();
  const manifestSha256 = bytesToHex(sha256(bytes));
  if (release.manifest.sha256 !== manifestSha256) throw new Error('The manifest does not match the publisher signature.');
  const location = release.manifest.url;
  if (typeof location !== 'string' || location.length > 4096) invalid();
  if (location.startsWith('https://')) {
    // The manifest is bundled and already bound to the signature by its
    // digest. Do not contact or forward the optional publication host.
    httpsReference(location, 4096);
  } else if (location !== 'ipfs://' + (await ipfsHash(bytes))) {
    invalid();
  }
  const data = parse(new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes));
  fields(data, ['files', 'license', 'name', 'schema', 'version']);
  const { name, version, license, files } = data;
  if (data.schema !== 'modelswarm/manifest/v0' || name !== release.name || version !== release.version) invalid();
  if (typeof name !== 'string' || name.split('/').length !== 2 || name.split('/').some((part) => !modelPart.test(part) || part.includes('..') || part.includes('--')))
    invalid();
  if (typeof version !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(version)) invalid();
  if (title !== name + ' ' + version) invalid();
  if (typeof license !== 'string' || !license.trim() || [...license].length > 128 || controls.test(license)) invalid();
  if (!Array.isArray(files) || files.length < 1 || files.length > 4096) invalid();
  const entries = files.map((entry) => fileInfo(entry, name));
  if (new Set(entries.map((file) => file.path.normalize('NFC').toLowerCase())).size !== entries.length || entries.reduce((n, file) => n + file.bytes, 0) > 2 ** 42)
    invalid();
  return { cid, publisher, name, version, license, manifestSha256, files: entries };
}
