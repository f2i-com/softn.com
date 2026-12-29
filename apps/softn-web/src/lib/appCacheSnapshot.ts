/**
 * A build's stored data as a file: the export, the checked read of one, and
 * an import that is whole or not at all, across a crash as well.
 * Re-exported by ./appCache.
 */

import type { CachedApp } from './appCacheDb';
import {
  appDataStores,
  captureAppStorageBackup,
  clearContainerIndexedDb,
  containerStoragePrefix,
  describeError,
  keysWithPrefix,
  readContainerIndexedDb,
  removeAppDataAsync,
  restoreAppStorageBackup,
  storeKeys,
  writeContainerIndexedDb,
  type AppDataStore,
  type DataTransferResult,
} from './appCacheStorage';

// ── Portable data ────────────────────────────────────────────────────
//
// A build's state, as a file: to keep, to move to another browser, to put
// back after an update went wrong. The file names the build it came from,
// and importing it is whole or not at all — a corrupt file, or a write that
// fails part way, leaves the build's data exactly as it was, and so does a
// browser that dies part way, which the journal below is for. What must
// never happen is a failed import quietly turning into an empty app.

const APP_DATA_FORMAT = 'softn-app-data';
/**
 * Format 1 carried the XDB records alone, as `entries`. Format 2 carries both
 * stores, each under its name in `stores`; a format-1 file is read as records
 * with no saved keys, which is exactly what it was.
 */
const APP_DATA_VERSION = 2;

export interface SerializedContainerData {
  session?: unknown;
  /** SQLite/overlay blobs keyed relative to `containerStoragePrefix(origin)`, with Uint8Array fields encoded as base64. */
  sqliteBlobs?: Array<[string, unknown]>;
  /** Guest IndexedDB parts keyed by suffix path segments relative to `containerStoragePrefix(origin)`. */
  idbParts?: Array<[string[], unknown]>;
}

export interface AppDataSnapshot {
  format: typeof APP_DATA_FORMAT;
  version: typeof APP_DATA_VERSION;
  app: { name: string; version: string; origin: string };
  exportedAt: number;
  /** Every key of each store, with the store's prefix removed, and its value as stored. */
  stores: Record<AppDataStore, Record<string, string>>;
  /** Optional v2 container IndexedDB state (SQLite databases, guest IndexedDB parts, session). */
  container?: SerializedContainerData;
}

/** How many keys a snapshot holds, across its stores. */
export function snapshotEntryCount(snapshot: Pick<AppDataSnapshot, 'stores' | 'container'>): number {
  const localCount = Object.values(snapshot.stores).reduce((n, entries) => n + Object.keys(entries).length, 0);
  const c = snapshot.container;
  const containerCount =
    (c?.sqliteBlobs?.length ?? 0) + (c?.idbParts?.length ?? 0) + (c?.session !== undefined ? 1 : 0);
  return localCount + containerCount;
}

/**
 * What a snapshot holds, as a person counts it: the live records in its
 * collections and the values the app keeps for itself. Its keys, which the
 * notices counted, said "3 stored records" of an app with 300 notes: XDB
 * keeps a whole collection under one key, beside notes of its own.
 */
export function snapshotCounts(snapshot: Pick<AppDataSnapshot, 'stores' | 'container'>): { records: number; values: number; databases?: number } {
  let records = 0;
  for (const [key, value] of Object.entries(snapshot.stores.xdb ?? {})) {
    // The store's own notes (`xdb:<origin>::<name>`), not a collection.
    if (key.startsWith(':')) continue;
    try {
      const list: unknown = JSON.parse(value);
      if (Array.isArray(list)) records += list.filter((r) => r && typeof r === 'object' && !(r as { deleted?: unknown }).deleted).length;
    } catch {
      // Counted as none; an import checks the records it takes.
    }
  }
  const c = snapshot.container;
  const databases = c?.sqliteBlobs?.filter(([k]) => k.startsWith('sqlite:')).length ?? 0;
  const idbCount = c?.idbParts?.length ?? 0;
  return {
    records,
    values: Object.keys(snapshot.stores.local ?? {}).length + idbCount,
    ...(databases > 0 ? { databases } : {}),
  };
}

