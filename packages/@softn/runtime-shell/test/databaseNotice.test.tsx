/** @vitest-environment jsdom */
/** The notice over an app whose databases are not kept: when it speaks, and what its buttons do to which data. */
import React from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DatabaseVersion, SqlitePersistenceStatus } from '@softn/container';
import { DatabaseNotice, sizeOf, useDatabaseSaves, whenOf, type DatabaseAccess, type DatabaseSaves } from '../src/DatabaseNotice';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const AT = new Date(2026, 11, 29, 14, 2).getTime();
const status = (more: Partial<SqlitePersistenceStatus> = {}): SqlitePersistenceStatus => ({ dbKey: 'db/shop.db', state: 'saved', revision: 3, updatedAt: AT, byteLength: 8192, ...more });
const failure = (more: Partial<SqlitePersistenceStatus> = {}) => status({ state: 'unsaved-changes', code: 'io-error', error: 'the disk said no', ...more });
const version = (more: Partial<DatabaseVersion> = {}): DatabaseVersion =>
  ({ name: 'shop', dbKey: 'db/shop.db', current: true, setAside: false, sound: true, revision: 3, byteLength: 8192, updatedAt: AT, ...more });

let box: HTMLElement;
let root: Root;
let saves: DatabaseSaves;
const reopened = vi.fn();
const given = vi.fn();
const access = {
  flush: vi.fn(async () => undefined as unknown),
  export: vi.fn(async (dbKey: string): Promise<Uint8Array | null> => new TextEncoder().encode(dbKey)),
  versions: {
    undecided: [] as string[],
    list: vi.fn(async () => [version()]),
    export: vi.fn(async (_name: string, dbKey: string) => new TextEncoder().encode(`kept ${dbKey}`)),
    recover: vi.fn(async () => undefined),
    letGo: vi.fn(async (_dbKeys: readonly string[]) => true),
  },
};

function Host({ has = access }: { has?: DatabaseAccess | null }) {
  const app = React.useRef<HTMLDivElement>(null);
  saves = useDatabaseSaves();
  return <div ref={app} tabIndex={-1} id="app"><DatabaseNotice saves={saves} access={has} onReopen={reopened} appRootRef={app} onDownload={given} /></div>;
}
const hear = (...all: SqlitePersistenceStatus[]) => act(() => all.forEach((one) => saves.heard(one)));
const notice = () => box.querySelector<HTMLElement>('[data-softn-databases]');
const button = (name: string | RegExp) => [...box.querySelectorAll('button')].find((one) => {
  const said = one.getAttribute('aria-label') ?? one.textContent!;
  return typeof name === 'string' ? said === name : name.test(said);
});
const press = async (name: string | RegExp) => {
  button(name)!.focus();
  await act(async () => { button(name)!.click(); await vi.dynamicImportSettled(); });
};

