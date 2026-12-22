/**
 * XDB Sync — Real-time P2P Data Sharing via Yjs + WebRTC
 *
 * Provides peer-to-peer data synchronization for XDB so that SoftN apps
 * running on different devices can share data in real time over the network.
 *
 * The sync layer is opt-in per app instance — you join a "room" to start sharing.
 * The existing XDB API (db.create, db.query, db.update, db.delete) remains unchanged.
 *
 * Two identities are kept apart throughout:
 *
 * - The **room** is a label peers agree on. It is what the network sees.
 * - The **app** is who is replicating. Two bundles in one document that both
 *   pick the room "lobby" are two rooms, not one: they must not be handed each
 *   other's adapter, share an offline cache, or be torn down together. Every
 *   registry lookup below is by app *and* room, and the persisted CRDT cache
 *   is named by both.
 *
 * Three ways to stop, kept apart too, because a comment used to say "don't
 * destroy persistence — keep offline cache" as though closing the IndexedDB
 * connection and deleting the data were one act. They are not: y-indexeddb's
 * `destroy()` closes the connection and `clearData()` deletes the store.
 *
 * - `disconnect()`: leave the room; keep the document and its cache open so a
 *   `connect()` resumes. For an adapter the caller intends to keep.
 * - `close()`: leave, close the cache connection, free the document. Nothing
 *   stored is lost; the next `startSync` for the same app and room reloads
 *   it. This is what `stopSync` does.
 * - `destroy()`: close, and delete the stored cache. This is what
 *   `destroySync` does. A cache another tab of the app has open is not
 *   deleted under it; it is kept, as one long left is.
 *
 * A cache `close()` kept is not kept for ever: an app keeps those of the
 * rooms it joined last, and `startSync` deletes the rest (sync-room-caches.ts).
 */

import * as Y from 'yjs';
import { WebrtcProvider } from 'y-webrtc';
import { IndexeddbPersistence } from 'y-indexeddb';
import { XDBService, getDefaultSignaling, _setSyncModuleRef, STAMP_AHEAD_LIMIT_MS, stampTime, type XDBEvent } from './xdb';
import type { XDBRecord } from '../types';
import { deepEqual } from './vm-state';
import { debug } from './debug';
import { MAX_OPEN_SYNC_ROOMS_PER_APP, MAX_SYNC_ROOM_NAME_LEN, isRoomCollectionList, isSyncRoomName } from './sync-room-security';
import { MAX_KEPT_ROOM_CACHES_PER_APP, deleteRoomCache, forgetRoomCaches, holdRoomCache, keptRoomCaches, noteRoomCache, restoreRoomCache } from './sync-room-caches';

// ── Types ─────────────────────────────────────────────────

export interface XDBSyncOptions {
  /** Room name — all peers in the same room share data */
  room: string;
  /** Optional password for encrypted signaling */
  password?: string;
  /** Hex-encoded encryption key for P2P sync (used as password for y-webrtc).
   *  When set, all signaling messages are encrypted with AES-256-GCM. */
  encryptionKey?: string;
  /**
   * Signaling server URLs. Without them, the host's defaults
   * (`getDefaultSignaling`), and with none of those, none at all: never
   * y-webrtc's public servers (see `openProvider`).
   */
  signaling?: string[];
  /** Display name for this peer (shown in awareness) */
  displayName?: string;
  /** When true, derives encryption key from the room name so all peers in the
   *  same room share the same key. Use for multiplayer/shared rooms. */
  sharedRoom?: boolean;
  /** Whether to persist CRDT state to IndexedDB (default: true) */
  persist?: boolean;
  /** App ID — when set, syncs the per-app XDB instance instead of the default */
  appId?: string;
  /**
   * The identity the room is joined under on the wire. y-webrtc keeps one
   * global table of rooms by name, so two apps in one document that both
   * chose "lobby" would collide there even though this registry keeps them
   * apart; with a scope the network room is `<scope>/<room>`. Peers meet
   * when they share both: the scope is the host's id for the app, or the id
   * the bundle declares where the host gives none (sync-room-security.ts).
   * `room` itself stays what the app named.
   */
  roomScope?: string;
  /**
   * The name the room is joined under on the wire, in place of
   * `<roomScope>/<room>`: for a private room with no key, one derived from
   * its name, which is then its password (sync-room-security.ts,
   * privateRoomSecret). Set by the host, never by a script.
   */
  wireRoom?: string;
  /**
   * The collections the room carries, both ways (sync-room-security.ts sets
   * it from the bundle's `permissions.sync.roomCollections` and the script's
   * option). Without it a room carries every collection whose name does not
   * start with `_`: what this device sends, and what it takes from peers, who
   * could write into any collection of the app (a shared room's peers are
   * anyone who knows its name). With it, this device sends no other
   * collection and writes none a peer sends.
   */
  collections?: string[];
}

/** The collections a room is limited to, or null for every one; throws for a list that is not one of names. */
export function roomCollections(value: unknown): Set<string> | null {
  if (value === undefined) return null;
  if (!isRoomCollectionList(value)) {
    throw new TypeError('[XDB Sync] A room\'s collections must be a list of collection names (not empty, no ":", none starting with "_"); the room is not started.');
  }
  return new Set(value);
}

export interface XDBSyncStatus {
  connected: boolean;
  peers: number;
  room: string;
  peerId: string;
}

/** Where the offline CRDT cache for an app's room lives (xdb-sync-key.ts). */
export { persistenceNameFor };

/**
 * Last-writer-wins by `updated_at`, as times. ISO times order as strings only
 * while they are written alike, and a peer's may carry any offset: `+23:59`
 * on a stamp of now sorted a day above every `Z` one, past the limit on how
 * far ahead a stamp may be. A record with no stamp loses to one with.
 */
function isNewer(candidate: { updated_at?: string }, incumbent: { updated_at?: string }): boolean {
  return stampTime(candidate.updated_at) > stampTime(incumbent.updated_at);
}

// ── Adapter Class ─────────────────────────────────────────

export class XDBSyncAdapter {
  private ydoc: Y.Doc;
  private provider: WebrtcProvider | null = null;
  private persistence: IndexeddbPersistence | null = null;
  /** Lets go of the cache, held while it is open so that no tab deletes it as one of a room long left (sync-room-caches.ts). */
  private releaseCache: (() => void) | null = null;
  private xdb: XDBService;
  private options: XDBSyncOptions;
  private unsubscribeXDB: (() => void) | null = null;
  /** Stops the store asking this room for its copies' stamps (roomStamp). */
  private removeStampSource: (() => void) | null = null;
  private isSyncing = false;
  private observedCollections = new Set<string>();
  private collectionObservers = new Map<string, (event: Y.YMapEvent<unknown>) => void>();
  private persistenceListener: (() => void) | null = null;
  private updateHandler: (() => void) | null = null;
  private closed = false;
  /** connect() was called, and disconnect() not since. */
  private started = false;
  /** Waiting while its app is not on screen (sync-activity.ts): no peers, the rest kept. */
  private paused = false;
  /** This peer's awareness as it paused, for resume(). */
  private awarenessWhilePaused: Record<string, unknown> | null = null;
  /** The collections the room carries (options.collections), or null for every one. */
  private readonly carried: Set<string> | null;
  /** Bytes of updates the document took from the room (or its cache) since its size was last measured. */
  private takenSinceMeasured = 0;
  private sizeGuard: ((update: Uint8Array, origin: unknown) => void) | null = null;
  /**
   * Told when the room's document has grown past what a room holds (MAX_ROOM_DOC_BYTES): the
   * room is to be left and its cache deleted. Set by whoever keeps the adapter (startSync).
   */
  onOvergrown: (() => void) | null = null;

