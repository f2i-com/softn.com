/**
 * What one build of an app saved, copied to another: the one way it is done, for an update that
 * goes on with it (./bringForward) and for a copy a person makes of an app (../edit/session).
 *
 * The two differ in what they take. An update is the same app: it takes all of it, and goes on
 * in the sync room the app was in. A copy is another app of the person's: it takes their work,
 * and not who they are signed in as, nor anything of the room the published app is in.
 *
 * Whole or not at all. The app is made to save first, where it is open here; each database is
 * held to the digest it was saved with; and what was written is read back and compared. A mark
 * in storage says a build is being written to until all of that is done, so that one cut short
 * (a tab closed, a browser that died) is cleared before the build is opened, and never opens on
 * half of a person's data. The build it is copied from is only read, and so it is also what a
 * person goes back to when an update turns out wrong: that version, with the data it had.
 */

import { randomUUID } from '@softn/bundle-format/crypto';
import { readZip } from '@softn/runtime-shell/bundleFiles';
import {
  appDataStores,
  captureAppStorageBackup,
  containerStoragePrefix,
  describeError,
  hasContainerIndexedDbData,
  holdsNothingOfItsOwn,
  isSyncNote,
  readContainerIndexedDb,
  removeAppDataAsync,
  restoreAppStorageBackup,
  storeKeys,
  writeContainerIndexedDb,
  type AppDataStore,
  type DataTransferResult,
} from './appCacheStorage';
import { dropMark, readMark, setMark } from './carryMark';
import { isRunning, saveRunning } from './askRunning';

export type CarryPolicy = 'update' | 'copy';

export interface CarriedDatabase {
  name: string;
  bytes: number;
  schemaVersion?: number;
  updatedAt?: number;
}

/** What a build has saved, as it is to be written for another. */
export interface Inventory {
  local: Array<{ store: AppDataStore; rest: string; value: string }>;
  session?: unknown;
  /** By their keys after the build's prefix. */
  blobs: Array<[string, unknown]>;
  parts: Array<[IDBValidKey[], unknown]>;
  databases: CarriedDatabase[];
  /** The live records of its collections, and the values its script keeps. */
  records: number;
  values: number;
  /** Room it takes in the browser's IndexedDB. */
  bytes: number;
  /** What a copy leaves with the app it is made from, in words. */
  leftBehind: string[];
}

const TAKEN = 'It has data of its own now, which this would replace.';

export type CarryResult = DataTransferResult & { databases: number; leftBehind: string[] };

const lockOf = (origin: string): string => `softn-web:carry:${origin}`;

/** A key a script gives what lets it in somewhere, and no other thing: `token`, `auth_token`, `jwt`, `api-key`. */
const SIGN_IN_KEY = /(?:^|[^a-z])(?:(?:access|refresh|auth|id|session|bearer|csrf|api)?[-_. ]?token|jwt|passw(?:or)?d|(?:api|client)?[-_. ]?secret|api[-_. ]?key|credentials?)s?$/i;
/** A file a PHP or Rust backend wrote that is somebody's session, or the key its sessions are signed with. */
const SIGN_IN_FILE = /(?:^|\/)(?:sess_[^/]*|sessions?\/[^/]+|\.?[^/]*\.(?:secret|pem|key)|\.env[^/]*)$/i;

/** The files a container's backend wrote, in a browser that keeps them in localStorage. */
const KEPT_FILES = /^v2:(?:php|rust)-overlay$/;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;
const bytesOf = (value: unknown): Uint8Array | null =>
  value instanceof Uint8Array ? value : value instanceof ArrayBuffer ? new Uint8Array(value) : null;

function sizeOf(value: unknown): number {
  if (typeof value === 'string') return value.length * 2;
  if (typeof Blob !== 'undefined' && value instanceof Blob) return value.size;
  if (value instanceof ArrayBuffer || ArrayBuffer.isView(value)) return value.byteLength;
  if (!isRecord(value)) return 8;
  let size = 0;
  for (const one of value instanceof Map ? [...value].flat() : value instanceof Set ? value : Object.values(value)) size += sizeOf(one);
  return size;
}