/** The counts in words: "300 records and 2 saved values", "1 record". */
export function describeSnapshotCounts(counts: { records: number; values: number; databases?: number }): string {
  const rec = `${counts.records} ${counts.records === 1 ? 'record' : 'records'}`;
  const base =
    counts.values > 0
      ? `${rec} and ${counts.values} saved ${counts.values === 1 ? 'value' : 'values'}`
      : rec;
  if (counts.databases && counts.databases > 0) {
    return `${base}, plus ${counts.databases} ${counts.databases === 1 ? 'database' : 'databases'}`;
  }
  return base;
}

function bytesToBase64Snap(bytes: Uint8Array): string {
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

function base64ToBytesSnap(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function serializeBlobValue(v: unknown): unknown {
  if (v instanceof Uint8Array) {
    return { __softnBytesBase64: bytesToBase64Snap(v) };
  }
  if (v && typeof v === 'object' && !Array.isArray(v)) {
    const rec = v as Record<string, unknown>;
    if (rec.bytes instanceof Uint8Array) {
      const { bytes, ...rest } = rec;
      return { ...rest, __softnRecordBytesBase64: bytesToBase64Snap(bytes) };
    }
  }
  return v;
}

function deserializeBlobValue(v: unknown): unknown {
  if (v && typeof v === 'object' && !Array.isArray(v)) {
    const rec = v as Record<string, unknown>;
    if (typeof rec.__softnBytesBase64 === 'string') {
      return base64ToBytesSnap(rec.__softnBytesBase64);
    }
    if (typeof rec.__softnRecordBytesBase64 === 'string') {
      const { __softnRecordBytesBase64, ...rest } = rec;
      return { ...rest, bytes: base64ToBytesSnap(__softnRecordBytesBase64) };
    }
  }
  return v;
}

/** Full async export including both localStorage and v2 container IndexedDB (SQLite, IDB, session). */
export async function exportAppDataAsync(
  app: Pick<CachedApp, 'name' | 'version' | 'origin'>,
  now = Date.now()
): Promise<AppDataSnapshot | null> {
  const base = exportAppData(app, now);
  if (!base || !app.origin) return base;
  try {
    const prefix = containerStoragePrefix(app.origin);
    const idb = await readContainerIndexedDb(prefix);
    const sqliteBlobs: Array<[string, unknown]> = idb.blobs.map(([k, v]) => {
      const ks = String(k);
      const rel = ks.startsWith(prefix) ? ks.slice(prefix.length) : ks;
      return [rel, serializeBlobValue(v)];
    });
    const idbParts: Array<[string[], unknown]> = idb.idbParts
      .filter(([k]) => Array.isArray(k))
      .map(([k, v]) => {
        const arr = (k as unknown[]).map((seg) => String(seg));
        return [arr[0] === prefix ? arr.slice(1) : arr, v];
      });
    if (idb.session !== undefined || sqliteBlobs.length > 0 || idbParts.length > 0) {
      base.container = {
        ...(idb.session !== undefined ? { session: idb.session } : {}),
        ...(sqliteBlobs.length > 0 ? { sqliteBlobs } : {}),
        ...(idbParts.length > 0 ? { idbParts } : {}),
      };
    }
  } catch {
    // IndexedDB unavailable; return localStorage snapshot
  }
  return base;
}

/** This build's state as a snapshot, or null where the build has no identity or storage is unreadable. */
export function exportAppData(app: Pick<CachedApp, 'name' | 'version' | 'origin'>, now = Date.now()): AppDataSnapshot | null {
  if (!app.origin) return null;
  const stores: AppDataSnapshot['stores'] = { xdb: {}, local: {} };
  try {
    for (const entry of appDataStores(app.origin)) {
      for (const key of storeKeys(entry)) {
        const value = localStorage.getItem(key);
        if (value !== null) stores[entry.store][key.slice(entry.prefix.length)] = value;
      }
    }
  } catch {
    return null;
  }
  return {
    format: APP_DATA_FORMAT,
    version: APP_DATA_VERSION,
    app: { name: app.name, version: app.version, origin: app.origin },
    exportedAt: now,
    stores,
  };
}

export type SnapshotRead = { ok: true; snapshot: AppDataSnapshot } | { ok: false; error: string };

/** The keys of one store, checked: names that can be stored, values that are stored text. */
function readEntries(value: unknown, what: string): { ok: true; entries: Record<string, string> } | { ok: false; error: string } {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return { ok: false, error: `The export holds no ${what}.` };
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (!key || key.split('').some((c) => c.charCodeAt(0) < 32)) return { ok: false, error: 'The export has a record with an unusable name.' };
    if (typeof entry !== 'string') return { ok: false, error: `The export's record "${key}" is not stored text; the file is corrupt.` };
  }
  return { ok: true, entries: value as Record<string, string> };
}

/**
 * A file that claims to be an export, checked before anything is touched.
 * Every refusal says what was wrong; none of them is silent.
 */
export function readAppDataSnapshot(text: string): SnapshotRead {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { ok: false, error: 'The file is not JSON, so it is not a SoftN data export.' };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, error: 'The file does not hold a SoftN data export.' };
  }
  const s = parsed as Record<string, unknown>;
  if (s.format !== APP_DATA_FORMAT) return { ok: false, error: 'The file is not a SoftN data export.' };
  if (typeof s.version !== 'number') return { ok: false, error: 'The export does not say which format it is in.' };
  if (s.version > APP_DATA_VERSION) {
    return { ok: false, error: `This export was made by a newer runtime (format ${s.version}) and cannot be read here.` };
  }
  if (s.version !== 1 && s.version !== APP_DATA_VERSION) {
    return { ok: false, error: `This export's format (${s.version}) is not one this runtime reads.` };
  }
  const app = s.app as Record<string, unknown> | undefined;
  if (!app || typeof app !== 'object' || typeof app.name !== 'string' || typeof app.version !== 'string' || typeof app.origin !== 'string' || !app.origin) {
    return { ok: false, error: 'The export does not say which app it came from.' };
  }
  let stores: AppDataSnapshot['stores'];
  if (s.version === 1) {
    const xdb = readEntries(s.entries, 'records');
    if (!xdb.ok) return xdb;
    stores = { xdb: xdb.entries, local: {} };
  } else {
    const holder = s.stores;
    if (!holder || typeof holder !== 'object' || Array.isArray(holder)) return { ok: false, error: 'The export holds no records.' };
    const xdb = readEntries((holder as Record<string, unknown>).xdb ?? {}, 'records');
    if (!xdb.ok) return xdb;
    const local = readEntries((holder as Record<string, unknown>).local ?? {}, 'saved keys');
    if (!local.ok) return local;
    stores = { xdb: xdb.entries, local: local.entries };
  }
  let container: SerializedContainerData | undefined;
  if (s.container !== undefined) {
    if (!s.container || typeof s.container !== 'object' || Array.isArray(s.container)) {
      return { ok: false, error: 'The export has a corrupt container data section.' };
    }
    const rawC = s.container as Record<string, unknown>;
    const parsedC: SerializedContainerData = {};
    if (rawC.session !== undefined) parsedC.session = rawC.session;
    if (rawC.sqliteBlobs !== undefined) {
      if (!Array.isArray(rawC.sqliteBlobs) || !rawC.sqliteBlobs.every((e) => Array.isArray(e) && e.length === 2 && typeof e[0] === 'string' && e[0].length > 0)) {
        return { ok: false, error: 'The export has corrupt SQLite database entries.' };
      }
      parsedC.sqliteBlobs = rawC.sqliteBlobs as Array<[string, unknown]>;
    }
    if (rawC.idbParts !== undefined) {
      if (!Array.isArray(rawC.idbParts) || !rawC.idbParts.every((e) => Array.isArray(e) && e.length === 2 && Array.isArray(e[0]) && e[0].every((seg: unknown) => typeof seg === 'string'))) {
        return { ok: false, error: 'The export has corrupt IndexedDB entries.' };
      }
      parsedC.idbParts = rawC.idbParts as Array<[string[], unknown]>;
    }
    container = parsedC;
  }
  return {
    ok: true,
    snapshot: {
      format: APP_DATA_FORMAT,
      version: APP_DATA_VERSION,
      app: { name: app.name, version: app.version, origin: app.origin },
      exportedAt: typeof s.exportedAt === 'number' ? s.exportedAt : 0,
      stores,
      ...(container ? { container } : {}),
    },
  };
}