  constructor(xdb: XDBService, options: XDBSyncOptions) {
    // A list that cannot be read refuses the room rather than carry everything.
    this.carried = roomCollections(options.collections);
    this.xdb = xdb;
    this.options = options;
    this.ydoc = new Y.Doc();
    // Before the cache is opened, so what it loads is counted too.
    this.watchSize();

    // Optional: IndexedDB persistence for offline CRDT cache
    if (options.persist !== false) {
      const cacheName = persistenceNameFor(options.appId, options.room);
      this.persistence = new IndexeddbPersistence(cacheName, this.ydoc);
      this.releaseCache = holdRoomCache(cacheName);
    }
  }

  /** The document, for a host that wants to exchange updates itself (tests, relays). */
  get doc(): Y.Doc {
    return this.ydoc;
  }

  /**
   * The document is held to a size. What reaches the store from a peer is bounded (the
   * records a room carries, within the store's budget), but the document took every update
   * a peer sent: maps the room does not carry, values that are no record. A peer of a shared
   * room is anyone who knows its name, and one that kept sending grew the document, in memory
   * and in the cache beside it, until the page died; opened again, the saved room loaded the
   * same cache and died again.
   *
   * Measured only after another ROOM_MEASURE_EVERY_BYTES have come in from the room or its
   * cache (never for this device's own writes, which the store's budget holds), so a room in
   * ordinary use is measured rarely and a flood is caught within one measure of the bound.
   */
  private watchSize(): void {
    this.sizeGuard = (update, origin) => {
      // This device's own writes are made with no origin (transact).
      if (origin === null || origin === undefined || this.closed) return;
      this.takenSinceMeasured += update.byteLength;
      if (this.takenSinceMeasured < ROOM_MEASURE_EVERY_BYTES) return;
      this.takenSinceMeasured = 0;
      let size = 0;
      try {
        size = Y.encodeStateAsUpdate(this.ydoc).byteLength;
      } catch {
        // A document too large to write out is too large.
        size = Infinity;
      }
      if (size <= MAX_ROOM_DOC_BYTES) return;
      const told = this.onOvergrown;
      this.onOvergrown = null;
      if (told) told();
      else void this.destroy();
    };
    this.ydoc.on('update', this.sizeGuard);
  }

  /**
   * Whether the room carries a collection: never one whose name starts with
   * `_`, and where the options name the collections, only those. Every way a
   * collection reaches the room or comes from it asks here: the opening's
   * push and pull, this device's writes, and the maps observed, which are
   * where a peer's writes come in.
   */
  private carries(collName: string): boolean {
    if (collName.startsWith('_')) return false;
    return this.carried === null || this.carried.has(collName);
  }

  /** Start syncing — connect to peers */
  connect(): void {
    if (this.closed) throw new Error('[XDB Sync] This adapter has been closed');
    // Guard against double-connect (y-webrtc throws if room already exists)
    if (this.started) return;
    this.started = true;

    // 1–2. Join the room, unless the app is not on screen: then the provider,
    // and the signaling connection it opens, wait until it is (resume).
    if (!this.paused) this.openProvider();

    // 3. Start observing Yjs changes FIRST (captures incoming data)
    this.setupYjsObservers();

    // 4. Wait for persistence to load before initial sync
    //    This prevents races where we push stale local data into
    //    a Y.Doc that hasn't loaded its IndexedDB state yet.
    //    The cache says `synced` once, when it has loaded: connected again
    //    after a disconnect, the adapter waited for it for ever, and local
    //    writes stopped reaching the room while the peers' still came in.
    if (this.persistence && !this.persistenceLoaded && (this.persistence as { synced?: boolean }).synced !== true) {
      this.persistenceListener = () => {
        this.persistenceLoaded = true;
        this.syncThenListen();
      };
      this.persistence.on('synced', this.persistenceListener);
    } else {
      this.syncThenListen();
    }
  }

  /**
   * The opening sync, then this device's writes heard: in that order, and
   * the second whatever became of the first. A throw in the first used to
   * leave the second undone, and nothing written here reached the room
   * while the room's changes still came in.
   */
  private syncThenListen(): void {
    try {
      this.performInitialSync();
    } finally {
      this.setupXDBListener();
    }
  }

  /** Create the WebRTC provider for this room, and say who we are in it. */
  private openProvider(): void {
    // 1. Create WebRTC provider
    // Use encryptionKey (per-dapp derived key) if available, else fallback to password
    const effectivePassword = this.options.encryptionKey || this.options.password;
    const providerOptions: { signaling?: string[]; password?: string } = {
      password: effectivePassword,
    };
    // Use explicit signaling URLs, then app-level defaults, then empty
    // (never fall back to y-webrtc's public signaling servers).
    const appDefaults = getDefaultSignaling();
    if (Array.isArray(this.options.signaling) && this.options.signaling.length > 0) {
      providerOptions.signaling = this.options.signaling;
    } else if (appDefaults && appDefaults.length > 0) {
      providerOptions.signaling = appDefaults;
    } else {
      // Empty array prevents y-webrtc from using its built-in public servers
      providerOptions.signaling = [];
    }
    const wireRoom = this.options.wireRoom
      ?? (this.options.roomScope ? `${this.options.roomScope}/${this.options.room}` : this.options.room);
    debug('[XDB Sync] Connecting to room:', this.options.room,
      '| password:', effectivePassword ? '(encrypted)' : '(none)',
      '| signaling:', providerOptions.signaling);
    this.provider = new WebrtcProvider(wireRoom, this.ydoc, providerOptions);

    // 2. Set awareness (our display name)
    if (this.options.displayName) {
      this.provider.awareness.setLocalStateField('user', {
        name: this.options.displayName,
      });
    }
  }

  /**
   * Leave the signaling servers and the peers, keeping the provider to
   * rejoin with. y-webrtc 10.3's disconnect() keeps its list of signaling
   * connections, and connect() adds to it: a provider paused and resumed
   * kept the socket it had let go beside the new one, and when it next left
   * it struck that socket's URL from y-webrtc's shared table, though another
   * room was still on the live socket for that URL.
   */
  private leaveRoom(provider: WebrtcProvider): void {
    if (!provider.shouldConnect) return;
    provider.disconnect();
    provider.signalingConns = [];
  }

  /**
   * Bring the document and the local database into agreement without a
   * provider — what a host does when it exchanges updates itself. The
   * persistence load is not waited for here; a caller that persists should
   * `connect()` instead.
   */
  attachLocal(): void {
    if (this.closed) throw new Error('[XDB Sync] This adapter has been closed');
    this.setupYjsObservers();
    this.syncThenListen();
  }

