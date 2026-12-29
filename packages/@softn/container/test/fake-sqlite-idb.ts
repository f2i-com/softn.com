/**
 * As much of IndexedDB as the saving of SQLite databases uses, with a commit that can be held
 * back or made to fail. A write is on `disk` when its transaction has committed, not before.
 */
export interface FakeSqliteIdb {
  factory: IDBFactory;
  /** What a page opened now would find. */
  disk: Map<string, unknown>;
  /** Asked of every transaction that writes, before it commits: wait here, or throw to abort it. */
  beforeCommit: ((keys: string[]) => void | Promise<void>) | null;
  /** Writes wait with the storage from now on, until `commit`. `reached` is when the first of them is there. */
  hold(): { reached: Promise<void>; commit(): void };
  /** Commit all that is held. A write that never ends holds up every later save of its app, in the next test too. */
  release(): void;
  /** A write is refused with this at once, before its transaction is: the request says why, and the transaction only once it is broken off. */
  refusePut: Error | null;
  /** What the last write under a key asked for (`IDBTransactionOptions`). */
  durability(key: string): string | undefined;
  /** The browser closes the database, and does not open it until it is told so. */
  shut(now: boolean): void;
}

type Listener = ((event?: { target: unknown }) => void) | null;

/** Storage has a copy of what it is given. (Not structuredClone: its arrays are not those of the test's window.) */
function copy(value: unknown): unknown {
  if (value instanceof Uint8Array) return value.slice();
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).map(([key, part]) => [key, copy(part)]));
}

export function fakeSqliteIdb(): FakeSqliteIdb {
  const disk = new Map<string, unknown>();
  const later = (run: () => void) => void Promise.resolve().then(run);

  /** Those that write have a key one after another. (A browser's have the whole store so; tests hold one write back while others go on.) */
  const held = new Map<string, Promise<void>>();

  const durabilities = new Map<string, string | undefined>();
  function transaction(_store?: string, mode?: string, options?: { durability?: string }) {
    let end = () => {};
    const over = new Promise<void>((resolve) => (end = resolve));
    const mine = new Set<string>();
    const turn = (key: string): Promise<unknown> => {
      if (mode !== 'readwrite' || mine.has(key)) return Promise.resolve();
      mine.add(key);
      const before = held.get(key);
      held.set(key, over);
      return Promise.resolve(before);
    };
    const writes = new Map<string, { value?: unknown }>();
    let requests = 0;
    let ended = false;
    const tx = {
      error: null as unknown,
      oncomplete: null as Listener,
      onerror: null as Listener,
      onabort: null as Listener,
      abort() {
        if (ended) return;
        ended = true;
        end();
        later(() => tx.onabort?.());
      },
      objectStore: () => store,
    };
    const settle = async () => {
      if (ended || requests > 0) return;
      ended = true;
      try {
        if (writes.size > 0) await fake.beforeCommit?.([...writes.keys()]);
        for (const [key, write] of writes) {
          durabilities.set(key, options?.durability);
          if ('value' in write) disk.set(key, write.value);
          else disk.delete(key);
        }
        end();
        tx.oncomplete?.();
      } catch (error) {
        end();
        tx.error = error;
        tx.onabort?.();
      }
    };
    const request = (key: string, work: () => unknown) => {
      requests++;
      const req = { result: undefined as unknown, onsuccess: null as Listener, onerror: null as Listener };
      void turn(key).then(() => {
        if (ended) return;
        req.result = work();
        req.onsuccess?.();
        requests--;
        later(() => void settle());
      });
      return req;
    };
    const read = (key: string) => {
      const write = writes.get(key);
      return write ? write.value : disk.get(key);
    };
    const store = {
      put: (value: unknown, key: string) => {
        const { refusePut } = fake;
        if (!refusePut) return request(key, () => void writes.set(key, { value: copy(value) }));
        requests++;
        const req = { error: refusePut };
        later(() => {
          if (ended) return;
          ended = true;
          tx.onerror?.({ target: req });
          tx.error = refusePut;
          end();
          later(() => tx.onabort?.());
        });
        return req;
      },
      delete: (key: string) => request(key, () => void writes.set(key, {})),
      get: (key: string) => request(key, () => copy(read(key))),
      openCursor() {
        const keys = [...disk.keys()].sort();
        const req = { result: null as unknown, onsuccess: null as Listener, onerror: null as Listener };
        requests++;
        const step = (at: number) => later(() => {
          req.result = at < keys.length
            ? {
              key: keys[at],
              value: copy(disk.get(keys[at])),
              delete: () => void writes.set(keys[at], {}),
              continue: () => step(at + 1),
            }
            : null;
          req.onsuccess?.();
          if (at >= keys.length) {
            requests--;
            later(() => void settle());
          }
        });
        step(0);
        return req;
      },
    };
    later(() => later(() => void settle()));
    return tx;
  }

  const database = {
    version: 1,
    objectStoreNames: { contains: () => true },
    transaction,
    close() {},
    onversionchange: null,
    onclose: null as Listener,
  };
  let shut = false;
  const holds = new Set<() => void>();
  const fake: FakeSqliteIdb = {
    disk,
    beforeCommit: null,
    hold() {
      let there = () => {};
      let commit = () => {};
      const reached = new Promise<void>((resolve) => (there = resolve));
      const over = new Promise<void>((resolve) => (commit = resolve));
      holds.add(commit);
      fake.beforeCommit = () => (there(), over);
      return { reached, commit };
    },
    release() {
      fake.beforeCommit = null;
      for (const commit of holds) commit();
    },
    refusePut: null,
    durability: (key) => durabilities.get(key),
    shut(now) {
      shut = now;
      if (now) database.onclose?.();
    },
    factory: {
      open() {
        const req = { result: database, onsuccess: null as Listener, onerror: null as Listener, onblocked: null, onupgradeneeded: null };
        later(() => (shut ? req.onerror : req.onsuccess)?.());
        return req;
      },
    } as unknown as IDBFactory,
  };
  return fake;
}
