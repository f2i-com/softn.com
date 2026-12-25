// @vitest-environment jsdom
/**
 * A project whose files the browser's text store will not take: they go to its
 * database, and are there again after a reload (assetContents.ts, storedAssets.ts).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installFakeIndexedDB, type FakeIndexedDB } from '../../../../packages/@softn/test-utils/src/fake-indexeddb';
import { useFilesStore } from '../stores/filesStore';
import { useProjectStore } from '../stores/projectStore';
import type { AssetFile } from '../types/builder';
import { forgetContents } from './assetContents';
import { SESSION_STORAGE_KEY, prepareSessionSnapshot } from './openProject';
import { writeRecoveryCopy } from './recoveryCopy';
import { SESSION_ASSETS_HEAD_KEY, SESSION_ASSETS_KEY, assetsApart, captureAssets, joinStoredSession, resetRefusedAssets, storeAssets, storeAssetsApart, type CapturedAssets } from './storedAssets';

let database: FakeIndexedDB;
/** localStorage with room for a thousand characters a record. */
const store = {
  getItem: (key: string) => window.localStorage.getItem(key),
  removeItem: (key: string) => window.localStorage.removeItem(key),
  setItem: (key: string, value: string) => {
    if (value.length > 1000) throw new DOMException('full', 'QuotaExceededError');
    window.localStorage.setItem(key, value);
  },
};
const files = () => database.records('softn-builder-files', 'contents');
const game = (first: number): CapturedAssets =>
  captureAssets(new Map<string, AssetFile>([
    ['a', { name: 'boat.glb', bundlePath: 'assets/boat.glb', type: 'model/gltf-binary', data: new Uint8Array(3000).fill(first) }],
    ['b', { name: 'sea.png', bundlePath: 'assets/sea.png', type: 'image/png', data: new Uint8Array(2000).fill(9) }],
  ]));
const sessionOf = (assets: CapturedAssets) => JSON.stringify({ files: { assetFiles: [], assetRefs: assets.refs } });
const reload = async (session: string, aside: string | null = null) => {
  resetRefusedAssets();
  await forgetContents();
  await assetsApart(store, session, aside);
  await vi.waitFor(() => expect(files().size).toBeLessThan(4));
  return joinStoredSession(session, store.getItem(SESSION_ASSETS_KEY));
};