  /**
   * Stop looking for peers and let go of the ones it has, keeping the room,
   * the document and its link to the app's records: an app behind another
   * tab waits, and what it writes meanwhile goes into the document, to be
   * exchanged when it is shown again (resume). Peer sync is for the app the
   * person is using; one left in a background tab kept talking to its room,
   * and writing what the room said into its records, until the page closed.
   */
  pause(): void {
    this.paused = true;
    const provider = this.provider;
    if (!provider?.shouldConnect) return;
    // Leaving clears this peer's awareness (the name it goes by), and
    // rejoining does not bring it back.
    this.awarenessWhilePaused = provider.awareness.getLocalState();
    this.leaveRoom(provider);
  }

  /** Look for peers again, after pause(): the document's state is exchanged with each as it connects, as on any first connection. */
  resume(): void {
    if (this.closed || !this.paused) return;
    this.paused = false;
    if (!this.started) return;
    if (!this.provider) {
      this.openProvider();
      return;
    }
    if (this.awarenessWhilePaused) this.provider.awareness.setLocalState(this.awarenessWhilePaused);
    this.awarenessWhilePaused = null;
    this.provider.connect();
  }

  /** Stop syncing — disconnect from peers. The document and its cache stay open. */
  disconnect(): void {
    try {
      if (this.unsubscribeXDB) {
        this.unsubscribeXDB();
        this.unsubscribeXDB = null;
      }
      this.removeStampSource?.();
      this.removeStampSource = null;
      // Remove the update handler for collection discovery
      if (this.updateHandler) {
        this.ydoc.off('update', this.updateHandler);
        this.updateHandler = null;
      }
      // Remove persistence listener to prevent duplicate handlers on reconnect
      if (this.persistenceListener && this.persistence) {
        this.persistence.off('synced', this.persistenceListener);
        this.persistenceListener = null;
      }
      this.started = false;
      this.awarenessWhilePaused = null;
      if (this.provider) {
        const provider = this.provider;
        this.provider = null;
        // Left first: destroy() alone keeps the provider on its signaling
        // connections, and their sockets open, reconnecting, for the life of
        // the page.
        this.leaveRoom(provider);
        provider.destroy();
      }
    } finally {
      // Always clean up observers and tracked state, even if provider.destroy() throws
      for (const [collName, handler] of this.collectionObservers) {
        try {
          const ymap = this.ydoc.getMap(collName);
          ymap.unobserve(handler);
        } catch {
          // Ignore errors from already-destroyed ymaps
        }
      }
      this.collectionObservers.clear();
      this.observedCollections.clear();
    }
  }

  /**
   * Release everything this adapter holds, keeping what it stored.
   *
   * The persistence provider's `destroy()` closes its IndexedDB connection and
   * detaches from the document; the data in the store is untouched and is
   * reloaded by the next adapter for this app and room. Safe to call twice.
   */
  close(): void {
    if (this.closed) return;
    this.closed = true;
    if (this.sizeGuard) {
      this.ydoc.off('update', this.sizeGuard);
      this.sizeGuard = null;
    }
    try {
      this.disconnect();
    } finally {
      if (this.persistence) {
        try {
          this.persistence.destroy();
        } catch (err) {
          console.warn('[XDB Sync] Persistence did not close cleanly:', err);
        }
        this.persistence = null;
      }
      this.releaseCache?.();
      this.releaseCache = null;
      this.ydoc.destroy();
    }
  }

  /** Get current sync status */
  getStatus(): XDBSyncStatus {
    const awareness = this.provider?.awareness;
    const awarenessSize = awareness ? awareness.getStates().size : 0;
    const connected = this.provider?.connected ?? false;
    // y-webrtc keeps its connection table on an internal `room`; read it
    // defensively, because it is not part of the provider's typed surface.
    const internals = this.provider as { room?: { webrtcConns?: { size?: number } } } | null | undefined;
    const webrtcPeers = internals?.room?.webrtcConns?.size ?? 0;
    return {
      connected,
      // A paused room has let its peers go; their awareness lingers until it times out.
      peers: this.paused ? 0 : Math.max(awarenessSize - 1, webrtcPeers),
      room: this.options.room,
      peerId: String(this.ydoc.clientID),
    };
  }

  /** Get awareness (online peers) */
  getAwareness(): Map<number, Record<string, unknown>> {
    if (!this.provider?.awareness) return new Map();
    return this.provider.awareness.getStates() as Map<number, Record<string, unknown>>;
  }

  /**
   * Forget: close, and delete the stored CRDT cache for this app and room,
   * unless another tab has the room open.
   *
   * The cache is one database for every tab of the app on this device, and a
   * deletion closes the connection of each tab that has it open (the browser
   * asks them to close, and y-indexeddb's does). It was deleted whatever the
   * other tabs were doing: in one with the room open, y-indexeddb threw on
   * every change to the document from then on, ahead of y-webrtc, so that
   * room stopped sending and the app's own writes there threw. So it is
   * deleted as an old cache is (deleteRoomCache): once this page has let go
   * of it, and only if no tab holds it. One that is held is left, and put
   * back on the app's list as the one joined longest ago, to go first when
   * the app has more than it keeps. Where the browser has no locks to ask,
   * it is deleted at once, as it always was.
   *
   * The returned promise settles when the deletion is done, or refused; a
   * caller that does not care may ignore it. The local XDB records are not
   * touched — they are the app's data, and the cache is only a copy of what
   * the room agreed on.
   */
  destroy(): Promise<void> {
    if (!this.persistence) {
      this.close();
      return Promise.resolve();
    }
    const { appId, room } = this.options;
    // Off the app's list of caches (sync-room-caches.ts) with it, and at once: the room
    // may be joined again before the deletion is done, and goes back on the list then.
    forgetRoomCaches(appId, [room]);
    // Closed first: that lets go of this page's hold on the cache.
    this.close();
    return deleteRoomCache(persistenceNameFor(appId, room), () => roomFreeHere(appId, room, this)).then(
      (gone) => {
        if (!gone) restoreRoomCache(appId, room);
      },
      (err: unknown) => {
        console.warn('[XDB Sync] Could not clear persisted sync data:', err);
        restoreRoomCache(appId, room);
      },
    );
  }

  // ── Internal: Initial Sync ──────────────────────────────

