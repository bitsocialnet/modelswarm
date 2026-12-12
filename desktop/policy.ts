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
  if (value.action === 'pause') return count === 1;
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

const links = new Set(['modelswarm.org', 'github.com', 'huggingface.co', 'bitsocial.net', 'bsips.bitsocial.net', 'pirateface.co', 'openface.co', 'www.qbittorrent.org']);
export function webLink(url: string) {
  if (!URL.canParse(url)) return false;
  const link = new URL(url);
  return link.protocol === 'https:' && !link.username && !link.password && !link.port && links.has(link.hostname);
}
