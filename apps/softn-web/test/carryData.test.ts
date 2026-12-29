/** @vitest-environment jsdom */
/**
 * What one build of an app saved, copied to another (src/lib/carryData.ts): whole or not at all,
 * wherever it is stopped, and with the build it is copied from as it was.
 *
 * The two ways it was done before each lost something. A copy a person made of an app left its
 * databases behind and opened as if it had them. An update whose tab was closed half way held a
 * part of the data, was no longer asked about, and opened on that part as if it were all.
 */
import { createHash } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { containerStoragePrefix, removeAppDataAsync } from '../src/lib/appCacheStorage';
import { carryData, describeInventory, inventoryOf } from '../src/lib/carryData';
import { interruptedCarries, recoverInterruptedCarry } from '../src/lib/carryMark';
import { saveRunning } from '../src/lib/askRunning';
import { whileRunning } from '../src/lib/runningApps';
import { MemoryIndexedDb, memoryKeyRange } from './helpers/memoryIndexedDb';

const SESSIONS = ['softn-container-session', 'sessions'] as const;
const BLOBS = ['softn-container-sqlite', 'blobs'] as const;
const PARTS = ['softn-container', 'idb'] as const;
const EMPTY_FILES = '{"writes":{},"deleted":[],"dirs":[]}';
let idb: MemoryIndexedDb;

const database = (dbKey: string, fill: number, extra: Record<string, unknown> = {}) => {
  const bytes = new Uint8Array(64).fill(fill);
  return { format: 'softn-sqlite-v1', dbKey, revision: 3, bytes, schemaVersion: 1, checksum: createHash('sha256').update(bytes).digest('hex'), ...extra };
};
const blob = (origin: string, name: string, value: unknown): void => {
  const key = containerStoragePrefix(origin) + name, rows = idb.store(...BLOBS);
  const at = rows.findIndex(([one]) => one === key);
  rows.splice(at < 0 ? rows.length : at, 1, [key, value]);
};
/** Everything a build has, by its keys after the build's own part. */
const kept = (origin: string) => {
  const prefix = containerStoragePrefix(origin);
  const local = Object.fromEntries(Object.keys(localStorage)
    .filter((key) => [`xdb:${origin}:`, `softn:${origin}:`, prefix].some((one) => key.startsWith(one)))
    .map((key) => [key.replace(origin, '*'), localStorage.getItem(key)]).sort());
  const under = ([key, value]: [unknown, unknown]) => [JSON.stringify(key).replace(origin, '*'), value];
  return structuredClone({
    local,
    session: idb.store(...SESSIONS).filter(([key]) => key === prefix).map(([, value]) => value),
    blobs: Object.fromEntries(idb.store(...BLOBS).filter(([key]) => String(key).startsWith(prefix)).map(under).sort()),
    parts: Object.fromEntries(idb.store(...PARTS).filter(([key]) => key[0] === prefix).map(under).sort()),
  });
};
const nothing = { local: {}, session: [], blobs: {}, parts: {} };

