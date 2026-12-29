/**
 * Local In-Browser Backend Transport (`LocalBackendTransport`).
 *
 * Implements `BackendTransport` over either:
 * - A Dedicated Backend Web Worker (`/runtime/backend-worker.js`), completely
 *   isolated from both the host DOM and the Frontend Worker, OR
 * - An inline `BackendWorkerSession` (for Node/Vitest where Web Workers don't exist).
 *
 * Also manages container-scoped IndexedDB persistence for XDB SQLite `.db` images
 * and PHP VFS overlay snapshots, plus a container-scoped `VirtualCookieJar`.
 */

import { sha256 } from '@softn/bundle-format/sha256';
import { RequestLog, type RequestTrace } from './diagnostics';
import { base64ToBytes, bytesToBase64 } from './archive';
import type {
  BackendWorkerSession,
  BackendToHostMsg,
  FlushAckResult,
  HostToBackendMsg,
} from './backend-runtime';
import {
  ALLOWED_BACKEND_METHODS,
  FORBIDDEN_FETCH_REQUEST_HEADERS,
  statusTextFor,
  VirtualCookieJar,
} from './backend-transport';
import { DatabaseNames, normalizeDbKey, type DeclaredDatabase, type KeptDatabaseMeta } from './database-identity';
import { bytesToHex } from './sqlite-codec';
import { startModuleWorker } from './worker-start';
import type {
  BackendConfig,
  BackendHttpRequest,
  BackendHttpResponse,
  BackendTransport,
  BackendWsEvent,
  BackendWsHandle,
  ContainerBootStatus,
  DatabaseConfig,
  DatabaseVersion,
  DatabaseVersions,
  SqliteOpName,
  SqlitePersistenceErrorCode,
  SqlitePersistenceState,
  SqlitePersistenceStatus,
  ZippEngineSource,
} from './types';

import {
  PLATFORM_MAX_PERSISTED_SQLITE_DBS,
  PLATFORM_MAX_SINGLE_SQLITE_BYTES,
  PLATFORM_MAX_TOTAL_PERSISTED_SQLITE_BYTES,
} from './sqlite-limits';

declare const __SOFTN_INLINE_WORKER__: boolean | undefined;

export {
  PLATFORM_MAX_PERSISTED_SQLITE_DBS,
  PLATFORM_MAX_SINGLE_SQLITE_BYTES,
  PLATFORM_MAX_TOTAL_PERSISTED_SQLITE_BYTES,
};

