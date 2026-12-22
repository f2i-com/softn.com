/**
 * The capability schema: what a bundle's `permission.json` may ask for.
 *
 * One list, one set of words, versioned. The runtime enforces these names in
 * `checkPermission`; the web launcher asks consent for them; the directory
 * inspects a published bundle for them and its pages describe them. Until now
 * each of those kept its own copy of the list, and the copies drifted: the
 * directory's PHP enumerated nine names while the runtime enforced ten, so an
 * app that asked for host acceleration was shown to visitors as asking for
 * nothing of the kind. A capability declared here and nowhere else is a
 * build error in TypeScript (the label maps are typed on {@link Capability})
 * and a test failure for the PHP and the site, which are compared against
 * this list by `apps/softn-web/test/capability-schema.test.ts`.
 *
 * A declaration is what the bundle *asks for*. Whether it is granted is the
 * host's decision, made per capability after the person running it has been
 * told; whether it is *available* depends on the device and the browser.
 * Nothing that reads this list should describe a declaration as anything
 * more than a request.
 */

/**
 * Bumped when a name is added, removed or changes meaning, or when what an
 * entry may say grows. A host can refuse a bundle whose `permission.json`
 * names a schema it does not know.
 *
 * 1: the ten names.
 * 2: `storage.collections`, a policy per collection (see STORAGE_POLICIES).
 * 3: `sync.roomCollections`, the collections a peer-to-peer room carries.
 * 4: mobile & device hardware capabilities (`bluetooth`, `location`, `haptics`, `notifications`).
 * 5: programmable app-factory capabilities (`sqlite-workspace`, `app-preview`, `app-deploy`).
 */
export const CAPABILITY_SCHEMA_VERSION = 5;

/** Every capability, in the order the consent bar and the app page list them. */
export const CAPABILITIES = [
  'net',
  'camera',
  'mic',
  'files',
  'qr',
  'ai',
  'gpu',
  'sync',
  'storage',
  'accel',
  'bluetooth',
  'location',
  'haptics',
  'notifications',
  'sqlite-workspace',
  'app-preview',
  'app-deploy',
] as const;

export type Capability = (typeof CAPABILITIES)[number];

export interface CapabilityInfo {
  /** The short name a badge or a list item shows. */
  label: string;
  /** One clause, for a page describing what the app asked for. */
  summary: string;
  /**
   * Reaches outside the sandbox towards the person: their network, their
   * camera, their microphone, their files. The directory highlights these.
   */
  sensitive: boolean;
}

/**
 * Written for the person running the app: what it can then do to them or for
 * them. The names in `permission.json` are the author's. A summary may say
 * more than a capability gives, never less.
 */
export const CAPABILITY_INFO: Record<Capability, CapabilityInfo> = {
  net: { label: 'Internet', summary: 'sends data to other sites and gets data from them; you are asked first', sensitive: true },
  camera: { label: 'Camera', summary: 'takes pictures and video with your camera, when you allow it', sensitive: true },
  mic: { label: 'Microphone', summary: 'records with your microphone, when you allow it', sensitive: true },
  files: {
    label: 'Files you choose',
    summary: 'opens files you choose and saves files it makes; it cannot look through your folders',
    sensitive: true,
  },
  qr: { label: 'QR codes', summary: 'scans QR codes with your camera', sensitive: false },
  ai: { label: 'AI models', summary: 'downloads AI models and runs them on your device', sensitive: false },
  gpu: { label: 'Graphics card', summary: 'uses your graphics card for calculations', sensitive: false },
  sync: { label: 'Sync', summary: 'shares its records with other devices, yours and other people’s', sensitive: false },
  storage: {
    label: 'Online records',
    summary: 'saves records on this site, where everyone using the app can see and change them unless it says otherwise',
    sensitive: false,
  },
  accel: {
    label: 'Faster code',
    summary: 'runs calculation code it generates directly in your browser, on its own data only',
    sensitive: false,
  },
  bluetooth: {
    label: 'Bluetooth',
    summary: 'finds and connects to Bluetooth devices near you, when you allow it',
    sensitive: true,
  },
  location: {
    label: 'Location',
    summary: 'sees where you are, exactly or roughly, when you allow it',
    sensitive: true,
  },
  haptics: {
    label: 'Vibration',
    summary: 'makes your device vibrate',
    sensitive: false,
  },
  notifications: {
    label: 'Notifications',
    summary: 'shows notifications on your device',
    sensitive: false,
  },
  'sqlite-workspace': {
    label: 'Temporary databases',
    summary: 'makes temporary databases for its own work',
    sensitive: false,
  },
  'app-preview': {
    label: 'App previews',
    summary: 'runs apps it makes, each in a sandbox of its own',
    sensitive: false,
  },
  'app-deploy': {
    label: 'Publishing apps',
    summary: 'publishes apps it makes to this site, asking you each time',
    sensitive: true,
  },
};