  /**
   * Reconcile the local XDB with the document, in both directions.
   *
   * Called AFTER y-indexeddb finishes loading (if persistence is enabled),
   * so the Y.Doc already has any previously persisted CRDT state.
   *
   * This used to push every local record into the document unconditionally,
   * on the theory that Yjs would notice an identical value. It does not: a
   * `Y.Map.set` is always a new write, so the push generated a full
   * collection's worth of CRDT updates for peers to apply, and — worse — a
   * local copy that had been offline for a week overwrote whatever the room
   * had agreed on since. Now a record goes in only if the document does not
   * have it or has an older one, and comes out only if the document's copy is
   * newer. Equal stamps with equal contents are left alone.
   */
  private performInitialSync(): void {
    // From now on a removal made here is kept until the room is told of it.
    this.xdb.markJoinedRoom?.();
    const collections = this.xdb.getCollections();

    // Push: local records the document lacks, or has an older copy of.
    this.ydoc.transact(() => {
      for (const collName of collections) {
        if (!this.carries(collName)) continue;

        const ymap = this.ydoc.getMap(collName);
        const records = this.xdb.getAllRaw(collName);
        this.listedHere.set(collName, new Set(records.map((r) => r.id)));

        // What was removed here for good while the room was not open: the
        // room is told now, where it holds the record (see removalToTell).
        const here = new Set(records.map((r) => r.id));
        for (const id of this.xdb.pendingRemovals?.(collName) ?? []) {
          if (here.has(id)) this.xdb.forgetPendingRemoval(collName, id);
          else if (ymap.has(id)) {
            ymap.delete(id);
            this.xdb.forgetPendingRemoval(collName, id);
          }
        }

        for (const record of records) {
          // A value the room holds that is no record (peerRecord) is taken
          // for none: `null` there threw here, before the listener below was
          // installed, and nothing written on this device reached the room.
          // One record that cannot be compared is passed over, not the rest.
          try {
            const existing = ymap.get(record.id);
            const theirs = peerRecordShape(collName, record.id, existing);
            // One the room holds that is a record but stamped further ahead
            // than this clock allows is left as it is: this device's clock
            // may be the one that is out, and writing over it would lose
            // the room's newer copy everywhere.
            if (theirs !== null && isAhead(theirs, Date.now())) continue;
            if (theirs === null || isNewer(record, theirs)) {
              const json = recordToJSON(record);
              if (theirs === null || !deepEqual(existing, json)) ymap.set(record.id, json);
            }
          } catch (err) {
            this.warnMalformed(collName, record.id, err);
          }
        }

        // Observe, but do not project here: the pull below is about to read
        // every map, and this one is inside a transaction of our own.
        if (!this.observedCollections.has(collName)) {
          this.observeCollection(collName, false);
        }
      }
    });

    // Pull: records the document has that we lack, or has a newer copy of
    // (from persisted CRDT state or fast-connecting peers).
    for (const [key] of this.ydoc.share) {
      if (!this.carries(key)) continue;

      const ymap = this.ydoc.getMap(key);
      if (ymap.size === 0) continue;

      this.projectCollection(key, ymap);

      // Start observing this collection if not already
      if (!this.observedCollections.has(key)) {
        this.observeCollection(key, false);
      }
    }
  }

  /** Collections a malformed value has already been reported for. */
  private warnedMalformed = new Set<string>();

  /** Whether the room's cache (y-indexeddb) has loaded: it says so once. */
  private persistenceLoaded = false;

  /**
   * The room's records this device holds no copy of because it could not
   * store or read them (its storage budget full, a value it cannot apply).
   * A `refresh` lists what the device holds and takes out of the room what
   * it lacks; without this, a peer over its 3 MB browser budget took every
   * record it could not keep out of the room, and so off every other peer,
   * the one that wrote them included, at its next write.
   */
  private unstored = new Map<string, Set<string>>();

  private markUnstored(collName: string, recordId: string): void {
    let ids = this.unstored.get(collName);
    if (!ids) this.unstored.set(collName, (ids = new Set()));
    ids.add(recordId);
  }

  private markStored(collName: string, recordId: string): void {
    this.unstored.get(collName)?.delete(recordId);
    this.olderHere.get(collName)?.delete(recordId);
  }

  /**
   * Records this device holds an older copy of than the room because it
   * could not keep the room's (writeAll, its budget share full). A refresh
   * leaves the room's copy of each alone and does not try to take it again.
   */
  private olderHere = new Map<string, Set<string>>();

  private markOlderHere(collName: string, recordId: string): void {
    let ids = this.olderHere.get(collName);
    if (!ids) this.olderHere.set(collName, (ids = new Set()));
    ids.add(recordId);
  }

  /**
   * The records this device listed for each collection when it last looked:
   * a `refresh` takes out of the room only what was listed here and no
   * longer is, which is what this device removed. It used to take out every
   * key the device did not list, and a device lists less than it holds: on
   * the desktop, after its native store was read again, a deleted record (the
   * store lists live ones) and a peer's record whose write had not landed;
   * after a collection could not be read, everything. Each was taken out of
   * the room, and so off every peer.
   */
  private listedHere = new Map<string, Set<string>>();

  private listed(collName: string): Set<string> {
    let ids = this.listedHere.get(collName);
    if (!ids) this.listedHere.set(collName, (ids = new Set()));
    return ids;
  }

  /**
   * Say once per collection that a peer's value could not be applied. Once,
   * because a document with a thousand bad rows is reported at every update
   * otherwise, and the message is the same each time.
   */
  private warnMalformed(collName: string, recordId: string, err?: unknown): void {
    if (this.warnedMalformed.has(collName)) return;
    this.warnedMalformed.add(collName);
    console.warn(
      `[XDB Sync] Skipping a record in "${collName}" that could not be applied (${recordId})`,
      err ?? ''
    );
  }

  /**
   * Write into XDB whatever the document holds for a collection that the
   * local database lacks or holds an older copy of. Runs with the echo guard
   * up, so the writes do not come straight back as outbound changes.
   */
  private projectCollection(collName: string, ymap: Y.Map<unknown>): void {
    if (ymap.size === 0) return;
    this.isSyncing = true;
    // Local records newer than the document's copy, which go back into it.
    const newer: XDBRecord[] = [];
    // Records the room holds that were removed here for good, unheard.
    const removed: string[] = [];
    // What is written here, at once (writeAll).
    const toWrite: XDBRecord[] = [];
    try {
      // Build a map of local records once (avoids O(n*m) re-reads from storage)
      const local = new Map(this.xdb.getAllRaw(collName).map((r) => [r.id, r]));
      ymap.forEach((val, recordId) => {
        if (this.removalToTell(collName, recordId, local)) {
          removed.push(recordId);
          return;
        }
        // One bad value from a peer used to throw out of here, inside Yjs's
        // update dispatch, and the collections after this one in the
        // document were never discovered. It is skipped instead, and is not
        // written back over: a device whose clock runs fast would put its
        // copy back, and the two would pass the record to and fro.
        const record = peerRecord(collName, recordId, val);
        if (!record) {
          this.warnMalformed(collName, recordId);
          if (!local.has(recordId)) this.markUnstored(collName, recordId);
          return;
        }
        try {
          const mine = local.get(recordId);
          // The document wins a tie: two copies stamped alike but different are
          // one record the room has already agreed on and one it has not.
          if (mine && isNewer(mine, record)) {
            newer.push(mine);
          } else if (!mine || isNewer(record, mine) || !deepEqual(recordToJSON(mine), recordToJSON(record))) {
            toWrite.push(record);
            return;
          }
          this.listed(collName).add(recordId);
          this.markStored(collName, recordId);
        } catch (err) {
          this.warnMalformed(collName, recordId, err);
          if (!local.has(recordId)) this.markUnstored(collName, recordId);
        }
      });
      this.writeAll(collName, toWrite, local);
    } finally {
      this.isSyncing = false;
    }
    if (newer.length > 0 || removed.length > 0) {
      this.ydoc.transact(() => {
        for (const record of newer) ymap.set(record.id, recordToJSON(record));
        this.tellRemovals(collName, ymap, removed);
      });
    }
  }

