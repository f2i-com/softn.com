// @vitest-environment jsdom
/** What Close project holds for its Undo (replaceWorkspace.test.ts has it as a person does it). */

import { beforeEach, expect, it } from 'vitest';
import { useCanvasStore } from '../stores/canvasStore';
import { useFilesStore } from '../stores/filesStore';
import { useProjectStore } from '../stores/projectStore';
import { closeOpenProject } from './closeProject';
import { startNewProject } from './newProject';
import { SESSION_STORAGE_KEY } from './openProject';

beforeEach(() => {
  window.localStorage.clear();
  startNewProject({ name: 'Field Notes', description: '', theme: 'system', template: 'dashboard', language: 'javascript', pythonPackages: [] });
});

it('gives the page its last edit on the canvas before the project is put by', () => {
  const page = () => useFilesStore.getState().uiFiles.get(useFilesStore.getState().activeFileId!)!;
  const { pageId, elements, rootId, imports, writtenImports, loadState } = useCanvasStore.getState();
  loadState(elements, rootId, imports, writtenImports, pageId ?? page().id);
  const [first] = elements.get(rootId)!.children;
  useCanvasStore.getState().deleteElement(first);
  expect(page().elements.has(first)).toBe(true);

  closeOpenProject()(() => {});
  expect(useProjectStore.getState().name).toBe('Field Notes');
  expect(page().elements.has(first)).toBe(false);
});

it('leaves what another tab has kept since where it is', () => {
  window.localStorage.setItem(SESSION_STORAGE_KEY, 'this project');
  const undo = closeOpenProject();
  expect(window.localStorage.getItem(SESSION_STORAGE_KEY)).toBeNull();
  window.localStorage.setItem(SESSION_STORAGE_KEY, 'another tab’s');
  undo(() => {});
  expect(window.localStorage.getItem(SESSION_STORAGE_KEY)).toBe('another tab’s');
});
