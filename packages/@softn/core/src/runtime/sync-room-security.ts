/**
 * Which key a sync room is opened with, decided in one place.
 *
 * `db.startSync(room, options)` reaches the sync layer from four places: the
 * script runtime's db namespace, the renderer's xdb helpers (also the path
 * the saved-room resume and `<data>` blocks take), the worker runtime (which
 * delegates to the namespace) and the async host-call surface. Each used to
 * decide for itself whether the room was "shared" — a room-derived password
 * every peer can compute — or private, and two of them disagreed: the
 * namespace remembered a per-app flag (`xdb-sync-shared:<appId>`) that, once
 * any shared room had been started, silently made every later room in that
 * app shared for the life of the browser profile, while the renderer never
 * read it for an explicit call and never wrote it. Two peers of one app
 * could sit in the same room with different keys and never meet (core audit
 * 2.1 / 2.3).
 *
 * The rule now, applied by every path through `applyRoomSecurity`:
 *
 * 1. `options.sharedRoom` or the legacy `options.noEncrypt` makes the room
 *    shared for this call, as before.
 * 2. A room that was started shared stays shared when it is started again
 *    without options — after a reload, or by the host's saved-room resume —
 *    because the flag is now remembered PER ROOM
 *    (`xdb-sync-shared:<appId>:<room>`). `stopSync(room)` forgets it, so a
 *    room the app stops can be reopened private; stopping every room forgets
 *    all of them.
 * 3. The legacy per-app flag is still read, but it applies to the app's saved
 *    room only (`xdb-sync-active-room:<appId>`), which is the room it was
 *    written for by hosts that set up a shared room on the app's behalf. It
 *    no longer leaks onto other rooms. It is never written or removed here:
 *    it belongs to whoever wrote it.
 * 4. Otherwise the room is private and takes the host's per-user key when it
 *    offers one and the options name none.
 * 5. A private room with no key at all (no host key, no `password` or
 *    `encryptionKey` in the options, which is every private room on SoftN's
 *    own hosts) takes its name as its secret (privateRoomSecret): it is
 *    joined under a name derived from it, so the signalling server never
 *    sees it, and encrypted with it, so only a peer who knows it can join.
 *    It was joined under its name, in the clear, with no key: anyone who
 *    learned the name, the signalling server included, was a peer.
 *
 * What stays exactly as it was, so peers on an older build still meet: the
 * shared password (`softn-shared:<room>`), a private room with a key, and
 * which callers offer a per-user key (the renderer's helpers do; the script
 * runtime's namespace is created without one and its rooms carry only the
 * key the options name). A private room without one (rule 5) does not meet
 * its peers on a build before it.
 *
 * The wire scope is the host's id for the app, else the `app.id` the bundle
 * declares. It was the declared id first, so a peer whose build goes by that
 * one, or whose host knows the app by another id, is in another room.
 */

import type { PermissionConfig } from './script-runtime';
import { readSavedSyncRoom } from './xdb-sync-key';

/** Prefix of every shared-room flag; the exact strings are an on-disk contract. */
const SHARED_FLAG_PREFIX = 'xdb-sync-shared';
/** The password every peer of a shared room derives; y-webrtc turns it into the AES key. */
export const SHARED_ROOM_PASSWORD_PREFIX = 'softn-shared:';

/** The per-app flag older builds wrote once any shared room had been started. */
export function legacySharedFlagKey(appId: string): string {
  return `${SHARED_FLAG_PREFIX}:${appId}`;
}

/** The flag that remembers one room of one app was started shared. */
export function sharedRoomFlagKey(appId: string, room: string): string {
  return `${SHARED_FLAG_PREFIX}:${appId}:${room}`;
}

function storage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

/**
 * Whether `room` should open shared when the caller did not say: it was
 * started shared before and not stopped since, or it is the saved room of an
 * app whose host marked it shared with the legacy per-app flag.
 */
export function isRoomMarkedShared(appId: string | undefined, room: string): boolean {
  if (!appId) return false;
  const store = storage();
  if (!store) return false;
  try {
    if (store.getItem(sharedRoomFlagKey(appId, room)) === 'true') return true;
    if (store.getItem(legacySharedFlagKey(appId)) === 'true') return readSavedSyncRoom(appId) === room;
  } catch {
    // Storage that refuses reads (a restricted context) cannot mark anything.
  }
  return false;
}