/** Whether two values as IndexedDB keeps them are the same. */
function same(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (!isRecord(a) || !isRecord(b)) return false;
  if (typeof Blob !== 'undefined' && a instanceof Blob) return b instanceof Blob && a.size === b.size && a.type === b.type;
  if (a instanceof Date) return b instanceof Date && a.getTime() === b.getTime();
  const [some, others] = [bytesOf(a), bytesOf(b)];
  if (some && others) {
    if (some.byteLength !== others.byteLength) return false;
    for (let i = 0; i < some.byteLength; i++) if (some[i] !== others[i]) return false;
    return true;
  }
  if (a instanceof Map || a instanceof Set) return (b instanceof Map || b instanceof Set) && same([...a], [...b]);
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((key) => Object.hasOwn(b, key) && same(a[key], b[key]));
}

async function digestOf(bytes: Uint8Array): Promise<string | null> {
  if (typeof crypto === 'undefined' || !crypto.subtle) return null;
  const digest = await crypto.subtle.digest('SHA-256', bytes as BufferSource);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** The files a backend wrote, without anybody's session or key. */
function withoutSignIns(overlay: unknown): { overlay: unknown; left: number } {
  if (typeof overlay !== 'string') return { overlay, left: 0 };
  try {
    const files = JSON.parse(overlay) as { writes?: Record<string, unknown> };
    if (!isRecord(files.writes)) return { overlay, left: 0 };
    const kept = Object.entries(files.writes).filter(([path]) => !SIGN_IN_FILE.test(path));
    const left = Object.keys(files.writes).length - kept.length;
    return left === 0 ? { overlay, left } : { overlay: JSON.stringify({ ...files, writes: Object.fromEntries(kept) }), left };
  } catch {
    return { overlay, left: 0 };
  }
}

/** What there is to take. Throws where any of it cannot be read, or is damaged. */
export async function inventoryOf(origin: string, policy: CarryPolicy): Promise<Inventory> {
  const prefix = containerStoragePrefix(origin);
  const readLocal = (): Inventory['local'] => appDataStores(origin).flatMap((store) => storeKeys(store).flatMap((key) => {
    const value = localStorage.getItem(key);
    return value === null ? [] : [{ store: store.store, rest: key.slice(store.prefix.length), value }];
  }));
  // Read in two halves, a moment apart. If the app wrote in between, in another tab, they are of two moments.
  let local = readLocal();
  let kept = await readContainerIndexedDb(prefix, { strict: true });
  for (let tries = 0; !same(local, readLocal()); tries++) {
    if (tries === 5) throw new Error('It is being changed in another tab. Close it there, and try again.');
    local = readLocal();
    kept = await readContainerIndexedDb(prefix, { strict: true });
  }

  const found: Inventory = { local, blobs: [], parts: [], databases: [], records: 0, values: 0, bytes: 0, leftBehind: [] };
  let signIns = 0;
  let synced = false;
  if (policy === 'copy') {
    found.local = local.flatMap((entry) => {
      const { store, rest, value } = entry;
      if (store === 'xdb') {
        const note = isSyncNote(rest);
        synced ||= note;
        return note ? [] : [entry];
      }
      if (KEPT_FILES.test(rest)) {
        const { overlay, left } = withoutSignIns(value);
        signIns += left;
        return [{ ...entry, value: String(overlay) }];
      }
      const signIn = SIGN_IN_KEY.test(rest.replace(/^v2:(?:ls:)?/, '')) || rest === 'v2:cookies';
      if (signIn) signIns += 1;
      return signIn ? [] : [entry];
    });
  }
  const addDatabase = async (name: string, bytes: Uint8Array | null, about: Record<string, unknown>): Promise<void> => {
    const { checksum, schemaVersion, updatedAt } = about;
    if (bytes && typeof checksum === 'string' && checksum) {
      const digest = await digestOf(bytes);
      if (digest !== null && digest !== checksum) throw new Error(`Its database ${name} is damaged on this device.`);
    }
    found.databases.push({
      name,
      bytes: bytes?.byteLength ?? 0,
      ...(typeof schemaVersion === 'number' ? { schemaVersion } : {}),
      ...(typeof updatedAt === 'number' ? { updatedAt } : {}),
    });
  };
  for (const { store, rest, value } of found.local) {
    if (store === 'local') {
      // A browser without IndexedDB keeps a container's databases here, as text.
      const [, kind, name] = /^v2:(sqlite|sqlite-meta|php-overlay|rust-overlay|cookies)(?::(.*))?$/s.exec(rest) ?? [];
      if (kind === undefined) found.values += 1;
      else if (kind === 'sqlite' && name !== undefined) {
        const about = found.local.find((one) => one.store === 'local' && one.rest === `v2:sqlite-meta:${name}`);
        let meta: unknown;
        try {
          meta = JSON.parse(about?.value ?? '{}');
        } catch {
          meta = {};
        }
        await addDatabase(name, Uint8Array.from(atob(value), (one) => one.charCodeAt(0)), isRecord(meta) ? meta : {});
      }
      continue;
    }
    if (rest.startsWith(':')) continue;
    try {
      const list: unknown = JSON.parse(value);
      if (Array.isArray(list)) found.records += list.filter((record) => isRecord(record) && !record.deleted).length;
    } catch {
      // Not counted. It goes along as it is.
    }
  }

  for (const [key, value] of kept.blobs) {
    const rest = String(key).slice(prefix.length);
    if (rest === 'cookies' && policy === 'copy') {
      signIns += 1;
      continue;
    }
    if (/^(?:php|rust)-overlay$/.test(rest) && policy === 'copy') {
      const { overlay, left } = withoutSignIns(value);
      signIns += left;
      found.blobs.push([rest, overlay]);
      continue;
    }
    if (rest.startsWith('sqlite:')) {
      await addDatabase(rest.slice('sqlite:'.length), bytesOf(value) ?? (isRecord(value) ? bytesOf(value.bytes) : null), isRecord(value) ? value : {});
    }
    found.blobs.push([rest, value]);
  }
  for (const [key, value] of kept.idbParts) found.parts.push([(key as IDBValidKey[]).slice(1), value]);
  found.values += found.parts.length;
  // Which page it was on, and what its tab kept until it was closed, are the app's it is copied from.
  // What it kept through localStorage is there only where the page has none to give it.
  if (policy === 'update') found.session = kept.session;
  else if (isRecord(kept.session)) {
    const values = Object.entries(isRecord(kept.session.localStorage) ? kept.session.localStorage : {});
    const work = values.filter(([key]) => !SIGN_IN_KEY.test(key));
    signIns += values.length - work.length;
    if (work.length > 0) found.session = { sessionStorage: {}, localStorage: Object.fromEntries(work), updatedAt: Date.now() };
  }
  if (signIns > 0) found.leftBehind.push('where you were signed in');
  if (synced) found.leftBehind.push('the room it syncs in');
  found.bytes = [...found.blobs, ...found.parts].reduce((sum, [, value]) => sum + sizeOf(value), 0) + sizeOf(found.session ?? '');
  return found;
}

/** "12 records, 3 saved values and 2 databases (1.2 MB)". */
export function describeInventory({ records, values, databases }: Pick<Inventory, 'records' | 'values' | 'databases'>): string {
  const some = (n: number, one: string, many: string): string[] => (n > 0 ? [`${n.toLocaleString()} ${n === 1 ? one : many}`] : []);
  const size = databases.reduce((sum, { bytes }) => sum + bytes, 0);
  const all = [
    ...some(records, 'record', 'records'),
    ...some(values, 'saved value', 'saved values'),
    ...some(databases.length, 'database', 'databases').map((said) => (size > 0 ? `${said} (${describeBytes(size)})` : said)),
  ];
  return all.length < 2 ? all.join('') : `${all.slice(0, -1).join(', ')} and ${all[all.length - 1]}`;
}

export function describeBytes(bytes: number): string {
  return bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

const holdsData = async (origin: string): Promise<boolean> =>
  !holdsNothingOfItsOwn(origin) || (await hasContainerIndexedDbData(origin));

/** Takes everything a build has, and looks that it went: what cannot be cleared is said. */
async function clear(origin: string): Promise<void> {
  await removeAppDataAsync(origin);
  const left = await readContainerIndexedDb(containerStoragePrefix(origin), { strict: true });
  if (left.session !== undefined || left.blobs.length + left.idbParts.length > 0 || appDataStores(origin).some((store) => storeKeys(store).length > 0)) {
    throw new Error('What was there could not be cleared.');
  }
}

async function write(origin: string, found: Inventory): Promise<void> {
  const prefix = containerStoragePrefix(origin);
  const stores = new Map(appDataStores(origin).map(({ store, prefix: at }) => [store, at]));
  for (const { store, rest, value } of found.local) localStorage.setItem(stores.get(store)! + rest, value);
  const blobs = found.blobs.map(([rest, value]): [IDBValidKey, unknown] => [prefix + rest, value]);
  const parts = found.parts.map(([rest, value]): [IDBValidKey, unknown] => [[prefix, ...rest], value]);
  const expected = blobs.length + parts.length + (found.session === undefined ? 0 : 1);
  const written = expected === 0 ? 0 : await writeContainerIndexedDb(prefix, found.session, blobs, parts);
  if (written < expected) throw new Error(`${written} of ${expected} parts of it could be stored. This browser may have no room left.`);
}

/** Whether a build now has what was to be written, by reading it all again. */
async function isThere(origin: string, found: Inventory): Promise<boolean> {
  const prefix = containerStoragePrefix(origin);
  const stores = new Map(appDataStores(origin).map(({ store, prefix: at }) => [store, at]));
  if (!found.local.every(({ store, rest, value }) => localStorage.getItem(stores.get(store)! + rest) === value)) return false;
  const kept = await readContainerIndexedDb(prefix, { strict: true });
  if (kept.blobs.length !== found.blobs.length || kept.idbParts.length !== found.parts.length || !same(kept.session, found.session)) return false;
  const blobs = new Map(kept.blobs.map(([key, value]) => [String(key).slice(prefix.length), value]));
  const partKey = (key: IDBValidKey): string => JSON.stringify(key);
  const parts = new Map(kept.idbParts.map(([key, value]) => [partKey((key as IDBValidKey[]).slice(1)), value]));
  return found.blobs.every(([key, value]) => same(blobs.get(key), value)) && found.parts.every(([key, value]) => same(parts.get(partKey(key)), value));
}

/** The room the browser says there is, where it says. */
async function roomFor(bytes: number): Promise<string | null> {
  try {
    const { quota, usage } = await navigator.storage.estimate();
    if (quota === undefined || usage === undefined) return null;
    const free = Math.max(0, quota - usage);
    // Its own books take some as well.
    return bytes > 0 && free < bytes * 1.1 ? `It needs ${describeBytes(bytes)}, and this browser has room for ${describeBytes(free)}.` : null;
  } catch {
    return null;
  }
}

/** What to say of a problem: the browser's own word for "no room" is no word of a person's. */
const why = (problem: unknown): string =>
  /quota/i.test(String((problem as { name?: unknown } | null)?.name)) ? 'This browser has no room left for it.' : describeError(problem);

/** One at a time into a build, also from another tab. */
function alone<T>(origin: string, run: () => Promise<T>): Promise<T> {
  return typeof navigator !== 'undefined' && navigator.locks ? navigator.locks.request(lockOf(origin), run) as Promise<T> : run();
}

export interface CarryOptions {
  policy: CarryPolicy;
  /** The person called it off. */
  signal?: AbortSignal;
  /**
   * The version of a database's tables the build it goes to is made for, where it says. One that
   * is for a newer build is not brought to an older one, which would not know what to do with it.
   */
  schemaOf?: (database: string) => number | undefined;
  /** Done once the data is there, and before it counts: the copy's own record, made last. If it throws, nothing is left. */
  commit?: () => Promise<void>;
}

/**
 * Copies what one build saved into another. The other must hold nothing of the person's: its
 * bundle's sample records give way, and are put back if this fails.
 */
export function carryData(from: string, to: string, options: CarryOptions): Promise<CarryResult> {
  // Nor while either answers another app without its page (../connections/hold).
  return alone(to, async () => (await import('../connections/hold')).undisturbed([from, to], () => carry(from, to, options)));
}

async function carry(from: string, to: string, { policy, signal, commit, schemaOf }: CarryOptions): Promise<CarryResult> {
  const result: CarryResult = { ok: false, copied: 0, total: 0, skipped: 0, databases: 0, leftBehind: [] };
  const refused = (error: string, code?: string): CarryResult => ({ ...result, ok: false, copied: 0, error, ...(code ? { code } : {}) });
  if (!from || !to || from === to) return refused('Nothing to copy between these builds.');
  const stopped = (): void => {
    if (signal?.aborted) throw new DOMException('It was called off.', 'AbortError');
  };
  const id = randomUUID();
  let found: Inventory;
  let before: Awaited<ReturnType<typeof captureAppStorageBackup>>;
  let ending = false;
  try {
    stopped();
    const taken = (): Promise<boolean> => holdsData(to);
    if (await taken()) return refused(TAKEN, 'NOT_EMPTY');
    // Not under an app that runs: it would go on writing over what is put there.
    const opened = isRunning(to);
    try {
      await saveRunning(from);
    } catch (err) {
      return refused(`The app has changes that are not saved yet. ${why(err)}`, 'UNSAVED');
    }
    if (await opened) return refused('It is open, here or in another tab. Close it there, and try again.', 'RUNNING');
    stopped();
    found = await inventoryOf(from, policy);
    for (const { name, schemaVersion } of found.databases) {
      const known = schemaOf?.(name);
      if (known !== undefined && schemaVersion !== undefined && schemaVersion > known) {
        return refused(`Its database ${name} is from a newer version of the app: its tables are at version ${schemaVersion}, and this one knows them up to ${known}.`, 'NEWER_DATA');
      }
    }
    result.total = found.local.length + found.blobs.length + found.parts.length + (found.session === undefined ? 0 : 1);
    result.databases = found.databases.length;
    result.leftBehind = found.leftBehind;
    const short = await roomFor(found.bytes);
    if (short) return refused(short, 'NO_ROOM');
    before = await captureAppStorageBackup(to, { strict: true });
    stopped();
    if (await taken()) return refused(TAKEN, 'NOT_EMPTY');
    // From here on, the build is not to be opened until this is gone.
    setMark(to, { id, state: 'writing' });
  } catch (err) {
    return refused(why(err), signal?.aborted ? 'CANCELLED' : undefined);
  }
  try {
    await clear(to);
    stopped();
    await write(to, found);
    stopped();
    if (!(await isThere(to, found))) throw new Error('What was written is not what was read back.');
    stopped();
    // Another page took it for cut short, and has cleared it.
    if (readMark(to)?.id !== id) throw new Error('It was opened in another tab meanwhile.');
    setMark(to, { id, state: 'there' });
    ending = true;
    await commit?.();
    dropMark(to);
  } catch (err) {
    try {
      await clear(to);
      await restoreAppStorageBackup(before, { strict: true });
      dropMark(to);
    } catch (problem) {
      // The mark stays: what is there now is cleared before the build is opened.
      console.warn('[SoftN Web] Data that was copied in part could not be taken back yet:', problem);
    }
    return refused(why(err), ending ? 'NOT_SAVED' : signal?.aborted ? 'CANCELLED' : undefined);
  }
  return { ...result, ok: true, copied: result.total };
}

/** The versions of its tables a bundle's manifest gives its databases, by the name or the file each is kept under. */
export function schemasIn(bundle: Uint8Array): Map<string, number> {
  const known = new Map<string, number>();
  try {
    const { textFiles } = readZip(bundle);
    const path = [...textFiles.keys()].filter((name) => /^(?:[^/]+\/)?manifest\.json$/.test(name)).sort((a, b) => a.length - b.length)[0];
    const { databases } = JSON.parse((textFiles.get(path) ?? '{}').replace(/^\uFEFF/, '')) as { databases?: unknown };
    for (const declared of Array.isArray(databases) ? databases : []) {
      const { name, file, schemaVersion, migrations } = (declared ?? {}) as Record<string, unknown>;
      const versions = [schemaVersion, ...(Array.isArray(migrations) ? migrations : []).map((one) => (one as { version?: unknown } | null)?.version)]
        .filter((version): version is number => typeof version === 'number');
      if (versions.length === 0) continue;
      const newest = Math.max(...versions);
      if (typeof name === 'string') known.set(name, newest).set(`${name}.db`, newest);
      if (typeof file === 'string') known.set(file.replace(/\\/g, '/').replace(/^(?:\.?\/)+/, ''), newest);
    }
  } catch {
    // It says nothing of them, or not in a way to be read: nothing is held to it.
  }
  return known;
}

/**
 * Clears a build whose data was being copied when the page went, so that it is as it was before:
 * with nothing of the person's, who is asked again. Not while another tab is at it. Called before
 * a build is opened, and for all of them when Runtime starts; throws when the half that is there
 * cannot be cleared. `saved`: whether the build itself is in the library. A copy's data is there
 * before the copy is, and belongs to nothing until then.
 */
export async function clearInterruptedCarry(origin: string, saved: () => Promise<boolean>): Promise<boolean> {
  if (!readMark(origin)) return false;
  return alone(origin, async () => {
    // Another tab finished it while this waited.
    const cut = readMark(origin);
    if (!cut) return false;
    // All of it had arrived, and been read back. Only the mark was left.
    if (cut.state === 'there' && (await saved())) {
      dropMark(origin);
      return false;
    }
    setMark(origin, { id: randomUUID(), state: 'clearing' });
    await clear(origin);
    dropMark(origin);
    console.warn('[SoftN Web] Copying an app\'s data was cut short. What had arrived was cleared; the version it was copied from still has all of it.');
    return true;
  });
}