/** What a page can say about a declared capability, known to this build or not. */
export function describeCapability(name: string): CapabilityInfo & { known: boolean } {
  if (isCapability(name)) return { ...CAPABILITY_INFO[name], known: true };
  return { label: name, summary: 'a capability this build does not describe', sensitive: false, known: false };
}

export function isCapability(name: string): name is Capability {
  return (CAPABILITIES as readonly string[]).includes(name);
}

// ── Storage collection policies ────────────────────────────────────────

/**
 * Who may do what to the records of one server-storage collection.
 *
 * Server storage is shared data: the app's database on the directory that
 * published it, reached by everyone running the app. That is the whole mode
 * unless a collection declares one of these, and each is a narrowing of it.
 * "Owner" is the visitor who inserted a record, known by a token the runtime
 * keeps in this browser; "publisher" is whoever holds the app's edit key.
 */
export const STORAGE_POLICIES = ['public', 'append-only', 'owner-write', 'private', 'publisher'] as const;

export type StoragePolicy = (typeof STORAGE_POLICIES)[number];

export interface StoragePolicyInfo {
  label: string;
  /** One clause: what a visitor can expect of records in such a collection. */
  summary: string;
}

export const STORAGE_POLICY_INFO: Record<StoragePolicy, StoragePolicyInfo> = {
  public: { label: 'shared', summary: 'anyone running the app can read, change and remove every record' },
  'append-only': { label: 'can be added, not changed', summary: 'anyone can add and read records; only the publisher can change or remove them' },
  'owner-write': { label: 'changed only by whoever added it', summary: 'anyone can read; a record is changed or removed only by whoever added it, or the publisher' },
  private: { label: 'private to you', summary: 'each visitor sees and changes only the records they added; nobody else can read them' },
  publisher: { label: 'publisher only', summary: 'reading and writing need the edit key; the app cannot reach it from a visitor' },
};

/** What a page can say about a storage policy, known to this build or not. */
export function describeStoragePolicy(policy: string): StoragePolicyInfo {
  // Asked through `isStoragePolicy`, not by indexing: a plain object answers
  // "constructor" with a function it inherited.
  return isStoragePolicy(policy) ? STORAGE_POLICY_INFO[policy] : { label: policy, summary: 'a policy this build does not describe' };
}

export function isStoragePolicy(name: string): name is StoragePolicy {
  return (STORAGE_POLICIES as readonly string[]).includes(name);
}

/** A collection name as the directory accepts it, or `*` for every collection not named. */
const COLLECTION_NAME = /^(?:\*|[a-z][a-z0-9_]{0,31})$/;

/** What a `permission.json` declares, and what in it the schema cannot accept. */
export interface DeclarationReport {
  /** Capabilities declared with `enabled: true`, in schema order. */
  requested: Capability[];
  /** Names under `permissions` that are not capabilities. */
  unknown: string[];
  /** Names whose entry is not an object, or whose `enabled` is not a boolean. */
  malformed: string[];
  /**
   * Storage policies by collection name (`*` for the default), from
   * `storage.collections`. Empty when none are declared. Only meaningful
   * when `storage` is requested; reported either way so a typo is seen.
   */
  storagePolicies: Record<string, StoragePolicy>;
}

