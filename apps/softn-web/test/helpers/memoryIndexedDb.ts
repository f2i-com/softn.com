/**
 * As much of the browser's own IndexedDB as the web container's three databases are read, copied
 * and cleared with (src/lib/appCacheStorage.ts): `open` with an upgrade, object stores with keys
 * given apart, cursors over a range of keys, and transactions that complete when they are left
 * idle. A cursor over values counts the bytes it hands over, and any database can be told to
 * refuse to open or to write, as one with no room left does.
 */

/** After what is going on now, and without the 15 ms a timer may take to do nothing. */
const soon: (what: () => void) => unknown = typeof setImmediate === 'function' ? setImmediate : (what) => setTimeout(what, 0);

type Key = string | Key[];
interface Range { lower: Key; upper: Key }
interface Request { result?: unknown; error?: unknown; onsuccess?: (() => void) | null; onerror?: (() => void) | null }

export const memoryKeyRange = { bound: (lower: Key, upper: Key): Range => ({ lower, upper }) };

/** IndexedDB's order: strings by code unit, every array after every string, arrays item by item. */
function compare(a: Key, b: Key): number {
  if (typeof a === 'string' && typeof b === 'string') return a < b ? -1 : a > b ? 1 : 0;
  if (typeof a === 'string') return -1;
  if (typeof b === 'string') return 1;
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    const order = compare(a[i], b[i]);
    if (order !== 0) return order;
  }
  return a.length - b.length;
}

const sizeOf = (value: unknown): number => {
  if (value instanceof Uint8Array) return value.byteLength;
  return value && typeof value === 'object' ? Object.values(value).reduce((sum: number, one) => sum + sizeOf(one), 0) : 0;
};

export class MemoryIndexedDb {
  /** Rows by `database/store`, in no order of their own. */
  readonly rows = new Map<string, Array<[Key, unknown]>>();
  /** Bytes of the values read through cursors and gets. */
  bytesRead = 0;
  readonly refusesToOpen = new Set<string>();
  readonly refusesToWrite = new Set<string>();
  /** Told of each transaction that has written, once it has. */
  wrote?: () => void;
  private readonly versions = new Map<string, number>();

  /** The rows of a store: for a test to fill and to look at. */
  store(database: string, name: string): Array<[Key, unknown]> {
    const at = `${database}/${name}`;
    if (!this.rows.has(at)) this.rows.set(at, []);
    if (!this.versions.has(database)) this.versions.set(database, 2);
    return this.rows.get(at)!;
  }

  open(database: string, version = 1): Request & { onupgradeneeded?: (() => void) | null; onblocked?: (() => void) | null } {
    const request: ReturnType<MemoryIndexedDb['open']> = {};
    soon(() => {
      if (this.refusesToOpen.has(database)) {
        request.error = new Error(`${database} would not open`);
        request.onerror?.();
        return;
      }
      const upgrade = version > (this.versions.get(database) ?? 0);
      if (upgrade) this.versions.set(database, version);
      request.result = this.connection(database);
      if (upgrade) request.onupgradeneeded?.();
      request.onsuccess?.();
    });
    return request;
  }

  private connection(database: string): unknown {
    return {
      version: this.versions.get(database),
      objectStoreNames: { contains: (name: string) => this.rows.has(`${database}/${name}`) },
      createObjectStore: (name: string) => { this.store(database, name); },
      close() {},
      transaction: (name: string, mode = 'readonly') => this.transaction(database, name, mode),
    };
  }

  private transaction(database: string, name: string, mode: string): unknown {
    const rows = this.store(database, name);
    const before = [...rows];
    const tx: { oncomplete?: () => void; onabort?: () => void; onerror?: () => void; error?: unknown; objectStore?: () => unknown } = {};
    let pending = 0;
    let wrote = false;
    const settle = (): void => {
      if (pending > 0) return;
      if (wrote && this.refusesToWrite.has(database)) {
        rows.splice(0, rows.length, ...before);
        tx.error = new Error(`${database} has no room`);
        tx.onabort?.();
      } else {
        if (wrote) this.wrote?.();
        tx.oncomplete?.();
      }
    };
    const ask = (work: () => unknown): Request => {
      const request: Request = {};
      pending += 1;
      soon(() => {
        request.result = work();
        request.onsuccess?.();
        pending -= 1;
        if (pending === 0) soon(settle);
      });
      return request;
    };
    const write = (): void => {
      if (mode !== 'readwrite') throw new Error('The transaction is read-only');
      wrote = true;
    };
    const drop = (key: Key): void => {
      const at = rows.findIndex(([one]) => compare(one, key) === 0);
      if (at >= 0) rows.splice(at, 1);
    };
    const cursor = (range: Range | undefined, values: boolean): Request => {
      const keys = rows.map(([key]) => key).sort(compare)
        .filter((key) => !range || (compare(key, range.lower) >= 0 && compare(key, range.upper) <= 0));
      const request: Request = {};
      const next = (): void => {
        pending += 1;
        soon(() => {
          const key = keys.shift();
          const row = key === undefined ? undefined : rows.find(([one]) => compare(one, key) === 0);
          if (row && values) this.bytesRead += sizeOf(row[1]);
          request.result = row
            ? { key: row[0], ...(values ? { value: row[1] } : {}), continue: next, delete: () => { write(); drop(row[0]); } }
            : null;
          request.onsuccess?.();
          pending -= 1;
          if (pending === 0) soon(settle);
        });
      };
      next();
      return request;
    };
    tx.objectStore = () => ({
      get: (key: Key) => ask(() => {
        const value = rows.find(([one]) => compare(one, key) === 0)?.[1];
        this.bytesRead += sizeOf(value);
        return value;
      }),
      put: (value: unknown, key: Key) => { write(); return ask(() => { drop(key); rows.push([key, value]); }); },
      delete: (key: Key) => { write(); return ask(() => drop(key)); },
      openCursor: (range?: Range) => cursor(range, true),
      openKeyCursor: (range?: Range) => cursor(range, false),
    });
    return tx;
  }
}
