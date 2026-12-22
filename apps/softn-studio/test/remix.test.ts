// @vitest-environment jsdom
/**
 * A project opened as a copy of a listed app credits it when it is published.
 *
 * "Remix" on an app's page opens its .softn in the editor with `&remix=<slug>`.
 * That was read by nothing: published from the editor, the copy was a new app
 * with no parent, and the original never heard of it. Pinned here, for Agent:
 * the name is taken from the address and checked, kept with the project through
 * a save, a reload and another tab, gone with the project it was of, and handed
 * on to the publish page and to the Builder.
 */

import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { strToU8, zipSync } from 'fflate';
import { HANDOFF_DB, HANDOFF_STORE, stageBundleHandoff, takeBundleHandoff } from '@softn/bundle-format/handoff';
import { installFakeIndexedDB, type FakeIndexedDB } from '@softn/test-utils/fake-indexeddb';
import { beginNewProjectSession, claimWorkspace, openProjectById, openRemoteBundle, readOpenLink, startProjectAutosave, type AutosaveController } from '../src/lib/projectSession';
import { loadProjectRecord, saveProjectRecord } from '../src/lib/persistence';
import { prepareHandoff } from '../src/lib/handoff';
import { prepareBuilderVisit } from '../src/lib/builderFlip';
import { readFlip, stageFlip, type FlipOut, type FlipRecord } from '../src/lib/flipHandoff';
import { useVFSStore, useWorkspaceStore } from '../src/stores';

vi.mock('../src/lib/siteUrls', () => ({ BUILDER_URL: '/builder/', RUNTIME_URL: '/web/', SITE_URL: '/', PUBLISH_URL: '/publish' }));

const SITE = 'http://localhost:3000';
const APP = zipSync({ 'manifest.json': strToU8('{"name":"Trail log","version":"1.0.0","main":"index.html"}'), 'index.html': strToU8('<h1>Trail log</h1>') });
const remixOf = () => useWorkspaceStore.getState().remixOf;
let idb: FakeIndexedDB;
let autosave: AutosaveController | null = null;

beforeEach(() => {
  idb = installFakeIndexedDB();
  localStorage.clear();
  beginNewProjectSession();
});
afterEach(() => {
  autosave?.stop();
  autosave = null;
});

/** Stands in for the import the app does: a new project with the bundle's page. */
async function importFile(): Promise<void> {
  beginNewProjectSession();
  useWorkspaceStore.getState().setProjectName('Trail log');
  useVFSStore.getState().createFile('index.html', '<h1>Trail log</h1>');
  useVFSStore.getState().createFile('manifest.json', '{"name":"Trail log","version":"1.0.0","main":"index.html"}');
}

async function openCopy(search: string): Promise<void> {
  const link = readOpenLink(search, SITE);
  if (!link || 'error' in link) throw new Error('no link');
  await openRemoteBundle(link.url, { fetch: async () => new Response(APP as BodyInit), importFile, log: (line) => { throw new Error(line); }, remixOf: link.remixOf });
}

