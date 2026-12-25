/**
 * A project's assets in the browser's store, apart from its text.
 *
 * The record a session is restored from held the project whole: every
 * page, and every picture as base64 inside the same string. That was one
 * write at each Save. Once unsaved work was kept as it is made
 * (utils/recoveryCopy.ts) it was that write at every change, megabytes of
 * pictures re-encoded for a word typed; so the copy left the assets out
 * above a budget, and then a project whose pictures the store had been
 * keeping since its last Save lost them from the record at the first edit
 * after it.
 *
 * Text changes all the time and assets hardly ever, so they are kept
 * apart. The session's text names each asset (`files.assetRefs`: its place,
 * its size and a hash of its bytes) and holds none of them. The assets are
 * one record of their own, written when the set changes and not otherwise:
 *
 *  - The signature of a set is, for each asset in the order of its id, the
 *    id, the path, the type, the length in bytes and a hash of the bytes:
 *    a 32-bit FNV-1a beside a second 32-bit hash that mixes in where each
 *    byte stands. The hash is worked out once for each byte array (an
 *    asset that is replaced is a new array) and remembered, so asking for
 *    the signature at every change costs nothing after the first.
 *  - A small head record holds the signature that is stored and the tab
 *    that stored it. It is read before each write, so a set another tab has
 *    put in the store since is seen and written over: the last writer wins
 *    for the assets as it does for the text, and the other tab is told
 *    (hooks/useRecoveryCopy.ts hears either key change).
 *  - The text is written first. If the store then refuses the assets, the
 *    text is kept all the same and the older set is left where it was: a
 *    restore puts back each asset the text names that the store still has
 *    (matched by id, size and hash), leaves out the rest with their places
 *    in the file tree, and the offer says how many are not in it. A set the
 *    store has refused is not encoded and tried again at every change: it
 *    is tried again when the set is another, and by a Save, which is asked
 *    for and may come after room has been made.
 *  - A project with no assets removes the record: megabytes of another
 *    project's pictures would otherwise sit in a store a few megabytes deep.
 *
 * A large file the Builder keeps beside the project (`source.extraEntries`: a game's
 * terrain, a database) is one of the set too, with the id `extra:<path>`. The text
 * holds its place there, empty, and joining fills it.
 *
 * A project with much text (a large game's scripts and scene) has its large text
 * files in the set as well, `text:<id>`, as long as they are as the database has
 * them. One that was changed is in the text: that is written at once as the page
 * is closed, and the database may not be (openProject.ts, `projectAssets`).
 *
 * A set the store has no room for goes to the browser's database, each file
 * by its size and hash (assetContents.ts, `storeAssetsApart`). The record here
 * then holds the signature and `database: true` in place of the files.
 *
 * A record written before this (assets inline in the session) restores as
 * it always did: joining leaves it as it is.
 */

import type { AssetFile, LogicFileState } from '../types/builder';
import { encodeAsset, type SerializedAssetFile } from './sessionAssets';
import { contentOf, contentStoreHere, fetchContents, keepContents, sweepContents } from './assetContents';
import { base64ToBytes, bytesToBase64 } from './base64';

export const SESSION_ASSETS_KEY = 'softn.builder.session.assets.v1';
export const SESSION_ASSETS_HEAD_KEY = 'softn.builder.session.assets.head.v1';
/** There while the browser's database has files of a project, for a page to clear it once nothing names them. */
const DATABASE_USED_KEY = 'softn.builder.files.v1';

/** This page, among the tabs the editor is open in. */
export const TAB_ID = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

/** An asset as the session's text names it: where it is, and enough to know its bytes again. */
export interface AssetRef {
  bundlePath?: string;
  name: string;
  type: string;
  size: number;
  hash: string;
}

/** A project's assets as they stood at one moment: what the text names, and the bytes themselves. */
export interface CapturedAssets {
  signature: string;
  refs: Array<[string, AssetRef]>;
  files: Array<[string, AssetFile]>;
  /** For the browser's database and nowhere else: it holds text that has no room beside the rest. */
  database?: boolean;
}