beforeEach(async () => {
  window.localStorage.clear();
  resetRefusedAssets();
  await forgetContents();
  database = installFakeIndexedDB();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('files too large for the text store', () => {
  it('are kept in the database, and are in the project again after a reload', async () => {
    const assets = game(1);
    expect(storeAssets(store, assets).kind).toBe('refused');
    expect(await storeAssetsApart(store, assets)).toBe(true);
    // Said to be there only once they are, and not written again for the next change.
    expect(storeAssets(store, assets).kind).toBe('unchanged');
    const { raw, assets: kept } = await reload(sessionOf(assets));
    expect(kept).toEqual({ total: 2, missing: 0 });
    const back = (JSON.parse(raw) as { files: { assetFiles: Array<[string, { data: string }]> } }).files.assetFiles;
    expect(back.map(([id, file]) => [id, atob(file.data).length, atob(file.data).charCodeAt(0)])).toEqual([['a', 3000, 1], ['b', 2000, 9]]);
  });

  it('are also the large scripts of a game with much text, but not one that was changed', async () => {
    // Under the test's DOM the encoder makes arrays of another realm, which the stand-in database does not know.
    const Encoder = TextEncoder;
    vi.stubGlobal('TextEncoder', class { encode(text: string) { return new Uint8Array(new Encoder().encode(text)); } });
    useProjectStore.getState().reset();
    useFilesStore.getState().reset();
    const engine = '\uFEFF// é ' + 'engine '.repeat(100_000), scene = '{"land":"' + 'rock '.repeat(100_000) + '"}';
    const files = useFilesStore.getState();
    useFilesStore.setState({ logicFiles: new Map([...files.logicFiles, ['sdk', { id: 'sdk', path: 'sdk.js', content: engine }], ['scene', { id: 'scene', path: 'scene.json', content: scene }], ['main', { id: 'main', path: 'game.js', content: 'start();' }]]) });
    useProjectStore.getState().markClean();
    const contents = (raw: string) => {
      const snapshot = prepareSessionSnapshot(raw);
      if (snapshot.files.kind !== 'state') throw new Error('a stored session comes back as the files it held');
      return ['sdk', 'scene', 'main'].map((id) => snapshot.files.kind === 'state' && snapshot.files.logicFiles.get(id)?.content);
    };
    const session = () => window.localStorage.getItem(SESSION_STORAGE_KEY)!;

    // The canvas of the test's project has nothing of these files.
    const flush = () => undefined;
    const opened = writeRecoveryCopy({ view: 'code', unsaved: false, flush });
    if (opened.kind !== 'written') throw new Error('written');
    expect(await opened.later).toBe(true);
    expect(session().length).toBeLessThan(100_000);
    expect(contents((await reload(session())).raw)).toEqual([engine, scene, 'start();']);

    // What was typed is in the text, which is there at once; what was not is where it was.
    const typed = scene.replace('rock', 'sand');
    useFilesStore.getState().updateLogicFile('scene', typed);
    useProjectStore.getState().markDirty();
    const changed = writeRecoveryCopy({ view: 'code', flush });
    if (changed.kind !== 'written') throw new Error('written');
    expect(session()).toContain('sand rock');
    expect(session()).not.toContain('engine engine');
    expect(contents(joinStoredSession(session(), store.getItem(SESSION_ASSETS_KEY)).raw)).toEqual([engine, typed, 'start();']);
    await changed.later;

    // A script whose text is lost is not there as an empty one.
    const without = joinStoredSession(session(), null);
    await forgetContents();
    expect(joinStoredSession(session(), null).assets).toEqual({ total: 1, missing: 1 });
    expect(without.assets.missing).toBe(0);
    expect(contents(joinStoredSession(session(), null).raw)).toEqual([undefined, typed, 'start();']);
  });

  it('are missing, and said to be, when the database would not take them', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const assets = game(1);
    storeAssets(store, assets);
    database.failOpen = true;
    expect(await storeAssetsApart(store, assets)).toBe(false);
    expect(store.getItem(SESSION_ASSETS_KEY)).toBeNull();
    expect(joinStoredSession(sessionOf(assets), null).assets).toEqual({ total: 2, missing: 2 });
  });

  it('are written once each, and those nothing names any more are cleared after an hour', async () => {
    const before = game(1);
    const after = game(2);
    storeAssets(store, before);
    await storeAssetsApart(store, before);
    storeAssets(store, after);
    await storeAssetsApart(store, after);
    expect(files().size).toBe(3);
    // Another tab may be about to name one: not yet.
    await reload(sessionOf(after));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(files().size).toBe(3);
    // Work in Recovery names its files too.
    const now = Date.now();
    vi.spyOn(Date, 'now').mockReturnValue(now + 2 * 3600 * 1000);
    await reload(sessionOf(after), sessionOf(before));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(files().size).toBe(3);
    await reload(sessionOf(after));
    await vi.waitFor(() => expect(files().size).toBe(2));
    expect((await reload(sessionOf(after))).assets.missing).toBe(0);
    vi.mocked(Date.now).mockRestore();
  });

  it('are written again when another tab has cleared them', async () => {
    const assets = game(1);
    storeAssets(store, assets);
    await storeAssetsApart(store, assets);
    // Its session took the place of this one, and a page opened later found nothing that named them.
    const now = Date.now();
    vi.spyOn(Date, 'now').mockReturnValue(now + 2 * 3600 * 1000);
    window.localStorage.removeItem(SESSION_ASSETS_KEY);
    window.localStorage.removeItem(SESSION_ASSETS_HEAD_KEY);
    await assetsApart(store, null, null);
    await vi.waitFor(() => expect(files().size).toBe(0));
    storeAssets(store, assets);
    expect(await storeAssetsApart(store, assets)).toBe(true);
    expect(files().size).toBe(2);
    vi.mocked(Date.now).mockRestore();
  });

  it('do not take the place of a set another tab has put there meanwhile, or of a newer one', async () => {
    const assets = game(1);
    storeAssets(store, assets);
    const going = storeAssetsApart(store, assets);
    window.localStorage.setItem(SESSION_ASSETS_HEAD_KEY, '{"signature":"another tab"}');
    expect(await going).toBe(false);
    expect(store.getItem(SESSION_ASSETS_KEY)).toBeNull();

    window.localStorage.clear();
    const [older, newer] = [game(3), game(4)];
    const first = storeAssetsApart(store, older);
    const second = storeAssetsApart(store, newer);
    expect(await Promise.all([first, second])).toEqual([false, true]);
    expect((JSON.parse(store.getItem(SESSION_ASSETS_KEY)!) as { signature: string }).signature).toBe(newer.signature);
  });
});
