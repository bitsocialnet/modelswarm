// Who a reader follows and how their feed behaves. It stays on this device: nothing here is published.
export const machines = { apple: 'Apple silicon', nvidia: 'NVIDIA GPU', amd: 'AMD GPU', cpu: 'CPU only' } as const;
export type Machine = keyof typeof machines;
export type SocialState = {
  people: string[];
  hubs: string[];
  /** Check hubs for new posts when a page that shows them opens. */
  live: boolean;
  /** The reader has closed the note that says what checking reveals. */
  noted: boolean;
  /** The reader has closed the introduction on the home page. */
  introduced: boolean;
  /** Time of the newest reply shown on the reader's own page, in seconds. */
  seen: number;
  machine?: Machine;
  /** Only the services the reader changed. The defaults below stay in charge of the rest. */
  network?: Partial<Network>;
  /** The posts a key has upvoted. Hubs publish only totals, and another key has not voted. */
  upvoted?: Upvoted;
};
export type Upvoted = { address: string; posts: string[] };

export const defaultHub = '12D3KooWGWxwdnwk8vagkyqg1Kz7cC2Cddci1Gu8txDhautYaHaJ';
export const maxHubs = 8;

export type Network = { routers: string[]; gateway: string };
// ModelSwarm's own hub is listed on the public IPFS router. The others are where Seedit, 5chan and other Bitsocial
// apps look for communities, so they are asked only for a hub the reader added. The gateway serves signed records on
// networks where browsers cannot reach peers. A reader can replace all of them under You.
export const ownRouter = 'https://delegated-ipfs.dev';
export const bitsocialRouters = [
  'https://peers.pleb.bot',
  'https://routing.lol',
  'https://peers.forumindex.com',
  'https://peers.plebpubsub.xyz',
  'https://routerofbitsocial.xyz',
  'https://bsotracker.online',
];
export const defaultNetwork: Network = { routers: [ownRouter, ...bitsocialRouters], gateway: 'https://ipfs.filebase.io' };
const maxRouters = 12;

/** The address of a service, or nothing when a page could not or should not call it. */
export function serviceUrl(value: string): string | undefined {
  try {
    const url = new URL(value.trim());
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) return;
    const address = url.href.replace(/\/+$/, '');
    return address.length <= 512 ? address : undefined;
  } catch {
    return;
  }
}

export function readNetwork(value: unknown): Network | undefined {
  if (!isObject(value) || !Array.isArray(value.routers) || typeof value.gateway !== 'string') return;
  const routers = value.routers.map((router) => (typeof router === 'string' ? serviceUrl(router) : undefined));
  const gateway = serviceUrl(value.gateway);
  if (!gateway || !routers.length || routers.length > maxRouters || routers.some((router) => !router)) return;
  return { routers: [...new Set(routers as string[])], gateway };
}

/** The services that differ from the defaults. Saving a default router list would ask every router about every hub. */
export function changedServices({ routers, gateway }: Network): Partial<Network> | undefined {
  const same = routers.length === defaultNetwork.routers.length && defaultNetwork.routers.every((router) => routers.includes(router));
  if (same && gateway === defaultNetwork.gateway) return;
  return { ...(same ? {} : { routers }), ...(gateway === defaultNetwork.gateway ? {} : { gateway }) };
}

function readServices(value: unknown): Partial<Network> | undefined {
  const network = isObject(value) ? readNetwork({ ...defaultNetwork, ...value }) : undefined;
  return network && changedServices(network);
}
const maxPeople = 256;
const maxUpvoted = 512;
const initial: SocialState = { people: [], hubs: [defaultHub], live: true, noted: false, introduced: false, seen: 0 };

export const isKey = (value: unknown): value is string => typeof value === 'string' && /^12D3KooW[1-9A-HJ-NP-Za-km-z]{44}$/.test(value);
const keys = (value: unknown, limit: number) => (Array.isArray(value) ? [...new Set(value.filter(isKey))].slice(0, limit) : undefined);
const isObject = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);

function parse(text: string | null): unknown {
  if (!text || text.length > 65_536) return;
  try {
    return JSON.parse(text);
  } catch {
    return;
  }
}

function readUpvoted(value: unknown): Upvoted | undefined {
  if (!isObject(value) || !isKey(value.address) || !Array.isArray(value.posts)) return;
  const posts = value.posts.filter((cid): cid is string => typeof cid === 'string' && /^[A-Za-z0-9]{46,64}$/.test(cid));
  return { address: value.address, posts: [...new Set(posts)].slice(-maxUpvoted) };
}

export function withUpvote(saved: Upvoted | undefined, address: string, cid: string, on: boolean): Upvoted {
  const posts = (saved?.address === address ? saved.posts : []).filter((post) => post !== cid);
  return { address, posts: on ? [...posts, cid].slice(-maxUpvoted) : posts };
}

// Storage can hold anything, including another version's fields. Keep only what this one understands.
export function readSocialState(text: string | null): SocialState {
  const value = parse(text);
  if (!isObject(value)) return initial;
  const { live, noted, introduced, seen, machine } = value;
  const upvoted = readUpvoted(value.upvoted);
  const network = readServices(value.network);
  return {
    people: keys(value.people, maxPeople) ?? [],
    hubs: keys(value.hubs, maxHubs) ?? initial.hubs,
    live: live !== false,
    noted: noted === true,
    introduced: introduced === true,
    seen: typeof seen === 'number' && Number.isSafeInteger(seen) && seen > 0 ? seen : 0,
    ...(typeof machine === 'string' && Object.hasOwn(machines, machine) ? { machine: machine as Machine } : {}),
    ...(network ? { network } : {}),
    ...(upvoted ? { upvoted } : {}),
  };
}

export const toggled = (list: string[], value: string) => (list.includes(value) ? list.filter((item) => item !== value) : [...list, value]);

// One file moves a reader to another browser or mirror. It holds the private key, so it is written only when asked.
export type Backup = { privateKey?: string; people: string[]; hubs: string[] };
const backupSchema = 'modelswarm.backup.v1';

export const encodeBackup = ({ privateKey, people, hubs }: Backup) =>
  JSON.stringify({ schema: backupSchema, ...(privateKey ? { privateKey } : {}), people, hubs }, null, 2) + '\n';

export function readBackup(text: string): Backup | null {
  const value = parse(text);
  if (!isObject(value) || value.schema !== backupSchema) return null;
  const people = keys(value.people, maxPeople);
  const hubs = keys(value.hubs, maxHubs);
  const { privateKey } = value;
  if (!people || !hubs || (privateKey !== undefined && (typeof privateKey !== 'string' || !/^[A-Za-z0-9+/]{43}$/.test(privateKey)))) return null;
  return { people, hubs, ...(privateKey ? { privateKey } : {}) };
}
