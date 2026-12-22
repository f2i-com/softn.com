/** @vitest-environment jsdom */
import { act, useEffect, type PropsWithChildren } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FileEditor } from '../src/components/canvas/FileEditor';
import { VisualCanvas } from '../src/components/canvas/VisualCanvas';
import { FilesPanel } from '../src/components/panels/FilesPanel';
import { useCanvasView } from '../src/stores/canvasView';
import { useEditStore, useVFSStore, useWorkspaceStore } from '../src/stores';

const { mounts, unmounts } = vi.hoisted(() => ({ mounts: vi.fn(), unmounts: vi.fn() }));
vi.mock('@softn/components/lazy', () => ({ registerRuntimeComponents: () => {} }));
vi.mock('@softn/components/theme', () => ({
  ThemeProvider: ({ children }: PropsWithChildren) => children,
}));
vi.mock('@softn/core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@softn/core')>()),
  getXDB: () => { throw new Error('No persistent preview storage in this fixture'); },
  // The renderer the preview mounts: the one a runtime uses, which binds the page's <data> block.
  SoftNWithXDB: () => {
    useEffect(() => {
      mounts();
      return unmounts;
    }, []);
    return <div data-testid="ready-preview">Rendered app</div>;
  },
}));

let root: Root;
let container: HTMLDivElement;
beforeEach(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  mounts.mockReset();
  unmounts.mockReset();
  window.sessionStorage.clear();
  useCanvasView.setState({ mode: 'preview', over: null });
  useWorkspaceStore.getState().reset();
  useVFSStore.getState().reset();
  useEditStore.getState().closeAll();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => { act(() => root.unmount()); container.remove(); });

function button(name: string): HTMLButtonElement {
  const found = [...container.querySelectorAll('button')].find((b) => b.textContent?.trim() === name);
  expect(found, `button ${name}`).toBeTruthy();
  return found!;
}

/** Give the window and the canvas a width, which jsdom has none of. */
function widths(window_: number, canvas: number): void {
  Object.defineProperty(window, 'innerWidth', { value: window_, configurable: true });
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { value: canvas, configurable: true });
  act(() => { window.dispatchEvent(new Event('resize')); });
}
afterEach(() => {
  Object.defineProperty(window, 'innerWidth', { value: 1024, configurable: true });
  delete (HTMLElement.prototype as { clientWidth?: number }).clientWidth;
});

const colours = () => container.querySelector<HTMLElement>('[data-softn-code-highlight]')!;
const lang = () => container.querySelector('.st-codeview-lang')?.textContent;

describe('a file’s text', () => {
  const show = (path: string, content: string) => {
    act(() => useVFSStore.getState().hydrateFiles([{ path, content }]));
    act(() => root.render(<FileEditor path={path} />));
  };

  it('has a number for every line and a colour by kind, with markup in the source kept as text', () => {
    const source = 'def greet():\n    return "<script>alert(1)</script>"  # hi\n';
    show('logic/main.py', source);
    expect(lang()).toBe('Python');
    expect(colours().children).toHaveLength(3);
    expect(container.querySelector('[data-softn-code-gutter]')?.textContent).toBe('1\n2\n3');
    // The text is the source exactly; the tag in the string is a text node.
    expect(container.querySelector('textarea')!.value).toBe(source);
    expect(container.querySelector('script')).toBeNull();
    expect(container.querySelector('.softn-code-string')?.textContent).toBe('"<script>alert(1)</script>"');
    expect(container.querySelector('.softn-code-comment')?.textContent).toBe('# hi');
    expect(container.querySelector('.softn-code-keyword')?.textContent).toBe('def');
  });

  it('is read in the language its name says', () => {
    show('logic/main.logic', 'let x = 1;');
    expect(lang()).toBe('JavaScript');
    show('data/books.xdb', '{"a": 1}');
    expect(lang()).toBe('JSON');
    expect(container.querySelector('.softn-code-property')?.textContent).toBe('"a"');
    show('src/util.ts', 'let n: number = 1;');
    expect(lang()).toBe('TypeScript');
    expect(container.querySelector('.softn-code-type')?.textContent).toBe('number');
    show('README.md', '# Title\n');
    expect(lang()).toBe('Markdown');
  });

  it('is copied by Copy, with what was typed, and says so', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    show('logic/main.logic', 'let x = 1;');
    act(() => useEditStore.getState().change('logic/main.logic', 'let x = 2;', { version: 1, text: 'let x = 1;' }));
    await act(async () => { button('Copy').click(); });
    expect(writeText).toHaveBeenCalledWith('let x = 2;');
    expect(container.textContent).toContain('Copied');
  });
});