describe('an app opened as a copy of a listed one', () => {
  it('takes the name from the address, and only one that is a name', () => {
    expect(readOpenLink('?open=/api/apps/trail-log/bundle.softn&remix=trail-log', SITE)).toMatchObject({ remixOf: 'trail-log' });
    expect(readOpenLink('?open=handoff&handoff=0123456789abcdef&remix=trail-log', SITE)).toMatchObject({ remixOf: 'trail-log' });
    for (const bad of ['../admin', 'Trail Log', '%3Cb%3E', '', '-x', 'a'.repeat(65)]) {
      expect(readOpenLink('?open=/api/apps/trail-log/bundle.softn&remix=' + bad, SITE)).not.toHaveProperty('remixOf');
    }
    // Without something to open there is no copy.
    expect(readOpenLink('?remix=trail-log', SITE)).toBeNull();
  });

  it('keeps it with the project through a save and a reload, and not with the next project', async () => {
    await openCopy('?open=/api/apps/trail-log/bundle.softn&remix=trail-log');
    expect(remixOf()).toBe('trail-log');
    const id = useWorkspaceStore.getState().projectId!;
    autosave = startProjectAutosave({ debounceMs: 5 });
    expect(await autosave.flush()).toEqual({ ok: true });
    beginNewProjectSession();
    expect(remixOf()).toBeNull();
    expect(await openProjectById(id)).toMatchObject({ ok: true });
    expect(remixOf()).toBe('trail-log');
    // Taken off, it stays off.
    useWorkspaceStore.getState().setRemixOf(null);
    expect(await autosave.flush()).toEqual({ ok: true });
    beginNewProjectSession();
    await openProjectById(id);
    expect(remixOf()).toBeNull();
  });

  it('does not take what a saved record or another tab holds for a name when it is none', async () => {
    await openCopy('?open=/api/apps/trail-log/bundle.softn&remix=trail-log');
    const id = useWorkspaceStore.getState().projectId!;
    autosave = startProjectAutosave({ debounceMs: 5 });
    await autosave.flush();
    // The other tab took the credit off, and changed nothing else; this one changed a file.
    const stored = (await loadProjectRecord(id))!;
    const { remixOf: _gone, ...workspace } = stored.workspace;
    await saveProjectRecord({ ...stored, revision: stored.revision + 1, workspace });
    useVFSStore.getState().createFile('notes.txt', 'mine');
    expect(await autosave.flush()).toEqual({ ok: true });
    expect(remixOf()).toBeNull();
    expect((await loadProjectRecord(id))!.workspace.remixOf).toBeUndefined();
    autosave.stop();
    const again = (await loadProjectRecord(id))!;
    await saveProjectRecord({ ...again, revision: again.revision + 1, workspace: { ...again.workspace, remixOf: '../admin' } });
    beginNewProjectSession();
    await openProjectById(id);
    expect(remixOf()).toBeNull();
  });

  it('hears a hand-off that says what it is a copy of', async () => {
    const staged = await stageBundleHandoff(APP, 'Trail log', 'site', 'studio', undefined, { remixOf: 'trail-log' });
    await openCopy('?open=handoff&handoff=' + staged!.id);
    expect(remixOf()).toBe('trail-log');
  });

  it('says nothing of it when something else took the workspace meanwhile', async () => {
    const link = readOpenLink('?open=/api/apps/trail-log/bundle.softn&remix=trail-log', SITE) as { url: URL; remixOf: string };
    await openRemoteBundle(link.url, {
      fetch: async () => new Response(APP as BodyInit),
      importFile: async () => { claimWorkspace(); await importFile(); },
      log: () => {},
      remixOf: link.remixOf,
    });
    expect(remixOf()).toBeNull();
  });

  it('goes with the app to the publish page', async () => {
    await openCopy('?open=/api/apps/trail-log/bundle.softn&remix=trail-log');
    const outcome = await prepareHandoff('publish', useVFSStore.getState().files, 'Trail log', { sameOrigin: () => true });
    if (!outcome.ok) throw new Error(outcome.message);
    const taken = await takeBundleHandoff(new URL(outcome.ready.url, SITE).searchParams.get('handoff'), 'publish');
    expect(taken.ok && taken.handoff.remixOf).toBe('trail-log');
  });

  it('goes with the project to the Builder, which takes no other kind of name', async () => {
    await openCopy('?open=/api/apps/trail-log/bundle.softn&remix=trail-log');
    const visit = await prepareBuilderVisit({ save: async () => ({ failed: null, conflicts: [] }) });
    expect(visit.ok).toBe(true);
    const [record] = [...idb.records(HANDOFF_DB, HANDOFF_STORE).values()] as FlipRecord[];
    expect((record.flip as FlipOut).remixOf).toBe('trail-log');
    const id = await stageFlip(APP, 'x', 'builder', { kind: 'open', projectId: 'p', sent: {}, remixOf: '../admin' });
    expect(await readFlip(id, 'builder')).toEqual({ ok: false, reason: 'corrupt' });
  });
});