beforeEach(() => {
  vi.useFakeTimers();
  box = document.body.appendChild(document.createElement('div'));
  root = createRoot(box);
  act(() => root.render(<Host />));
});
afterEach(() => {
  act(() => root.unmount());
  box.remove();
  access.versions.undecided = [];
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe('what the notice says', () => {
  it('nothing, of an app that saves', () => {
    hear(status({ state: 'saving' }), status());
    act(() => void vi.advanceTimersByTime(5000));
    expect(box.textContent).toBe('');
  });

  it('that it saves, quietly and only when that takes long', () => {
    hear(status({ state: 'saving' }));
    act(() => void vi.advanceTimersByTime(1000));
    expect(notice()).toBeNull();
    act(() => void vi.advanceTimersByTime(300));
    expect(notice()!.textContent).toBe('Saving…');
    expect(notice()!.getAttribute('role')).toBe('status');
    // Over the app, which does not move for it, and under the person's hand.
    expect(notice()!.style).toMatchObject({ position: 'absolute', pointerEvents: 'none' });
    hear(status({ dbKey: 'other.db', state: 'saving' }), status());
    expect(notice()!.textContent).toBe('Saving…');
    hear(status({ dbKey: 'other.db' }));
    expect(notice()).toBeNull();
  });

  it('which changes are not saved, and when it last did', () => {
    hear(failure());
    expect(box.querySelector('[role=alert]')!.textContent).toBe('Your last changes are not saved.');
    expect(notice()!.textContent).toContain(`This browser could not keep shop.db. Last saved ${whenOf(AT)}.`);
    hear(failure({ dbKey: 'new.db', revision: 0, updatedAt: undefined }));
    expect(notice()!.textContent).toContain('shop.db, new.db');
  });

  it('that nothing was ever saved, and does not offer to go back to it', () => {
    hear(failure({ revision: 0, updatedAt: undefined }));
    expect(notice()!.textContent).toContain('Nothing of it has been saved yet.');
    expect(button('Go back to the last save')).toBeUndefined();
  });

  it('how much room it needs', () => {
    hear(status({ state: 'storage-limit-reached', code: 'quota-exceeded', byteLength: 70 * 1024 * 1024 }));
    expect(notice()!.textContent).toContain('There is no room to save. shop.db needs 70.0 MB.');
  });

  it('stays while another try is on its way, and goes when that is kept', () => {
    hear(failure());
    hear(status({ state: 'saving' }));
    expect(notice()!.dataset.softnDatabases).toBe('unsaved');
    hear(status());
    expect(notice()).toBeNull();
  });

  it('once: the same failure again changes nothing on the page', () => {
    hear(failure());
    const changes = new MutationObserver(() => {});
    changes.observe(box, { subtree: true, childList: true, characterData: true, attributes: true });
    const heading = box.querySelector('[role=alert]')!;
    hear(failure(), failure(), failure());
    expect(changes.takeRecords()).toEqual([]);
    // Larger with each change: said, and not read out again.
    hear(failure({ byteLength: 90000 }));
    expect(box.querySelector('[role=alert]')).toBe(heading);
    expect(heading.textContent).toBe('Your last changes are not saved.');
  });

  it('nothing of the run before, once the app is started again', () => {
    hear(failure());
    act(() => saves.forget());
    expect(notice()).toBeNull();
  });
});

describe('what its buttons do', () => {
  it('tries again, and says why that did not help', async () => {
    hear(failure());
    access.flush.mockRejectedValueOnce(new Error('Not saved: shop.db: the disk said no'));
    await press('Try again');
    expect([...box.querySelectorAll('[role=alert]')].map((one) => one.textContent)).toEqual([
      'Your last changes are not saved.', 'Still not saved. Not saved: shop.db: the disk said no',
    ]);
    access.flush.mockImplementationOnce(async () => saves.heard(status()));
    await press('Try again');
    expect(notice()).toBeNull();
    // The button went with the notice: a keyboard goes on in the app.
    expect(document.activeElement!.id).toBe('app');
  });

  it('gives the data as it is open, each database that is not saved', async () => {
    hear(failure(), failure({ dbKey: 'new.db' }), status({ dbKey: 'fine.db' }));
    await press('Download a copy');
    expect(given.mock.calls.map(([name, bytes]) => [name, new TextDecoder().decode(bytes)])).toEqual([['shop.db', 'db/shop.db'], ['new.db', 'new.db']]);
    access.export.mockResolvedValueOnce(null);
    await press('Download a copy');
    expect(notice()!.textContent).toContain('No copy was made. shop.db could not be read.');
  });

  it('never saves over what another tab has saved', async () => {
    hear(failure({ dbKey: 'full.db', state: 'storage-limit-reached', code: 'quota-exceeded' }), failure({ code: 'revision-conflict' }));
    expect(box.querySelector('[role=alert]')!.textContent).toBe('This app was changed somewhere else.');
    expect([...box.querySelectorAll('button')].map((one) => one.textContent)).toEqual(['Download a copy', 'Open the saved data']);
    expect(notice()!.textContent).toContain('What you changed only here is gone then, except in a copy.');
    await press('Download a copy');
    expect(given).toHaveBeenCalledTimes(2);
    expect(reopened).not.toHaveBeenCalled();
    await press('Open the saved data');
    expect(reopened).toHaveBeenCalledTimes(1);
    expect(access.flush).not.toHaveBeenCalled();
  });

  it('goes back to the last save when the person has seen which that is', async () => {
    hear(failure());
    await press('Go back to the last save');
    expect(notice()!.textContent).toContain(`starts again with shop.db (8 KB, saved ${whenOf(AT)}). What you changed since then is gone.`);
    expect(reopened).not.toHaveBeenCalled();
    await press('Keep working');
    expect(button('Go back')).toBeUndefined();
    await press('Go back to the last save');
    expect(access.versions.letGo).not.toHaveBeenCalled();
    await press('Go back');
    // Before it is closed: closing saves what is not saved.
    expect(access.versions.letGo).toHaveBeenCalledWith(['db/shop.db']);
    expect(access.versions.letGo.mock.invocationCallOrder[0]).toBeLessThan(reopened.mock.invocationCallOrder[0]);
    expect(reopened).toHaveBeenCalledTimes(1);
  });

  it('does not start the app again when the last changes were saved after all meanwhile', async () => {
    hear(failure());
    // The notice hears of the save before the answer is there.
    access.versions.letGo.mockImplementationOnce(async () => {
      act(() => saves.heard(status()));
      return false;
    });
    await press('Go back to the last save');
    await press('Go back');
    expect(reopened).not.toHaveBeenCalled();
    expect(notice()!.textContent).toContain('Your last changes were saved after all.');
    // It is not said of the next failure.
    hear(failure());
    expect(notice()!.textContent).toContain('Your last changes are not saved.');
    expect(notice()!.textContent).not.toContain('after all');
    hear(status());
    expect(notice()).toBeNull();
  });

  it('goes when the person has read that the changes were saved after all', async () => {
    hear(failure());
    access.versions.letGo.mockImplementationOnce(async () => { act(() => saves.heard(status())); return false; });
    await press('Go back to the last save');
    await press('Go back');
    await press('Close');
    expect(notice()).toBeNull();
    expect(document.activeElement?.id).toBe('app');
  });

  it('says when nothing that was saved could be read, and only offers to open the app again', async () => {
    hear(failure({ code: 'unreadable' }), failure({ dbKey: 'more.db', code: 'unreadable' }));
    expect(box.querySelector('[role=alert]')!.textContent).toBe('What this app saved could not be read.');
    expect(notice()!.textContent).toContain('What was saved before is still there.');
    expect([...box.querySelectorAll('button')].map((one) => one.textContent)).toEqual(['Open the app again', 'Download a copy']);
    await press('Open the app again');
    expect(reopened).toHaveBeenCalledTimes(1);
  });

  it('has nothing to say of a database the app removed', () => {
    hear(failure());
    hear(failure({ code: 'removed' }));
    expect(notice()).toBeNull();
  });

  it.each([
    ['is damaged', [version({ sound: false })], 'It cannot go back. The last save is damaged.'],
    ['is not there', [version({ current: false })], 'It cannot go back. There is no last save of it.'],
  ])('does not go back to a save that %s', async (_what, found, said) => {
    hear(failure());
    access.versions.list.mockResolvedValueOnce(found);
    await press('Go back to the last save');
    expect(notice()!.textContent).toContain(said);
    expect(button('Go back')).toBeUndefined();
  });

  it('can only wait, while the app has not started', () => {
    act(() => root.render(<Host has={null} />));
    hear(failure());
    expect([...box.querySelectorAll('button')].every((one) => one.disabled)).toBe(true);
  });
});

describe('a database that was saved twice', () => {
  const two = [version({ name: 'shop', dbKey: 'shop' }), version({ dbKey: 'shop.db', current: false, byteLength: 4096, updatedAt: undefined }), version({ name: 'other', dbKey: 'other.db' })];
  beforeEach(() => {
    access.versions.undecided = ['shop'];
    access.versions.list.mockResolvedValue(two);
    act(() => root.render(<Host has={{ ...access }} />));
  });

  it('shows what there is of it, to compare, to keep and to choose', async () => {
    expect(notice()!.textContent).toContain('This app has more than one set of saved data.');
    expect(notice()!.querySelector('[role=alert]')).toBeNull();
    await press('Compare them');
    expect([...box.querySelectorAll('li > span')].map((one) => one.textContent)).toEqual([`shop (in use), 8 KB, saved ${whenOf(AT)}`, 'shop.db, 4 KB']);
    await press('Download shop.db');
    expect(new TextDecoder().decode(given.mock.calls[0][1])).toBe('kept shop.db');
    await press('Use shop.db from now on');
    expect(access.versions.recover).toHaveBeenCalledWith('shop', 'shop.db');
    expect(reopened).toHaveBeenCalledTimes(1);
  });

  it('starts nothing again when the choice was not kept', async () => {
    access.versions.recover.mockRejectedValueOnce(new Error('the disk said no'));
    await press('Compare them');
    await press('Use shop.db from now on');
    expect(notice()!.textContent).toContain('Nothing was changed. the disk said no');
    expect(reopened).not.toHaveBeenCalled();
  });

  it('speaks first of what is not saved', () => {
    hear(failure());
    expect(notice()!.dataset.softnDatabases).toBe('unsaved');
  });
});

it('says sizes and times as people do', () => {
  expect([100, 340 * 1024, 1.2 * 1024 * 1024, 1.5 * 1024 ** 3].map(sizeOf)).toEqual(['1 KB', '340 KB', '1.2 MB', '1.5 GB']);
  expect(whenOf(AT, AT + 60_000)).toMatch(/^today at /);
  expect(whenOf(AT, AT + 86_400_000)).toMatch(/2026/);
});