/** The store, as much of it as is used. A store handed in by a test may only write. */
export type AssetStore = Pick<Storage, 'setItem'> & Partial<Pick<Storage, 'getItem' | 'removeItem'>>;

const hashes = new WeakMap<Uint8Array, string>();

/** A 32-bit FNV-1a of the bytes beside a second 32-bit hash that mixes in each byte's place, remembered for the array. */
function hashOf(bytes: Uint8Array): string {
  const known = hashes.get(bytes);
  if (known !== undefined) return known;
  let a = 0x811c9dc5;
  let b = 0x01000193;
  for (let i = 0; i < bytes.length; i++) {
    a = Math.imul(a ^ bytes[i], 0x01000193);
    b = Math.imul(b ^ ((bytes[i] + i) & 0xff), 0x85ebca6b);
  }
  const hash = `${(a >>> 0).toString(36)}.${(b >>> 0).toString(36)}`;
  hashes.set(bytes, hash);
  return hash;
}

export function assetRef(asset: AssetFile): AssetRef {
  return { ...(asset.bundlePath ? { bundlePath: asset.bundlePath } : {}), name: asset.name, type: asset.type, size: asset.data.byteLength, hash: hashOf(asset.data) };
}

const EXTRA = 'extra:';
const TEXT = 'text:';
/** Characters from which a project has much text, and those above which one file of it is large. */
const MUCH_TEXT = 1_000_000;
const LARGE_TEXT = 64 * 1024;
const encoded = new WeakMap<LogicFileState, AssetFile>();

/**
 * The large text files that need not be in the session's text, by their ids. `isNew`: the project was
 * only just opened, so that nothing is lost if they do not reach the database.
 */
export function textsApart(logicFiles: ReadonlyMap<string, LogicFileState>, isNew: boolean): Map<string, AssetFile> {
  const apart = new Map<string, AssetFile>();
  if (!contentStoreHere() || [...logicFiles.values()].reduce((sum, file) => sum + file.content.length, 0) < MUCH_TEXT) return apart;
  for (const [id, file] of logicFiles) {
    if (file.content.length <= LARGE_TEXT) continue;
    let asset = encoded.get(file);
    if (!asset) {
      asset = { bundlePath: file.path, name: file.path.slice(file.path.lastIndexOf('/') + 1), type: 'text/plain', data: new TextEncoder().encode(file.content) };
      encoded.set(file, asset);
    }
    if (isNew || contentOf(assetRef(asset)) !== undefined) apart.set(id, asset);
  }
  return apart;
}
/** Bytes above which a file kept beside the project is no part of its text. */
const LARGE_EXTRA = 64 * 1024;

/** The id of a file kept beside the project that is kept as an asset is; null for one the text holds. */
export const extraAssetId = (path: string, bytes: Uint8Array): string | null => (bytes.byteLength > LARGE_EXTRA ? EXTRA + path : null);

/** The assets as they stand, with the large files kept beside the project: the same objects, which are never changed in place. */
export function captureAssets(
  assetFiles: ReadonlyMap<string, AssetFile>,
  extraEntries: ReadonlyMap<string, Uint8Array> = new Map(),
  texts: ReadonlyMap<string, AssetFile> = new Map(),
): CapturedAssets {
  const extras = [...extraEntries].flatMap(([path, data]): Array<[string, AssetFile]> => {
    const id = extraAssetId(path, data);
    return id === null ? [] : [[id, { bundlePath: path, name: path.slice(path.lastIndexOf('/') + 1), type: 'application/octet-stream', data }]];
  });
  const files = [...assetFiles.entries(), ...extras, ...[...texts].map(([id, asset]): [string, AssetFile] => [TEXT + id, asset])].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const refs = files.map(([id, asset]) => [id, assetRef(asset)] as [string, AssetRef]);
  const signature = refs.map(([id, ref]) => [id, ref.bundlePath ?? ref.name, ref.type, ref.size, ref.hash].join('\t')).join('\n');
  return { signature, refs, files, ...(texts.size > 0 ? { database: true } : {}) };
}

