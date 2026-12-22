// @vitest-environment jsdom
/**
 * A copy of a listed app remembers what it is a copy of, for as long as it is
 * worked on. The link that opened it says so, or the page that handed it over;
 * the project keeps it through a reload, and the publish page is told, so the
 * new listing can say "Remix of". A project of one's own says nothing.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { strToU8, zipSync } from 'fflate';
import { stageBundleHandoff, takeBundleHandoff } from '@softn/bundle-format/handoff';
import { installFakeIndexedDB } from '../../../../packages/@softn/test-utils/src/fake-indexeddb';
import { useProjectStore } from '../stores/projectStore';
import { closeOpenProject } from './closeProject';
import { prepareHandoff } from './handoff';
import { startBlankProject } from './newProject';
import { captureSession, commitProjectSnapshot, openRemoteBundle, prepareSessionSnapshot, startupAction } from './openProject';

const bytes = zipSync({
  'manifest.json': strToU8(JSON.stringify({ name: 'Trail Pack', version: '1.0.0', main: 'ui/main.ui', files: { ui: ['ui/main.ui'], logic: [], xdb: [], assets: [] } })),
  'ui/main.ui': strToU8('<App><Text>Trail Pack</Text></App>\n'),
});
const fetchImpl = (async () => new Response(new Uint8Array(bytes), { status: 200 })) as unknown as typeof fetch;
const remixOf = () => useProjectStore.getState().remixOf;

/** The page opened at `search`, as App does it. */
async function visit(search: string): Promise<string> {
  let address = '';
  const action = startupAction(
    { search, origin: location.origin, pathname: '/builder/', hash: '' } as Location,
    { state: null, replaceState: (_state: unknown, _title: string, url: string) => { address = url; } } as unknown as History,
    null,
  );
  if (action.kind !== 'remote-open') throw new Error(action.kind);
  const outcome = await openRemoteBundle(action.url, new AbortController().signal, { fetchImpl, remixOf: action.remixOf });
  expect(outcome.kind).toBe('opened');
  return address;
}

beforeEach(() => {
  installFakeIndexedDB();
  window.localStorage.clear();
  startBlankProject();
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe('the app a project is a copy of', () => {
  it('is named by the link that opens the copy, and is out of the address with the rest of it', async () => {
    expect(await visit('?open=%2Fapps%2Ftrail-pack.softn&remix=trail-pack')).toBe('/builder/');
    expect(remixOf()).toBe('trail-pack');
  });

  it('is not taken from a link that does not name one app', async () => {
    await visit('?open=%2Fapps%2Ftrail-pack.softn&remix=..%2F..%2Fadmin');
    expect(remixOf()).toBeNull();
  });

  it('comes with a copy another page hands over', async () => {
    const staged = await stageBundleHandoff(bytes, 'Trail Pack', 'runtime', 'builder', undefined, { remixOf: 'trail-pack' });
    await visit(`?open=handoff&handoff=${staged!.id}`);
    expect(remixOf()).toBe('trail-pack');
  });

  it('is kept with the project through a reload, and through Close and Undo', async () => {
    await visit('?open=%2Fapps%2Ftrail-pack.softn&remix=trail-pack');
    const session = captureSession('design');
    const undo = closeOpenProject();
    expect(remixOf()).toBeNull();
    undo(() => {});
    expect(remixOf()).toBe('trail-pack');

    startBlankProject();
    commitProjectSnapshot(prepareSessionSnapshot(JSON.stringify(session)));
    expect(remixOf()).toBe('trail-pack');
  });

  it('goes by the name it had when it was copied, whatever the copy is called', async () => {
    const remixName = () => useProjectStore.getState().remixName;
    await visit('?open=%2Fapps%2Ftrail-pack.softn&remix=trail-pack');
    expect(remixName()).toBe('Trail Pack');
    useProjectStore.getState().setName('Boots and maps');
    const undo = closeOpenProject();
    undo(() => {});
    expect(remixName()).toBe('Trail Pack');
    const session = JSON.stringify(captureSession('design'));
    startBlankProject();
    expect(remixName()).toBeNull();
    commitProjectSnapshot(prepareSessionSnapshot(session));
    expect(remixName()).toBe('Trail Pack');
    expect(useProjectStore.getState().name).toBe('Boots and maps');
  });

  it('is told to the publish page, and nothing is where the project is one’s own', async () => {
    const handed = async () => {
      const outcome = await prepareHandoff('publish', bytes, 'Trail Pack', { sameOrigin: () => true });
      if (!outcome.ok) throw new Error(outcome.message);
      const id = new URL(outcome.ready.url, 'http://site.test').searchParams.get('handoff')!;
      const taken = await takeBundleHandoff(id, 'publish');
      if (!taken.ok) throw new Error(taken.reason);
      return taken.handoff.remixOf;
    };
    expect(await handed()).toBeUndefined();
    useProjectStore.getState().setRemixOf('trail-pack');
    expect(await handed()).toBe('trail-pack');
  });
});
