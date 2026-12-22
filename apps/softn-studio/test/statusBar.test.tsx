/** @vitest-environment jsdom */
/**
 * The status bar says two things: whether an AI is there to change the app,
 * and whether the app has problems. It also counted the files and weighed the
 * bundle, and said "Web target" of every project.
 */

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { StatusBar } from '../src/components/layout/StatusBar';
import { useAIStore, useVFSStore, useWorkspaceStore } from '../src/stores';

let root: Root;
let container: HTMLDivElement;

beforeEach(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  useWorkspaceStore.getState().reset();
  useAIStore.getState().resetSession();
  useVFSStore.getState().reset();
  useVFSStore.getState().hydrateFiles([
    { path: 'manifest.json', content: JSON.stringify({ name: 'Club', version: '1.0.0', main: 'ui/main.ui', files: { ui: ['ui/main.ui'] } }) },
    { path: 'ui/main.ui', content: '<App><Text>Club</Text></App>' },
    { path: 'builder/blueprint.json', content: JSON.stringify({ note: 'x'.repeat(5_000) }) },
    { path: 'builder/requirements.md', content: '# Club' },
  ]);
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe('the status bar', () => {
  const items = () => [...container.querySelectorAll('.st-status-item')].map((item) => item.textContent?.replace(/\s+/g, ' ').trim());

  it('says whether there is an AI and whether anything is wrong, and nothing of files, sizes or targets', () => {
    act(() => root.render(<StatusBar />));
    expect(items()).toEqual(['No AI connected', 'No problems']);
    act(() => useAIStore.setState({ providers: [{ id: 'l', type: 'local', serverKind: 'ollama', name: 'Ollama', apiKey: '', modelId: 'chosen-model' }], activeProviderId: 'l' }));
    expect(items()).toEqual(['AI ready', 'No problems']);
    act(() => useWorkspaceStore.getState().addError({ file: 'ui/main.ui', message: 'A tag is not closed.', level: 'error', type: 'syntax' } as never));
    expect(items()).toEqual(['AI ready', '1 error']);
  });
});