  /**
   * Write what the room brought for one collection at once
   * (XDBService.writePeerRecords, which keeps part of the app's storage
   * budget for its own writes). What the store passes over, past the share
   * peers may take, is kept off the room's removals (`unstored`). When the
   * store refuses the lot (the browser's own quota), each is tried on its
   * own, so the rest are written.
   */
  private writeAll(collName: string, records: XDBRecord[], local: Map<string, XDBRecord>): void {
    if (records.length === 0) return;
    const kept = (record: XDBRecord) => {
      this.listed(collName).add(record.id);
      this.markStored(collName, record.id);
    };
    const passedOver = (record: XDBRecord, err?: unknown) => {
      this.warnMalformed(collName, record.id, err);
      if (!local.has(record.id)) this.markUnstored(collName, record.id);
      else this.markOlderHere(collName, record.id);
    };
    try {
      const passed = new Set(this.xdb.writePeerRecords(collName, records));
      for (const record of records) {
        if (passed.has(record)) passedOver(record);
        else kept(record);
      }
    } catch {
      for (const record of records) {
        try {
          if (this.xdb.writePeerRecords(collName, [record]).length > 0) passedOver(record);
          else kept(record);
        } catch (err) {
          passedOver(record, err);
        }
      }
    }
  }

  /**
   * Remove what the room's peers removed for good from one collection at once
   * (XDBService.removeRecords): one removal at a time read and wrote the whole
   * collection each time, so a peer clearing a large collection held this tab
   * for seconds. When the store refuses the lot, each is tried on its own, so
   * the rest are removed.
   */
  private removeAll(collName: string, ids: string[]): void {
    if (ids.length === 0) return;
    try {
      this.xdb.removeRecords(collName, ids, { fromPeer: true });
    } catch {
      for (const id of ids) {
        try {
          this.xdb.removeRecord(collName, id, { fromPeer: true });
        } catch (err) {
          this.warnMalformed(collName, id, err);
        }
      }
    }
  }

  /**
   * Whether a record the room holds was removed here for good while the room
   * was not open (XDBService.pendingRemovals), and not made here again: then
   * the room is told, and the record is not written back into the store. A
   * room can only lose a key it holds, so the removal waits until the room
   * presents it, at the opening or from a peer later.
   */
  private removalToTell(collName: string, recordId: string, local: Map<string, XDBRecord>): boolean {
    return this.xdb.isPendingRemoval?.(collName, recordId) === true && !local.has(recordId);
  }

  /** Take the keys out of the room, a transaction of this device's own, and forget the removals told. */
  private tellRemovals(collName: string, ymap: Y.Map<unknown>, ids: string[]): void {
    for (const id of ids) {
      ymap.delete(id);
      this.xdb.forgetPendingRemoval(collName, id);
    }
  }

  // ── Internal: XDB → Yjs (outbound) ─────────────────────

  /**
   * The stamp of the room's copy of a record, for an edit made here to be
   * stamped after (XDBService.addStampSource): a copy the room carries, that
   * is a record and not further ahead than a peer's may be, as the refresh
   * below weighs it. A collection the document has never held is not made
   * by asking.
   */
  private roomStamp(collName: string, id: string): string | undefined {
    if (this.closed || !this.carries(collName) || !this.ydoc.share.has(collName)) return undefined;
    const theirs = peerRecord(collName, id, this.ydoc.getMap(collName).get(id));
    return theirs?.updated_at || undefined;
  }

  private setupXDBListener(): void {
    this.removeStampSource?.();
    this.removeStampSource = this.xdb.addStampSource?.((collName, id) => this.roomStamp(collName, id)) ?? null;
    // Once: linked again (attachLocal() twice, or connect() after it), the first subscription
    // was kept, every write here went into the room twice, and close() never reached it.
    this.unsubscribeXDB?.();
    this.unsubscribeXDB = this.xdb.subscribeAll((event: XDBEvent) => {
      // Skip events caused by incoming sync (prevent echo loop)
      if (this.isSyncing) return;

      // Internal collections, and any the room does not carry.
      if (!this.carries(event.collection)) return;

      const ymap = this.ydoc.getMap(event.collection);

      // Ensure we're observing this collection
      if (!this.observedCollections.has(event.collection)) {
        this.observeCollection(event.collection, false);
      }

      this.ydoc.transact(() => {
        switch (event.type) {
          case 'create':
          case 'update':
            if (event.record) {
              ymap.set(event.record.id, recordToJSON(event.record));
              this.listed(event.collection).add(event.record.id);
              this.olderHere.get(event.collection)?.delete(event.record.id);
              // Made here again after a removal: that removal is not the room's to hear.
              this.xdb.forgetPendingRemoval?.(event.collection, event.record.id);
            }
            break;

          case 'delete':
            if (event.record) {
              if (event.record.deleted && !event.removed) {
                // Soft delete: update the record in Y.Map with deleted flag
                ymap.set(event.record.id, recordToJSON(event.record));
                this.listed(event.collection).add(event.record.id);
              } else {
                this.listedHere.get(event.collection)?.delete(event.record.id);
                // Hard delete: remove from Y.Map entirely. Told by `removed`,
                // not by the record: one deleted first and then removed for
                // good is announced as it was, deleted, and was kept in the
                // room as a tombstone, its data still in it.
                ymap.delete(event.record.id);
                this.xdb.forgetPendingRemoval?.(event.collection, event.record.id);
              }
            }
            break;

          case 'refresh':
            // Refresh represents authoritative local state for this collection.
            //
            // It used to be applied by emptying the map and refilling it, so
            // one changed record in a batched notification became a delete
            // and a re-insert of every record in the collection — that many
            // CRDT updates to send, and that many for each peer to apply.
            // Now only what differs is written: changed or new records are
            // set, records the refresh no longer lists are deleted, and the
            // rest are not touched.
            //
            // Read from the raw collection, not `event.records`: the refresh
            // lists live records only, and every VM function call runs inside
            // a suppress/resume pair, so a `db.delete()` in one arrived here
            // as a record that had merely gone missing and was removed from
            // the map — a hard delete where the `delete` branch writes a
            // tombstone. A peer that was offline at the time then had no
            // tombstone to lose against and put the record back on reconnect.
            // The raw list carries the tombstones, which are written as the
            // `delete` branch writes them; only a key the raw list lacks —
            // one a hard remove took — comes out of the map.
            if (event.records) {
              const listed = new Set<string>();
              const now = Date.now();
              const raw = this.xdb.getAllRaw(event.collection);
              // The room's newer copies of records this device holds older:
              // taken here, as the opening takes them (a restore puts back
              // records with their old stamps).
              const behind: XDBRecord[] = [];
              for (const record of raw) {
                listed.add(record.id);
                const json = recordToJSON(record);
                const existing = ymap.get(record.id);
                // A newer copy the room holds stays: one this device could
                // not keep (writeAll, its budget share full) left the older
                // copy here, and every refresh wrote that back over the
                // room's, off every peer. An edit made here is stamped after
                // the room's copy as well as this device's (roomStamp), so it
                // still goes.
                const theirs = existing === undefined ? null : peerRecordShape(event.collection, record.id, existing);
                if (theirs !== null && !isAhead(theirs, now) && isNewer(theirs, record)) {
                  if (!this.olderHere.get(event.collection)?.has(record.id)) behind.push(theirs);
                  this.xdb.forgetPendingRemoval?.(event.collection, record.id);
                  continue;
                }
                if (existing === undefined || !deepEqual(existing, json)) {
                  ymap.set(record.id, json);
                  // This device's copy is the room's now, not one older than it.
                  this.olderHere.get(event.collection)?.delete(record.id);
                }
                this.xdb.forgetPendingRemoval?.(event.collection, record.id);
              }
              // What this device listed before and no longer does, it removed.
              // A key it never listed is not one it removed (`listedHere`),
              // nor one it lacks because it could not keep the record; and a
              // reload of storage removes nothing (XDBEvent.reload).
              const before = this.listedHere.get(event.collection);
              const unstored = this.unstored.get(event.collection);
              if (!event.reload && before) {
                for (const k of Array.from(ymap.keys())) {
                  if (!listed.has(k) && before.has(k) && !unstored?.has(k)) {
                    ymap.delete(k);
                    this.xdb.forgetPendingRemoval?.(event.collection, k);
                  }
                }
              }
              this.listedHere.set(event.collection, listed);
              if (behind.length > 0) {
                this.isSyncing = true;
                try {
                  this.writeAll(event.collection, behind, new Map(raw.map((r) => [r.id, r])));
                } finally {
                  this.isSyncing = false;
                }
              }
            }
            break;

          // 'sync' events are local-only, ignore
        }
      });
    });
  }