/** A build a person has used: records, a script's own values, two databases, files, an IndexedDB of its own, a sign-in and a room. */
function use(origin: string): void {
  const prefix = containerStoragePrefix(origin);
  localStorage.setItem(`xdb:${origin}:notes`, JSON.stringify([{ id: 'a' }, { id: 'b' }, { id: 'c', deleted: true }]));
  localStorage.setItem(`xdb:${origin}::seeded:notes`, '["a"]');
  localStorage.setItem(`xdb:${origin}::sync-queue`, '[1]');
  localStorage.setItem(`xdb:${origin}::p2p-room`, '"room"');
  localStorage.setItem(`softn:${origin}:theme`, 'dark');
  localStorage.setItem(`softn:${origin}:auth_token`, 'secret');
  blob(origin, 'sqlite:app.db', database('app.db', 7));
  blob(origin, 'sqlite:shop.db', database('shop.db', 9, { supersedes: { old: 'digest' } }));
  blob(origin, 'cookies', '[["PHPSESSID","1"]]');
  blob(origin, 'php-overlay', JSON.stringify({ writes: { 'uploads/cat.png': 'AAA', 'tmp/sess_12ab': 'BBB', '.app.secret': 'CCC' }, deleted: [], dirs: ['uploads'] }));
  idb.store(...PARTS).push([[prefix, 'drafts', '0'], { rows: [1, 2] }], [[prefix, 'drafts', '1'], { when: new Date(5), more: new Map([['a', 1]]) }]);
  idb.store(...SESSIONS).push([prefix, { urlPath: '/orders', sessionStorage: { step: '2' }, localStorage: {}, updatedAt: 1 }]);
}
/** A build that opened once, on its bundle's own records. */
function seed(origin: string): void {
  localStorage.setItem(`xdb:${origin}:notes`, '[{"id":"s1"}]');
  localStorage.setItem(`xdb:${origin}::seeded:notes`, '["s1"]');
  localStorage.setItem(`xdb:${origin}::collections`, '["notes"]');
}

beforeEach(() => {
  idb = new MemoryIndexedDb();
  vi.stubGlobal('indexedDB', idb);
  vi.stubGlobal('IDBKeyRange', memoryKeyRange);
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  localStorage.clear();
});
afterEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('an update', () => {
  it('goes on with all of it, and the version it came from is as it was', async () => {
    use('old');
    const before = kept('old');
    expect(await carryData('old', 'new', { policy: 'update' })).toMatchObject({ ok: true, databases: 2, leftBehind: [], skipped: 0 });
    expect(kept('new')).toEqual(before);
    expect(kept('old')).toEqual(before);
    expect(interruptedCarries()).toEqual([]);
  });

  it('takes the place of the bundle’s own records, and of nothing a person made', async () => {
    use('old');
    seed('new');
    expect((await carryData('old', 'new', { policy: 'update' })).ok).toBe(true);
    expect(kept('new')).toEqual(kept('old'));

    seed('used');
    blob('used', 'sqlite:app.db', database('app.db', 1));
    const mine = kept('used');
    expect(await carryData('old', 'used', { policy: 'update' })).toMatchObject({ ok: false, code: 'NOT_EMPTY' });
    expect(kept('used')).toEqual(mine);
  });

  it('is not made with a database of a newer version than it knows', async () => {
    blob('old', 'sqlite:app.db', database('app.db', 7, { schemaVersion: 5 }));
    const result = await carryData('old', 'new', { policy: 'update', schemaOf: (name) => (name === 'app.db' ? 3 : undefined) });
    expect(result).toMatchObject({ ok: false, code: 'NEWER_DATA', error: expect.stringMatching(/version 5.*up to 3/) });
    expect(kept('new')).toEqual(nothing);
    expect((await carryData('old', 'new', { policy: 'update', schemaOf: () => 5 })).ok).toBe(true);
  });
});

