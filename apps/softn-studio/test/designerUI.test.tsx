/** @vitest-environment jsdom */
import { act, type ComponentProps } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { strToU8, zipSync } from 'fflate';
import type { AuthoringWorkspace } from '@softn/editor-shared/AuthoringWorkspace';
import { editors, type EditorId } from '@softn/editor-shared/authoring';
import { Dashboard } from '../src/components/layout/Dashboard';
import { MobileProjectMenu } from '../src/components/mobile/MobileProjectMenu';
import { TopBar } from '../src/components/toolbar/TopBar';
import { DesignerHost } from '../src/components/toolbar/Designer';
import { useAIStore, useVFSStore, useWorkspaceStore } from '../src/stores';

// Keep catalogue discovery, dashboard choices, project decoding and VFS real.
// Stand in for the cross-frame editor at the compile/apply boundary.
type Props = ComponentProps<typeof AuthoringWorkspace>;
let dialog: Props;
vi.mock('@softn/editor-shared/AuthoringWorkspace', async importOriginal => ({
  ...await importOriginal<typeof import('@softn/editor-shared/AuthoringWorkspace')>(),
  AuthoringWorkspace: (props: Props) => {
    dialog = props;
    return <dialog open aria-label={props.project.editor} />;
  },
}));

const source = (name: string) => JSON.stringify({ name, forms: [], scenes: [] });
function openProject(id: EditorId) {
  const { runtime, source: path } = editors[id];
  const entry = id === 'flash' ? 'app/App.swf' : 'app/App.exe';
  const manifest = JSON.stringify({ name: 'Original', applicationRuntime: { id: runtime, entry } });
  useVFSStore.getState().openFiles([
    { path: 'manifest.json', content: manifest },
    { path, content: source('Original') },
    { path: entry, content: new Uint8Array([1]) },
  ]);
  return zipSync({
    'manifest.json': strToU8(manifest),
    [path]: strToU8(source('Edited')),
    [entry]: new Uint8Array([2]),
  });
}

describe('Agent visual designers', () => {
  let root: Root;
  let host: HTMLElement;
  let packs: EditorId[];
  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    packs = ['flash', 'mqvb'];
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({version: 1, editors: packs}) })));
    host = document.body.appendChild(document.createElement('div'));
    root = createRoot(host);
    useWorkspaceStore.getState().reset();
    useVFSStore.getState().reset();
    useAIStore.getState().resetSession();
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  });
  const button = (name: string) => host.querySelector<HTMLButtonElement>('button[aria-label="' + name + '"]');

  it('creates projects from installed packs and keeps the designer open on import failure', async () => {
    packs = ['mqvb'];
    const onImport = vi.fn().mockResolvedValueOnce({ ok: false, message: 'Import failed' }).mockResolvedValue({ok: true});
    await act(async () => root.render(<Dashboard idea={{ text: '', kind: 'app' }} onIdea={() => {}} onBuild={async () => {}} onMore={() => {}} onImportProject={onImport} onOpenStarter={async () => {}} />));
    expect(button('New Flash Studio ActionScript 3')).toBeNull();
    // Folded away under a row of its own: few come for them.
    const older = host.querySelector<HTMLDetailsElement>('.st-older')!;
    expect(older.open).toBe(false);
    expect(older.querySelector('summary')!.textContent).toBe('Older formats: Flash and .NET');
    const launch = button('New .NET Visual Studio VB.NET')!;
    expect(older.contains(launch)).toBe(true);
    launch.focus();
    act(() => launch.click());
    launch.blur();
    act(() => dialog.close());
    expect(document.activeElement).toBe(launch);
    act(() => launch.click());
    expect(dialog).toMatchObject({ app: 'studio', project: {editor: 'mqvb', language: 'vb', source: null} });
    const bytes = new Uint8Array([1, 2]);
    await expect(dialog.apply!(bytes)).rejects.toThrow('Import failed');
    expect(host.querySelector('dialog')).not.toBeNull();
    await act(async () => { await dialog.apply!(bytes); });
    expect(onImport.mock.calls[1][0]).toMatchObject({ size: 2, type: 'application/zip' });
    expect(host.querySelector('dialog')).toBeNull();
  });

  it('applies desktop changes to the source and executable in one undo step', async () => {
    const bytes = openProject('mqvb');
    await act(async () => root.render(<><DesignerHost /><TopBar /></>));
    const launch = button('Open .NET Visual Studio')!;
    launch.focus();
    act(() => launch.click());
    launch.blur();
    expect(dialog.project.source).toBe(source('Original'));
    act(() => { dialog.apply!(bytes); });
    expect(document.activeElement).toBe(launch);
    expect(document.querySelector('dialog[aria-label="mqvb"]')).toBeNull();
    const read = (path: string) => useVFSStore.getState().files.get(path)?.content;
    expect(read(editors.mqvb.source)).toBe(source('Edited'));
    expect(read('app/App.exe')).toEqual(new Uint8Array([2]));
    act(() => useVFSStore.getState().undoLast());
    expect(read(editors.mqvb.source)).toBe(source('Original'));
    expect(read('app/App.exe')).toEqual(new Uint8Array([1]));
  });

  it('guards edits on mobile while Agent is working and rejects stale results', async () => {
    const bytes = openProject('flash');
    useAIStore.setState({agentState: 'building'});
    await act(async () => root.render(<><DesignerHost /><MobileProjectMenu /></>));
    act(() => button('Project actions')!.click());
    const launch = host.querySelector<HTMLButtonElement>('[role="menuitem"][aria-haspopup="dialog"]')!;
    expect(launch.textContent).toContain('Open Flash Studio');
    expect(launch.getAttribute('aria-disabled')).toBe('true');
    act(() => useAIStore.setState({agentState: 'idle'}));
    act(() => launch.click());
    expect(dialog.project.editor).toBe('flash');
    act(() => { useVFSStore.getState().createFile('notes.txt', 'New revision'); });
    expect(() => dialog.apply!(bytes)).toThrow('project changed');
    expect(useVFSStore.getState().files.get(editors.flash.source)?.content).toBe(source('Original'));
    act(() => dialog.close());
  });

  it('does not request a frame or offer the desktop action if the pack is absent', async () => {
    packs = [];
    openProject('flash');
    await act(async () => root.render(<><DesignerHost /><TopBar /></>));
    expect(button('Open Flash Studio')).toBeNull();
    expect(document.querySelector('iframe')).toBeNull();
    expect(vi.mocked(fetch).mock.calls.map(([url]) => url)).toEqual(['/editors/catalogue.json']);
  });
});
