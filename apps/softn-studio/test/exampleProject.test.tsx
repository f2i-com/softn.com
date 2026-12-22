/** @vitest-environment jsdom */
/**
 * The first-run path: a bundled example that ends in a runnable,
 * exportable project.
 *
 * The start page offered to build with an AI, which needs a provider key, and
 * to open a file, which needs a file; a first visit with neither had no
 * way to a project. Pinned here: the example opens into the stores as a
 * complete project whose manifest passes the validator with no error, so
 * Run and Export are enabled the way the bar computes them; the dashboard
 * offers every example, recent projects or not, each with its picture and its language; and
 * the bundle it exports is a real archive the validator accepts again.
 */

import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Dashboard } from '../src/components/layout/Dashboard';
import { useProjectActions } from '../src/components/common/ProjectActions';
import { DEFAULT_EXAMPLE, EXAMPLES, openExampleInStores } from '../src/examples';
import { buildBundle, buildRunnableBundle } from '../src/lib/exportBundle';
import { readProjectArchive } from '../src/lib/projectImport';
import { pageScriptToEdit } from '../src/lib/sourceKinds';
import { validateProject } from '../src/lib/validator';
import { useAIStore, useVFSStore, useWorkspaceStore } from '../src/stores';
import { inspectBundle } from '@softn/core';
import { COMPONENT_STARTERS, WEB_STARTERS, createWebStarter } from '@softn/editor-shared/webStarters';

let container: HTMLDivElement;
let root: Root | null = null;

beforeEach(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement('div');
  document.body.appendChild(container);
  useWorkspaceStore.getState().reset();
  useVFSStore.getState().reset();
  useAIStore.setState({ messages: [] });
});

afterEach(() => {
  if (root) act(() => root!.unmount());
  root = null;
  container.remove();
});

/** What the bar reads, captured from the hook on render. */
function probeActions(): ReturnType<typeof useProjectActions> {
  let seen: ReturnType<typeof useProjectActions> | null = null;
  const Probe: React.FC = () => {
    seen = useProjectActions();
    return null;
  };
  root = createRoot(container);
  act(() => root!.render(<Probe />));
  return seen!;
}