describe('a copy of an app', () => {
  it('has the person’s work, and not who they are signed in as or the room it syncs in', async () => {
    use('theirs');
    const before = kept('theirs');
    const result = await carryData('theirs', 'mine', { policy: 'copy' });
    expect(result).toMatchObject({ ok: true, databases: 2, leftBehind: ['where you were signed in', 'the room it syncs in'] });
    const copy = kept('mine');
    expect(Object.keys(copy.local)).toEqual(['softn:*:theme', 'xdb:*::seeded:notes', 'xdb:*:notes']);
    expect(copy.session).toEqual([]);
    expect(copy.parts).toEqual(before.parts);
    const names = Object.keys(copy.blobs).map((key) => /([a-z-]+(?::[\w.]+)?)"$/.exec(key)![1]);
    expect(names).toEqual(['php-overlay', 'sqlite:app.db', 'sqlite:shop.db']);
    const files = Object.entries(copy.blobs).find(([key]) => key.includes('php-overlay'))![1] as string;
    expect(Object.keys(JSON.parse(files).writes)).toEqual(['uploads/cat.png']);
    expect(copy.blobs).toMatchObject(Object.fromEntries(Object.entries(before.blobs).filter(([key]) => key.includes('sqlite:'))));
    expect(kept('theirs')).toEqual(before);
  });

  it('keeps words that only sound like a sign-in', async () => {
    for (const key of ['theme', 'tokens-used', 'keyboard', 'secretary', 'passage', 'my-notes', 'max_tokens_per_day', 'monkey']) localStorage.setItem(`softn:a:${key}`, '1');
    for (const key of ['token', 'authToken', 'access_token', 'jwt', 'api-key', 'apiKey', 'password', 'client_secret', 'refreshToken']) localStorage.setItem(`softn:a:${key}`, '1');
    await carryData('a', 'b', { policy: 'copy' });
    expect(Object.keys(kept('b').local).map((key) => key.slice('softn:*:'.length))).toEqual(['keyboard', 'max_tokens_per_day', 'monkey', 'my-notes', 'passage', 'secretary', 'theme', 'tokens-used']);
  });

  it('is in no library until its data is there, and has none of it when it could not be saved', async () => {
    use('theirs');
    const commit = vi.fn(async () => { expect(Object.keys(kept('mine').blobs)).toHaveLength(3); });
    expect((await carryData('theirs', 'mine', { policy: 'copy', commit })).ok).toBe(true);
    expect(commit).toHaveBeenCalledOnce();
    const failed = await carryData('theirs', 'other', { policy: 'copy', commit: async () => { throw new Error('no library'); } });
    expect(failed).toMatchObject({ ok: false, code: 'NOT_SAVED' });
    expect(kept('other')).toEqual(nothing);
    expect(interruptedCarries()).toEqual([]);
  });
});

it('nothing was cut short where the browser refuses all site data', async () => {
  const there = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')!;
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, get() { throw new DOMException('The operation is insecure.', 'SecurityError'); } });
  try {
    expect(await recoverInterruptedCarry('old', async () => true)).toBe(false);
    expect(interruptedCarries()).toEqual([]);
  } finally {
    Object.defineProperty(globalThis, 'localStorage', there);
  }
});

describe('what cannot be copied whole', () => {
  it('is not copied: a damaged database, or one that cannot be read', async () => {
    use('old');
    seed('new');
    const samples = kept('new');
    blob('old', 'sqlite:bad.db', { ...database('bad.db', 1), bytes: new Uint8Array(64).fill(2) });
    expect(await carryData('old', 'new', { policy: 'update' })).toMatchObject({ ok: false, error: expect.stringContaining('bad.db is damaged') });
    idb.refusesToOpen.add(PARTS[0]);
    expect((await carryData('old', 'new', { policy: 'update' })).ok).toBe(false);
    idb.refusesToOpen.clear();
    expect(kept('new')).toEqual(samples);
  });

  it.each([['its databases', BLOBS[0]], ['its IndexedDB', PARTS[0]], ['its session', SESSIONS[0]]])('puts back what was there when there is no room for %s', async (_what, store) => {
    use('old');
    seed('new');
    const samples = kept('new');
    idb.refusesToWrite.add(store);
    expect(await carryData('old', 'new', { policy: 'update' })).toMatchObject({ ok: false, error: expect.stringMatching(/no room left/) });
    expect(kept('new')).toEqual(samples);
    expect(interruptedCarries()).toEqual([]);
  });

  it('puts back what was there when localStorage is full part way', async () => {
    use('old');
    seed('new');
    const samples = kept('new');
    const set = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key, value) {
      if (key === 'softn:new:theme') throw new DOMException('exceeded', 'QuotaExceededError');
      set.call(this, key, value);
    });
    expect(await carryData('old', 'new', { policy: 'update' })).toMatchObject({ ok: false, error: 'This browser has no room left for it.' });
    expect(kept('new')).toEqual(samples);
  });

  it('is not begun without the room for it', async () => {
    use('old');
    vi.stubGlobal('navigator', { ...navigator, storage: { estimate: async () => ({ quota: 1000, usage: 990 }) } });
    const writes = vi.spyOn(Storage.prototype, 'setItem');
    expect(await carryData('old', 'new', { policy: 'update' })).toMatchObject({ ok: false, code: 'NO_ROOM', error: expect.stringMatching(/needs .* room for/) });
    expect(writes).not.toHaveBeenCalled();
  });

  it('is found out by reading it back', async () => {
    use('old');
    idb.wrote = () => {
      if (idb.store(...BLOBS).some(([key]) => String(key) === `${containerStoragePrefix('new')}sqlite:app.db`)) blob('new', 'sqlite:app.db', database('app.db', 0));
    };
    expect(await carryData('old', 'new', { policy: 'update' })).toMatchObject({ ok: false, error: expect.stringContaining('read back') });
    expect(kept('new')).toEqual(nothing);
  });
});

