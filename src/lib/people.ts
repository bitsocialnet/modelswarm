import { demoModel } from '../data/demo-model';
import release from '../data/demo-release.json';

export type Person = { publicKey?: string; name?: string; href?: string };

// Names this build can vouch for, matched by key or by the published project tests. A post's own text
// never sets a name, so every other author shows as a key.
export function personFor(author: string, project = false): Person {
  if (author === release.publisher) return { publicKey: author, name: demoModel.publisher, href: '#/profile' };
  return { publicKey: author, name: project ? 'ModelSwarm test' : undefined };
}
