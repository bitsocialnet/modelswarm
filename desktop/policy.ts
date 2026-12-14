import type { DesktopAction } from './api';

// Only this origin can use native capabilities. Resources use the same origin
// but cannot act as the top-level document or become privileged frames.
export const documentUrl = 'app://modelswarm/index.html';
export function isAppPage(url: string) {
  return url.split('#', 1)[0] === documentUrl;
}

export function assetPath(url: string) {
  if (!url.startsWith('app://modelswarm/')) return;
  const asset = new URL(url).pathname.slice(1);
  if (!asset || !asset.split('/').every((part) => /^[\w@-][\w@.-]*$/.test(part))) return;
  return asset;
}

export function validAction(value: unknown): value is DesktopAction {
  if (!value || typeof value !== 'object' || !('action' in value)) return false;
  const count = Object.keys(value).length;
  if (value.action === 'share-cache') {
    const automatic = 'auto' in value && value.auto === true;
    return (
      Object.keys(value).every((key) => ['action', 'ids', 'uploadMiB', 'storageGiB', 'auto', 'preserve'].includes(key)) &&
      (!('auto' in value) || typeof value.auto === 'boolean') &&
      (!('preserve' in value) || (typeof value.preserve === 'boolean' && (automatic || !value.preserve))) &&
      'ids' in value &&
      Array.isArray(value.ids) &&
      (automatic ? value.ids.length === 0 : value.ids.length > 0) &&
      value.ids.length <= 64 &&
      value.ids.every((id) => typeof id === 'string' && /^[a-f0-9]{64}$/.test(id)) &&
      new Set(value.ids).size === value.ids.length &&
      'uploadMiB' in value &&
      typeof value.uploadMiB === 'number' &&
      Number.isInteger(value.uploadMiB) &&
      value.uploadMiB >= 1 &&
      value.uploadMiB <= 100 &&
      'storageGiB' in value &&
      typeof value.storageGiB === 'number' &&
      Number.isInteger(value.storageGiB) &&
      value.storageGiB >= 1 &&
      value.storageGiB <= 1024
    );
  }
  if (value.action === 'pause' || value.action === 'scan-cache' || value.action === 'stop-cache') return count === 1;
  if (value.action === 'seed') return count === 2 && 'enabled' in value && typeof value.enabled === 'boolean';
  if (!('id' in value) || typeof value.id !== 'string' || (value.id !== 'demo' && !/^[a-f0-9]{64}$/.test(value.id))) return false;
  if (value.action === 'select' || value.action === 'reveal') return count === 2;
  if (value.action === 'download') return count === 2 && value.id !== 'demo';
  return (
    value.action === 'run' &&
    count === 4 &&
    'peers' in value &&
    typeof value.peers === 'boolean' &&
    (value.id === 'demo' || !value.peers) &&
    'prompt' in value &&
    typeof value.prompt === 'string' &&
    value.prompt.trim().length > 0 &&
    value.prompt.length <= 500 &&
    !value.prompt.includes('\0')
  );
}

const links = new Set([
  'modelswarm.org',
  'github.com',
  'huggingface.co',
  'bitsocial.net',
  'bsips.bitsocial.net',
  'pirateface.co',
  'openface.co',
  'nostrface.co',
  'www.qbittorrent.org',
]);
export function webLink(url: string) {
  if (!URL.canParse(url)) return false;
  const link = new URL(url);
  return link.protocol === 'https:' && !link.username && !link.password && !link.port && links.has(link.hostname);
}