export type AssetsStored =
  | { kind: 'none' }
  | { kind: 'unchanged' }
  | { kind: 'written' }
  | { kind: 'refused'; error: unknown };

/** More bytes than any browser's store takes of a page, written as text. */
export const NEVER_FITS = 8_000_000;

/** The signature of a set the store would not take, so that it is not encoded again for every change. */
let refused: string | null = null;

/** The set asked for last that is on its way to the browser's database. */
let going: { signature: string; done: Promise<boolean> } | null = null;

function storedSignature(storage: AssetStore): string | null {
  try {
    const head = storage.getItem?.(SESSION_ASSETS_HEAD_KEY);
    if (!head) return null;
    const signature = (JSON.parse(head) as { signature?: unknown }).signature;
    return typeof signature === 'string' ? signature : null;
  } catch {
    return null;
  }
}

/**
 * Put the set in the store, unless it is the set that is there. Never
 * throws. `again` asks the store for a set it has refused before.
 */
export function storeAssets(storage: AssetStore, captured: CapturedAssets, options: { again?: boolean } = {}): AssetsStored {
  if (captured.files.length === 0) {
    try {
      if (storage.getItem?.(SESSION_ASSETS_HEAD_KEY) != null || storage.getItem?.(SESSION_ASSETS_KEY) != null) {
        storage.removeItem?.(SESSION_ASSETS_KEY);
        storage.removeItem?.(SESSION_ASSETS_HEAD_KEY);
      }
    } catch {
      // A record that cannot be removed is one nothing names any more.
    }
    refused = null;
    going = null;
    return { kind: 'none' };
  }
  if (storedSignature(storage) === captured.signature) return { kind: 'unchanged' };
  // More than any browser's store takes of a page is not made into text only to be refused.
  if (captured.database || captured.refs.reduce((sum, [, ref]) => sum + ref.size, 0) > NEVER_FITS) refused = captured.signature;
  else if (options.again) refused = null;
  if (refused === captured.signature) return { kind: 'refused', error: new Error('the store would not take this set of assets') };
  try {
    const files = captured.files.map(([id, asset], at) => [id, { ...encodeAsset(asset), size: captured.refs[at][1].size, hash: captured.refs[at][1].hash }]);
    storage.setItem(SESSION_ASSETS_KEY, JSON.stringify({ signature: captured.signature, files }));
  } catch (error) {
    refused = captured.signature;
    return { kind: 'refused', error };
  }
  refused = null;
  try {
    storage.setItem(SESSION_ASSETS_HEAD_KEY, JSON.stringify({ signature: captured.signature, tab: TAB_ID }));
  } catch {
    // Without its head the set is written again next time, which is all that is lost.
  }
  return { kind: 'written' };
}

/**
 * Keep a set that the store refused in the browser's database. Null when there
 * is none. The answer is whether the store now says so: not when a newer set
 * was asked for in the meantime, which gives its own answer, or another tab has
 * put its own set there.
 */
export function storeAssetsApart(storage: AssetStore, captured: CapturedAssets): Promise<boolean> | null {
  if (!contentStoreHere()) return null;
  if (going?.signature === captured.signature) return going.done;
  const mine = { signature: captured.signature, done: Promise.resolve(false) };
  const before = going?.done ?? Promise.resolve(false);
  const there = storage.getItem?.(SESSION_ASSETS_HEAD_KEY) ?? null;
  mine.done = before.then(async () => {
    try {
      if (going !== mine) return false;
      storage.setItem(DATABASE_USED_KEY, '1');
      await keepContents(captured.files.map(([, asset], at) => ({ ref: captured.refs[at][1], bytes: asset.data })));
      if (going !== mine || (storage.getItem?.(SESSION_ASSETS_HEAD_KEY) ?? null) !== there) return false;
      storage.setItem(SESSION_ASSETS_KEY, JSON.stringify({ signature: captured.signature, database: true }));
      storage.setItem(SESSION_ASSETS_HEAD_KEY, JSON.stringify({ signature: captured.signature, tab: TAB_ID }));
      return true;
    } catch (error) {
      console.warn('[Builder] The files of the project could not be kept in this browser:', error);
      return false;
    } finally {
      if (going === mine) going = null;
    }
  });
  going = mine;
  return mine.done;
}