describe('Preview | Code on a page', () => {
  const ui = '<Text>{greeting}</Text>\n';

  it('switches a .ui file between its running preview and its source without restarting the app, and remembers the choice for the session', async () => {
    useVFSStore.getState().createFile('ui/main.ui', ui);
    act(() => root.render(<VisualCanvas />));
    await act(async () => { await vi.dynamicImportSettled(); });
    expect(container.querySelector('[data-testid="ready-preview"]')).toBeTruthy();
    expect(button('Preview').getAttribute('aria-pressed')).toBe('true');
    expect(container.querySelector('.wb-running')).toBeTruthy();
    expect(mounts).toHaveBeenCalledOnce();

    act(() => button('Code').click());
    expect(button('Code').getAttribute('aria-pressed')).toBe('true');
    expect(lang()).toBe('SoftN markup');
    expect(container.querySelector('textarea')!.value).toBe(ui);
    // The app is still mounted, hidden, and the chrome no longer says it is running.
    const preview = container.querySelector<HTMLElement>('[data-testid="ready-preview"]')!;
    expect(preview.closest<HTMLElement>('.st-work-preview')!.style.display).toBe('none');
    expect(container.querySelector('.wb-running')).toBeNull();
    expect(unmounts).not.toHaveBeenCalled();
    expect(window.sessionStorage.getItem('softn.studio.canvasView.v1')).toBe('code');

    act(() => button('Preview').click());
    expect(container.querySelector('.st-codeview')).toBeNull();
    expect(mounts).toHaveBeenCalledOnce();
    expect(unmounts).not.toHaveBeenCalled();

    // A new canvas in the same session opens in the mode last chosen.
    act(() => button('Code').click());
    act(() => root.unmount());
    root = createRoot(container);
    await act(async () => { root.render(<VisualCanvas />); await vi.dynamicImportSettled(); });
    expect(button('Code').getAttribute('aria-pressed')).toBe('true');
    expect(container.querySelector('.st-codeview')).toBeTruthy();
  });

  const withLogic = () => useVFSStore.getState().batchCreateFiles([
    { path: 'ui/main.ui', content: ui },
    { path: 'logic/main.py', content: 'goal = 3\n' },
  ], 'user');

  // Opening a file that is not a page took the app off the canvas, and "Preview app" lost the
  // place in the file.
  it('opens another file with the app still running behind it, and goes between the two without losing the file', async () => {
    withLogic();
    await act(async () => { root.render(<VisualCanvas />); await vi.dynamicImportSettled(); });
    expect(mounts).toHaveBeenCalledOnce();
    act(() => useWorkspaceStore.getState().setActiveFilePath('logic/main.py'));
    expect(lang()).toBe('Python');
    expect(button('Code').getAttribute('aria-pressed')).toBe('true');
    expect(container.querySelector('.wb-running')).toBeNull();

    act(() => button('Preview').click());
    expect(container.querySelector('.st-codeview')).toBeNull();
    expect(container.querySelector('.wb-running')).toBeTruthy();
    expect(useWorkspaceStore.getState().activeFilePath).toBe('logic/main.py');
    act(() => button('Code').click());
    expect(lang()).toBe('Python');
    // Chosen again in the Files panel, the file that is open is shown.
    act(() => button('Preview').click());
    const files = document.createElement('div');
    const panel = createRoot(files);
    act(() => panel.render(<FilesPanel />));
    act(() => files.querySelector<HTMLElement>('[data-path="logic/main.py"]')!.click());
    expect(lang()).toBe('Python');
    act(() => panel.unmount());
    expect(mounts).toHaveBeenCalledOnce();
    expect(unmounts).not.toHaveBeenCalled();
  });

  it('puts the code and the running page side by side where the window has room, with a divider the keyboard moves', async () => {
    withLogic();
    widths(1440, 1068);
    await act(async () => { root.render(<VisualCanvas />); await vi.dynamicImportSettled(); });
    widths(1440, 1068);
    // The preview has the canvas until the code is asked for.
    expect(container.querySelector('[role="separator"]')).toBeNull();
    const preview = container.querySelector<HTMLElement>('.st-work-preview')!;
    act(() => useWorkspaceStore.getState().setActiveFilePath('logic/main.py'));
    expect(lang()).toBe('Python');
    expect(preview.isConnected).toBe(true);
    expect(preview.style.display).toBe('');
    expect(container.querySelector('.wb-running')).toBeTruthy();
    expect(mounts).toHaveBeenCalledOnce();

    const divider = container.querySelector<HTMLElement>('[role="separator"]')!;
    const file = container.querySelector<HTMLElement>('.st-work-file')!;
    expect(divider.tabIndex).toBe(0);
    expect(divider.getAttribute('aria-valuenow')).toBe('50');
    const press = (key: string) => act(() => { divider.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })); });
    press('ArrowRight');
    expect(divider.getAttribute('aria-valuenow')).toBe('52');
    expect(file.style.flexBasis).toBe('52%');
    // Neither side is made narrower than 380 pixels.
    press('Home');
    expect(Math.round((parseFloat(file.style.flexBasis) / 100) * 1068)).toBeGreaterThanOrEqual(379);
    press('End');
    expect(Math.round((1 - parseFloat(file.style.flexBasis) / 100) * 1068)).toBeGreaterThanOrEqual(388);

    // In a narrower window, or one with a wide panel open, one of them is shown at a time.
    widths(1100, 1000);
    expect(container.querySelector('[role="separator"]')).toBeNull();
    expect(preview.style.display).toBe('none');
    widths(1440, 700);
    expect(container.querySelector('[role="separator"]')).toBeNull();
    expect(unmounts).not.toHaveBeenCalled();
  });

  it('shows a project with no page as its files, with no switch', async () => {
    useVFSStore.getState().batchCreateFiles([{ path: 'logic/main.py', content: 'goal = 3\n' }], 'user');
    useWorkspaceStore.getState().setActiveFilePath('logic/main.py');
    await act(async () => { root.render(<VisualCanvas />); await vi.dynamicImportSettled(); });
    expect(lang()).toBe('Python');
    expect([...container.querySelectorAll('button')].some((b) => b.textContent?.trim() === 'Code')).toBe(false);
  });

  it('keeps the editor of a file that has gone from the project on the canvas while something typed in it is not saved', async () => {
    withLogic();
    useWorkspaceStore.getState().setActiveFilePath('logic/main.py');
    await act(async () => { root.render(<VisualCanvas />); await vi.dynamicImportSettled(); });
    act(() => useEditStore.getState().change('logic/main.py', 'goal = 9\n', { version: useVFSStore.getState().files.get('logic/main.py')!.version, text: 'goal = 3\n' }));
    act(() => useVFSStore.getState().deleteFile('logic/main.py', 'ai'));
    expect(container.querySelector('textarea')!.value).toBe('goal = 9\n');
    expect(container.querySelector('[role="alert"]')?.textContent).toMatch(/taken out of the project/);
    act(() => button('Discard it').click());
    expect(container.querySelector('.wb-running')).toBeTruthy();
  });
});