/** No other tabs to hear from: a copy is made many times over here, and waits a moment for them each time. */
const alone = (): void => { vi.stubGlobal('BroadcastChannel', undefined); };

/** Runs a copy, and stops the world at each of its writes in turn: what is in storage then is what a closed tab leaves. */
async function* atEachWrite(run: () => Promise<unknown>, reset: () => void): AsyncGenerator<number> {
  for (let stop = 1; ; stop++) {
    reset();
    let writes = 0;
    let frozen: { local: Array<[string, string]>; rows: Array<[string, Array<[never, unknown]>]> } | null = null;
    const freeze = (): void => {
      if (++writes !== stop) return;
      frozen = {
        local: Object.keys(localStorage).map((key) => [key, localStorage.getItem(key)!]),
        rows: structuredClone([...idb.rows]) as never,
      };
    };
    const set = Storage.prototype.setItem, remove = Storage.prototype.removeItem;
    const spies = [
      vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key, value) { set.call(this, key, value); freeze(); }),
      vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(function (this: Storage, key) { remove.call(this, key); freeze(); }),
    ];
    idb.wrote = freeze;
    await run();
    for (const spy of spies) spy.mockRestore();
    idb.wrote = undefined;
    if (!frozen) return;
    const { local, rows } = frozen as { local: Array<[string, string]>; rows: Array<[string, Array<[never, unknown]>]> };
    localStorage.clear();
    for (const [key, value] of local) localStorage.setItem(key, value);
    for (const [at, held] of rows) {
      const store = idb.rows.get(at)!;
      store.splice(0, store.length, ...held);
    }
    yield stop;
  }
}