describe('the bundled example', () => {
  it.each([...WEB_STARTERS, ...Object.values(COMPONENT_STARTERS)])('opens an editable $label starter with Run and Export available', async (starter) => {
    const files = await createWebStarter(starter.id);
    openExampleInStores({ ...starter, files }, starter.sourceFile);
    const workspace = useWorkspaceStore.getState();
    expect(workspace.projectName).toBe(starter.name);
    // Its page is an empty shell: what is open behind the preview is the source.
    expect(workspace.activeFilePath).toBe(starter.sourceFile);
    expect(useAIStore.getState().messages.map((message) => message.greeting)).toEqual([true]);
    const source = useVFSStore.getState().files;
    expect(validateProject(source, workspace.blueprint)).toEqual([]);
    const html = String(source.get('index.html')!.content);
    expect(pageScriptToEdit('index.html', html, source)).toBe(starter.sourceFile);
    const archive = await buildRunnableBundle(source);
    expect(inspectBundle(archive)).toMatchObject({ name: starter.name, main: 'index.html', problem: null });
    const reopened = readProjectArchive(archive);
    expect(reopened).toHaveLength(files.length);
    expect(reopened.find(({ path }) => path === starter.sourceFile)?.content).toBe(source.get(starter.sourceFile)!.content);
    expect(probeActions()).toMatchObject({ canRun: true, canExport: true });
  });

  it('opens as a complete project whose manifest passes the validator, with Run and Export enabled', () => {
    const projectId = openExampleInStores();
    const ws = useWorkspaceStore.getState();
    const files = useVFSStore.getState().files;

    expect(ws.projectId).toBe(projectId);
    expect(ws.projectName).toMatch(/example/i);
    expect(files.size).toBe(DEFAULT_EXAMPLE.files.length);
    expect(files.has('manifest.json')).toBe(true);
    expect(files.has('permission.json')).toBe(true);
    // Opening it is not something done to it: nothing in the history, so "Undo last" cannot
    // take the project away (it was one unit of the person's own creates, and did).
    expect(useVFSStore.getState().history).toEqual([]);
    expect(useVFSStore.getState().undoStack).toEqual([]);

    const errors = validateProject(files, ws.blueprint);
    expect(errors.filter((e) => e.level === 'error')).toEqual([]);
    // As App does after validation: the bar reads the workspace's errors.
    ws.clearErrors();
    for (const error of errors) ws.addError(error);

    const actions = probeActions();
    expect(actions.hasFiles).toBe(true);
    expect(actions.refused).toBe(false);
    expect(actions.canRun).toBe(true);
    expect(actions.canExport).toBe(true);
    expect(actions.canPublish).toBe(true);
  });

  it('exports as an archive the inspector accepts, with the manifest naming an entry that is there', () => {
    openExampleInStores();
    const bytes = buildBundle(useVFSStore.getState().files);
    const inspection = inspectBundle(bytes);
    expect(inspection.problem).toBeNull();
    expect(inspection.main).toBe('index.html');
    expect(inspection.name).toBe('Reading list');
    expect(inspection.files).toBe(DEFAULT_EXAMPLE.files.length);
  });

  it('every bundled example is labelled as one and has the files its manifest lists', () => {
    for (const example of EXAMPLES) {
      expect(example.name).toMatch(/example/i);
      const paths = new Set(example.files.map((f) => f.path));
      const manifest = JSON.parse(example.files.find((f) => f.path === 'manifest.json')!.content) as { main: string; files: Record<string, string[]> };
      expect(paths.has(manifest.main)).toBe(true);
      for (const group of Object.values(manifest.files)) for (const path of group) expect(paths.has(path)).toBe(true);
    }
  });

  // The examples are what a first visit opens to see a finished bundle, and each opened with
  // a warning on it: no icon.
  it('every bundled example has its icon, and opens with nothing to warn about', () => {
    for (const example of EXAMPLES) {
      const manifest = JSON.parse(example.files.find((f) => f.path === 'manifest.json')!.content) as { icon?: string };
      expect(manifest.icon, example.name).toBe('assets/icon.svg');
      expect(example.files.find((f) => f.path === manifest.icon)?.content, example.name).toMatch(/^<svg /);
      openExampleInStores(example);
      const notes = validateProject(useVFSStore.getState().files, useWorkspaceStore.getState().blueprint);
      expect(notes.filter((e) => e.level !== 'info'), example.name).toEqual([]);
    }
  });
});

describe('the dashboard offers the examples', () => {
  it('always, each once, with a button for each language it is written in', async () => {
    const onOpenExample = vi.fn();
    root = createRoot(container);
    const render = (recent: React.ComponentProps<typeof Dashboard>['recentProjects']) =>
      act(() => root!.render(<Dashboard idea={{ text: '', kind: 'app' }} onIdea={() => {}} onBuild={async () => {}} onMore={() => {}} onOpenExample={onOpenExample} recentProjects={recent} />));

    render([]);
    const press = (name: string) => act(async () => [...container.querySelectorAll('button')].find((button) => button.textContent === name)!.click());
    const cards = () => [...container.querySelectorAll<HTMLButtonElement>('.st-card')];
    const card = (name: string) => cards().find((button) => button.querySelector('.st-card-name')?.textContent === name)!;
    expect(cards().map((button) => button.querySelector('.st-card-name')?.textContent)).toEqual(['Reading list', 'Bird log', 'Shop notes']);
    expect(cards().map((button) => button.querySelector('img')?.getAttribute('src')).every(Boolean)).toBe(true);
    await press('Python');
    expect(onOpenExample).toHaveBeenCalledWith(EXAMPLES[1]);
    await press('JavaScript');
    expect(onOpenExample).toHaveBeenLastCalledWith(DEFAULT_EXAMPLE);
    await act(async () => card('Shop notes').click());
    expect(onOpenExample).toHaveBeenLastCalledWith(EXAMPLES[3]);

    // They used to disappear once there was anything recent; now they stay.
    render([{ id: 'a', name: 'Alpha', target: 'web', lastModified: 'today', saved: true, active: false }]);
    expect(cards()).toHaveLength(3);
  });
});