/**
 * Read a parsed `permission.json` against the schema.
 *
 * Tolerant of a missing `permissions` object (an empty declaration); strict
 * about what is inside it. A publisher's typo — `network` for `net`, or
 * `"enabled": "yes"`, or a policy called `readonly` — is reported by name
 * rather than silently becoming a bundle that declares nothing.
 */
export function inspectDeclaration(config: unknown): DeclarationReport {
  const report: DeclarationReport = { requested: [], unknown: [], malformed: [], storagePolicies: {} };
  if (config === null || typeof config !== 'object' || Array.isArray(config)) {
    report.malformed.push('permissions');
    return report;
  }
  const permissions = (config as { permissions?: unknown }).permissions;
  if (permissions === undefined || permissions === null) return report;
  if (typeof permissions !== 'object' || Array.isArray(permissions)) {
    report.malformed.push('permissions');
    return report;
  }
  const declared = permissions as Record<string, unknown>;
  for (const name of Object.keys(declared)) {
    const entry = declared[name];
    if (!isCapability(name)) {
      report.unknown.push(name);
      continue;
    }
    // `undefined` is how the launcher's manifest-compat path spells "not
    // declared"; it is not a declaration and not a mistake either.
    if (entry === undefined) continue;
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) {
      report.malformed.push(name);
      continue;
    }
    const enabled = (entry as { enabled?: unknown }).enabled;
    if (enabled !== undefined && typeof enabled !== 'boolean') {
      report.malformed.push(name);
      continue;
    }
    if (name === 'storage') readStoragePolicies((entry as { collections?: unknown }).collections, report);
    if (name === 'sync') readRoomCollections((entry as { roomCollections?: unknown }).roomCollections, report);
  }
  for (const name of CAPABILITIES) {
    const entry = declared[name];
    if (entry && typeof entry === 'object' && (entry as { enabled?: unknown }).enabled === true) {
      report.requested.push(name);
    }
  }
  return report;
}

function readStoragePolicies(collections: unknown, report: DeclarationReport): void {
  if (collections === undefined) return;
  if (collections === null || typeof collections !== 'object' || Array.isArray(collections)) {
    report.malformed.push('storage.collections');
    return;
  }
  for (const [name, policy] of Object.entries(collections as Record<string, unknown>)) {
    if (!COLLECTION_NAME.test(name) || typeof policy !== 'string' || !isStoragePolicy(policy)) {
      report.malformed.push(`storage.collections.${name}`);
      continue;
    }
    report.storagePolicies[name] = policy;
  }
}

/**
 * `sync.roomCollections`: a list of the collections a peer-to-peer room
 * carries, each a name XDB accepts (not empty, no `:`) and none starting with
 * `_`, which no room carries. The runtime refuses to start a room whose list
 * is not one (core's sync-room-security.ts holds the same rule, and the
 * directory's bundle.php).
 */
function readRoomCollections(list: unknown, report: DeclarationReport): void {
  if (list === undefined) return;
  if (!Array.isArray(list) || !list.every((name) => typeof name === 'string' && name !== '' && !name.includes(':') && !name.startsWith('_'))) {
    report.malformed.push('sync.roomCollections');
  }
}

/** The policy that governs one collection under a declaration: named, else the default, else shared. */
export function storagePolicyFor(policies: Record<string, StoragePolicy> | undefined, collection: string): StoragePolicy {
  // Own entries only. "constructor" is a collection name the schema accepts,
  // and a declaration that does not mention it would otherwise answer with
  // the function every object inherits under that name.
  const declared = (name: string): StoragePolicy | undefined =>
    policies && Object.prototype.hasOwnProperty.call(policies, name) ? policies[name] : undefined;
  return declared(collection) ?? declared('*') ?? 'public';
}

// ── The sites `net` reaches ────────────────────────────────────────────

