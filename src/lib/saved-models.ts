import { commit, hubFile, hubPage, runnablePath, validRepo, type HubFile } from './hub.ts';

// Only reconstitute fixed Hub URLs, never open a URL provided by site storage.
export type ModelPin = { repo: string; revision: string; file: HubFile; observedAt: string };
export const pinKey = 'modelswarm.hub-files.v1';
export const pinPage = (pin: ModelPin) => hubPage({ repo: pin.repo, revision: pin.revision, file: pin.file.sha256, path: pin.file.path });

export function readPins(value: string | null): ModelPin[] {
  if (!value || value.length > 262144) return [];
  try {
    const data = JSON.parse(value);
    if (!Array.isArray(data) || data.length > 64) return [];
    const pins = new Map<string, ModelPin>();
    for (const { repo, revision, file, observedAt } of data) {
      if (
        typeof repo !== 'string' ||
        !validRepo(repo) ||
        typeof revision !== 'string' ||
        !commit.test(revision) ||
        !file ||
        typeof file.path !== 'string' ||
        !runnablePath(file.path) ||
        typeof file.sha256 !== 'string' ||
        !/^[a-f0-9]{64}$/.test(file.sha256) ||
        !Number.isSafeInteger(file.bytes) ||
        file.bytes < 24 ||
        file.bytes > 2 ** 40 ||
        typeof observedAt !== 'string' ||
        !Number.isFinite(Date.parse(observedAt)) ||
        new Date(observedAt).toISOString() !== observedAt
      )
        continue;
      const item = { repo, revision, observedAt, file: hubFile(repo, revision, file.path, file.sha256, file.bytes) };
      pins.set(pinPage(item), item);
    }
    return [...pins.values()];
  } catch {
    return [];
  }
}
