/**
 * Where a project's pictures and other files go when the browser's store for text
 * (localStorage, about 5 MB in all) will not take them: IndexedDB, which holds a
 * hundred times that. A game with its models and sounds was "saved on this device
 * without its pictures" before, and came back without them after a reload.
 *
 * Each file is kept once, by the size and hash the session's text names it by
 * (storedAssets.ts, `AssetRef`), so a set that changes in one file writes that file.
 * The record of the assets in localStorage then only says that they are here.
 *
 * The page reads its session as it starts, at once. So what a session names is
 * fetched before the page is drawn (`contentsFor`, main.tsx) and is in hand here
 * after that. Whatever fails, a file that is not found is a file the store does
 * not have, as it always was: the offer to restore says how many are missing.
 */

/** Enough of an asset reference to find its bytes. */
export interface ContentName {
  size: number;
  hash: string;
}

const HOUR = 3600 * 1000;
const keyOf = ({ size, hash }: ContentName): string => `${hash}.${size}`;
const contents = new Map<string, Uint8Array>();

let opened: Promise<IDBDatabase> | undefined;
function database(): Promise<IDBDatabase> {
  return (opened ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('softn-builder-files', 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore('contents');
      // Apart, so that looking through the times does not read the files.
      request.result.createObjectStore('used');
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error('Another tab holds the file store.'));
  }).catch((error) => {
    opened = undefined;
    throw error;
  }));
}

async function work<T>(act: (files: IDBObjectStore, used: IDBObjectStore) => T): Promise<T> {
  const transaction = (await database()).transaction(['contents', 'used'], 'readwrite');
  const result = act(transaction.objectStore('contents'), transaction.objectStore('used'));
  await new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = transaction.onabort = () => reject(transaction.error ?? new Error('The browser did not store the files.'));
  });
  return result;
}

/** Whether this browser has such a store at all. One that then refuses is found out by `keepContents`. */
export const contentStoreHere = (): boolean => typeof indexedDB !== 'undefined';

/** The bytes of a file that was fetched or kept by this page. */
export const contentOf = (name: ContentName): Uint8Array | undefined => contents.get(keyOf(name));

/** Keep these files: those that are not there yet are written. Rejects when the browser will not. */
export async function keepContents(files: Array<{ ref: ContentName; bytes: Uint8Array }>): Promise<void> {
  const at = Date.now();
  const byKey = new Map(files.map(({ ref, bytes }) => [keyOf(ref), bytes]));
  await work((store, used) => {
    for (const [key, bytes] of byKey) {
      used.put(at, key);
      const there = store.getKey(key);
      there.onsuccess = () => {
        if (there.result === undefined) store.put(bytes, key);
      };
    }
  });
  // The project's own files, not copies: they cost nothing here while it is open.
  contents.clear();
  for (const [key, bytes] of byKey) contents.set(key, bytes);
}

/** The files the stored sessions name, by the texts they are stored as. */
function named(sessions: Array<string | null>): ContentName[] {
  return sessions.flatMap((raw) => {
    try {
      const refs = (JSON.parse(raw ?? 'null') as { files?: { assetRefs?: unknown } } | null)?.files?.assetRefs;
      return Array.isArray(refs) ? refs.flatMap((entry) => (typeof entry?.[1]?.hash === 'string' && typeof entry[1].size === 'number' ? [entry[1] as ContentName] : [])) : [];
    } catch {
      return [];
    }
  });
}

/** Fetch what these sessions name and this page does not have yet. */
export async function fetchContents(sessions: Array<string | null>): Promise<void> {
  const wanted = [...new Set(named(sessions).map(keyOf))].filter((key) => !contents.has(key));
  if (wanted.length === 0 || !contentStoreHere()) return;
  try {
    const found = await work((store) => wanted.map((key) => [key, store.get(key)] as const));
    for (const [key, { result }] of found) {
      if (result instanceof Uint8Array) contents.set(key, result);
    }
  } catch (error) {
    console.warn('[Builder] The files kept in this browser could not be read:', error);
  }
}

/**
 * Clear what none of these sessions names and nobody has used for an hour (another tab may be about
 * to name what it has just kept). Whether anything is left.
 */
export async function sweepContents(sessions: Array<string | null>): Promise<boolean> {
  const wanted = new Set(named(sessions).map(keyOf));
  const at = Date.now();
  let left = 0;
  try {
    await work((store, used) => {
      used.openCursor().onsuccess = (event) => {
        const cursor = (event.target as IDBRequest<IDBCursorWithValue | null>).result;
        if (!cursor) return;
        if (wanted.has(String(cursor.key)) || Number(cursor.value) > at - HOUR) left += 1;
        else {
          store.delete(cursor.key);
          cursor.delete();
        }
        cursor.continue();
      };
    });
    return left > 0;
  } catch {
    // Nothing is known of what is there, so it is looked at again next time.
    return true;
  }
}

/** For tests: a page that has just been opened. */
export async function forgetContents(): Promise<void> {
  contents.clear();
  (await opened?.catch(() => undefined))?.close();
  opened = undefined;
}
