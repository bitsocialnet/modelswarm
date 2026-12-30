import { demoModel } from '../data/demo-model';
import release from '../data/demo-release.json';
import { defaultHubOwner } from './social-state';

export type Person = { publicKey?: string; name?: string; href?: string };

// The project's own published measurements, by immutable CID and never by text in an author's note.
const projectReports = new Set([
  'QmPviQ82Sh58cw1gn3b5Szy3UzhZ3amFc2ukNALBi9jFLx',
  'QmTZiaraqtMd8BRPdVTPw62A4dFnmKYE6RBWcVz6Yk8g9x',
  'QmcqMe3NDjTTusJNPV4u3oYwjrVhqq75FA8b257GvPN5W2',
]);
export const isProjectReport = (cid: string) => projectReports.has(cid);

export const profilePage = (author: string) => (author === release.publisher ? '#/profile' : `#/profile?key=${author}`);

// Names this build can vouch for, matched by key or by the published project tests. A post's own text
// never sets a name, so every other author shows as a key.
export function personFor(author: string, { you, project = false }: { you?: string; project?: boolean } = {}): Person {
  if (author === you) return { publicKey: author, name: 'You', href: '#/you' };
  const name = author === release.publisher ? demoModel.publisher : project ? 'ModelSwarm test' : author === defaultHubOwner ? 'ModelSwarm' : undefined;
  return { publicKey: author, name, href: profilePage(author) };
}
