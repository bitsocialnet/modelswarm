// Who a reader follows and how their feed behaves. It stays on this device: nothing here is published.
export const machines = { apple: 'Apple silicon', nvidia: 'NVIDIA GPU', amd: 'AMD GPU', cpu: 'CPU only' } as const;
export type Machine = keyof typeof machines;
export type SocialState = {
  people: string[];
  hubs: string[];
  /** Check hubs for new posts when a page that shows them opens. */
  live: boolean;
  /** The version of the notice about live posts that the reader answered, or 0. */
  noted: number;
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
/** The key that owns the default hub. It starts the hub's threads. */
export const defaultHubOwner = '12D3KooWAnQ5KXPm4KsJznawGTHHSoB2p8rUb1wGR8N3uQa8jyHG';
export const maxHubs = 8;

/** Raise this when the notice names someone new who can see a reader's IP address, so it shows once more. 2 added Hugging Face. */
export const noticeVersion = 2;

export type Network = { routers: string[]; gateways: string[] };
// The first router covers the public IPFS network. The others are where Seedit, 5chan and other Bitsocial apps look for
// communities. All of them are asked about every hub, so a hub's host can announce it on either side. Gateways serve
// signed records on networks where browsers cannot reach peers, and each of these two finds hubs on one side only.
// A reader can replace all of them under You.
export const defaultNetwork: Network = {
  routers: [
    'https://delegated-ipfs.dev',
    'https://peers.pleb.bot',
    'https://routing.lol',
    'https://peers.forumindex.com',
    'https://peers.plebpubsub.xyz',
    'https://routerofbitsocial.xyz',
    'https://bsotracker.online',
  ],
  gateways: ['https://ipfs.filebase.io', 'https://ipfsgateway.xyz'],
};
const maxServices = 12;

/** The address of a service, or nothing when a page could not or should not call it. */
export function serviceUrl(value: string): string | undefined {
  try {
    const url = new URL(value.trim());
    if (url.protocol !== 'https:' || url.username || url.password || /[?#]/.test(url.href)) return;
    const address = url.href.replace(/\/+$/, '');
    return address.length <= 512 ? address : undefined;
  } catch {
    return;
  }
}

export function readNetwork(value: unknown): Network | undefined {
  if (!isObject(value)) return;
  const routers = serviceUrls(value.routers);
  const gateways = serviceUrls(value.gateways);
  return routers && gateways && { routers, gateways };
}

function serviceUrls(value: unknown): string[] | undefined {
  if (!Array.isArray(value) || !value.length || value.length > maxServices) return;
  const urls = value.map((item) => (typeof item === 'string' ? serviceUrl(item) : undefined));
  return urls.some((url) => !url) ? undefined : [...new Set(urls as string[])];
}

/** The services that differ from the defaults. An untouched one is not saved, so it follows the defaults of a later version. */
export function changedServices({ routers, gateways }: Network): Partial<Network> | undefined {
  const same = (list: string[], defaults: string[]) => list.length === defaults.length && defaults.every((url) => list.includes(url));
  const changed = {
    ...(same(routers, defaultNetwork.routers) ? {} : { routers }),
    ...(same(gateways, defaultNetwork.gateways) ? {} : { gateways }),
  };
  return Object.keys(changed).length ? changed : undefined;
}

function readServices(value: unknown): Partial<Network> | undefined {
  if (!isObject(value)) return;
  // The first version of this setting held one gateway.
  const network = readNetwork({ ...defaultNetwork, ...(typeof value.gateway === 'string' ? { gateways: [value.gateway] } : {}), ...value });
  return network && changedServices(network);
}
const maxPeople = 256;
const maxUpvoted = 512;
const initial: SocialState = { people: [], hubs: [defaultHub], live: true, noted: 0, introduced: false, seen: 0 };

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
    // The first version of the notice was saved as true.
    noted: noted === true ? 1 : typeof noted === 'number' && Number.isSafeInteger(noted) && noted > 0 ? noted : 0,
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