const SQLITE_IDB_NAME = 'softn-container-sqlite';
const SQLITE_IDB_STORE = 'blobs';
// v2 upgrades any pre-existing empty v1 DB that an older reader opened without onupgradeneeded.
const SQLITE_IDB_VERSION = 2;
const DEFAULT_MAX_PERSISTED_SQLITE_DBS = 8;
const DEFAULT_MAX_SINGLE_SQLITE_BYTES = 64 * 1024 * 1024;
const DEFAULT_MAX_TOTAL_PERSISTED_SQLITE_BYTES = 64 * 1024 * 1024;
const DEFAULT_LOCAL_FETCH_TIMEOUT_MS = 30_000;
const LOCAL_ENCODER = new TextEncoder();
const HEX_TABLE: readonly string[] = Array.from({ length: 256 }, (_, i) => i.toString(16).padStart(2, '0'));
const TAB_INSTANCE_ID = `tab-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
let transportsMade = 0;
/** Transports still saving what they had when they were disposed of, by storage prefix: a new one of the same app reads after them. */
const disposingTransports = new Map<string, Set<Promise<void>>>();

export interface PersistedSqliteRecord {
  format: 'softn-sqlite-v1';
  dbKey: string;
  revision: number;
  checksum: string;
  schemaVersion: number;
  updatedAt: number;
  tabId: string;
  bytes: Uint8Array;
  supersedes?: Record<string, string>;
  phpText?: 'utf-8';
}

export interface PersistedSqliteMeta extends KeptDatabaseMeta {
  revision: number;
}

export class SqlitePersistenceError extends Error {
  readonly state: SqlitePersistenceState;
  readonly code: SqlitePersistenceErrorCode;
  /** The databases that were not saved. */
  readonly dbKeys: readonly string[];
  constructor(
    state: SqlitePersistenceState,
    code: SqlitePersistenceErrorCode,
    message: string,
    dbKeys: readonly string[] = []
  ) {
    super(message);
    this.dbKeys = dbKeys;
    this.name = 'SqlitePersistenceError';
    this.state = state;
    this.code = code;
  }
}

function isQuotaError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const name = String((err as { name?: unknown }).name ?? '');
  const msg = String((err as { message?: unknown }).message ?? '');
  return name === 'QuotaExceededError' || /quota|storage.*full|exceeded/i.test(msg);
}

function isVersionedSqliteRecord(val: unknown): val is PersistedSqliteRecord {
  return (
    typeof val === 'object' &&
    val !== null &&
    (val as { format?: unknown }).format === 'softn-sqlite-v1' &&
    ((val as { bytes?: unknown }).bytes instanceof Uint8Array ||
      (val as { bytes?: unknown }).bytes instanceof ArrayBuffer)
  );
}

let cachedSqliteIdbPromise: Promise<IDBDatabase | null> | null = null;
let cachedSqliteIdbGlobal: IDBFactory | null = null;
/** The IndexedDB that is refused here for good (an opaque origin, a private window of an older Firefox). */
let refusedIdb: IDBFactory | null = null;
/**
 * Whether the databases are in IndexedDB, also when it does not open just now. Only where it is
 * never to be had are they in Web Storage: written there because of a passing failure they would be
 * called saved, and the next start would find the older ones.
 */
const keptInIdb = () => typeof indexedDB !== 'undefined' && refusedIdb !== indexedDB;
const UNREACHABLE = "The browser's storage could not be opened";
const NOT_WANTED = 'These changes are not to be saved';
/** The failures a later try does not mend. */
const isRefusal = (error: unknown): boolean =>
  ['SecurityError', 'InvalidStateError', 'NotSupportedError'].includes(String((error as { name?: unknown } | null)?.name));

/** What the storage holds of a database, as far as telling it from another image goes. */
type HeldImage = Pick<PersistedSqliteMeta, 'revision' | 'tabId' | 'checksum'> & {
  /** It was to be removed, and nobody knows whether it was. */
  mayBeGone?: boolean;
};
type StillThere = (stored: HeldImage) => boolean;
interface BlobWrites {
  /** The transport whose database this is (`tabId`), when it is one. */
  writer?: string;
  pending?: BlobValue;
  /** To be removed before anything else is written, for those who asked: where `still`, only what that is true of. */
  remove?: Array<{ resolve: () => void; reject: (err: unknown) => void; still?: StillThere }>;
  /** What the writer last read or wrote there, null for nothing. Only that, or what it wrote since, is written over. */
  expected?: HeldImage | null;
  explicitStorage?: Storage;
  metaKey?: string;
  /** Whether the storage has this image already. */
  already?: (record: PersistedSqliteRecord) => boolean;
  /** Asked before it is written: the person may have let go of it while it waited. */
  wanted?: () => boolean;
  /** Breaks off what is being written, if that can still be. */
  abort?: () => void;
  waiters: BlobWaiter[];
  done: Promise<void>;
}
const coalescedBlobWrites = new Map<string, BlobWrites>();
type BlobValue = Uint8Array | string | PersistedSqliteRecord;
/** Told what was written: a newer value than theirs, when one took its place while it waited. */
type BlobWaiter = { resolve: (written: BlobValue) => void; reject: (err: Error) => void };

async function drainCoalescedWritesForPrefix(storagePrefix: string, cancelPending = false): Promise<void> {
  await Promise.all(disposingTransports.get(storagePrefix) ?? []);
  // Again after each round: a write of another transport's waits for the one before it.
  for (;;) {
    const waiters: Promise<void>[] = [];
    for (const [key, slot] of coalescedBlobWrites) {
      if (!key.startsWith(storagePrefix)) continue;
      if (cancelPending) {
        slot.pending = undefined;
        // Whoever cancels them removes all there is.
        slot.remove?.forEach(({ resolve }) => resolve());
        slot.remove = undefined;
      }
      waiters.push(slot.done.catch(() => undefined));
    }
    if (waiters.length === 0) return;
    await Promise.all(waiters);
  }
}

function openSqliteIdbFresh(version = SQLITE_IDB_VERSION, retried = false): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  const factory = indexedDB;
  return new Promise((resolve) => {
    const refused = (error: unknown) => {
      if (isRefusal(error)) refusedIdb = factory;
      resolve(null);
    };
    try {
      const req = factory.open(SQLITE_IDB_NAME, version);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(SQLITE_IDB_STORE)) {
          db.createObjectStore(SQLITE_IDB_STORE);
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => {
          cachedSqliteIdbPromise = null;
          try { db.close(); } catch { /* ignore */ }
        };
        db.onclose = () => {
          cachedSqliteIdbPromise = null;
        };
        if (!db.objectStoreNames.contains(SQLITE_IDB_STORE)) {
          const nextVersion = (typeof db.version === 'number' && db.version >= 1 ? db.version : version) + 1;
          try { db.close(); } catch { /* ignore */ }
          if (!retried) {
            void openSqliteIdbFresh(nextVersion, true).then(resolve);
            return;
          }
          resolve(null);
          return;
        }
        resolve(db);
      };
      req.onerror = () => refused(req.error);
      req.onblocked = () => resolve(null);
    } catch (error) {
      refused(error);
    }
  });
}

function openSqliteIdb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  if (cachedSqliteIdbGlobal !== indexedDB) {
    cachedSqliteIdbGlobal = indexedDB;
    cachedSqliteIdbPromise = null;
  }
  if (!cachedSqliteIdbPromise) {
    cachedSqliteIdbPromise = openSqliteIdbFresh().then((db) => {
      if (!db) cachedSqliteIdbPromise = null;
      return db;
    });
  }
  return cachedSqliteIdbPromise;
}

/** What Web Storage has beside an image; null when there is none, or nothing to make of it. */
function parsedMeta(text: string | null): PersistedSqliteMeta | null {
  try {
    const parsed: unknown = text ? JSON.parse(text) : null;
    return parsed && typeof parsed === 'object' ? (parsed as PersistedSqliteMeta) : null;
  } catch {
    return null;
  }
}

function metaText({ revision, checksum, schemaVersion, updatedAt, tabId, supersedes, phpText }: PersistedSqliteRecord): string {
  return JSON.stringify({ revision, checksum, schemaVersion, updatedAt, tabId, supersedes, phpText });
}

function readFallbackStorage(
  store: Storage,
  sqlPrefix: string,
  sqlMetaPrefix: string,
  ovKey: string,
  rustOvKey: string,
  cookiesKey: string
): {
  dbs: Record<string, Uint8Array>;
  dbMeta: Record<string, PersistedSqliteMeta>;
  phpOverlay?: string;
  rustOverlay?: string;
  cookies?: string;
} {
  const dbs: Record<string, Uint8Array> = Object.create(null);
  const dbMeta: Record<string, PersistedSqliteMeta> = Object.create(null);
  let phpOverlay: string | undefined;
  let rustOverlay: string | undefined;
  let cookies: string | undefined;
  try {
    for (let i = 0; i < store.length; i++) {
      const k = store.key(i);
      if (!k) continue;
      if (k.startsWith(sqlPrefix)) {
        const b64 = store.getItem(k);
        // (A database with nothing in it is kept as an empty text, and is there.)
        if (b64 !== null) dbs[k.slice(sqlPrefix.length)] = base64ToBytes(b64);
      } else if (k.startsWith(sqlMetaPrefix)) {
        const rawMeta = store.getItem(k);
        if (rawMeta) {
          const parsed = parsedMeta(rawMeta);
          if (parsed) dbMeta[k.slice(sqlMetaPrefix.length)] = parsed;
        }
      } else if (k === ovKey) {
        const val = store.getItem(k);
        if (val) phpOverlay = val;
      } else if (k === rustOvKey) {
        const val = store.getItem(k);
        if (val) rustOverlay = val;
      } else if (k === cookiesKey) {
        const val = store.getItem(k);
        if (val) cookies = val;
      }
    }
  } catch {
    // ignore restricted storage
  }
  return { dbs, dbMeta, phpOverlay, rustOverlay, cookies };
}

function defaultWebStorage(): Storage | undefined {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : undefined;
  } catch {
    return undefined;
  }
}

interface PersistedBlobs {
  dbs: Record<string, Uint8Array>;
  dbMeta: Record<string, PersistedSqliteMeta>;
  phpOverlay?: string;
  rustOverlay?: string;
  cookies?: string;
  /** Why it could not be read, when it could not: there may be something there. */
  unread?: string;
}

/** What is kept of an app. A read that fails is tried once more: a connection the browser closed is opened again by that. */
async function loadPersistedBlobs(storagePrefix: string, explicitStorage?: Storage): Promise<PersistedBlobs> {
  await drainCoalescedWritesForPrefix(storagePrefix, false);
  const read = await readPersistedBlobs(storagePrefix, explicitStorage);
  if (!read.unread) return read;
  await new Promise((resolve) => setTimeout(resolve, 200));
  return readPersistedBlobs(storagePrefix, explicitStorage);
}

async function readPersistedBlobs(storagePrefix: string, explicitStorage?: Storage): Promise<PersistedBlobs> {
  const dbs: Record<string, Uint8Array> = Object.create(null);
  const dbMeta: Record<string, PersistedSqliteMeta> = Object.create(null);
  let phpOverlay: string | undefined;
  let rustOverlay: string | undefined;
  let cookies: string | undefined;
  const sqlPrefix = `${storagePrefix}sqlite:`;
  const sqlMetaPrefix = `${storagePrefix}sqlite-meta:`;
  const ovKey = `${storagePrefix}php-overlay`;
  const rustOvKey = `${storagePrefix}rust-overlay`;
  const cookiesKey = `${storagePrefix}cookies`;

  if (explicitStorage) {
    return readFallbackStorage(explicitStorage, sqlPrefix, sqlMetaPrefix, ovKey, rustOvKey, cookiesKey);
  }

  const idb = await openSqliteIdb();
  if (idb) {
    const unread = await new Promise<string | undefined>((resolve) => {
      const failed = (error: unknown) => resolve(error instanceof Error && error.message ? error.message : UNREACHABLE);
      try {
        const tx = idb.transaction(SQLITE_IDB_STORE, 'readonly');
        const store = tx.objectStore(SQLITE_IDB_STORE);
        const range =
          typeof IDBKeyRange !== 'undefined' && typeof IDBKeyRange.bound === 'function'
            ? IDBKeyRange.bound(storagePrefix, `${storagePrefix}\uffff`)
            : undefined;
        const curReq = range ? store.openCursor(range) : store.openCursor();
        curReq.onsuccess = () => {
          const cur = curReq.result;
          if (!cur) return;
          const k = String(cur.key);
          if (k.startsWith(sqlPrefix)) {
            const dbKey = k.slice(sqlPrefix.length);
            const val = cur.value;
            if (isVersionedSqliteRecord(val)) {
              const rawBytes = val.bytes instanceof Uint8Array ? val.bytes : new Uint8Array(val.bytes);
              dbs[dbKey] = rawBytes;
              dbMeta[dbKey] = {
                revision: typeof val.revision === 'number' ? val.revision : 0,
                checksum: typeof val.checksum === 'string' ? val.checksum : undefined,
                schemaVersion: typeof val.schemaVersion === 'number' ? val.schemaVersion : undefined,
                updatedAt: typeof val.updatedAt === 'number' ? val.updatedAt : undefined,
                tabId: typeof val.tabId === 'string' ? val.tabId : undefined,
                ...(val.supersedes ? { supersedes: val.supersedes } : {}),
                ...(val.phpText ? { phpText: val.phpText } : {}),
              };
            } else if (val instanceof Uint8Array) {
              dbs[dbKey] = val;
            } else if (val instanceof ArrayBuffer) {
              dbs[dbKey] = new Uint8Array(val);
            }
          } else if (k === ovKey && typeof cur.value === 'string') {
            phpOverlay = cur.value;
          } else if (k === rustOvKey && typeof cur.value === 'string') {
            rustOverlay = cur.value;
          } else if (k === cookiesKey && typeof cur.value === 'string') {
            cookies = cur.value;
          }
          cur.continue();
        };
        curReq.onerror = () => failed(curReq.error);
        tx.oncomplete = () => resolve(undefined);
        tx.onerror = tx.onabort = () => failed(tx.error);
      } catch (error) {
        cachedSqliteIdbPromise = null;
        failed(error);
      }
    });
    // Half of it is not what the app had: with one of its files and not another it would go wrong in ways of its own.
    if (unread) return { dbs: Object.create(null), dbMeta: Object.create(null), unread };
    return { dbs, dbMeta, phpOverlay, rustOverlay, cookies };
  }
  if (keptInIdb()) return { dbs, dbMeta, unread: UNREACHABLE };

  // Fallback for environments with localStorage only (e.g. JSDOM tests or opaque-origin iframes)
  const fallback = defaultWebStorage();
  if (fallback) {
    return readFallbackStorage(fallback, sqlPrefix, sqlMetaPrefix, ovKey, rustOvKey, cookiesKey);
  }
  return { dbs, dbMeta, phpOverlay, rustOverlay, cookies };
}

/**
 * The kept images under some keys, from the storage the app's databases are in. What `change`
 * makes of them is put in their place at once, all of it or none, and before any other tab's
 * next save. (It leaves their bytes: Web Storage has those apart, and may have no room to spare.)
 */
async function keptImages(
  storagePrefix: string,
  dbKeys: readonly string[],
  explicitStorage?: Storage,
  change?: (images: Map<string, PersistedSqliteRecord>) => PersistedSqliteRecord[]
): Promise<Map<string, PersistedSqliteRecord>> {
  const images = new Map<string, PersistedSqliteRecord>();
  const add = (dbKey: string, bytes: Uint8Array, meta: Partial<PersistedSqliteMeta>) => images.set(dbKey, {
    format: 'softn-sqlite-v1',
    dbKey,
    revision: meta.revision ?? 0,
    checksum: meta.checksum ?? '',
    schemaVersion: meta.schemaVersion ?? 1,
    updatedAt: meta.updatedAt ?? 0,
    tabId: meta.tabId ?? '',
    bytes,
    ...(meta.supersedes ? { supersedes: meta.supersedes } : {}),
    ...(meta.phpText ? { phpText: meta.phpText } : {}),
  });
  const idb = explicitStorage ? null : await openSqliteIdb();
  if (idb) {
    await new Promise<void>((resolve, reject) => {
      const tx = idb.transaction(SQLITE_IDB_STORE, change ? 'readwrite' : 'readonly');
      const store = tx.objectStore(SQLITE_IDB_STORE);
      tx.oncomplete = () => resolve();
      tx.onerror = tx.onabort = () => reject(tx.error ?? new Error('The saved databases could not be reached'));
      dbKeys.forEach((dbKey, at) => {
        const request = store.get(`${storagePrefix}sqlite:${dbKey}`);
        request.onsuccess = () => {
          const value: unknown = request.result;
          const raw = isVersionedSqliteRecord(value) ? value.bytes : value;
          if (raw instanceof Uint8Array || raw instanceof ArrayBuffer) add(dbKey, new Uint8Array(raw), isVersionedSqliteRecord(value) ? value : {});
          if (!change || at < dbKeys.length - 1) return;
          try {
            for (const image of change(images)) store.put(image, `${storagePrefix}sqlite:${image.dbKey}`);
          } catch (error) {
            reject(error);
            tx.abort();
          }
        };
      });
    });
    return images;
  }
  if (!explicitStorage && keptInIdb()) throw new Error(UNREACHABLE);
  const store = explicitStorage ?? defaultWebStorage();
  if (!store) return images;
  const metaKey = (dbKey: string) => `${storagePrefix}sqlite-meta:${dbKey}`;
  for (const dbKey of dbKeys) {
    const image = store.getItem(`${storagePrefix}sqlite:${dbKey}`);
    if (image !== null) add(dbKey, base64ToBytes(image), parsedMeta(store.getItem(metaKey(dbKey))) ?? {});
  }
  const before = new Map(dbKeys.map((dbKey) => [metaKey(dbKey), store.getItem(metaKey(dbKey))]));
  try {
    for (const image of change?.(images) ?? []) store.setItem(metaKey(image.dbKey), metaText(image));
  } catch (error) {
    for (const [key, text] of before) {
      try {
        if (text === null) store.removeItem(key);
        else store.setItem(key, text);
      } catch {
        // The one that was refused: it is as it was.
      }
    }
    throw error;
  }
  return images;
}

export async function clearBackendPersistedBlobs(storagePrefix: string, explicitStorage?: Storage): Promise<void> {
  await drainCoalescedWritesForPrefix(storagePrefix, true);
  if (!explicitStorage) {
    const idb = await openSqliteIdb();
    if (idb) {
      await new Promise<void>((resolve) => {
        try {
          const tx = idb.transaction(SQLITE_IDB_STORE, 'readwrite');
          const store = tx.objectStore(SQLITE_IDB_STORE);
          const range =
            typeof IDBKeyRange !== 'undefined' && typeof IDBKeyRange.bound === 'function'
              ? IDBKeyRange.bound(storagePrefix, `${storagePrefix}\uffff`)
              : undefined;
          const curReq = range ? store.openCursor(range) : store.openCursor();
          curReq.onsuccess = () => {
            const cur = curReq.result;
            if (!cur) return;
            if (String(cur.key).startsWith(storagePrefix)) cur.delete();
            cur.continue();
          };
          curReq.onerror = () => resolve();
          tx.oncomplete = () => resolve();
          tx.onerror = () => resolve();
          tx.onabort = () => resolve();
        } catch {
          cachedSqliteIdbPromise = null;
          resolve();
        }
      });
    }
  }
  const store = explicitStorage ?? defaultWebStorage();
  if (store) {
    try {
      const toRemove: string[] = [];
      for (let i = 0; i < store.length; i++) {
        const k = store.key(i);
        if (k && k.startsWith(storagePrefix)) toRemove.push(k);
      }
      for (const k of toRemove) store.removeItem(k);
    } catch {
      // ignore
    }
  }
}

const sameImage = (one: HeldImage, other: HeldImage): boolean =>
  one.revision === other.revision && (one.tabId ?? '') === (other.tabId ?? '') && (one.checksum ?? '') === (other.checksum ?? '');

/**
 * Refuses to write over an image that is not the one the writer went on from, or one it wrote
 * itself since. A higher number alone does not tell: a backup that was put back has a lower one,
 * and an app that was removed and opened again begins from one.
 */
function sameAsExpected(stored: HeldImage | null, expected: HeldImage | null, { dbKey, tabId }: PersistedSqliteRecord): void {
  const from = expected?.revision ?? 0;
  // (One made anew in the place of another begins from one again.)
  if (stored && stored.tabId === tabId && (stored.revision >= from || expected?.mayBeGone)) return;
  if (!stored && expected?.mayBeGone) return;
  if (stored && expected ? sameImage(stored, expected) : !stored && !expected) return;
  throw new SqlitePersistenceError(
    'unsaved-changes',
    'revision-conflict',
    stored
      ? `Database "${dbKey}" was changed outside of this tab (stored revision ${stored.revision}, expected ${from})`
      : `Database "${dbKey}" was removed outside of this tab (expected revision ${from})`
  );
}

/** What is stored under a key, as `sameAsExpected` takes it. Bytes alone are what the oldest SoftN wrote. */
function heldIn(value: unknown): HeldImage | null {
  if (isVersionedSqliteRecord(value)) return value;
  return value instanceof Uint8Array || value instanceof ArrayBuffer ? { revision: 0 } : null;
}

async function writePersistedBlobOnce(
  key: string,
  value: Uint8Array | string | PersistedSqliteRecord,
  explicitStorage?: Storage,
  expected?: HeldImage | null,
  metaKey?: string,
  slot: Pick<BlobWrites, 'wanted' | 'abort'> = {}
): Promise<void> {
  const idb = explicitStorage ? null : await openSqliteIdb();
  if (slot.wanted?.() === false) throw new SqlitePersistenceError('unsaved-changes', 'aborted', NOT_WANTED);
  if (!explicitStorage) {
    if (idb) {
      await new Promise<void>((resolve, reject) => {
        let settled = false;
        // A request that fails breaks off its transaction, and that is the answer.
        const fail = (err: Error) => {
          if (settled) return;
          settled = true;
          reject(err);
        };
        try {
          // "Saved" is to hold through a power cut too. (For an image of 45 MB that took 4% longer.)
          const tx = idb.transaction(SQLITE_IDB_STORE, 'readwrite', isVersionedSqliteRecord(value) ? { durability: 'strict' } : {});
          slot.abort = () => {
            try { tx.abort(); } catch { /* It has ended, or is being committed. */ }
          };
          const store = tx.objectStore(SQLITE_IDB_STORE);
          const putNow = () => {
            try {
              store.put(value, key);
            } catch (putErr) {
              fail(
                new SqlitePersistenceError(
                  isQuotaError(putErr) ? 'storage-limit-reached' : 'unsaved-changes',
                  isQuotaError(putErr) ? 'quota-exceeded' : 'io-error',
                  putErr instanceof Error ? putErr.message : String(putErr)
                )
              );
            }
          };
          if (isVersionedSqliteRecord(value) && expected !== undefined) {
            const getReq = store.get(key);
            getReq.onsuccess = () => {
              try {
                sameAsExpected(heldIn(getReq.result), expected, value);
              } catch (conflict) {
                fail(conflict as Error);
                try { tx.abort(); } catch { /* ignore */ }
                return;
              }
              putNow();
            };
          } else {
            putNow();
          }
          tx.oncomplete = () => {
            if (!settled) {
              settled = true;
              resolve();
            }
          };
          tx.onerror = (event) => {
            // The transaction has no error of its own before it is broken off: the request that failed has.
            const txErr = tx.error ?? (event?.target as IDBRequest | null)?.error ?? null;
            fail(
              new SqlitePersistenceError(
                isQuotaError(txErr) ? 'storage-limit-reached' : 'unsaved-changes',
                isQuotaError(txErr) ? 'quota-exceeded' : 'io-error',
                txErr?.message || 'IndexedDB persistence transaction failed'
              )
            );
          };
          tx.onabort = () => {
            const txErr = tx.error;
            fail(
              new SqlitePersistenceError(
                isQuotaError(txErr) ? 'storage-limit-reached' : 'unsaved-changes',
                isQuotaError(txErr) ? 'quota-exceeded' : 'aborted',
                txErr?.message || 'IndexedDB persistence transaction aborted'
              )
            );
          };
        } catch (err) {
          cachedSqliteIdbPromise = null;
          fail(
            new SqlitePersistenceError(
              isQuotaError(err) ? 'storage-limit-reached' : 'unsaved-changes',
              isQuotaError(err) ? 'quota-exceeded' : 'io-error',
              err instanceof Error ? err.message : String(err)
            )
          );
        }
      });
      return;
    }
    if (keptInIdb()) throw new SqlitePersistenceError('unsaved-changes', 'io-error', UNREACHABLE);
  }
  const store = explicitStorage ?? defaultWebStorage();
  if (!store) {
    throw new SqlitePersistenceError('unsaved-changes', 'io-error', 'No persistent browser storage is available');
  }
  try {
    if (isVersionedSqliteRecord(value)) {
      const before = metaKey ? store.getItem(key) : null;
      if (metaKey && expected !== undefined) {
        const meta = before === null ? null : parsedMeta(store.getItem(metaKey));
        sameAsExpected(before === null ? null : { ...meta, revision: meta?.revision ?? 0 }, expected, value);
      }
      store.setItem(key, bytesToBase64(value.bytes));
      try {
        if (metaKey) store.setItem(metaKey, metaText(value));
      } catch (err) {
        // Not one without the other: the image would be taken for the one before it.
        if (before === null) store.removeItem(key);
        else store.setItem(key, before);
        throw err;
      }
    } else if (typeof value === 'string') {
      store.setItem(key, value);
    } else {
      store.setItem(key, bytesToBase64(value));
    }
  } catch (err) {
    if (err instanceof SqlitePersistenceError) throw err;
    throw new SqlitePersistenceError(
      isQuotaError(err) ? 'storage-limit-reached' : 'unsaved-changes',
      isQuotaError(err) ? 'quota-exceeded' : 'io-error',
      err instanceof Error ? err.message : String(err)
    );
  }
}

/** Rejects when it may be there still. */
async function removePersistedBlobOnce(key: string, explicitStorage?: Storage, metaKey?: string, still?: StillThere): Promise<void> {
  const idb = explicitStorage ? null : await openSqliteIdb();
  if (idb) {
    await new Promise<void>((resolve, reject) => {
      try {
        const tx = idb.transaction(SQLITE_IDB_STORE, 'readwrite');
        const store = tx.objectStore(SQLITE_IDB_STORE);
        if (still) {
          const held = store.get(key);
          held.onsuccess = () => {
            const stored = heldIn(held.result);
            if (stored && still(stored)) store.delete(key);
          };
        } else {
          store.delete(key);
        }
        tx.oncomplete = () => resolve();
        tx.onerror = tx.onabort = () => reject(tx.error ?? new Error(UNREACHABLE));
      } catch (error) {
        cachedSqliteIdbPromise = null;
        reject(error);
      }
    });
  } else if (!explicitStorage && keptInIdb()) {
    throw new Error(UNREACHABLE);
  }
  const store = explicitStorage ?? defaultWebStorage();
  try {
    if (still && !idb && !still((metaKey && parsedMeta(store?.getItem(metaKey) ?? null)) || { revision: 0 })) return;
    store?.removeItem(key);
    if (metaKey) store?.removeItem(metaKey);
  } catch (error) {
    if (!idb) throw error;
  }
}

/** The browser's own SHA-256, which a page that is not served securely does not have. */
const nativeDigest = (): SubtleCrypto | undefined => globalThis.crypto?.subtle;

/** A database's record with its digest, which the worker leaves to the page where the page has the quick way. */
async function digested(record: PersistedSqliteRecord): Promise<PersistedSqliteRecord> {
  let digest: Uint8Array;
  try {
    digest = new Uint8Array(await nativeDigest()!.digest('SHA-256', record.bytes as BufferSource));
  } catch {
    digest = sha256(record.bytes);
  }
  return { ...record, checksum: bytesToHex(digest) };
}

/**
 * Put something in the place of what waits to be written under a key, and start writing if
 * nothing is. One at a time, and of those that wait only the newest.
 */
function writeBlobs(key: string, next: Partial<BlobWrites>): BlobWrites {
  const going = coalescedBlobWrites.get(key);
  const entry = Object.assign(going ?? { waiters: [], done: Promise.resolve() }, next);
  if (going) return entry;
  coalescedBlobWrites.set(key, entry);
  entry.done = (async () => {
    try {
      while (entry.pending !== undefined || entry.remove) {
        if (entry.remove) {
          const asked = entry.remove;
          entry.remove = undefined;
          const still = asked.every((one) => one.still) ? asked[0].still : undefined;
          await removePersistedBlobOnce(key, entry.explicitStorage, entry.metaKey, still).then(
            () => asked.forEach(({ resolve }) => resolve()),
            (err: unknown) => asked.forEach(({ reject }) => reject(err))
          );
          continue;
        }
        let nextVal = entry.pending!;
        const { explicitStorage: nextStore, expected: nextExpected, metaKey: nextMetaKey, already } = entry;
        const batchWaiters = entry.waiters.splice(0);
        entry.pending = undefined;
        try {
          const undigested = isVersionedSqliteRecord(nextVal) && !nextVal.checksum;
          if (undigested) nextVal = await digested(nextVal as PersistedSqliteRecord);
          if (!undigested || !already?.(nextVal as PersistedSqliteRecord)) {
            await writePersistedBlobOnce(key, nextVal, nextStore, nextExpected, nextMetaKey, entry);
          }
          for (const w of batchWaiters) w.resolve(nextVal);
        } catch (err) {
          const error = err instanceof Error ? err : new Error(String(err));
          for (const w of batchWaiters) w.reject(error);
        }
        entry.abort = undefined;
      }
    } finally {
      if (entry.waiters.length > 0) {
        const cancelled = new SqlitePersistenceError(
          'unsaved-changes',
          'aborted',
          'Pending SQLite persistence write was cancelled.'
        );
        for (const w of entry.waiters.splice(0)) w.reject(cancelled);
      }
      if (coalescedBlobWrites.get(key) === entry) coalescedBlobWrites.delete(key);
    }
  })();
  return entry;
}

function savePersistedBlob(
  key: string,
  value: BlobValue,
  explicitStorage?: Storage,
  options?: Pick<BlobWrites, 'expected' | 'metaKey' | 'already' | 'wanted'>
): Promise<BlobValue> {
  const writer = isVersionedSqliteRecord(value) ? value.tabId : undefined;
  const slot = coalescedBlobWrites.get(key);
  // Another copy of the app in this page is saving the same database: after it, and held
  // against what it saved. (In the place of its next image, that one was never written.)
  if (slot && slot.writer !== writer) {
    return slot.done.then(() => savePersistedBlob(key, value, explicitStorage, options));
  }
  return new Promise<BlobValue>((resolve, reject) => {
    writeBlobs(key, {
      writer,
      pending: value,
      explicitStorage,
      expected: options?.expected,
      metaKey: options?.metaKey,
      already: options?.already,
      wanted: options?.wanted,
      waiters: [...(slot?.waiters ?? []), { resolve, reject }],
    });
  });
}

/** Remove a kept database, after the write of it that is going on and before any that comes later. Rejects when it may be there still. */
function removePersistedBlob(key: string, writer: string, explicitStorage?: Storage, metaKey?: string, still?: StillThere): Promise<void> {
  const slot = coalescedBlobWrites.get(key);
  if (slot && slot.writer !== writer) {
    return slot.done.then(() => removePersistedBlob(key, writer, explicitStorage, metaKey, still));
  }
  return new Promise<void>((resolve, reject) => {
    writeBlobs(key, { writer, pending: undefined, remove: [...(slot?.remove ?? []), { resolve, reject, still }], explicitStorage, metaKey });
  });
}

/** Breaks off what a transport writes under a key. Resolves once nothing of it is on its way there. */
async function stopWriting(key: string, writer: string): Promise<void> {
  const slot = coalescedBlobWrites.get(key);
  if (slot?.writer !== writer) return;
  slot.abort?.();
  await slot.done;
}

export interface LocalBackendTransportOptions {
  appId: string;
  storagePrefix: string;
  persistStorage?: boolean;
  /** An agent's private API worker. Only SQL/JSON seeds initialize its databases. */
  seedOnly?: boolean;
  /** Optional host-managed Web Storage backend (used in opaque-origin frames / tests). */
  storage?: Storage;
  backend?: BackendConfig;
  databases?: DatabaseConfig[];
  textFiles: Record<string, string>;
  binaryFiles: Record<string, Uint8Array>;
  runtimeUrl: string;
  /** Optional in-scope backend worker entry URL when runtime files are shared across routes. */
  workerUrl?: string;
  /** A Worker started ahead at that address, if there is one (head-start.ts). */
  takeWorker?: (url: string) => Worker | null;
  isolation: 'worker' | 'inline';
  engineModule?: ZippEngineSource;
  xdbModule?: ZippEngineSource;
  xdbGlueUrl?: string;
  instructionBudget?: number;
  /** Host-configurable max persisted SQLite DB count (default 8, platform ceiling 32). */
  maxPersistedSqliteDbs?: number;
  /** Host-configurable max single persisted SQLite DB bytes (default 64 MiB, platform ceiling 256 MiB). */
  maxSingleSqliteBytes?: number;
  /** Host-configurable max total persisted SQLite bytes across all DBs (default 64 MiB, platform ceiling 256 MiB). */
  maxTotalSqliteBytes?: number;
  /** Host-configurable max temporary databases per SQLite workspace (default 8, platform ceiling 16). */
  maxWorkspaceDbs?: number;
  /** Host-configurable max SQLite import image size in bytes (default 64 MiB, platform ceiling 128 MiB). */
  maxImportBytes?: number;
  onConsole?: (level: 'log' | 'info' | 'warn' | 'error', text: string) => void;
  onStatus?: (status: ContainerBootStatus) => void;
  onPersistenceChange?: (status: SqlitePersistenceStatus) => void;
}

/** One database as the browser's storage has it, and what is on its way there. */
interface DatabaseSave {
  /** The number of the newest image that came to be kept, or failed to. An older one that ends later changes nothing it says. */
  generation: number;
  /** How the newest one ends. It says so, and never rejects. */
  newest: Promise<SqlitePersistenceStatus>;
  status: SqlitePersistenceStatus;
  /** What the storage holds: null for nothing yet. */
  committed: SqlitePersistenceStatus | null;
  /** Whose image that is. */
  committedBy?: string;
  /** The person let go of what is not saved: nothing more of it is sent to the storage. */
  letGo?: boolean;
  /** The highest revision an image was sent to the storage with. */
  revision: number;
  /** Writes that have not ended. */
  writing: number;
  /** What it counts for in the space the app may use. */
  size: number | null;
  /** The last write failed, or another tab has saved it since: what is committed here may not be what the storage holds. */
  unsure: boolean;
  limitTold: boolean;
}

const failed = (status: SqlitePersistenceStatus): boolean =>
  status.state === 'unsaved-changes' || status.state === 'storage-limit-reached';

export class LocalBackendTransport implements BackendTransport {
  readonly kind: 'local-worker' | 'local-inline';
  readonly ready: Promise<void>;
  readonly cookieJar = new VirtualCookieJar();

  private readonly storagePrefix: string;
  /** Whose a saved database is. Two copies of an app in one page are two, as two tabs are: under one name, each took the other's for its own and wrote over it. */
  private readonly instanceId = `${TAB_INSTANCE_ID}-${++transportsMade}`;
  private endDisposing: (() => void) | null = null;
  readonly persistStorage: boolean;
  private readonly seedOnly: boolean;
  private readonly maxPersistedSqliteDbs: number;
  private readonly maxSingleSqliteBytes: number;
  private readonly maxTotalSqliteBytes: number;
  private readonly storage?: Storage;
  private readonly onConsole?: (level: 'log' | 'info' | 'warn' | 'error', text: string) => void;
  private readonly onStatus?: (status: ContainerBootStatus) => void;
  private readonly onPersistenceChange?: (status: SqlitePersistenceStatus) => void;
  private worker: Worker | null = null;
  private inlineSession: BackendWorkerSession | null = null;
  private nextReqId = 1;
  private nextWsId = 1;
  private readonly pendingFetch = new Map<
    number,
    { resolve: (resp: BackendHttpResponse) => void; reject: (err: Error) => void }
  >();
  private readonly pendingRpc = new Map<
    number,
    { resolve: (val: unknown) => void; reject: (err: Error) => void }
  >();
  private readonly wsHandlers = new Map<string, (event: BackendWsEvent) => void>();
  /** The app's requests, while somebody looks (`diagnostics.ts`). */
  private requestLog: RequestLog | null = null;
  private readonly saves = new Map<string, DatabaseSave>();
  /** The last write of each of the backend's other things: whether it was kept. */
  private readonly keeping = new Map<string, Promise<boolean>>();
  /** Why what the storage has could not be read at the start, when it could not. Nothing is written over it then. */
  private unread: string | undefined;
  /** Databases the app removed that the storage may have still, each with what was in it. */
  private readonly removals = new Map<string, { was: HeldImage | null; error?: string; done: Promise<void> }>();
  /** The backend was told to start: it may have something to save from then on. */
  private begun = false;
  private names: DatabaseNames;
  private resolveReady!: () => void;
  private rejectReady!: (err: Error) => void;
  private isReady = false;
  private workerFailed = false;
  private workerError: Error | null = null;
  private disposing = false;
  private disposed = false;
  private disposeTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(options: LocalBackendTransportOptions) {
    this.storagePrefix = options.storagePrefix;
    this.seedOnly = options.seedOnly === true;
    this.persistStorage = !this.seedOnly && options.persistStorage !== false;
    this.maxPersistedSqliteDbs =
      typeof options.maxPersistedSqliteDbs === 'number' && Number.isInteger(options.maxPersistedSqliteDbs) && options.maxPersistedSqliteDbs > 0
        ? Math.min(options.maxPersistedSqliteDbs, PLATFORM_MAX_PERSISTED_SQLITE_DBS)
        : DEFAULT_MAX_PERSISTED_SQLITE_DBS;
    this.maxTotalSqliteBytes =
      typeof options.maxTotalSqliteBytes === 'number' && Number.isFinite(options.maxTotalSqliteBytes) && options.maxTotalSqliteBytes > 0
        ? Math.min(Math.floor(options.maxTotalSqliteBytes), PLATFORM_MAX_TOTAL_PERSISTED_SQLITE_BYTES)
        : DEFAULT_MAX_TOTAL_PERSISTED_SQLITE_BYTES;
    const rawSingle =
      typeof options.maxSingleSqliteBytes === 'number' && Number.isFinite(options.maxSingleSqliteBytes) && options.maxSingleSqliteBytes > 0
        ? Math.min(Math.floor(options.maxSingleSqliteBytes), PLATFORM_MAX_SINGLE_SQLITE_BYTES)
        : DEFAULT_MAX_SINGLE_SQLITE_BYTES;
    this.maxSingleSqliteBytes = Math.min(rawSingle, this.maxTotalSqliteBytes);
    this.storage = options.storage;
    this.onConsole = options.onConsole;
    this.onStatus = options.onStatus;
    this.onPersistenceChange = options.onPersistenceChange;
    this.names = new DatabaseNames(options.databases ?? [], (file) => this.hasFile(options, file));
    const useWorker = options.isolation === 'worker' && typeof Worker === 'function';
    if (this.seedOnly && !useWorker) throw new Error('DENIED');
    this.kind = useWorker ? 'local-worker' : 'local-inline';

    this.ready = new Promise<void>((resolve, reject) => {
      this.resolveReady = resolve;
      this.rejectReady = reject;
    });
    // Prevent spurious unhandled rejections if disposed before any caller awaits `this.ready`.
    this.ready.catch(() => {});

    void this.boot(options, useWorker);
  }

  private post(msg: HostToBackendMsg, transfer?: Transferable[]): void {
    if (this.disposed || this.disposing) return;
    if (this.worker) {
      if (transfer && transfer.length > 0) this.worker.postMessage(msg, transfer);
      else this.worker.postMessage(msg);
    } else if (this.inlineSession) {
      void this.inlineSession.handleMessage(msg);
    }
  }

  /** As the worker's databases look for one in the app's archive. */
  private hasFile(options: LocalBackendTransportOptions, file: string): boolean {
    if (this.seedOnly) return false;
    return Object.hasOwn(options.binaryFiles, file) || Object.hasOwn(options.textFiles, file);
  }

  private saveOf(dbKey: string): DatabaseSave {
    let save = this.saves.get(dbKey);
    if (!save) {
      const status: SqlitePersistenceStatus = { dbKey, state: 'unsaved-changes', revision: 0 };
      save = {
        generation: 0, newest: Promise.resolve(status), status, committed: null,
        revision: 0, writing: 0, size: null, unsure: false, limitTold: false,
      };
      this.saves.set(dbKey, save);
    }
    return save;
  }

  private setPersistenceStatus(save: DatabaseSave, status: SqlitePersistenceStatus): void {
    save.status = status;
    // The app is closed: what still ends is for whoever opens it next.
    if (this.disposed) return;
    try {
      this.onPersistenceChange?.(status);
    } catch {
      // Never let listener errors disrupt transport processing
    }
  }

  private async boot(options: LocalBackendTransportOptions, useWorker: boolean): Promise<void> {
    try {
      // Spawn the backend Worker immediately so its script downloads and parses
      // in parallel with loading persisted SQLite/overlay blobs from IndexedDB.
      const rawRuntime = options.runtimeUrl.replace(/\/?$/, '/');
      // Only resolve relative runtime URLs against document.baseURI when spawning a
      // dedicated Web Worker (which may live at a different script URL / blob origin).
      // Inline mode runs in the host context where browsers resolve relative fetches
      // against document.baseURI natively and Node test harnesses read local paths.
      const resolvedRuntimeUrl = (() => {
        if (!useWorker || /^[a-z][a-z0-9+.-]*:/i.test(rawRuntime)) return rawRuntime;
        const pageBase =
          typeof document !== 'undefined' && document.baseURI
            ? document.baseURI
            : typeof location !== 'undefined' && location.href && /^https?:/i.test(location.href)
              ? location.href
              : null;
        if (!pageBase) return rawRuntime;
        try {
          return new URL(rawRuntime, pageBase).href.replace(/\/?$/, '/');
        } catch {
          return rawRuntime;
        }
      })();
      let workerFailed = false;
      if (useWorker) {
        const workerUrl = options.workerUrl || `${resolvedRuntimeUrl}backend-worker.js`;
        const w = options.takeWorker?.(workerUrl) ?? startModuleWorker(workerUrl, { name: `softn-backend-${options.appId}` });
        w.addEventListener('message', (ev: MessageEvent<BackendToHostMsg>) => {
          this.handleBackendMessage(ev.data);
        });
        w.addEventListener('error', (ev) => {
          workerFailed = true;
          this.workerFailed = true;
          const err = new Error(ev.message || 'Backend Worker crashed');
          this.workerError = err;
          if (!this.isReady) {
            this.rejectReady(err);
          } else {
            this.isReady = false;
          }
          this.rejectAllPending(err);
          this.onConsole?.('error', `[backend] ${err.message}`);
        });
        this.worker = w;
      }

      const [persisted, inlineCtor] = await Promise.all([
        this.persistStorage
          ? loadPersistedBlobs(this.storagePrefix, this.storage)
          : Promise.resolve<PersistedBlobs>({ dbs: Object.create(null), dbMeta: Object.create(null) }),
        useWorker
          ? Promise.resolve(null)
          : (typeof __SOFTN_INLINE_WORKER__ === 'undefined' || __SOFTN_INLINE_WORKER__)
            ? import('./backend-runtime').then((m) => m.BackendWorkerSession)
            : Promise.reject(new Error('Backend Worker unavailable in this browser')),
      ]);

      if (this.disposed || this.disposing || workerFailed) return;
      this.names = new DatabaseNames(options.databases ?? [], (file) => this.hasFile(options, file), {
        dbs: persisted.dbs,
        meta: persisted.dbMeta,
        digest: (bytes) => bytesToHex(sha256(bytes)),
      });
      this.saves.clear();
      for (const [dbKey, bytes] of Object.entries(persisted.dbs)) {
        // A copy that no name opens is no database of the app, and does not count in its space.
        if (bytes instanceof Uint8Array && !this.names.declared.some(({ older }) => older.includes(dbKey))) {
          const meta = persisted.dbMeta[dbKey];
          const save = this.saveOf(dbKey);
          save.status = {
            dbKey,
            state: 'saved',
            revision: meta?.revision ?? 0,
            checksum: meta?.checksum,
            schemaVersion: meta?.schemaVersion,
            byteLength: bytes.byteLength,
            updatedAt: meta?.updatedAt,
          };
          save.newest = Promise.resolve(save.status);
          save.committed = save.status;
          save.committedBy = meta?.tabId;
          save.revision = save.status.revision;
          save.size = bytes.byteLength;
        }
      }
      for (const database of this.names.declared) {
        const others = DatabaseNames.undecided(database);
        if (others.length === 0) continue;
        this.onConsole?.('warn', `[backend] The database "${database.config.name}" was saved more than once, with different data: the app opens "${database.key}", and "${others.join('", "')}" is kept as it is.`);
      }
      for (const { key, files } of this.names.contested) {
        this.onConsole?.('warn', `[backend] The saved database "${key}" could be ${files.join(' or ')}: none of them goes on from it, and it is kept as it is.`);
      }
      this.unread = persisted.unread;
      if (this.unread) {
        this.onConsole?.('error', `[backend] What this app saved before could not be read (${this.unread}). It starts without it, and nothing is saved until it is opened again.`);
        for (const { key } of this.names.declared) this.notKept(this.saveOf(key), this.whyUnread());
      }
      if (persisted.cookies) {
        this.cookieJar.hydrate(persisted.cookies);
      }

      if (!useWorker && inlineCtor) {
        this.inlineSession = new inlineCtor((msg) => {
          this.handleBackendMessage(msg);
        });
      }

      this.begun = true;
      this.post({
        type: 'init',
        appId: options.appId,
        backend: options.backend,
        databases: options.databases,
        seedOnly: this.seedOnly,
        hostDigests: nativeDigest() !== undefined,
        textFiles: options.textFiles,
        binaryFiles: options.binaryFiles,
        initialPersistedDbs: persisted.dbs,
        initialPersistedMeta: persisted.dbMeta,
        initialPhpOverlay: persisted.phpOverlay,
        initialRustOverlay: persisted.rustOverlay,
        runtimeUrl: resolvedRuntimeUrl,
        engineModule: options.engineModule,
        xdbModule: options.xdbModule,
        xdbGlueUrl: options.xdbGlueUrl,
        instructionBudget: options.instructionBudget,
        maxOpenDbs: this.maxPersistedSqliteDbs,
        maxWorkspaceDbs: options.maxWorkspaceDbs,
        maxImportBytes: options.maxImportBytes,
      });
    } catch (err) {
      this.workerFailed = true;
      const error = err instanceof Error ? err : new Error(String(err));
      this.workerError = error;
      try {
        this.worker?.terminate();
      } catch {
        // ignore
      }
      this.worker = null;
      this.rejectReady(error);
    }
  }

  private finishWorkerDispose(): void {
    if (this.disposeTimer !== null) {
      clearTimeout(this.disposeTimer);
      this.disposeTimer = null;
    }
    this.disposed = true;
    this.endDisposing?.();
    this.rejectAllPending(new Error('LocalBackendTransport disposed'));
    try {
      this.worker?.terminate();
    } catch {
      // ignore
    }
    this.worker = null;
  }

  private handleBackendMessage(msg: BackendToHostMsg): void {
    if (this.disposed) return;
    if (this.disposing) {
      if (msg.type === 'disposed') {
        this.finishWorkerDispose();
        return;
      }
      // Still accept final SQLite/overlay persistence flushes emitted during graceful worker dispose.
      if (msg.type !== 'sqlite-persist' && msg.type !== 'sqlite-remove' && msg.type !== 'php-overlay-persist' && msg.type !== 'rust-overlay-persist' && msg.type !== 'overlay-not-kept') {
        return;
      }
    }
    switch (msg.type) {
      case 'ready':
        this.isReady = true;
        this.resolveReady();
        return;

      case 'status':
        this.onStatus?.(msg.status);
        return;

      case 'ws-event': {
        const handler = this.wsHandlers.get(msg.wsId);
        if (!handler) return;
        if (msg.event.type === 'close') {
          this.wsHandlers.delete(msg.wsId);
        }
        handler(msg.event);
        return;
      }

      case 'error': {
        const err = new Error(msg.message);
        if (!this.isReady) this.rejectReady(err);
        this.onConsole?.('error', `[backend] ${msg.message}`);
        return;
      }

      case 'console':
        this.onConsole?.(msg.level, msg.text);
        return;

      case 'request-trace':
        this.requestLog?.engine(msg.reqId, msg.trace);
        return;

      case 'sqlite-persist':
        if (this.persistStorage) this.keepDatabase(msg);
        return;

      case 'sqlite-unsaved': {
        if (!this.persistStorage) return;
        const save = this.saveOf(msg.dbKey);
        save.generation++;
        this.notKept(save, { state: 'unsaved-changes', code: 'snapshot-failed', error: msg.error });
        return;
      }

      case 'sqlite-remove': {
        if (!this.persistStorage) return;
        // Its writes that have not ended find it gone, and say so to those who wait for them.
        if (this.saves.has(msg.dbKey)) this.setPersistenceStatus(this.saveOf(msg.dbKey), this.removedStatus(msg.dbKey));
        const was = this.heldBefore(msg.dbKey);
        this.saves.delete(msg.dbKey);
        if (!this.unread) this.remove(msg.dbKey, was);
        return;
      }

      case 'php-overlay-persist':
        if (this.persistStorage) this.keep('php-overlay', msg.overlayJson);
        return;

      case 'rust-overlay-persist':
        if (this.persistStorage) this.keep('rust-overlay', msg.overlayJson);
        return;

      case 'overlay-not-kept':
        this.keeping.set(msg.overlay, Promise.resolve(false));
        return;

      case 'response': {
        const pending = this.pendingFetch.get(msg.reqId);
        if (!pending) return;
        this.pendingFetch.delete(msg.reqId);
        try {
          if (this.cookieJar.ingestResponseHeaders(msg.headers) && this.persistStorage) {
            this.keep('cookies', this.cookieJar.serialize());
          }
        } catch {
          // A request taken off the pending list is answered whatever its headers hold.
        }
        pending.resolve({
          status: msg.status,
          statusText: msg.statusText || statusTextFor(msg.status),
          headers: msg.headers,
          body: msg.bodyBytes,
        });
        return;
      }

      case 'rpc-reply': {
        const pending = this.pendingRpc.get(msg.reqId);
        if (!pending) return;
        this.pendingRpc.delete(msg.reqId);
        if (msg.ok) pending.resolve(msg.result);
        else pending.reject(new Error(msg.error || 'Backend RPC failed'));
        return;
      }
    }
  }

  async fetch(req: BackendHttpRequest): Promise<BackendHttpResponse> {
    await this.ready;
    if (this.disposed || this.disposing) throw new Error('LocalBackendTransport is disposed');
    if (this.workerFailed) throw this.workerError ?? new Error('Backend Worker crashed');
    const method = (req.method || 'GET').toUpperCase();
    if (!ALLOWED_BACKEND_METHODS.has(method)) {
      throw new Error(`Disallowed HTTP method: ${method}`);
    }
    const path = req.path.startsWith('/') ? req.path : `/${req.path}`;
    // eslint-disable-next-line no-control-regex
    if (path.includes('\0') || /[\u0000-\u001f\u007f]/.test(path)) {
      throw new Error('Invalid local backend request path');
    }
    const reqId = this.nextReqId++;
    const headers: Record<string, string> = Object.create(null);
    for (const [k, v] of Object.entries(req.headers ?? {})) {
      const lower = k.toLowerCase();
      // Filter forbidden/spoofed headers matching RemoteBackendTransport parity.
      if (
        !/^[a-z0-9-]+$/.test(lower) ||
        FORBIDDEN_FETCH_REQUEST_HEADERS.has(lower) ||
        lower.startsWith('sec-') ||
        lower.startsWith('proxy-') ||
        lower.startsWith('x-forwarded-') ||
        lower.startsWith('x-formlogic') ||
        /[\r\n\0]/.test(v)
      ) {
        continue;
      }
      headers[lower] = v;
    }

    // Attach container-scoped cookies strictly from VirtualCookieJar
    const jarCookie = this.cookieJar.getCookieHeader(path, true);
    if (jarCookie) {
      headers['cookie'] = jarCookie;
    }

    const bodyBytes =
      req.body === undefined
        ? undefined
        : typeof req.body === 'string'
          ? LOCAL_ENCODER.encode(req.body)
          : req.body;

    const log = this.requestLog;
    const from = log ? performance.now() : 0;
    log?.begin(reqId, method, path, req.query ?? '');
    const response = await new Promise<BackendHttpResponse>((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this.pendingFetch.delete(reqId)) {
          log?.end(reqId, null, performance.now() - from);
          reject(new Error(`Local backend request timed out after ${DEFAULT_LOCAL_FETCH_TIMEOUT_MS}ms`));
        }
      }, DEFAULT_LOCAL_FETCH_TIMEOUT_MS);
      this.pendingFetch.set(reqId, {
        resolve: (resp) => {
          clearTimeout(timer);
          log?.end(reqId, resp.status, performance.now() - from);
          resolve(resp);
        },
        reject: (err) => {
          clearTimeout(timer);
          log?.end(reqId, null, performance.now() - from);
          reject(err);
        },
      });
      this.post({
        type: 'fetch',
        reqId,
        method,
        path,
        query: req.query ?? '',
        headers,
        bodyBytes,
      });
    });
    // The worker normally answers before exporting dirty databases. A local
    // backend can explicitly wait for storage before a critical transition.
    if (this.persistStorage && response.status >= 200 && response.status < 300 &&
        response.headers.some(([name, value]) => name.toLowerCase() === 'x-softn-flush' && value === 'sqlite')) {
      await this.flushAndAck();
    }
    return response;
  }

  /** Records the app's requests until what it answers is called. One at a time: the last to ask has it. */
  recordRequests(changed: () => void): () => void {
    const log = new RequestLog(changed, this.persistStorage);
    this.requestLog = log;
    this.post({ type: 'trace', on: true });
    return () => {
      if (this.requestLog !== log) return;
      this.requestLog = null;
      if (!this.disposed) this.post({ type: 'trace', on: false });
    };
  }

  /** What the app's own databases are kept under, once it has started. */
  get declaredDatabases(): string[] {
    return this.names.declared.map(({ key }) => key);
  }

  tracedRequests(): readonly RequestTrace[] {
    return this.requestLog?.requests() ?? [];
  }

  /** Keeps what the backend has beside its databases: the files it wrote, and its cookies. */
  private keep(name: 'php-overlay' | 'rust-overlay' | 'cookies', value: string): void {
    // Files past this size are not kept: what was kept of them before stays.
    const kept = this.unread || value.length > 16 * 1024 * 1024
      ? Promise.resolve(false)
      : savePersistedBlob(`${this.storagePrefix}${name}`, value, this.storage).then(() => true, () => false);
    this.keeping.set(name, kept);
  }

  /** All the backend has, as the browser's storage is to have it: its databases, the files it wrote and its cookies. Rejects when any of it is not kept. */
  async saveAll(): Promise<void> {
    await this.flushAndAck();
    if ((await Promise.all(this.keeping.values())).includes(false)) throw new Error('This browser could not keep the files the app wrote.');
  }

  /** The newest image of a database is not kept. What the storage held before, it holds still. */
  private notKept(
    save: DatabaseSave,
    why: Pick<SqlitePersistenceStatus, 'state' | 'code' | 'error'> & { byteLength?: number }
  ): SqlitePersistenceStatus {
    const { dbKey } = save.status;
    const status: SqlitePersistenceStatus = {
      dbKey,
      revision: save.committed?.revision ?? 0,
      checksum: save.committed?.checksum,
      schemaVersion: save.committed?.schemaVersion,
      byteLength: save.committed?.byteLength,
      updatedAt: save.committed?.updatedAt,
      ...why,
    };
    save.newest = Promise.resolve(status);
    this.setPersistenceStatus(save, status);
    this.post({ type: 'sqlite-not-kept', dbKey });
    return status;
  }

  private whyUnread(): Pick<SqlitePersistenceStatus, 'state' | 'code' | 'error'> {
    return { state: 'unsaved-changes', code: 'unreadable', error: `What was saved before could not be read: ${this.unread}` };
  }

  private keepDatabase(msg: Extract<BackendToHostMsg, { type: 'sqlite-persist' }>): void {
    const { dbKey, bytes } = msg;
    const save = this.saveOf(dbKey);
    // Before anything is decided about it: whatever ends after this is about an older one.
    const generation = ++save.generation;
    if (this.unread || save.letGo) {
      this.notKept(save, {
        ...(this.unread ? this.whyUnread() : { state: 'unsaved-changes', code: 'aborted', error: NOT_WANTED }),
        byteLength: bytes.byteLength,
      });
      return;
    }
    const checksum = msg.meta?.checksum ?? '';
    const schemaVersion = msg.meta?.schemaVersion ?? 1;
    const byteLength = bytes.byteLength;
    // The image that is kept already (a CREATE TABLE IF NOT EXISTS each start runs, a row
    // set to what it was): not a save, which the app's other tabs would have to give way to.
    const already = (sum: string) => sum !== '' && !save.unsure && save.committed?.checksum === sum;
    if (save.committed && save.writing === 0 && already(checksum)) {
      save.newest = Promise.resolve(save.committed);
      if (failed(save.status)) this.setPersistenceStatus(save, save.committed);
      return;
    }
    const overLimit = (why: string) => {
      this.notKept(save, { state: 'storage-limit-reached', code: 'quota-exceeded', error: why, byteLength });
      if (save.limitTold) return;
      save.limitTold = true;
      this.onConsole?.('warn', `[backend] ${dbKey} is not saved for the next visit: ${why}`);
    };
    const maxOne = Math.min(this.maxSingleSqliteBytes, this.maxTotalSqliteBytes);
    if (byteLength > maxOne) {
      overLimit(`it is ${byteLength} bytes, over the ${maxOne} kept`);
      return;
    }
    const others = [...this.saves.values()].filter((other) => other !== save && other.size !== null);
    if (save.size === null && others.length >= this.maxPersistedSqliteDbs) {
      overLimit(`only ${this.maxPersistedSqliteDbs} databases are kept`);
      return;
    }
    const totalBytes = others.reduce((sum, other) => sum + other.size!, byteLength);
    if (totalBytes > this.maxTotalSqliteBytes) {
      overLimit(`the app's databases come to ${totalBytes} bytes, over the ${this.maxTotalSqliteBytes} kept`);
      return;
    }
    save.limitTold = false;
    save.size = byteLength;
    save.writing++;
    save.revision = Math.max(save.revision + 1, msg.meta?.revision ?? 0);
    const updatedAt = Date.now();
    const committedRevision = save.committed?.revision ?? 0;
    this.setPersistenceStatus(save, { dbKey, state: 'saving', revision: committedRevision, checksum: checksum || undefined, schemaVersion, byteLength, updatedAt });
    const supersedes = this.names.supersededBy(dbKey);
    const record: PersistedSqliteRecord = {
      format: 'softn-sqlite-v1',
      dbKey,
      revision: save.revision,
      checksum,
      schemaVersion,
      updatedAt,
      tabId: this.instanceId,
      bytes,
      ...(supersedes ? { supersedes } : {}),
      ...(msg.meta?.phpText ? { phpText: msg.meta.phpText } : {}),
    };
    save.newest = savePersistedBlob(`${this.storagePrefix}sqlite:${dbKey}`, record, this.storage, {
      expected: this.heldBefore(dbKey),
      metaKey: `${this.storagePrefix}sqlite-meta:${dbKey}`,
      already: (made) => already(made.checksum),
      wanted: () => !save.letGo,
    }).then(
      (value) => {
        save.writing--;
        // This image, or a newer one that has this one's changes in it too.
        const written = value as PersistedSqliteRecord;
        const saved: SqlitePersistenceStatus = already(written.checksum) ? save.committed! : {
          dbKey,
          state: 'saved',
          revision: written.revision,
          checksum: written.checksum,
          schemaVersion: written.schemaVersion,
          byteLength: written.bytes.byteLength,
          updatedAt: written.updatedAt,
        };
        if (this.saves.get(dbKey) !== save) return this.removedStatus(dbKey);
        if (saved !== save.committed) save.committedBy = this.instanceId;
        save.committed = saved;
        save.unsure = false;
        this.removals.delete(dbKey);
        if (generation === save.generation) this.setPersistenceStatus(save, saved);
        // A newer one is being written, or was not kept: that stands, on what the storage holds now.
        else if (save.status.revision !== saved.revision) save.status = { ...save.status, revision: saved.revision };
        return saved;
      },
      (err: unknown) => {
        save.writing--;
        if (this.saves.get(dbKey) !== save) return this.removedStatus(dbKey);
        const known = err instanceof SqlitePersistenceError ? err : null;
        const why = {
          state: known ? known.state : isQuotaError(err) ? ('storage-limit-reached' as const) : ('unsaved-changes' as const),
          code: known?.code ?? (isQuotaError(err) ? ('quota-exceeded' as const) : ('io-error' as const)),
          error: err instanceof Error ? err.message : String(err),
          byteLength,
        };
        save.unsure = true;
        if (save.writing === 0) save.size = save.committed?.byteLength ?? null;
        if (generation !== save.generation) return { ...save.status, ...why };
        const status = this.notKept(save, why);
        this.onConsole?.('warn', `[backend] Failed to persist SQLite database "${dbKey}": ${why.error}`);
        return status;
      }
    );
    const traced = this.requestLog?.saving(dbKey, byteLength);
    if (traced) void save.newest.then(traced);
  }

  /** What the storage has of a database, as far as this app knows, for its next image to take the place of. */
  private heldBefore(dbKey: string): HeldImage | null {
    const save = this.saves.get(dbKey);
    if (save?.committed) return { revision: save.committed.revision, tabId: save.committedBy, checksum: save.committed.checksum };
    // The app made it anew. If the one before could not be removed, this one takes its place.
    return this.removals.get(dbKey)?.was ?? null;
  }

  /** Removes a database from the storage. When that fails it is tried again at the next save: then only if no other tab has saved it since. */
  private remove(dbKey: string, was: HeldImage | null, again = false): void {
    const removal: { was: HeldImage | null; error?: string; done: Promise<void> } = { was: was && { ...was, mayBeGone: true }, done: Promise.resolve() };
    this.removals.set(dbKey, removal);
    const still: StillThere = (stored) => stored.tabId === this.instanceId || (was !== null && sameImage(stored, was));
    removal.done = removePersistedBlob(`${this.storagePrefix}sqlite:${dbKey}`, this.instanceId, this.storage, `${this.storagePrefix}sqlite-meta:${dbKey}`, again ? still : undefined).then(
      () => {
        if (this.removals.get(dbKey) === removal) this.removals.delete(dbKey);
      },
      (err: unknown) => {
        removal.error = err instanceof Error ? err.message : String(err);
        this.onConsole?.('warn', `[backend] The database "${dbKey}" could not be removed: ${removal.error}`);
      }
    );
  }

  private removeAgain(): void {
    // One that was made anew is written over.
    for (const [dbKey, { was, error }] of this.removals) if (error && !this.saves.has(dbKey)) this.remove(dbKey, was, true);
  }

  /**
   * Saves nothing more of these databases, for the person who goes back to the last save. Resolves
   * once nothing of them is on its way to the storage: to false when one was saved after all
   * meanwhile. That is the last save then, and they go on being saved.
   */
  private async letGo(dbKeys: readonly string[]): Promise<boolean> {
    const saves = dbKeys.map((dbKey) => this.saveOf(dbKey));
    const before = saves.map(({ committed }) => committed);
    for (const save of saves) save.letGo = true;
    await Promise.all(dbKeys.map((dbKey) => stopWriting(`${this.storagePrefix}sqlite:${dbKey}`, this.instanceId)));
    if (saves.every(({ committed }, at) => committed === before[at])) return true;
    for (const save of saves) save.letGo = false;
    this.flush();
    return false;
  }

  private removedStatus(dbKey: string): SqlitePersistenceStatus {
    return { dbKey, state: 'unsaved-changes', revision: 0, code: 'removed', error: `"${dbKey}" was removed before it was saved` };
  }

  /**
   * How the save of a database as it is now ends. When its write fails and a newer image, which
   * has the same changes in it, has come since, that one's end is the answer: once, so that an
   * app that goes on writing does not keep the save waiting.
   */
  private async saveEnds(save: DatabaseSave): Promise<SqlitePersistenceStatus> {
    const { generation } = save;
    const status = await save.newest;
    return failed(status) && status.code !== 'removed' && save.generation !== generation ? save.newest : status;
  }

  private registerPendingRpc(
    reqId: number,
    resolve: (v: unknown) => void,
    reject: (err: Error) => void,
    timeoutMs = 30_000
  ): void {
    const timer = setTimeout(() => {
      if (this.pendingRpc.delete(reqId)) {
        reject(new Error(`LocalBackendTransport RPC timed out after ${timeoutMs}ms`));
      }
    }, timeoutMs);
    this.pendingRpc.set(reqId, {
      resolve: (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      reject: (err) => {
        clearTimeout(timer);
        reject(err);
      },
    });
  }

  async seedDatabase(
    dbName: string,
    seedJson: string | Record<string, unknown>
  ): Promise<Record<string, unknown>> {
    await this.ready;
    if (this.disposed || this.disposing) throw new Error('LocalBackendTransport is disposed');
    if (this.workerFailed) throw this.workerError ?? new Error('Backend Worker crashed');
    const reqId = this.nextReqId++;
    const payload = typeof seedJson === 'string' ? seedJson : JSON.stringify(seedJson);
    return new Promise<Record<string, unknown>>((resolve, reject) => {
      this.registerPendingRpc(reqId, (v) => resolve((v ?? {}) as Record<string, unknown>), reject);
      this.post({ type: 'seed-db', reqId, dbName, seedJson: payload });
    });
  }

  async exportDatabase(dbName: string): Promise<Uint8Array | null> {
    await this.ready;
    if (this.disposed || this.disposing) return null;
    if (this.workerFailed) throw this.workerError ?? new Error('Backend Worker crashed');
    const reqId = this.nextReqId++;
    return new Promise<Uint8Array | null>((resolve, reject) => {
      this.registerPendingRpc(reqId, (v) => resolve(v instanceof Uint8Array ? v : null), reject);
      this.post({ type: 'export-db', reqId, dbName });
    });
  }

  /**
   * Return the latest acknowledged persistence status for a database, by its name or its file
   * (or of all persisted DBs, by the key each is kept under).
   */
  getPersistenceStatus(dbKey?: string): SqlitePersistenceStatus | Record<string, SqlitePersistenceStatus> | null {
    if (dbKey !== undefined) {
      try {
        return (this.saves.get(dbKey) ?? this.saves.get(this.names.resolve(dbKey)))?.status ?? null;
      } catch {
        // It could be more than one.
        return null;
      }
    }
    const out: Record<string, SqlitePersistenceStatus> = Object.create(null);
    for (const [k, save] of this.saves) out[k] = save.status;
    return out;
  }

  /**
   * Save a database (by a handle, its name or its file), or all of them, and wait until the
   * browser's storage has it: the IndexedDB transaction has completed, or Web Storage took it.
   *
   * It answers for what was committed in them when it was asked, and with a target for that one
   * only. Rejects, with `dbKeys`, when one of them is not kept: its write failed (now, or last
   * time and again now), another tab has saved it since, a transaction has it open, or it is over
   * a limit; and for a target that is no database. Saving several is several writes: one can be
   * kept and another not.
   *
   * An app that keeps nothing (a preview), and a temporary database, answer `temporary: true`.
   */
  async flushAndAck(target?: { dbKey?: string; handleId?: number }, look = false): Promise<SqlitePersistenceStatus> {
    await this.ready;
    if (this.disposed || this.disposing) throw new Error('LocalBackendTransport is disposed');
    if (this.workerFailed) throw this.workerError ?? new Error('Backend Worker crashed');
    if (target && target.dbKey === undefined && typeof target.handleId !== 'number') {
      throw new Error('A save needs the name or the handle of a database, or neither for all of them');
    }
    const reqId = this.nextReqId++;
    const ack = await new Promise<FlushAckResult>((resolve, reject) => {
      this.registerPendingRpc(reqId, (v) => resolve(v as FlushAckResult), reject);
      this.post({
        type: 'flush-ack',
        reqId,
        ...(target?.dbKey !== undefined ? { dbKey: target.dbKey } : {}),
        ...(typeof target?.handleId === 'number' ? { handleId: target.handleId } : {}),
        ...(look ? { look } : {}),
      });
    });

    if (!ack.kept || !this.persistStorage) {
      return { dbKey: ack.dbKey ?? 'app.db', state: 'saved', revision: 0, temporary: true };
    }
    // All of them as they are now, together: what is written after this is another save's.
    const others = [...this.saves.keys()].filter((key) => !ack.flushedKeys.includes(key));
    const asked = ack.dbKey !== null ? [ack.dbKey] : [...others, ...ack.flushedKeys];
    const ends = await Promise.all(
      asked.map(async (key): Promise<SqlitePersistenceStatus> => {
        const save = this.saves.get(key);
        if (save) return this.saveEnds(save);
        // Opened, and nothing was ever written in it.
        return ack.flushedKeys.includes(key) ? this.removedStatus(key) : { dbKey: key, state: 'saved', revision: 0, byteLength: 0 };
      })
    );
    // One that the app removed meanwhile is missed only by who asked for that one.
    const unsaved = ends.filter((status) => failed(status) && (ack.dbKey !== null || status.code !== 'removed'));
    for (const { dbKey, stage, error } of ack.failures) {
      if (stage === 'transaction') unsaved.push({ dbKey, state: 'unsaved-changes', revision: 0, code: 'transaction-open', error });
      if (stage === 'lost') unsaved.push({ dbKey, state: 'unsaved-changes', revision: 0, code: 'changes-lost', error });
    }
    if (ack.dbKey === null && this.removals.size > 0) {
      this.removeAgain();
      await Promise.all([...this.removals.values()].map(({ done }) => done));
      for (const [dbKey, { error }] of this.removals) {
        if (error && !this.saves.has(dbKey)) unsaved.push({ dbKey, state: 'unsaved-changes', revision: 0, code: 'io-error', error: `it could not be removed (${error})` });
      }
    }
    if (unsaved.length > 0) {
      const [first] = unsaved;
      const why = unsaved.map(({ dbKey, state, error }) => `${dbKey}: ${error || state}`).join('; ');
      throw new SqlitePersistenceError(
        first.state,
        first.code ?? (first.state === 'storage-limit-reached' ? 'quota-exceeded' : 'io-error'),
        `Not saved: ${why}`,
        unsaved.map(({ dbKey }) => dbKey)
      );
    }
    return ends[ends.length - 1] ?? { dbKey: 'app.db', state: 'saved', revision: 0 };
  }

  /** A declared database, with the keys of every copy the storage may have of it. */
  private copiesOf(name: string): { database: DeclaredDatabase; copies: string[] } {
    const database = this.names.declared.find(({ names }) => names.includes(normalizeDbKey(name).key));
    if (!database) throw new Error(`The app has no database "${name}"`);
    return { database, copies: [database.key, ...(database.apart ? [database.apart] : []), ...database.older] };
  }

  /** The names of the databases with copies that differ, which nobody has chosen between. */
  get undecidedDatabases(): string[] {
    return this.names.declared.filter((database) => DatabaseNames.undecided(database).length > 0).map(({ config }) => config.name);
  }

  /** Its copies of the app's databases, for a host to show and to choose from. Once it has started. */
  get databaseVersions(): DatabaseVersions {
    return {
      undecided: this.undecidedDatabases,
      list: () => this.listDatabaseVersions(),
      export: (name, dbKey) => this.exportDatabaseVersion(name, dbKey),
      recover: (name, dbKey, options) => this.recoverDatabase(name, dbKey, options),
      letGo: (dbKeys) => this.letGo(dbKeys),
    };
  }

  /**
   * Every copy the storage has of the app's databases. There is more than one of a database that
   * an older SoftN saved under two names, or that the app has called something else before.
   */
  async listDatabaseVersions(): Promise<DatabaseVersion[]> {
    await this.ready;
    if (!this.persistStorage) return [];
    const versions: DatabaseVersion[] = [];
    for (const { config } of this.names.declared) {
      const { database, copies } = this.copiesOf(config.name);
      const images = await keptImages(this.storagePrefix, copies, this.storage);
      const chosen = images.get(database.key)?.supersedes ?? {};
      for (const [dbKey, { revision, updatedAt, bytes, checksum }] of images) {
        const digest = bytesToHex(sha256(bytes));
        versions.push({
          name: config.name,
          dbKey,
          current: dbKey === database.key || dbKey === database.apart,
          setAside: database.superseded.includes(dbKey) || chosen[dbKey] === digest,
          sound: !checksum || checksum === digest,
          revision,
          byteLength: bytes.byteLength,
          ...(updatedAt ? { updatedAt } : {}),
        });
      }
    }
    return versions;
  }

  /** The bytes of one of those copies, as it was saved. */
  async exportDatabaseVersion(name: string, dbKey: string): Promise<Uint8Array> {
    await this.ready;
    const image = (await keptImages(this.storagePrefix, this.copiesOf(name).copies, this.storage)).get(dbKey);
    if (!image) throw new Error(`There is no copy "${dbKey}" of the database "${name}"`);
    return image.bytes;
  }

  /**
   * Go on from one of those copies: the next time the app is opened every name of the database
   * means that one. All of them stay as they are, and another can be chosen later.
   *
   * What the app has changed in this database is saved first, and when that cannot be, nothing
   * is chosen, unless `leaveUnsaved`. What it changes in any of the copies after this, here or
   * in another tab that has it open, is not saved, and says so: the choice would be undone.
   */
  async recoverDatabase(name: string, dbKey: string, options: { leaveUnsaved?: boolean } = {}): Promise<void> {
    await this.ready;
    const { database, copies } = this.copiesOf(name);
    if (!this.persistStorage || !copies.includes(dbKey)) throw new Error(`There is no copy "${dbKey}" of the database "${name}"`);
    for (const opened of options.leaveUnsaved ? [] : [database.key, database.apart]) {
      if (opened && this.saves.has(opened)) await this.flushAndAck({ dbKey: opened });
    }
    await keptImages(this.storagePrefix, copies, this.storage, (images) => {
      if (!images.has(dbKey)) throw new Error(`There is no copy "${dbKey}" of the database "${name}"`);
      // Each is this choice's now, one revision on: whoever has it open does not write over it.
      return [...images.values()].map((image): PersistedSqliteRecord => {
        const { [dbKey]: _chosen, ...supersedes } = { ...image.supersedes };
        for (const [other, { bytes }] of images) {
          if (image.dbKey === dbKey && other !== dbKey) supersedes[other] = bytesToHex(sha256(bytes));
        }
        return { ...image, revision: image.revision + 1, tabId: `${this.instanceId}-choice`, supersedes };
      });
    });
  }

  async sqliteOp(
    op: SqliteOpName,
    args: unknown[]
  ): Promise<unknown> {
    await this.ready;
    if (this.disposed || this.disposing) throw new Error('LocalBackendTransport is disposed');
    if (this.workerFailed) throw this.workerError ?? new Error('Backend Worker crashed');
    if (op === 'flush') {
      const arg0 = args[0];
      return this.flushAndAck(arg0 === undefined || arg0 === null ? undefined : typeof arg0 === 'number' ? { handleId: arg0 } : { dbKey: String(arg0) });
    }
    if (op === 'persistence_status') {
      const arg0 = args[0];
      if (typeof arg0 === 'string' && arg0) return this.getPersistenceStatus(arg0);
      if (typeof arg0 === 'number') {
        return this.flushAndAck({ handleId: arg0 }, true).catch((error: unknown) => {
          if (!(error instanceof SqlitePersistenceError) || !error.dbKeys[0]) return null;
          const [dbKey] = error.dbKeys;
          const status = this.getPersistenceStatus(dbKey);
          return error.code === 'changes-lost' ? { ...status, dbKey, state: error.state, code: error.code, error: error.message } : status;
        });
      }
      return this.getPersistenceStatus();
    }
    const reqId = this.nextReqId++;
    const transfer: Transferable[] = [];
    const preparedArgs = args.map((a) => {
      if (
        this.worker &&
        a instanceof Uint8Array &&
        a.buffer instanceof ArrayBuffer &&
        a.byteOffset === 0 &&
        a.byteLength === a.buffer.byteLength
      ) {
        const copy = a.slice();
        transfer.push(copy.buffer);
        return copy;
      }
      return a;
    });
    return new Promise<unknown>((resolve, reject) => {
      this.registerPendingRpc(reqId, resolve, reject);
      this.post({ type: 'sqlite-op', reqId, op, args: preparedArgs }, transfer);
    });
  }

  openWebSocket(
    rawPath: string,
    protocols: string[],
    onEvent: (event: BackendWsEvent) => void
  ): BackendWsHandle {
    const wsId = `ws-${this.nextWsId++}`;
    const qIdx = rawPath.indexOf('?');
    const pathname = (qIdx >= 0 ? rawPath.slice(0, qIdx) : rawPath) || '/';
    const cleanPath = pathname.startsWith('/') ? pathname : `/${pathname}`;
    const query = qIdx >= 0 ? rawPath.slice(qIdx + 1) : '';
    // eslint-disable-next-line no-control-regex
    if (cleanPath.includes('\0') || /[\u0000-\u001f\u007f]/.test(cleanPath) || /[\u0000-\u001f\u007f]/.test(query)) {
      queueMicrotask(() => {
        onEvent({ type: 'error', message: 'Invalid local WebSocket path' });
        onEvent({ type: 'close', code: 1008, reason: 'Invalid path', wasClean: false });
      });
      return { send() {}, close() {} };
    }
    const headers: Record<string, string> = {};
    const jarCookie = this.cookieJar.getCookieHeader(cleanPath, true);
    if (jarCookie) headers['cookie'] = jarCookie;

    this.wsHandlers.set(wsId, onEvent);
    // A socket is open while its handler is registered: closed by the app, by the backend, or
    // with every other socket when the transport ends (`rejectAllPending`), it has had its
    // close, and is given no second one.
    const live = () => this.wsHandlers.get(wsId) === onEvent;

    const openNow = () => {
      if (!live()) return;
      if (this.disposed || this.disposing) {
        this.wsHandlers.delete(wsId);
        onEvent({ type: 'close', code: 1001, reason: 'LocalBackendTransport disposed', wasClean: false });
        return;
      }
      this.post({
        type: 'ws-open',
        wsId,
        path: cleanPath,
        query,
        headers,
        protocols: protocols.slice(),
      });
    };
    if (this.isReady) {
      openNow();
    } else {
      void this.ready.then(openNow, (err) => {
        if (!live()) return;
        this.wsHandlers.delete(wsId);
        onEvent({ type: 'error', message: err instanceof Error ? err.message : String(err) });
        onEvent({ type: 'close', code: 1006, reason: 'Backend failed to start', wasClean: false });
      });
    }

    return {
      send: (data: string | Uint8Array) => {
        if (this.disposed || this.disposing || !live()) return;
        if (typeof data === 'string') {
          this.post({ type: 'ws-send', wsId, data, binary: false });
        } else {
          // Encode in 32 KiB chunks to avoid allocating millions of single-byte strings on the main thread.
          const chunks: string[] = [];
          for (let off = 0; off < data.byteLength; off += 32768) {
            const end = Math.min(data.byteLength, off + 32768);
            let s = '';
            for (let i = off; i < end; i++) s += HEX_TABLE[data[i]];
            chunks.push(s);
          }
          this.post({ type: 'ws-send', wsId, data: chunks.join(''), binary: true });
        }
      },
      close: (code?: number, reason?: string) => {
        if (!live()) return;
        this.wsHandlers.delete(wsId);
        if (!this.disposed && !this.disposing) {
          this.post({ type: 'ws-close', wsId, code: code ?? 1000, reason: reason ?? '' });
        }
      },
    };
  }

  private rejectAllPending(err: Error): void {
    for (const p of this.pendingFetch.values()) p.reject(err);
    this.pendingFetch.clear();
    for (const p of this.pendingRpc.values()) p.reject(err);
    this.pendingRpc.clear();
    for (const handler of this.wsHandlers.values()) {
      try {
        handler({ type: 'close', code: 1001, reason: err.message, wasClean: false });
      } catch {
        // ignore
      }
    }
    this.wsHandlers.clear();
  }

  /** Request immediate flush of any debounced SQLite / VFS overlay writes to IndexedDB. */
  flush(): void {
    if (this.disposed || this.disposing) return;
    this.removeAgain();
    this.post({ type: 'flush' });
  }

  dispose(): void {
    if (this.disposed || this.disposing) return;
    this.removeAgain();
    const disposeErr = new Error('LocalBackendTransport disposed');
    // Flush inline session BEFORE marking disposed so final sqlite-persist messages save cleanly.
    try {
      this.inlineSession?.dispose();
    } catch {
      // ignore
    }
    this.inlineSession = null;
    this.disposing = true;
    // Also before it is ready: it saves what it began the app's databases with.
    const mayHaveUnsaved = this.begun && !this.workerFailed && this.persistStorage;
    if (!this.isReady) {
      this.rejectReady(disposeErr);
    }
    this.cookieJar.clear();
    this.rejectAllPending(disposeErr);
    if (this.worker && this.seedOnly) {
      // Revocation/reset must stop a running request immediately. Nothing
      // from this run is allowed to survive or needs a final storage flush.
      this.finishWorkerDispose();
    } else if (this.worker) {
      if (mayHaveUnsaved) {
        const disposing = disposingTransports.get(this.storagePrefix) ?? new Set<Promise<void>>();
        disposingTransports.set(this.storagePrefix, disposing);
        const ended = new Promise<void>((resolve) => {
          this.endDisposing = resolve;
        });
        disposing.add(ended);
        void ended.then(() => {
          disposing.delete(ended);
          if (disposing.size === 0) disposingTransports.delete(this.storagePrefix);
        });
      }
      // Give the backend worker a brief window to flush debounced SQLite/VFS writes
      // and reply with `{ type: 'disposed' }` before forcefully terminating it.
      try {
        this.worker.postMessage({ type: 'dispose' } satisfies HostToBackendMsg);
        this.disposeTimer = setTimeout(() => this.finishWorkerDispose(), 500);
      } catch {
        this.finishWorkerDispose();
      }
    } else {
      this.disposed = true;
    }
  }
}
