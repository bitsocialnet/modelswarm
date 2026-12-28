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
    // A model with an MTP head has the word inside its name. Draft files sit in an
    // MTP folder or start with mtp-. Keep in step with cli/src/modelswarm/formats.py.
    !/(?:^|[/._-])(?:mmproj|imatrix|draft|adapter|lora)(?:[/._-]|$)|(?:^|\/)(?:mtp|dflash)[/._-]|-\d{5}-of-\d{5}\.gguf$/i.test(path)
  );
}

// llama.cpp opens the first part of a split GGUF and finds the others by name.
export function splitPaths(path: string) {
  const part = /-(\d{5})-of-(\d{5})\.gguf$/i.exec(path);
  const count = Number(part?.[2]);
  if (!part || path.length > 512 || Number(part[1]) !== 1 || count < 2 || count > 64 || !runnablePath(path.slice(0, part.index) + '.gguf')) return;
  return Array.from({ length: count }, (_, i) => path.slice(0, part.index) + '-' + String(i + 1).padStart(5, '0') + '-of-' + part[2] + path.slice(-5));
}
