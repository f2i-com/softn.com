import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, vi } from 'vitest';
import { createProject, makeNode, type GameNode, type GameProject } from '@softn/game';
import type { App } from '../src/App';
import { Editor } from '../src/Editor';
import { prepareParts } from '../src/laterPart';

export const draftKey = 'softn.game.project.v1';

/** The parts of a browser that jsdom leaves out. There is no WebGL and no 2D canvas. */
export function stubBrowser() {
  localStorage.clear();
  document.body.replaceChildren();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  HTMLCanvasElement.prototype.getContext = () => null;
  Element.prototype.scrollIntoView = () => {};
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
}

export function scene(name: string, nodes: GameNode[] = [makeNode('box', 'crate')]): GameProject {
  return { ...createProject(name), nodes };
}

export const draft = (project: unknown, id = 'a') => JSON.stringify({ project, previewId: id.repeat(32) });
export const stored = (key = draftKey) => JSON.parse(localStorage.getItem(key)!).project as GameProject;
/** Longer than the editor waits before it writes a draft. */
export const autosave = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 300)); });

const open = new Set<() => Promise<void>>();
/** What a test leaves open is closed: a draft still to be saved would be after the last one, in a window that has gone. */
afterEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  try { for (const close of open) await close(); } finally { vi.unstubAllGlobals(); }
});

/** Mount one editor. Two of them share this window's storage, like two tabs. */
export async function openEditor(props: Parameters<typeof App>[0] = {}) {
  // As in a page that has been open for a moment. What is seen before that is in laterPart.test.tsx.
  await prepareParts();
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const close = () => { open.delete(close); return act(async () => root.unmount()); };
  open.add(close);
  await act(async () => root.render(<Editor {...props}/>));
  const button = (name: string) => [...(host.querySelector('dialog[open]') ?? host).querySelectorAll('button'),
    ...host.querySelectorAll('button')].find(b => b.textContent!.trim().startsWith(name) || b.title.startsWith(name));
  return {
    host, button,
    text: () => host.textContent ?? '',
    alerts: () => [...host.querySelectorAll('[role=alert]:not(.viewport-error)')].map(e => e.textContent).join('\n'),
    async click(name: string) {
      const target = button(name);
      if (!target) throw new Error('No button ' + name);
      await act(async () => target.click());
    },
    async menu(item: string) {
      await this.click('Project menu');
      await this.click(item);
    },
    async type(label: string, value: string) {
      const field = host.querySelector<HTMLInputElement>('input[aria-label="' + label + '"]')!;
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, value);
        field.dispatchEvent(new Event('input', { bubbles: true }));
      });
    },
    close,
  };
}

/** Record what the editor offers as downloads. */
export function captureDownloads() {
  const files: { name: string; text: () => Promise<string> }[] = [];
  let blob!: Blob;
  vi.stubGlobal('URL', Object.assign(URL, {
    createObjectURL: (value: Blob) => { blob = value; return 'blob:test'; }, revokeObjectURL() {},
  }));
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    const content = blob;
    files.push({ name: this.download, text: () => new Promise(resolve => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.readAsText(content);
    }) });
  });
  return files;
}