const MAX_PERSISTED_SYNC_ROOMS_PER_APP = 64;
/** The longest name a room has: what is kept of a room in the page's storage is kept under its name, or is its name. */
export const MAX_SYNC_ROOM_NAME_LEN = 256;
/** The most rooms one app syncs at a time. Each is a peer connection and a kept copy of the app's records. */
export const MAX_OPEN_SYNC_ROOMS_PER_APP = 8;

/**
 * Whether `room` is a name a room can have: text, with something in it, and no longer than a
 * name is. The room's name is written to the page's storage as it is (the room an app goes
 * back to after a reload), outside what an app's own storage is counted in, so a name of a
 * few million characters filled the storage every app on the site shares.
 */
export function isSyncRoomName(room: unknown): room is string {
  return typeof room === 'string' && room.length > 0 && room.length <= MAX_SYNC_ROOM_NAME_LEN;
}

function countPrefixKeys(store: Storage, prefix: string): number {
  let count = 0;
  for (let i = 0; i < store.length; i++) {
    const key = store.key(i);
    if (key && key.startsWith(prefix)) count++;
  }
  return count;
}

/** Remember that `room` was started shared, so a start without options keeps its key. */
export function markRoomShared(appId: string | undefined, room: string): void {
  if (!appId || room.length > MAX_SYNC_ROOM_NAME_LEN) return;
  try {
    const store = storage();
    if (!store) return;
    const key = sharedRoomFlagKey(appId, room);
    if (store.getItem(key) === null && countPrefixKeys(store, `${SHARED_FLAG_PREFIX}:${appId}:`) >= MAX_PERSISTED_SYNC_ROOMS_PER_APP) {
      return;
    }
    store.setItem(key, 'true');
  } catch {
    // Quota or a restricted context: the room is still shared for this session.
  }
}

/**
 * Forget the shared mark of `room`, or of every room of the app when no room
 * is named — the two shapes of `stopSync`. The legacy per-app flag is left
 * alone: it belongs to the host that wrote it and applies to the saved room,
 * which `stopSync` removes on its own.
 */
export function unmarkRoomShared(appId: string | undefined, room?: string): void {
  if (!appId) return;
  const store = storage();
  if (!store) return;
  try {
    if (room !== undefined) {
      store.removeItem(sharedRoomFlagKey(appId, room));
      return;
    }
    const prefix = `${SHARED_FLAG_PREFIX}:${appId}:`;
    const stale: string[] = [];
    for (let i = 0; i < store.length; i++) {
      const key = store.key(i);
      if (key && key.startsWith(prefix)) stale.push(key);
    }
    for (const key of stale) store.removeItem(key);
  } catch {
    // Nothing to forget in a context that cannot remember.
  }
}

/**
 * Whether a value is a list of collections a room may carry: names XDB
 * accepts (not empty, no `:`), none starting with `_`, which a room never
 * carries. The declaration (`permissions.sync.roomCollections`) and a
 * script's `collections` option are held to it; the sync adapter refuses a
 * room whose list is not one. The schema's reading of a declaration
 * (bundle-format's capabilities.ts) and the directory's (bundle.php) hold
 * the same rule.
 */
export function isRoomCollectionList(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((name) => typeof name === 'string' && name !== '' && !name.includes(':') && !name.startsWith('_'));
}

/** Prefix of the remembered collection lists, one per room of an app. */
const COLLECTIONS_PREFIX = 'xdb-sync-collections';

export function roomCollectionsKey(appId: string, room: string): string {
  return `${COLLECTIONS_PREFIX}:${appId}:${room}`;
}

/**
 * The collections a script last started `room` with (`options.collections`),
 * for a start that names none: after a reload, or the host's saved-room
 * resume. A room the script limited to `scores` would otherwise come back
 * carrying every collection the declaration allows.
 */
export function rememberedRoomCollections(appId: string | undefined, room: string): string[] | null {
  if (!appId) return null;
  try {
    const raw = storage()?.getItem(roomCollectionsKey(appId, room));
    if (!raw) return null;
    const list: unknown = JSON.parse(raw);
    return isRoomCollectionList(list) ? list : null;
  } catch {
    return null;
  }
}

