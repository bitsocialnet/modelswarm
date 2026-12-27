import profiles from '../../cli/src/modelswarm/delivery.json' with { type: 'json' };
import { importedModelPage } from '../data/catalogue-links.ts';
import release from '../data/demo-release.json' with { type: 'json' };
import catalogue from '../data/openface.json' with { type: 'json' };
import { hubFile, hubPage, type HubFile, type HubSelection } from './hub.ts';
import type { HubRelease } from './discussion-client-protocol.ts';
import type { RunReportFile } from './run-report.ts';

export type BundledFile = HubFile & { page: string; piecesRoot: string; curated: boolean };

// Preserve each curated file's release or exact torrent page. Other variants
// are public Hub imports, including those in the signed demo's repository.
const demo = catalogue.demo;
const repositories = [{ name: demo.name, revision: demo.revision, files: [demo] }, ...catalogue.entries];
export const bundledModels = repositories.map((model) => {
  const { name: repo, revision } = model;
  const prefix = 'https://huggingface.co/' + repo + '/resolve/' + revision + '/';
  const rows = profiles.filter((row) => row.url.startsWith(prefix));
  const files: BundledFile[] = rows.map(({ url, bytes, sha256, piecesRoot }) => {
    const path = url.slice(prefix.length);
    const curated = model.files.some((f) => f.path === path && f.sha256 === sha256 && f.bytes === bytes && f.piecesRoot === piecesRoot);
    const page = curated ? ('infohash' in model ? importedModelPage(model, sha256) : '#/release') : hubPage({ repo, revision, path, file: sha256 });
    return { ...hubFile(repo, revision, path, sha256, bytes), piecesRoot, page, curated };
  });
  files.sort((a, b) => a.bytes - b.bytes);
  const observedAt = rows.map((row) => row.checkedAt).sort()[0];
  return { repo, revision, files, observedAt, count: files.length, bundled: true };
});

export const bundledByHash = new Map(bundledModels.flatMap(({ repo: name, files }) => files.map((file) => [file.sha256, { name, file }] as const)));

// A report names its file by three identifiers. Text can hold any of them, so only a full match names a listed file.
export function reportedFile({ sha256, pieces_root, quantization }: RunReportFile) {
  const listed = bundledByHash.get(sha256);
  return listed?.file.piecesRoot === pieces_root && listed.file.quantization === quantization ? listed : undefined;
}

// The project signs copies of models other people published, so that readers have a thread to report runs in.
// Its key and the original repository's name mark one, because nobody else can sign with that key.
export const projectCopy = ({ publisher, name }: Pick<HubRelease, 'publisher' | 'name'>) =>
  publisher === release.publisher ? bundledModels.find(({ repo }) => repo === name) : undefined;

export function bundledSnapshot({ repo, revision, path, file, release, thread }: HubSelection) {
  if (release || thread) return;
  return bundledModels.find(
    (m) => m.repo.toLowerCase() === repo.toLowerCase() && m.revision === revision && m.files.some((f) => (!path || path === f.path) && (!file || file === f.sha256)),
  );
}