/** What the host in an address never holds: a space, anything unseen or not ASCII, and the marks that end a host or are refused in one. */
const NOT_IN_A_HOST = /[^!-~]|[#/:<>?@[\\\]^|]/;
/** The one host with a colon in it: an IPv6 address in brackets. */
const IPV6_HOST = /^\[[0-9a-f:.]+\]$/;

/**
 * One entry of `allowed_hosts` as it is compared with the host in an address,
 * or null for an entry that is no address's host.
 *
 * What asks a person about the sites and what then holds the app to them both
 * read an entry here. When each had a rule of its own, the question said of
 * `a_b.example.com` that it was not a site's name, and the app could send
 * data there. So this asks only what an address can hold. Whether a name looks
 * like one is no reason to leave it out: `-x.example.com` and `a!b.example.com`
 * are looked up like any other.
 */
export function allowedHost(entry: unknown): string | null {
  if (typeof entry !== 'string') return null;
  const host = entry.trim().toLowerCase().replace(/\.+$/, '');
  return host !== '' && (IPV6_HOST.test(host) || !NOT_IN_A_HOST.test(host)) ? host : null;
}

/** Where a `net` entry lets an app go, for a page or a bar that says so. */
export interface NetReach {
  /** Any site on the internet: no list, or a `*` in it. */
  any: boolean;
  /** Every site named, each once, as an address has it; `*.` and a domain is the domain and all under it. */
  sites: string[];
  /** Entries that are no address's host, and so let the app reach nothing. */
  unread: number;
}

/** `unread` in words. It is never said to be nothing: that is for the check to be right about, not for the question to promise. */
export function unreadSites(count: number): string {
  return count === 1 ? 'a site whose name SoftN cannot read' : `${count} sites whose names SoftN cannot read`;
}

export function netReach(net: unknown): NetReach {
  const declared = (net as { allowed_hosts?: unknown } | null | undefined)?.allowed_hosts;
  const entries = (Array.isArray(declared) ? declared : []).filter((entry) => typeof entry === 'string');
  const hosts = entries.map(allowedHost);
  const sites = [...new Set(hosts.filter((host): host is string => host !== null))];
  return { any: entries.length === 0 || sites.includes('*'), sites, unread: hosts.filter((host) => host === null).length };
}

// ── The question ───────────────────────────────────────────────────────

/**
 * What the bar over a running app asks, in the words every host uses: what
 * the app will be able to do, as a question whose answer is Allow or Not now.
 *
 * It is made here, once, because the bars are three (the container's, the
 * single-app shell's, the runtime's) and each had words of its own: the same
 * app asked for "Server storage" in one and "its own database on this site"
 * in another. The rule for the words is that they never say less than Allow
 * gives. Where what is given depends on the declaration (which sites, who
 * else sees the records), the declaration is read and the widest of it said.
 */

/**
 * A piece of the question. A string is the host's; `own` is a word of the
 * app's (its name, a site it names), which a bar draws set apart in an
 * element of its own, so that whatever it says and whichever way it reads,
 * it cannot run on into the host's words.
 */
export type AskPart = string | { readonly own: string };

/** The words that differ between hosts. Left out, they are a web page's. */
export interface AskWords {
  /** Where `storage` keeps the records: "on this site". */
  storedAt?: string;
  /** Where `accel` runs what the app generates: "in your browser". */
  runsIn?: string;
}

export interface PermissionAsk {
  /** The whole question when one thing is asked, and what the list answers to when several are. */
  question: AskPart[];
  /** One line for each thing asked, when there are several. Empty when the question says it. */
  items: AskPart[][];
}

/** How long a bar is on screen before Allow can be pressed: a press already on its way to the app is not a yes. */
export const ASK_GUARD_MS = 400;


/** The most of an app's name a question shows. */
const SHOWN_APP_NAME = 40;

/** Marks no name needs and some abuse: unseen ones, ones that turn the text after them around, line breaks. */
const UNSEEN = /[\p{C}\p{Zl}\p{Zp}\u115f\u1160\u2800\u3164\uffa0]/gu;

/** An app's name as the question shows it: one line, nothing unseen in it, and short. */
export function askedAppName(name: unknown): string {
  const text = (typeof name === 'string' ? name : '')
    .replace(UNSEEN, ' ')
    .replace(/(\p{M}{2})\p{M}+/gu, '$1')
    .replace(/\s+/g, ' ')
    .trim();
  const letters = Array.from(text);
  if (letters.length === 0) return 'this app';
  return letters.length > SHOWN_APP_NAME ? `${letters.slice(0, SHOWN_APP_NAME - 1).join('').trimEnd()}…` : text;
}

function listed(items: readonly AskPart[]): AskPart[] {
  return items.flatMap((item, i): AskPart[] => (i === 0 ? [item] : [i === items.length - 1 ? ' and ' : ', ', item]));
}

/**
 * The sites `net` reaches, every one of them: a list cut short is where the
 * one that matters would be. An entry that is no address is counted, not
 * shown: it is the app's text, and could read as the host's.
 */
function reach(net: unknown): AskPart[] {
  const { any, sites, unread } = netReach(net);
  if (any) return ['connect to any site on the internet'];
  return ['connect to ', ...listed([...sites.map((own) => ({ own })), ...(unread > 0 ? [unreadSites(unread)] : [])])];
}

/** Who else sees the records `storage` keeps: the widest of the policies declared, since one yes covers them all. */
function storageEffect(declared: unknown, at: string): string {
  const policies = inspectDeclaration(declared).storagePolicies;
  // A collection the declaration does not name takes the default, and the
  // app may use one whenever it likes: `*`, or shared, counts with the rest.
  const all = new Set<StoragePolicy>([...Object.values(policies), storagePolicyFor(policies, '*')]);
  if (all.has('public')) return `save records ${at} that everyone using it can see and change`;
  if (all.has('append-only') || all.has('owner-write')) return `save records ${at} that everyone using it can see`;
  if (all.has('private')) return `save records ${at} that other people using it cannot see`;
  return `save records ${at} that only its publisher can see`;
}

/** What an app may do once `capability` is allowed, as the words after "Let the app". */
export function askEffect(capability: string, declared: unknown, words: AskWords = {}): AskPart[] {
  // Not known to this build, it is said to be so. Naming it badly beats not naming it.
  if (!isCapability(capability)) return ['use something this version of SoftN cannot describe: ', { own: askedAppName(capability) }];
  const permissions = (declared as { permissions?: Record<string, unknown> } | null | undefined)?.permissions;
  switch (capability) {
    case 'net': return reach(permissions?.net);
    case 'camera': return ['take pictures and video with your camera'];
    case 'mic': return ['record with your microphone'];
    case 'files': return ['open files you choose and save files it makes'];
    case 'qr': return ['scan QR codes with your camera'];
    case 'ai': return ['download AI models and run them on this device'];
    case 'gpu': return ['use your graphics card for calculations'];
    case 'sync': return ['share its records with other devices, yours and other people’s'];
    case 'storage': return [storageEffect(declared, words.storedAt ?? 'on this site')];
    case 'accel': return [`run code it generates directly ${words.runsIn ?? 'in your browser'}, to go faster`];
    case 'bluetooth': return ['find and connect to Bluetooth devices near you'];
    case 'location': return ['see where you are'];
    case 'haptics': return ['make this device vibrate'];
    case 'notifications': return ['show notifications on this device'];
    case 'sqlite-workspace': return ['make temporary databases for its own work'];
    case 'app-preview': return ['run apps it makes, each in a sandbox of its own'];
    case 'app-deploy': return ['publish apps it makes, asking you each time'];
  }
}

/** The question a bar asks for `requested`, from the declaration they come from. */
export function permissionAsk(appName: unknown, requested: readonly string[], declared: unknown, words: AskWords = {}): PermissionAsk {
  const app: AskPart = { own: askedAppName(appName) };
  if (requested.length === 1) return { question: ['Let ', app, ' ', ...askEffect(requested[0], declared, words), '?'], items: [] };
  return {
    question: ['Let ', app, ` do these ${requested.length} things?`],
    items: requested.map((capability) => {
      const [first, ...rest] = askEffect(capability, declared, words);
      return typeof first === 'string' ? [first.charAt(0).toUpperCase() + first.slice(1), ...rest] : [first, ...rest];
    }),
  };
}

/** A question, or a line of one, as plain text. */
export function askText(parts: readonly AskPart[]): string {
  return parts.map((part) => (typeof part === 'string' ? part : part.own)).join('');
}