const MAX_PERSISTED_ROOM_COLLECTIONS = 64;
const MAX_PERSISTED_COLLECTION_NAME_LEN = 64;
const MAX_PERSISTED_ROOM_COLLECTIONS_BYTES = 4096;

function rememberRoomCollections(appId: string | undefined, room: string, list: string[]): void {
  if (!appId || room.length > MAX_SYNC_ROOM_NAME_LEN) return;
  try {
    const store = storage();
    if (!store) return;
    const key = roomCollectionsKey(appId, room);
    if (store.getItem(key) === null && countPrefixKeys(store, `${COLLECTIONS_PREFIX}:${appId}:`) >= MAX_PERSISTED_SYNC_ROOMS_PER_APP) {
      return;
    }
    const bounded: string[] = [];
    for (const item of list) {
      if (bounded.length >= MAX_PERSISTED_ROOM_COLLECTIONS) break;
      if (typeof item === 'string' && item.length > 0 && item.length <= MAX_PERSISTED_COLLECTION_NAME_LEN) {
        bounded.push(item);
      }
    }
    const serialized = JSON.stringify(bounded);
    if (serialized.length > MAX_PERSISTED_ROOM_COLLECTIONS_BYTES) return;
    store.setItem(key, serialized);
  } catch {
    // Quota or a restricted context: the list holds for this start.
  }
}

/** Forget the collections of `room`, or of every room of the app: the two shapes of `stopSync`. */
export function forgetRoomCollections(appId: string | undefined, room?: string): void {
  if (!appId) return;
  const store = storage();
  if (!store) return;
  try {
    if (room !== undefined) {
      store.removeItem(roomCollectionsKey(appId, room));
      return;
    }
    const prefix = `${COLLECTIONS_PREFIX}:${appId}:`;
    const stale: string[] = [];
    for (let i = 0; i < store.length; i++) {
      const key = store.key(i);
      if (key && key.startsWith(prefix)) stale.push(key);
    }
    for (const key of stale) store.removeItem(key);
  } catch {
    // Nothing to forget in a context that cannot remember.
  }
}

export interface RoomSecurityContext {
  /** The room the script named — the first argument of `startSync`. */
  room: string;
  /** The host's identity for the app: scopes the flags and the wire room. */
  appId?: string;
  /** The bundle's permission.json; its `app.id` is the wire scope when the host gives the app no id. */
  permissionConfig?: PermissionConfig | null;
  /** The host's per-user key for private rooms, when the caller offers one. */
  syncEncryptionKeyHex?: string;
}

/**
 * Decide a room's wire scope and key on the bound options, in place, and say
 * whether it came out shared. `opts` is what `bindSyncOptions` returned; the
 * `sharedRoom` and `noEncrypt` requests are consumed here and removed.
 */
export function applyRoomSecurity(opts: Record<string, unknown>, context: RoomSecurityContext): boolean {
  const { room, appId, permissionConfig, syncEncryptionKeyHex } = context;
  // The wire name is decided here (privateRoomSecret), never by the script:
  // one that named it could join any app's room.
  delete opts.wireRoom;
  // Prefer the host-verified appId over the untrusted bundle-declared app.id so
  // a malicious bundle cannot spoof another app's `permission.json` id and join
  // its private P2P rooms using the host's per-user syncEncryptionKeyHex.
  opts.roomScope = appId || permissionConfig?.app?.id || undefined;
  const shared = !!opts.sharedRoom || !!opts.noEncrypt || isRoomMarkedShared(appId, room);
  if (shared) {
    // Derive the key from the room name — all peers use the same key.
    // y-webrtc runs PBKDF2(password, roomName) to produce AES-256-GCM. It is
    // no secret: anyone who knows the room's name can work it out, the
    // signalling server, which relays that name, included. A shared room is
    // public to whoever knows its name (the guide says so).
    opts.password = SHARED_ROOM_PASSWORD_PREFIX + room;
    delete opts.encryptionKey;
    markRoomShared(appId, room);
  } else if (syncEncryptionKeyHex && !opts.encryptionKey) {
    opts.encryptionKey = syncEncryptionKeyHex;
  }
  roomCollectionsFor(opts, context);
  delete opts.noEncrypt;
  delete opts.sharedRoom;
  return shared;
}