/**
 * Where an interrupted import leaves what it was replacing, so the next
 * start can put it back. One key per import in flight; see
 * recoverInterruptedImports.
 */
const RESTORE_JOURNAL_PREFIX = 'softn-web:restore:';

interface RestoreJournal {
  /** The prefixes being replaced: everything under them is the import's, or nothing is. */
  prefixes: string[];
  /** Every key under those prefixes before the import, with its value. */
  previous: Array<[string, string]>;
  at: number;
}

/**
 * Replace everything under each prefix with the given entries, whole or not
 * at all — including across a crash.
 *
 * Rolling back from an in-memory copy handles a write that throws, and
 * nothing else: a tab killed between removing the old keys and finishing
 * the new ones used to leave a build with some of neither. So the old keys
 * are written to a journal in storage first. If the journal cannot be
 * written — quota, usually — nothing has been touched and the import is
 * refused. If the browser dies after it, the next start finds the journal
 * and puts the old keys back (recoverInterruptedImports); if a write fails
 * here, the same is done at once. Only once every new key is in place does
 * the journal go, and with it the last way to see the old state.
 */
function replaceStorageRuns(
  runs: Array<{ prefix: string; entries: Record<string, string>; owns?: (key: string) => boolean }>
): DataTransferResult {
  const result: DataTransferResult = {
    ok: false,
    copied: 0,
    total: runs.reduce((n, run) => n + Object.keys(run.entries).length, 0),
    skipped: 0,
  };
  let previous: Array<[string, string]>;
  try {
    previous = runs.flatMap((run) =>
      storeKeys({ prefix: run.prefix, owns: run.owns ?? (() => true) }).map((key) => [key, localStorage.getItem(key) ?? ''] as [string, string])
    );
  } catch (err) {
    result.error = `Stored data could not be read: ${describeError(err)}`;
    return result;
  }

  const journalKey = `${RESTORE_JOURNAL_PREFIX}${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  const journal: RestoreJournal & { keys?: string[] } = {
    prefixes: runs.map((run) => run.prefix),
    keys: runs.flatMap((run) =>
      Object.keys(run.entries)
        .filter((suffix) => !run.owns || run.owns(suffix))
        .map((suffix) => run.prefix + suffix)
    ),
    previous,
    at: Date.now(),
  };
  try {
    localStorage.setItem(journalKey, JSON.stringify(journal));
  } catch (err) {
    result.error = `Nothing was changed: there is no room to keep a copy of the data being replaced, which an import needs so it can be undone. ${describeError(err)}`;
    return result;
  }

  const written: string[] = [];
  const restore = (): void => {
    for (const key of written) {
      try {
        localStorage.removeItem(key);
      } catch {
        // Nothing more to do for a key that will not go.
      }
    }
    for (const [key, value] of previous) {
      try {
        localStorage.setItem(key, value);
      } catch {
        // The old value fitted before the import began; if it does not now,
        // the journal still holds it for the next start.
        return;
      }
    }
    try {
      localStorage.removeItem(journalKey);
    } catch {
      // Left in place, the journal is replayed at the next start: harmless.
    }
  };
  try {
    for (const [key] of previous) localStorage.removeItem(key);
    for (const { prefix, entries, owns } of runs) {
      for (const [suffix, value] of Object.entries(entries)) {
        if (owns && !owns(suffix)) {
          result.skipped += 1;
          continue;
        }
        const key = prefix + suffix;
        localStorage.setItem(key, value);
        written.push(key);
        result.copied += 1;
      }
    }
  } catch (err) {
    restore();
    result.copied = 0;
    result.error = `Stored data could not be written: ${describeError(err)}`;
    return result;
  }
  try {
    localStorage.removeItem(journalKey);
  } catch {
    // Removing frees space and does not fail in practice. If it ever did,
    // the next start would put the old keys back over the new ones, which
    // is the wrong answer but a complete one; see recoverInterruptedImports.
  }
  result.ok = true;
  return result;
}

/**
 * Replace everything under `prefix` with `entries`, whole or not at all.
 * The one-prefix form of replaceStorageRuns.
 */
export function replaceStorageKeys(prefix: string, entries: Record<string, string>): DataTransferResult {
  return replaceStorageRuns([{ prefix, entries }]);
}

/**
 * Finish what an interrupted import left, once, before any app opens: every
 * journal still in storage names an import that did not reach its end, and
 * the keys it holds are the state the build had before it. Those go back,
 * the import's partial keys go, and the journal goes. Returns how many
 * builds were put back.
 */
export function recoverInterruptedImports(): number {
  let recovered = 0;
  let journals: string[];
  try {
    journals = keysWithPrefix(RESTORE_JOURNAL_PREFIX);
  } catch {
    return 0;
  }
  for (const journalKey of journals) {
    try {
      const journal = JSON.parse(localStorage.getItem(journalKey) ?? 'null') as (RestoreJournal & { keys?: string[] }) | null;
      if (!journal || !Array.isArray(journal.prefixes) || !Array.isArray(journal.previous)) {
        localStorage.removeItem(journalKey);
        continue;
      }
      if (Array.isArray(journal.keys)) {
        for (const key of journal.keys) {
          if (typeof key === 'string' && key) localStorage.removeItem(key);
        }
      } else {
        for (const prefix of journal.prefixes) {
          if (typeof prefix !== 'string' || !prefix) continue;
          for (const key of keysWithPrefix(prefix)) localStorage.removeItem(key);
        }
      }
      for (const entry of journal.previous) {
        if (Array.isArray(entry) && typeof entry[0] === 'string' && typeof entry[1] === 'string') {
          localStorage.setItem(entry[0], entry[1]);
        }
      }
      localStorage.removeItem(journalKey);
      recovered += 1;
      console.warn('[SoftN Web] An import of app data was interrupted; the data it was replacing has been put back.');
    } catch (err) {
      console.warn('[SoftN Web] Could not finish recovering an interrupted import:', err);
    }
  }
  return recovered;
}

/**
 * Put a snapshot's state into a build, replacing what it has, in both
 * stores. A snapshot from a different build is refused unless the caller
 * says the person importing it knows — the file names the build it came
 * from, and the runtime cannot tell whether two builds are related; only
 * they can.
 */
export function importAppData(
  snapshot: AppDataSnapshot,
  app: Pick<CachedApp, 'origin'>,
  options: { allowDifferentApp?: boolean } = {}
): DataTransferResult {
  const total = snapshotEntryCount(snapshot);
  if (!app.origin) {
    return { ok: false, copied: 0, total, skipped: 0, code: 'NO_IDENTITY', error: 'This build has no identity to import data into.' };
  }
  if (snapshot.app.origin !== app.origin && !options.allowDifferentApp) {
    return {
      ok: false,
      copied: 0,
      total,
      skipped: 0,
      code: 'DIFFERENT_APP',
      error: `This data was exported from "${snapshot.app.name}" v${snapshot.app.version}, a different build.`,
    };
  }
  return replaceStorageRuns(appDataStores(app.origin).map(({ store, prefix, owns }) => ({ prefix, owns, entries: snapshot.stores[store] ?? {} })));
}

/**
 * Full async import replacing both localStorage and v2 container IndexedDB (SQLite, IDB, session)
 * atomically with rollback via `captureAppStorageBackup` if any write fails.
 */
export async function importAppDataAsync(...of: Parameters<typeof importAll>): Promise<DataTransferResult> {
  // Not under a copy of the app that is answering another one just now.
  const { undisturbed } = await import('../connections/hold');
  return undisturbed([of[1].origin], () => importAll(...of));
}

async function importAll(
  snapshot: AppDataSnapshot,
  app: Pick<CachedApp, 'origin'>,
  options: { allowDifferentApp?: boolean } = {}
): Promise<DataTransferResult> {
  const total = snapshotEntryCount(snapshot);
  if (!app.origin) {
    return { ok: false, copied: 0, total, skipped: 0, code: 'NO_IDENTITY', error: 'This build has no identity to import data into.' };
  }
  if (snapshot.app.origin !== app.origin && !options.allowDifferentApp) {
    return {
      ok: false,
      copied: 0,
      total,
      skipped: 0,
      code: 'DIFFERENT_APP',
      error: `This data was exported from "${snapshot.app.name}" v${snapshot.app.version}, a different build.`,
    };
  }
  const prefix = containerStoragePrefix(app.origin);
  // Pre-decode and validate every container SQLite blob before mutating localStorage or IDB
  // so corrupt base64 fails cleanly without wiping existing user data.
  let decodedBlobs: Array<[IDBValidKey, unknown]> = [];
  let decodedIdbParts: Array<[IDBValidKey, unknown]> = [];
  try {
    const c = snapshot.container;
    if (c) {
      decodedBlobs = (c.sqliteBlobs ?? []).map(([rel, v]) => [
        `${prefix}${rel}`,
        deserializeBlobValue(v),
      ]);
      decodedIdbParts = (c.idbParts ?? []).map(([segs, v]) => [
        [prefix, ...segs],
        v,
      ]);
    }
  } catch (err) {
    return {
      ok: false,
      copied: 0,
      total,
      skipped: 0,
      error: `The export contains corrupt binary database data: ${describeError(err)}`,
    };
  }
  let backup: Awaited<ReturnType<typeof captureAppStorageBackup>>;
  try {
    backup = await captureAppStorageBackup(app.origin, { strict: true });
  } catch (err) {
    return {
      ok: false,
      copied: 0,
      total,
      skipped: 0,
      error: `Nothing was changed: existing app data could not be backed up before import (${describeError(err)}).`,
    };
  }
  const localRes = importAppData(snapshot, app, options);
  if (!localRes.ok) return localRes;
  try {
    await clearContainerIndexedDb(prefix);
    const c = snapshot.container;
    if (c) {
      const expectedWrites = (c.session !== undefined ? 1 : 0) + decodedBlobs.length + decodedIdbParts.length;
      if (expectedWrites > 0) {
        const written = await writeContainerIndexedDb(prefix, c.session, decodedBlobs, decodedIdbParts);
        if (written < expectedWrites) {
          throw new Error('Could not write all container database entries to IndexedDB.');
        }
      }
    }
    return { ...localRes, total };
  } catch (err) {
    await removeAppDataAsync(app.origin);
    await restoreAppStorageBackup(backup);
    return {
      ok: false,
      copied: 0,
      total,
      skipped: 0,
      error: describeError(err),
    };
  }
}
