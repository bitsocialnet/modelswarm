import type { HubTarget } from './api.js';

export function sameTarget(left?: HubTarget, right?: HubTarget) {
  return left?.repo === right?.repo && left?.revision === right?.revision && left?.path === right?.path && left?.bytes === right?.bytes;
}

const segment = /^[A-Za-z0-9](?:[A-Za-z0-9._-]{0,94}[A-Za-z0-9])?$/;

function validName(value: string) {
  return segment.test(value) && !value.includes('..') && !value.includes('--');
}
export function validRepo(repo: string) {
  const parts = repo.split('/');
  return parts.length <= 2 && parts.every(validName) && !['datasets', 'spaces', 'api', 'models', 'collections'].includes(parts[0].toLowerCase());
}

const lengthInBytes = (value: string) => new TextEncoder().encode(value).length;

export function portablePath(path: string) {
  if (!path || lengthInBytes(path) > 1024 || /[\\<>:"|?*\p{Cc}\p{Cf}\p{Cs}]/u.test(path)) return false;
  const parts = path.split('/');
  return (
    parts.length <= 32 &&
    parts.every(
      (part) =>
        part &&
        lengthInBytes(part) <= 255 &&
        !/[. ]$/.test(part) &&
        !/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?$/i.test(part) &&
        !/^\.(?:git|hg|svn|modelswarm|pad)$/i.test(part),
    )
  );
}

// Only put this conservative subset of filenames into copyable shell commands.
export function runnablePath(path: string) {
  return (
    path.length <= 512 &&
    portablePath(path) &&
    path.split('/').every((part) => /^[a-zA-Z0-9_][a-zA-Z0-9_.-]*$/.test(part)) &&
    /\.gguf$/i.test(path) &&
    !/(?:^|[/._-])(?:mmproj|imatrix|mtp|draft|adapter|lora)(?:[/._-]|$)|-\d{5}-of-\d{5}\.gguf$/i.test(path)
  );
}