  // ── Internal: Yjs → XDB (inbound) ──────────────────────

  /**
   * Start observing a single collection Y.Map for remote changes.
   *
   * `project` says whether to write the map's current contents into XDB
   * first. A map discovered from the document's `update` event was filled by
   * the very transaction that announced it, and an observer attached after
   * that transaction will never be told about it — so the first record of a
   * new collection arriving from a peer was missed unless another followed.
   * Discovery projects; the bootstrap does its own pull and passes false.
   */
  private observeCollection(collName: string, project: boolean): void {
    if (this.observedCollections.has(collName)) return;
    this.observedCollections.add(collName);

    const ymap = this.ydoc.getMap(collName);

    const handler = (event: Y.YMapEvent<unknown>) => {
      // Skip if we're currently writing to XDB (prevent echo)
      if (this.isSyncing) return;

      // Skip our own local transactions (from XDB → Yjs path).
      // But allow loads from providers (y-indexeddb, y-webrtc) even
      // if they report transaction.local=true. We distinguish by
      // checking transaction.origin: our outbound writes use the
      // default origin (null), while providers set origin to themselves.
      if (event.transaction.local && event.transaction.origin === null) {
        return;
      }

      this.isSyncing = true;
      // Local records newer than what the document now holds for them.
      const newer: XDBRecord[] = [];
      // Records a peer brought that were removed here for good, unheard (removalToTell).
      const removed: string[] = [];
      // What is written here, at once (writeAll).
      const toWrite: XDBRecord[] = [];
      // What a peer removed for good, removed here at once (removeAll).
      const gone: string[] = [];
      try {
        let local: Map<string, XDBRecord> | null = null;
        for (const [recordId, change] of event.changes.keys) {
          try {
            if (change.action === 'add' || change.action === 'update') {
              if (!local) local = new Map(this.xdb.getAllRaw(collName).map((r) => [r.id, r]));
              if (this.removalToTell(collName, recordId, local)) {
                removed.push(recordId);
                continue;
              }
              const val = ymap.get(recordId);
              // Same rule as projectCollection: a value that is not a record
              // is skipped, not thrown at the rest of the batch.
              const record = peerRecord(collName, recordId, val);
              if (!record) {
                if (val !== undefined) {
                  this.warnMalformed(collName, recordId);
                  if (!local.has(recordId)) this.markUnstored(collName, recordId);
                }
                continue;
              }
              // Weighed as projectCollection weighs it. Two peers that set
              // one record at once are ordered by the document, not by time:
              // a peer rejoining with no room cache puts its own copy back
              // in, and where that copy won, a stale edit overwrote every
              // newer one and a deleted record came back. A newer local copy
              // stays, and goes back into the document for the room.
              const mine = local.get(recordId);
              if (mine && isNewer(mine, record)) newer.push(mine);
              else if (!mine || isNewer(record, mine) || !deepEqual(recordToJSON(mine), recordToJSON(record))) {
                toWrite.push(record);
                continue;
              }
              this.listed(collName).add(recordId);
              this.markStored(collName, recordId);
            } else if (change.action === 'delete') {
              // Remote hard-delete, made whether or not this collection loaded
              // from the native store (XDBService.removeRecord `fromPeer`).
              this.markStored(collName, recordId);
              gone.push(recordId);
            }
          } catch (err) {
            this.warnMalformed(collName, recordId, err);
            if (change.action !== 'delete' && !local?.has(recordId)) this.markUnstored(collName, recordId);
          }
        }
        this.removeAll(collName, gone);
        this.writeAll(collName, toWrite, local ?? new Map());
      } finally {
        this.isSyncing = false;
      }
      // A transaction of our own (origin null), which this observer passes over.
      if (newer.length > 0 || removed.length > 0) {
        this.ydoc.transact(() => {
          for (const record of newer) ymap.set(record.id, recordToJSON(record));
          this.tellRemovals(collName, ymap, removed);
        });
      }
    };

    ymap.observe(handler);
    this.collectionObservers.set(collName, handler);

    if (project) this.projectCollection(collName, ymap);
  }

  /**
   * Set up dynamic collection discovery.
   *
   * When a remote peer creates a record in a collection we haven't seen,
   * a new Y.Map appears in ydoc.share. We detect this after every Y.Doc
   * update and start observing the new collection.
   */
  private setupYjsObservers(): void {
    // Observe existing collections from Y.Doc
    for (const [key] of this.ydoc.share) {
      if (!this.carries(key)) continue;
      this.observeCollection(key, false);
    }

    // Discover new collections after each Y.Doc update (one handler, however often linked).
    if (this.updateHandler) this.ydoc.off('update', this.updateHandler);
    this.updateHandler = () => {
      for (const [key] of this.ydoc.share) {
        if (!this.carries(key)) continue;
        if (!this.observedCollections.has(key)) {
          this.observeCollection(key, true);
        }
      }
    };
    this.ydoc.on('update', this.updateHandler);
  }
}

// ── Serialization ─────────────────────────────────────────

function recordToJSON(record: XDBRecord): Record<string, unknown> {
  return {
    id: record.id,
    collection: record.collection,
    data: record.data,
    created_at: record.created_at,
    updated_at: record.updated_at,
    deleted: record.deleted,
  };
}

/**
 * How far ahead of this device's clock a peer's stamp may be: the limit an
 * edit made here follows a stamp to (xdb-service.ts, STAMP_AHEAD_LIMIT_MS).
 */
const MAX_FUTURE_DRIFT_MS = STAMP_AHEAD_LIMIT_MS;

/** An ISO time, as XDB stamps every write (`toISOString`), with or without an offset. */
const ISO_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;

function isStamp(value: unknown): value is string {
  if (value === '') return true;
  return typeof value === 'string' && ISO_TIME.test(value) && Number.isFinite(Date.parse(value));
}