/**
 * Fetch the files of a session whose record of assets says that the browser's database has them, for
 * joinStoredSession to find. Null when it does not say so, and there is nothing to wait for.
 */
export function fetchAssetsApart(raw: string | null, record: string | null): Promise<void> | null {
  return raw !== null && record?.endsWith('"database":true}') ? fetchContents([raw]) : null;
}

/**
 * As the page starts: fetch what the session has in the browser's database, for the page to wait for
 * before it is drawn. Null when it has nothing there, which is so for all but the largest projects.
 * `aside` is the session in Recovery, whose files are left where they are.
 */
export function assetsApart(storage: Pick<Storage, 'getItem' | 'removeItem'>, session: string | null, aside: string | null): Promise<void> | null {
  if (!contentStoreHere() || storage.getItem(DATABASE_USED_KEY) === null) return null;
  const fetched = fetchAssetsApart(session, storage.getItem(SESSION_ASSETS_KEY));
  void (fetched ?? Promise.resolve())
    .then(() => sweepContents([session, aside]))
    .then((left) => {
      if (!left) storage.removeItem(DATABASE_USED_KEY);
    })
    .catch(() => undefined);
  return fetched;
}

/** For tests: forget which set the store refused. */
export function resetRefusedAssets(): void {
  refused = null;
  going = null;
}

/** How many assets a stored session names, and how many of them the store does not have. */
export interface AssetsKept {
  total: number;
  missing: number;
}

type StoredAsset = SerializedAssetFile & { size?: unknown; hash?: unknown };

const fromDatabase = (ref: AssetRef): string | undefined => {
  const bytes = contentOf(ref);
  return bytes && bytesToBase64(bytes);
};

/**
 * A stored session with its assets put back into it from their own record:
 * the shape a session has always been restored from. Each asset the text
 * names that the store still has is put back; one it has not is left out,
 * with its place in the file tree, its tab and the focus if it had it. A
 * session that holds its assets itself, as every record did before they
 * were kept apart, is handed back as it is.
 */