describe('a copy cut short', () => {
  it('leaves nothing of itself, wherever it was, or all of it', async () => {
    alone();
    let cut = 0, whole = 0;
    const inLibrary = { mine: false };
    const reset = (): void => {
      localStorage.clear();
      idb.rows.clear();
      inLibrary.mine = false;
      use('old');
    };
    reset();
    const all = kept('old');
    const run = () => carryData('old', 'mine', { policy: 'update', commit: async () => { localStorage.setItem('library', 'mine'); } });
    for await (const stop of atEachWrite(run, reset)) {
      const saved = localStorage.getItem('library') === 'mine';
      for (const origin of interruptedCarries()) await recoverInterruptedCarry(origin, async () => saved);
      const now = kept('mine');
      if (saved) expect(now, `stopped at write ${stop}`).toEqual(all);
      else expect(now, `stopped at write ${stop}`).toEqual(nothing);
      expect(interruptedCarries()).toEqual([]);
      expect(kept('old')).toEqual(all);
      if (saved) whole += 1;
      else cut += 1;
    }
    // Stopped before its data was in, and after: both were tried.
    expect(cut).toBeGreaterThan(8);
    expect(whole).toBeGreaterThan(0);
  });

  it('is not opened while what arrived cannot be cleared', async () => {
    use('old');
    localStorage.setItem('softn-web:carrying:new', '{"id":"1","state":"writing"}');
    blob('new', 'sqlite:app.db', database('app.db', 1));
    idb.refusesToOpen.add(BLOBS[0]);
    await expect(recoverInterruptedCarry('new', async () => true)).rejects.toThrow();
    expect(interruptedCarries()).toEqual(['new']);
    idb.refusesToOpen.clear();
    expect(await recoverInterruptedCarry('new', async () => true)).toBe(true);
    expect(kept('new')).toEqual(nothing);
    expect(await recoverInterruptedCarry('new', async () => true)).toBe(false);
  });

  it('that another page took for cut short does not end as if it were whole', async () => {
    use('old');
    const set = Storage.prototype.setItem;
    let cleared: Promise<boolean> | null = null;
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key, value) {
      set.call(this, key, value);
      if (key !== 'softn:new:theme') return;
      cleared = recoverInterruptedCarry('new', async () => true);
      cleared.catch(() => {});
    });
    expect((await carryData('old', 'new', { policy: 'update' })).ok).toBe(false);
    // The other page may have found it half way through a write, and says that it could not clear it.
    await cleared!.catch(() => {});
    expect(kept('new')).toEqual(nothing);
  });

  it('does not count as whole while another page is about to clear it', async () => {
    use('old');
    const commit = vi.fn(async () => {});
    // The other page has said so, and has not begun.
    idb.wrote = () => { if (Object.keys(kept('new').parts).length) localStorage.setItem('softn-web:carrying:new', '{"id":"other","state":"clearing"}'); };
    expect(await carryData('old', 'new', { policy: 'update', commit })).toMatchObject({ ok: false, error: 'It was opened in another tab meanwhile.' });
    expect(commit).not.toHaveBeenCalled();
    expect(kept('new')).toEqual(nothing);
  });
});

describe('a copy the person stops', () => {
  it('is taken back, wherever it was', async () => {
    alone();
    let stopped = 0;
    for (let at = 1; at < 200; at++) {
      localStorage.clear();
      idb.rows.clear();
      use('old');
      seed('new');
      const samples = kept('new');
      const call = new AbortController();
      let writes = 0;
      idb.wrote = () => { if (++writes === at) call.abort(); };
      const commit = vi.fn(async () => {});
      const result = await carryData('old', 'new', { policy: 'update', signal: call.signal, commit });
      idb.wrote = undefined;
      if (!call.signal.aborted) break;
      if (result.ok) continue;
      expect(result.code).toBe('CANCELLED');
      expect(commit).not.toHaveBeenCalled();
      expect(kept('new'), `stopped at write ${at}`).toEqual(samples);
      expect(interruptedCarries()).toEqual([]);
      stopped += 1;
    }
    expect(stopped).toBeGreaterThan(3);
    const call = new AbortController();
    call.abort();
    expect(await carryData('old', 'never', { policy: 'update', signal: call.signal })).toMatchObject({ ok: false, code: 'CANCELLED' });
  });
});