/** Whether a record's stamp is further ahead of this clock than any honest one is. */
function isAhead(record: XDBRecord, now: number): boolean {
  return record.updated_at !== '' && Date.parse(record.updated_at) > now + MAX_FUTURE_DRIFT_MS;
}

/**
 * The record a peer's value under `key` of map `collName` stands for, or null
 * when it is not one this device writes. Peers are not trusted to have
 * written one, and what is written is decided here, not by the value:
 *   - The id is the key. A value `{id: B}` under another key overwrote B, with
 *     no time weighed (the key's local copy was the one compared), a deleted
 *     or removed record included. An empty id made the whole collection
 *     unreadable on every browser peer.
 *   - The collection is the map's. The value's own `collection` was written,
 *     so a value in `notes` naming `_prefs` replaced the desktop's `_prefs`
 *     row, a collection peer sync never shares.
 *   - The stamps are times, and `updated_at` no more than a day ahead of this
 *     clock (MAX_FUTURE_DRIFT_MS): the newer stamp wins, so one stamped 9999
 *     from a peer that left pinned the record against every later edit, and
 *     a stamp that was not a time (`{}`) sorted above every one that was.
 * `null`, a string, or a record whose `data` is not an object would each have
 * thrown in the write that followed.
 */
function peerRecord(collName: string, key: string, val: unknown, now = Date.now()): XDBRecord | null {
  const record = peerRecordShape(collName, key, val);
  return record && !isAhead(record, now) ? record : null;
}

/** `peerRecord` without the time limit: null only for a value that is no record at all. */
function peerRecordShape(collName: string, key: string, val: unknown): XDBRecord | null {
  if (typeof val !== 'object' || val === null || Array.isArray(val)) return null;
  const json = val as Record<string, unknown>;
  if (typeof json.id !== 'string' || json.id === '' || json.id !== key) return null;
  if (json.data !== undefined && (typeof json.data !== 'object' || json.data === null || Array.isArray(json.data))) return null;
  if (json.deleted !== undefined && typeof json.deleted !== 'boolean') return null;
  const created = json.created_at ?? '';
  const updated = json.updated_at ?? '';
  if (typeof created !== 'string' || (created !== '' && !ISO_TIME.test(created)) || !isStamp(updated)) return null;
  return {
    id: json.id,
    collection: collName,
    data: (json.data as Record<string, unknown> | undefined) ?? {},
    created_at: asWritten(created),
    updated_at: asWritten(updated),
    deleted: (json.deleted as boolean | undefined) ?? false,
  };
}

/**
 * A peer's stamp written as XDB writes its own (`toISOString`), so that what
 * is kept here orders as text too, wherever something still compares it so.
 * One that is no time is left as it is (isStamp has refused it for
 * `updated_at`).
 */
function asWritten(stamp: string): string {
  const at = Date.parse(stamp);
  return stamp === '' || !Number.isFinite(at) ? stamp : new Date(at).toISOString();
}

// ── Sync Manager (multiple adapters) ──────────────────────
//
// Lives in xdb-sync.ts (NOT xdb.ts) to avoid circular dependency.
// xdb-sync.ts imports from xdb.ts, never the reverse.

import { getXDB } from './xdb';
// The key's spelling lives in a module that imports nothing, so the renderer
// can read it without loading this one (and yjs behind it).
import { getSyncRoomKey, persistenceNameFor, readSavedSyncRoom } from './xdb-sync-key';
import { isAppShown, onAppActivity } from './sync-activity';

/** Adapters, keyed by app scope and room together. */
const syncAdapters = new Map<string, XDBSyncAdapter>();

/** The most a room's document holds, written out: several times an app's own records with their history. */
export const MAX_ROOM_DOC_BYTES = 32 * 1024 * 1024;
/** How much comes in from a room between two measures of its document. */
export const ROOM_MEASURE_EVERY_BYTES = 2 * 1024 * 1024;

/**
 * The registry key for an app's room: a JSON tuple, so no app identifier or
 * room label can be spelled to collide with another pair.
 */
function registryKey(appId: string | undefined, room: string): string {
  return JSON.stringify([appId ?? null, room]);
}

function inScope(key: string, appId: string | undefined): boolean {
  const [owner] = JSON.parse(key) as [string | null, string];
  return owner === (appId ?? null);
}

/**
 * Start syncing an XDB instance to a room.
 * When `options.appId` is set, syncs the per-app XDB instance (not the default).
 * If this app already syncs this room, returns the existing adapter.
 * Persists the room to localStorage so sync can auto-resume after reload.
 */
export function startSync(options: XDBSyncOptions): XDBSyncAdapter {
  // Register this module so getSyncStatuses() works without dynamic import
  _setSyncModuleRef({ getAllSyncStatus });
  const key = registryKey(options.appId, options.room);
  const existing = syncAdapters.get(key);
  if (existing) {
    console.warn(`[XDB Sync] Room "${options.room}" already has an active sync adapter. Returning existing adapter — new options are ignored.`);
    return existing;
  }
  // Held here too, for a caller that is not the script's own `db.startSync` (a saved room
  // resumed after a reload): the name is written to the page's storage below as it is, and
  // each open room is a peer connection and a kept copy of the app's records.
  if (!isSyncRoomName(options.room)) {
    throw new Error(`[XDB Sync] A room's name is 1 to ${MAX_SYNC_ROOM_NAME_LEN} characters.`);
  }
  let open = 0;
  for (const openKey of syncAdapters.keys()) if (inScope(openKey, options.appId)) open++;
  if (open >= MAX_OPEN_SYNC_ROOMS_PER_APP) {
    throw new Error(`[XDB Sync] An app syncs at most ${MAX_OPEN_SYNC_ROOMS_PER_APP} rooms at a time; stop one before starting "${options.room.slice(0, 64)}".`);
  }
  // A room the adapter would refuse (its collections no list of names) is refused before
  // anything is kept of it.
  roomCollections(options.collections);
  // The room's cache goes on the app's list before it is opened (sync-room-caches.ts). Where
  // the list cannot be kept the room is opened without a cache: one nothing lists is one
  // nothing would delete.
  const cached = options.persist !== false && noteRoomCache(options.appId, options.room);
  if (!cached && options.persist !== false) {
    console.warn(`[XDB Sync] Room "${options.room.slice(0, 64)}" is joined with no saved copy on this device: the page's storage is full or cannot be written, so there is nowhere to keep count of it.`);
  }
  const adapter = new XDBSyncAdapter(getXDB(options.appId), cached ? options : { ...options, persist: false });
  // A room whose document outgrew what a room holds is left for good: its cache deleted, and
  // not the room the app goes back to after a reload, which would load it again.
  adapter.onOvergrown = () => {
    if (syncAdapters.get(key) === adapter) syncAdapters.delete(key);
    try {
      const savedKey = getSyncRoomKey(options.appId);
      if (localStorage.getItem(savedKey) === options.room) localStorage.removeItem(savedKey);
    } catch {
      // localStorage may be unavailable in restricted contexts
    }
    console.error(
      `[XDB Sync] Room "${options.room.slice(0, 64)}" was left and its saved copy deleted (unless another tab has the room open): what the room sent grew past what a room holds (${MAX_ROOM_DOC_BYTES / (1024 * 1024)} MB). The app's own records are untouched.`
    );
    void adapter.destroy();
  };
  if (!isAppShown(options.appId)) adapter.pause();
  adapter.connect();
  syncAdapters.set(key, adapter);
  try {
    localStorage.setItem(getSyncRoomKey(options.appId), options.room);
  } catch {
    // localStorage may be unavailable in restricted contexts
  }
  dropOldRoomCaches(options.appId);
  return adapter;
}