export function joinStoredSession(raw: string, assetsRaw: string | null): { raw: string; assets: AssetsKept } {
  let session: { files?: { assetRefs?: unknown; assetFiles?: unknown; logicFiles?: unknown; nodes?: unknown; openTabs?: unknown; activeFileId?: unknown }; source?: { extraEntries?: unknown } };
  try {
    session = JSON.parse(raw);
  } catch {
    return { raw, assets: { total: 0, missing: 0 } };
  }
  const files = session?.files;
  if (!files || typeof files !== 'object' || !Array.isArray(files.assetRefs)) {
    const inline = Array.isArray(files?.assetFiles) ? files.assetFiles.length : 0;
    return { raw, assets: { total: inline, missing: 0 } };
  }

  const stored = new Map<string, StoredAsset>();
  try {
    const record = assetsRaw ? (JSON.parse(assetsRaw) as { files?: unknown }) : null;
    for (const entry of Array.isArray(record?.files) ? record.files : []) {
      if (Array.isArray(entry) && typeof entry[0] === 'string' && entry[1] && typeof entry[1] === 'object' && typeof (entry[1] as StoredAsset).data === 'string') {
        stored.set(entry[0], entry[1] as StoredAsset);
      }
    }
  } catch {
    // A record that cannot be read holds nothing.
  }

  const kept: Array<[string, SerializedAssetFile]> = [];
  const extras = new Map<string, string>();
  const texts = new Map<string, string>();
  const gone = new Set<string>();
  // Each entry is taken as this Builder writes it, an [id, reference] pair, only when it is one: an entry it did not
  // write (another version's, a hand edit) threw here, outside every catch, so the Builder stopped at each start and
  // Recovery's Download of that copy failed. An entry with an id and no usable reference (a bare id, too) is an asset
  // not kept, taken out of the file tree and the tabs like any other; one without an id names nothing; an id listed
  // twice is one asset, so the offer's "N of its M" counts each once.
  const seen = new Set<string>();
  for (const entry of files.assetRefs as unknown[]) {
    const id = typeof entry === 'string' ? entry : Array.isArray(entry) && typeof entry[0] === 'string' ? entry[0] : null;
    if (id === null || seen.has(id)) continue;
    seen.add(id);
    const ref = Array.isArray(entry) && entry[1] && typeof entry[1] === 'object' ? (entry[1] as AssetRef) : null;
    const found = ref ? stored.get(id) : undefined;
    const data = !ref ? undefined : found && found.size === ref.size && found.hash === ref.hash ? found.data : fromDatabase(ref);
    if (id.startsWith(EXTRA) && data !== undefined) extras.set(id.slice(EXTRA.length), data);
    else if (id.startsWith(TEXT) && data !== undefined) texts.set(id.slice(TEXT.length), new TextDecoder('utf-8', { ignoreBOM: true }).decode(base64ToBytes(data)));
    else if (ref && data !== undefined) {
      kept.push([id, { ...(ref.bundlePath ? { bundlePath: ref.bundlePath } : {}), name: ref.name, type: ref.type, data }]);
    } else {
      gone.add(id);
    }
  }
  files.assetFiles = kept;
  delete files.assetRefs;
  if (Array.isArray(session.source?.extraEntries)) {
    // Each in the place it had, and not there at all when its bytes are not: an empty file would be a wrong one.
    session.source.extraEntries = (session.source.extraEntries as Array<[string, string]>)
      .filter((entry) => !gone.has(EXTRA + entry?.[0]))
      .map((entry) => (extras.has(entry?.[0]) ? [entry[0], extras.get(entry[0])] : entry));
  }
  const missing = gone.size;
  for (const id of [...gone]) if (id.startsWith(TEXT)) gone.add(id.slice(TEXT.length));
  if (Array.isArray(files.logicFiles) && (texts.size > 0 || missing > 0)) {
    files.logicFiles = (files.logicFiles as Array<[string, LogicFileState]>)
      .filter((entry) => !gone.has(entry?.[0]))
      .map((entry) => (texts.has(entry?.[0]) ? [entry[0], { ...entry[1], content: texts.get(entry[0]) }] : entry));
  }
  if (gone.size > 0) {
    if (Array.isArray(files.nodes)) {
      files.nodes = (files.nodes as Array<[string, { children?: string[] }]>)
        .filter(([id]) => !gone.has(id))
        .map(([id, node]) => (node?.children?.some((child) => gone.has(child)) ? [id, { ...node, children: node.children.filter((child) => !gone.has(child)) }] : [id, node]));
    }
    if (Array.isArray(files.openTabs)) files.openTabs = (files.openTabs as string[]).filter((id) => !gone.has(id));
    if (typeof files.activeFileId === 'string' && gone.has(files.activeFileId)) files.activeFileId = null;
  }
  return { raw: JSON.stringify(session), assets: { total: seen.size, missing } };
}

/** What the offer to restore says of assets that are not in the copy; nothing when all of them are. */
export function missingAssetsSentence(assets: AssetsKept): string {
  if (assets.missing === 0) return '';
  const which = assets.missing >= assets.total ? 'Its pictures and other assets' : `${assets.missing} of its ${assets.total} pictures and other assets`;
  return ` ${which} could not be kept in this browser and ${assets.missing === 1 && assets.missing < assets.total ? 'is' : 'are'} not in it: add them again, or open the file you last saved.`;
}