describe('an app that is open', () => {
  it('saves what it has before it is copied', async () => {
    const end = whileRunning('old', async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
      blob('old', 'sqlite:app.db', database('app.db', 4));
    });
    expect(await carryData('old', 'new', { policy: 'update' })).toMatchObject({ ok: true, databases: 1 });
    end();
    await removeAppDataAsync('new');
    expect((await carryData('old', 'new', { policy: 'update' })).ok).toBe(true);
    expect(idb.store(...BLOBS).filter(([key]) => String(key).includes('old'))).toHaveLength(1);
  });

  it('is not copied when it cannot, and the person is told why', async () => {
    use('old');
    const end = whileRunning('old', async () => { throw new Error('There is no room to save app.db.'); });
    expect(await carryData('old', 'new', { policy: 'update' })).toMatchObject({ ok: false, code: 'UNSAVED', error: 'The app has changes that are not saved yet. There is no room to save app.db.' });
    end();
    expect(kept('new')).toEqual(nothing);
    const stuck = whileRunning('old', () => new Promise(() => {}));
    await expect(saveRunning('old', 30)).rejects.toThrow('busy');
    stuck();
  });

  it('has nothing put under it, here or in another tab', async () => {
    use('old');
    const here = whileRunning('new', async () => {});
    expect(await carryData('old', 'new', { policy: 'update' })).toMatchObject({ ok: false, code: 'RUNNING' });
    here();
    vi.resetModules();
    const saves = vi.fn(async () => {});
    const there = (await import('../src/lib/runningApps')).whileRunning('new', saves);
    expect(await carryData('old', 'new', { policy: 'update' })).toMatchObject({ ok: false, code: 'RUNNING' });
    expect(saves).not.toHaveBeenCalled();
    there();
    expect(kept('new')).toEqual(nothing);
    expect((await carryData('old', 'new', { policy: 'update' })).ok).toBe(true);
  });

  it('saves first in another tab too', async () => {
    vi.resetModules();
    const otherTab = await import('../src/lib/runningApps');
    let saved = false;
    const end = otherTab.whileRunning('old', async () => {
      // Longer than a tab has to say that it runs the app.
      await new Promise((resolve) => setTimeout(resolve, 450));
      saved = true;
    });
    await saveRunning('old');
    expect(saved).toBe(true);
    end();
    const fails = otherTab.whileRunning('old', async () => { throw new Error('No room.'); });
    await expect(saveRunning('old')).rejects.toThrow('another tab, which could not save it. No room.');
    fails();
  });
});

describe('a browser without IndexedDB', () => {
  it('has its databases copied from where it keeps them, held to their digest, and without the sign-in', async () => {
    vi.stubGlobal('indexedDB', undefined);
    const { bytes, checksum } = database('app.db', 7);
    const at = containerStoragePrefix('old');
    localStorage.setItem(`${at}sqlite:app.db`, btoa(String.fromCharCode(...bytes)));
    localStorage.setItem(`${at}sqlite-meta:app.db`, JSON.stringify({ checksum, schemaVersion: 2 }));
    localStorage.setItem(`${at}cookies`, '[]');
    localStorage.setItem(`${at}php-overlay`, JSON.stringify({ writes: { 'uploads/a.png': 'A', 'tmp/sess_1': 'B' } }));
    const result = await carryData('old', 'new', { policy: 'copy' });
    expect(result).toMatchObject({ ok: true, databases: 1, leftBehind: ['where you were signed in'] });
    const to = containerStoragePrefix('new');
    expect(localStorage.getItem(`${to}sqlite:app.db`)).toBe(localStorage.getItem(`${at}sqlite:app.db`));
    expect(localStorage.getItem(`${to}cookies`)).toBeNull();
    expect(JSON.parse(localStorage.getItem(`${to}php-overlay`)!).writes).toEqual({ 'uploads/a.png': 'A' });
    localStorage.setItem(`${at}sqlite-meta:app.db`, JSON.stringify({ checksum: 'other' }));
    expect(await carryData('old', 'third', { policy: 'copy' })).toMatchObject({ ok: false, error: expect.stringContaining('app.db is damaged') });
  });
});

describe('what there is to copy', () => {
  it('is told in words', async () => {
    use('old');
    const found = await inventoryOf('old', 'update');
    expect(found).toMatchObject({ records: 2, databases: [{ name: 'app.db', bytes: 64, schemaVersion: 1 }, { name: 'shop.db' }] });
    expect(describeInventory(found)).toBe('2 records, 4 saved values and 2 databases (1 KB)');
    expect(describeInventory({ records: 1, values: 0, databases: [] })).toBe('1 record');
    expect(describeInventory({ records: 0, values: 0, databases: [] })).toBe('');
    // A backend that has written nothing is nothing.
    blob('fresh', 'php-overlay', EMPTY_FILES);
    expect(describeInventory(await inventoryOf('fresh', 'copy'))).toBe('');
  });
});