/**
 * Whether a room's cache is one to keep whatever its place on the app's list: its room is
 * open, or is the saved room, which the app goes back to when it starts.
 */
function roomCacheInUse(appId: string | undefined, room: string): boolean {
  return syncAdapters.has(registryKey(appId, room)) || readSavedSyncRoom(appId) === room;
}

/**
 * Whether this page has the room open in an adapter other than `leaving`, the one deleting
 * its cache (which may still be the registered one, where it was destroyed directly). The
 * saved room does not keep a cache its app has asked to be deleted.
 */
function roomFreeHere(appId: string | undefined, room: string, leaving: XDBSyncAdapter): boolean {
  const open = syncAdapters.get(registryKey(appId, room));
  return open === undefined || open === leaving;
}

/**
 * Delete the caches of the rooms an app joined longest ago, past the number an app keeps
 * (sync-room-caches.ts). Asked as a room is started, the one time the list grows. An app that
 * joined a new name each time and left kept a cache for every name it had ever used.
 */
function dropOldRoomCaches(appId: string | undefined): void {
  const kept = keptRoomCaches(appId);
  const over = kept.length - MAX_KEPT_ROOM_CACHES_PER_APP;
  if (over <= 0) return;
  const going = kept.filter((room) => !roomCacheInUse(appId, room)).slice(0, over);
  // Off the list first: a room joined again while its cache is being deleted goes back on
  // it, and is not then taken off by a deletion that began before.
  forgetRoomCaches(appId, going);
  for (const room of going) {
    void deleteRoomCache(persistenceNameFor(appId, room), () => !roomCacheInUse(appId, room)).then((gone) => {
      // Open in another tab, or joined here since: kept, and tried again at a later start.
      if (!gone) restoreRoomCache(appId, room);
    });
  }
}

/**
 * Leave a room and release its adapter, and nothing else: the saved room —
 * what {@link getSavedSyncRoom} answers, the app's memory of where it last
 * was — is left where it is. Returns whether there was an adapter to close.
 *
 * For a host closing one room, not for an app leaving a room; an app calls
 * {@link stopSync}, and forgetting the room is part of leaving it. A host's
 * mount-time cleanup once used `stopSync` for this, and because the room it
 * closed was the saved one, each mount erased the very room it was there to
 * offer back: a room survived exactly one reload. (That cleanup is gone: an
 * app's rooms close with the app, sync-activity.ts.)
 */
export function closeSyncRoom(room: string, appId?: string): boolean {
  const key = registryKey(appId, room);
  const adapter = syncAdapters.get(key);
  if (!adapter) return false;
  syncAdapters.delete(key);
  adapter.close();
  return true;
}

/**
 * Stop syncing — leaves the room and releases the adapter; the offline cache
 * in IndexedDB is kept, while the room is among those the app joined last
 * (dropOldRoomCaches). The saved room is forgotten with it, so the next
 * mount does not offer back a room the app chose to leave.
 *
 * With a room, stops that room for this app. Without one, stops every room
 * this app is in — and only this app's: a document that mounts several apps
 * at once must not have one app's `stopSync()` cut the others off. A host
 * that wants everything gone calls {@link stopAllSync}.
 */
export function stopSync(room?: string, appId?: string): void {
  if (room) {
    closeSyncRoom(room, appId);
    try {
      const storageKey = getSyncRoomKey(appId);
      const saved = localStorage.getItem(storageKey);
      if (saved === room) localStorage.removeItem(storageKey);
    } catch {
      // localStorage may be unavailable in restricted contexts
    }
  } else {
    closeAppRooms(appId);
    try {
      localStorage.removeItem(getSyncRoomKey(appId));
    } catch {
      // localStorage may be unavailable in restricted contexts
    }
  }
}

/** Leave and release every room `appId` is in, keeping the room it saved. */
function closeAppRooms(appId: string | undefined): void {
  for (const [key, adapter] of Array.from(syncAdapters.entries())) {
    if (!inScope(key, appId)) continue;
    syncAdapters.delete(key);
    adapter.close();
  }
}

// An app's rooms follow its host (sync-activity.ts): they wait while it is
// behind another app and close with it. They ran on in a background tab, and
// after the app closed, talking to peers and writing what they said into its
// records until the same app was opened again.
onAppActivity((appKey, activity) => {
  const appId = appKey === '' ? undefined : appKey;
  if (activity === 'closed') {
    closeAppRooms(appId);
    return;
  }
  for (const [key, adapter] of syncAdapters) {
    if (!inScope(key, appId)) continue;
    if (activity === 'shown') adapter.resume();
    else adapter.pause();
  }
});

/**
 * Stop every adapter in every app scope. For a host tearing the page down —
 * not for an app, which may only stop its own.
 */
export function stopAllSync(): void {
  for (const [key, adapter] of Array.from(syncAdapters.entries())) {
    syncAdapters.delete(key);
    adapter.close();
  }
}

/**
 * Destroy sync completely — disconnects AND deletes the IndexedDB cache.
 * Use this for full cleanup when you want to wipe CRDT state. Scoped to one
 * app exactly as `stopSync` is. A cache another tab of the app still has
 * open is kept, for that tab's room (see {@link XDBSyncAdapter.destroy}).
 */
export function destroySync(room?: string, appId?: string): Promise<void> {
  const pending: Promise<void>[] = [];
  if (room) {
    const key = registryKey(appId, room);
    const adapter = syncAdapters.get(key);
    if (adapter) {
      syncAdapters.delete(key);
      pending.push(adapter.destroy());
    }
  } else {
    for (const [key, adapter] of Array.from(syncAdapters.entries())) {
      if (!inScope(key, appId)) continue;
      syncAdapters.delete(key);
      pending.push(adapter.destroy());
    }
  }
  return Promise.all(pending).then(() => undefined);
}

/**
 * Get an app's sync adapter by room name, or its first active adapter when
 * no room is given. Never another app's.
 */
export function getSyncAdapter(room?: string, appId?: string): XDBSyncAdapter | null {
  if (room) {
    return syncAdapters.get(registryKey(appId, room)) || null;
  }
  for (const [key, adapter] of syncAdapters) {
    if (inScope(key, appId)) return adapter;
  }
  return null;
}

/**
 * Get status of all active sync rooms — every app's, or one app's.
 */
export function getAllSyncStatus(appId?: string): XDBSyncStatus[] {
  const out: XDBSyncStatus[] = [];
  for (const [key, adapter] of syncAdapters) {
    if (appId !== undefined && !inScope(key, appId)) continue;
    out.push(adapter.getStatus());
  }
  return out;
}

/**
 * Get the saved sync room from localStorage (for auto-resume after reload).
 */
export function getSavedSyncRoom(appId?: string): string | null {
  return readSavedSyncRoom(appId);
}