/** PBKDF2 rounds for a private room's wire name: y-webrtc's own for the key it derives from a password. */
const ROOM_NAME_ITERATIONS = 100_000;

/**
 * The name a private room with no key is joined under (rule 5 above): 64
 * hex characters of PBKDF2-SHA-256 over the room's name, salted with the
 * wire scope, so two apps that pick one name are two rooms. It holds no part
 * of the name, and a guess at the name costs as much to check as y-webrtc's
 * key does. Null where the page has no Web Crypto (not a secure context).
 */
export async function privateRoomWireName(scope: string | undefined, room: string): Promise<string | null> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) return null;
  const encoder = new TextEncoder();
  const key = await subtle.importKey('raw', encoder.encode(room), 'PBKDF2', false, ['deriveBits']);
  const bits = await subtle.deriveBits(
    { name: 'PBKDF2', salt: encoder.encode(`softn-room-v2:${scope ?? ''}`), iterations: ROOM_NAME_ITERATIONS, hash: 'SHA-256' },
    key,
    256
  );
  return Array.from(new Uint8Array(bits), (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Give a private room with no key its secret, after applyRoomSecurity: the
 * derived wire name (`opts.wireRoom`) and the room's name as the password,
 * which y-webrtc turns into the key its signalling is encrypted with. A
 * shared room, or one with a key, is left as it is. On a page with no Web
 * Crypto (plain HTTP away from this machine), where y-webrtc can use no
 * password either, the room is joined under its name as before, and the
 * console says so.
 */
export async function privateRoomSecret(opts: Record<string, unknown>, shared: boolean): Promise<void> {
  if (shared || opts.encryptionKey || opts.password) return;
  const room = String(opts.room);
  const wire = await privateRoomWireName(typeof opts.roomScope === 'string' ? opts.roomScope : undefined, room);
  if (wire === null) {
    console.warn(`[XDB Sync] This page is not a secure context, so private room "${room}" is joined under its name, unencrypted: anyone who learns the name can join it.`);
    return;
  }
  opts.wireRoom = wire;
  opts.password = room;
}

/**
 * Which collections the room carries, on `opts.collections` (the sync
 * adapter holds every path to it). The bundle's declaration,
 * `permissions.sync.roomCollections`, holds whatever the script asks, and
 * on every surface: the `.logic` engines pass `db.startSync` the room alone,
 * so a declaration is how a logic app limits its rooms. A script's
 * `collections` option narrows the declaration and never widens it, and is
 * remembered for the room as its shared mark is, so a start that names none
 * (after a reload, the host's resume) keeps it. A list that is no list of
 * names is passed on as it is, and the adapter refuses the room rather than
 * carry everything.
 */
function roomCollectionsFor(opts: Record<string, unknown>, context: RoomSecurityContext): void {
  const { room, appId, permissionConfig } = context;
  const declared: unknown = permissionConfig?.permissions?.sync?.roomCollections;
  let requested: unknown = opts.collections;
  if (requested === undefined) requested = rememberedRoomCollections(appId, room) ?? undefined;
  else if (isRoomCollectionList(requested)) rememberRoomCollections(appId, room, requested);
  if (declared === undefined) {
    if (requested !== undefined) opts.collections = requested;
    return;
  }
  if (requested === undefined) {
    opts.collections = declared;
    return;
  }
  // A list that is no list goes on as it is, and the adapter refuses the room.
  if (!isRoomCollectionList(requested)) {
    opts.collections = requested;
    return;
  }
  if (!isRoomCollectionList(declared)) {
    opts.collections = declared;
    return;
  }
  const allowed = new Set(declared);
  const outside = requested.filter((name) => !allowed.has(name));
  if (outside.length > 0) {
    console.warn(`[XDB Sync] Room "${room}" does not carry ${outside.join(', ')}: permission.json's sync.roomCollections does not name ${outside.length === 1 ? 'it' : 'them'}.`);
  }
  opts.collections = requested.filter((name) => allowed.has(name));
}
