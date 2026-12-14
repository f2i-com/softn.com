/** @vitest-environment jsdom */
/**
 * Recent-project rows are real buttons, with removal and deletion apart.
 *
 * Each row was a click-handled div: no role, no tab stop, no Enter. Its
 * remove control was invisible until hovered and, through the persistence
 * layer, deleted the saved snapshot when the names matched. Pinned here: the
 * row that opens is a `button` that takes focus and activates (Enter and
 * Space on a button are the browser's own activation, which jsdom does not
 * synthesise, so activation is exercised through the click a real Enter
 * produces); remove is a separate labelled button that only calls remove;
 * delete asks first and offers an export; an entry with no saved copy says
 * so and does not open; a failed open lands in a live region.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Dashboard, type RecentEntry } from '../src/components/layout/Dashboard';

const entries: RecentEntry[] = [
  { id: 'a', name: 'Alpha', target: 'web', lastModified: 'today', saved: true, active: false },
  { id: 'ghost', name: 'Ghost', target: 'web', lastModified: 'long ago', saved: false, active: false },
];

describe('Dashboard recent projects', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement('div');
    document.body.appendChild(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  function mount(props: Partial<React.ComponentProps<typeof Dashboard>> = {}): void {
    root = createRoot(container);
    act(() => root.render(<Dashboard onNewProject={() => {}} recentProjects={entries} {...props} />));
  }

  async function flush(): Promise<void> {
    await act(async () => {
      await Promise.resolve();
    });
  }

  function selectFile(name: string) {
    const input = container.querySelector<HTMLInputElement>('input[type="file"]')!;
    Object.defineProperty(input, 'files', { configurable: true, value: [new File(['test'], name)] });
    act(() => input.dispatchEvent(new Event('change', { bubbles: true })));
  }

  it('opens the selected JSX or single-file component alongside the plain JavaScript starters', async () => {
    const createStarter = vi.fn().mockResolvedValue(undefined);
    mount({ onCreateStarter: createStarter });
    for (const [label, file] of [['React', 'app.js'], ['React JSX', 'App.jsx'], ['Vue', 'app.js'], ['Vue SFC', 'App.vue']]) {
      await act(async () => { container.querySelector<HTMLButtonElement>(`[aria-label="Create ${label} starter"]`)!.click(); });
      expect(createStarter).toHaveBeenLastCalledWith(expect.objectContaining({ label, sourceFile: file }));
    }
  });

  it('opens the game brief on a first visit without requiring a model or changing provider setup', () => {
    const onNewProject = vi.fn();
    const onSkip = vi.fn();
    mount({ onNewProject, onCreateStarter: vi.fn(), ai: { gate: true, onSkip } });
    act(() => container.querySelector<HTMLButtonElement>('[aria-label="Start a new game"]')!.click());
    expect(onNewProject).toHaveBeenCalledWith('game');
    expect(onSkip).not.toHaveBeenCalled();
  });

  it('can import and retry a project on first visit without AI setup', async () => {
    const onImportProject = vi.fn().mockResolvedValueOnce({ ok: false, message: 'Invalid project' }).mockResolvedValueOnce({ ok: true });
    const onSkip = vi.fn();
    mount({ onImportProject, onCreateStarter: vi.fn(), ai: { gate: true, onSkip } });
    const input = container.querySelector<HTMLInputElement>('input[type="file"]')!;
    const picker = vi.spyOn(input, 'click');
    const button = [...container.querySelectorAll('button')].find((item) => item.textContent?.includes('Import a bundle'));
    act(() => button!.click());
    expect(picker).toHaveBeenCalledOnce();
    selectFile('Starter.zip');
    await flush();
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('Invalid project');
    selectFile('Starter.zip');
    await flush();
    expect(onImportProject).toHaveBeenCalledTimes(2);
    expect(onSkip).not.toHaveBeenCalled();
    expect(container.querySelector('[role="alert"]')).toBeNull();
  });

  it('accepts uppercase bundle extensions and announces a failed import beside the actions', async () => {
    const onImportProject = vi.fn(async () => ({ ok: false as const, message: 'The archive checksum is invalid.' }));
    mount({ onImportProject });
    selectFile('Notes.SOFTN');
    expect(container.querySelector('[role="status"]')?.textContent).toContain('Opening Notes.SOFTN');
    await flush();
    expect(onImportProject).toHaveBeenCalledTimes(1);
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('Could not import Notes.SOFTN: The archive checksum is invalid.');
    expect(container.querySelector('[aria-busy="true"]')).toBeNull();
  });

  it('explains unsupported files without invoking the importer', async () => {
    const onImportProject = vi.fn(async () => ({ ok: true as const }));
    mount({ onImportProject });
    selectFile('photo.png');
    await flush();
    expect(onImportProject).not.toHaveBeenCalled();
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('Choose a .softn bundle, .zip archive or .json project file');
  });

  it('reports unexpected import errors and allows the same file to be retried', async () => {
    const onImportProject = vi.fn().mockRejectedValueOnce(new Error('File no longer available.')).mockResolvedValueOnce({ ok: true });
    mount({ onImportProject });
    selectFile('Notes.softn');
    await flush();
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('File no longer available');
    selectFile('Notes.softn');
    await flush();
    expect(onImportProject).toHaveBeenCalledTimes(2);
    expect(container.querySelector('[role="alert"]')).toBeNull();
  });

  // The first-visit step is taken off the page when it is done or skipped, and the button
  // that was pressed goes with it: the focus fell to the page, and a person at the keyboard
  // was left above the site's own links with the page they had just unlocked far below.
  it('puts the keyboard on Start a new app when skipping and there are no examples', () => {
    const named = (name: string) => [...container.querySelectorAll('button')].find((b) => b.textContent?.trim() === name)!;
    root = createRoot(container);
    const draw = (gate: boolean) => act(() => root.render(
      <Dashboard onNewProject={() => {}} recentProjects={[]} ai={{ gate, onSkip: () => draw(false) }} />,
    ));
    draw(true);
    const skip = named('Explore examples without AI');
    skip.focus();
    expect(document.activeElement).toBe(skip);
    act(() => skip.click());
    expect(named('Explore examples without AI')).toBeUndefined();
    expect(document.activeElement).toBe(named('Start a new app'));
  });

  it('takes Explore examples to the first runnable example', () => {
    root = createRoot(container);
    const draw = (gate: boolean) => act(() => root.render(
      <Dashboard onNewProject={() => {}} onOpenExample={() => {}} ai={{ gate, onSkip: () => draw(false) }} />,
    ));
    draw(true);
    const explore = container.querySelector<HTMLButtonElement>('.st-onboard-skip button')!;
    explore.focus();
    act(() => explore.click());
    expect(document.activeElement).toBe(container.querySelector('.st-example'));
  });

  // On a phone the way in without a key was under the whole setup form, about 1000px down a
  // screen 844 tall: a newcomer with no key met a form first. It is before the form now, in
  // the page and in the tab order, and in one column the stylesheet places it there too.
  it('offers the way in without a key before the setup form', () => {
    mount({ recentProjects: [], ai: { gate: true, onSkip: () => {} } });
    const onboard = container.querySelector('.st-onboard')!;
    expect([...onboard.children].map((child) => child.className)).toEqual(['st-onboard-intro', 'st-onboard-skip', 'st-onboard-card']);
    const buttons = [...onboard.querySelectorAll('button')];
    expect(buttons[0].textContent?.trim()).toBe('Explore examples without AI');
    expect(buttons.length).toBeGreaterThan(1);

    const css = readFileSync(resolve(process.cwd(), 'src/styles/ai-setup.css'), 'utf8').replace(/\r\n/g, '\n').replace(/\/\*[\s\S]*?\*\//g, '');
    const narrow = css.slice(css.indexOf('@media (max-width: 960px) {\n  .st-onboard {'));
    expect(narrow.slice(0, narrow.indexOf('}'))).toMatch(/grid-template-areas:\s*'intro'\s*'skip'\s*'card'/);
    // The one-column rule for the line has to come after the rule it changes, or it never applies.
    const base = css.lastIndexOf('\n.st-onboard-skip {');
    const narrowSkip = css.lastIndexOf('@media (max-width: 960px) {\n  .st-onboard-skip {');
    expect(base).toBeGreaterThan(-1);
    expect(narrowSkip).toBeGreaterThan(base);
  });

  it('leaves the keyboard alone on a visit that never had the AI step', () => {
    mount({ ai: { gate: false, onSkip: () => {} } });
    expect(document.activeElement).toBe(document.body);
  });

  it('opens a project from a focused row button', async () => {
    const onOpenRecent = vi.fn(async () => ({ ok: true as const }));
    mount({ onOpenRecent });
    const row = container.querySelector<HTMLButtonElement>('button[aria-label="Open Alpha"]')!;
    expect(row.tagName).toBe('BUTTON');
    expect(row.closest('li')).not.toBeNull();
    row.focus();
    expect(document.activeElement).toBe(row);
    // Enter on a focused button: the browser turns it into a click.
    act(() => {
      row.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      row.click();
    });
    await flush();
    expect(onOpenRecent).toHaveBeenCalledWith('a');
  });

  it('remove is its own labelled button and removes only from the list', () => {
    const onRemoveRecent = vi.fn();
    const onDeleteProject = vi.fn(async () => ({ ok: true as const }));
    mount({ onRemoveRecent, onDeleteProject });
    const remove = container.querySelector<HTMLButtonElement>('button[aria-label="Remove Alpha from the recent list"]')!;
    expect(remove).not.toBeNull();
    act(() => remove.click());
    expect(onRemoveRecent).toHaveBeenCalledWith('a');
    expect(onDeleteProject).not.toHaveBeenCalled();
  });

  it('delete asks first, offers an export, and only then deletes that project', async () => {
    const onDeleteProject = vi.fn(async () => ({ ok: true as const }));
    const onExportProject = vi.fn(async () => ({ ok: true as const }));
    mount({ onDeleteProject, onExportProject });
    const del = container.querySelector<HTMLButtonElement>('button[aria-label="Delete Alpha from this browser"]')!;
    act(() => del.click());
    expect(onDeleteProject).not.toHaveBeenCalled();
    const group = container.querySelector('[role="group"][aria-label="Delete Alpha"]')!;
    expect(group.textContent).toMatch(/Export a bundle first/);
    const buttons = Array.from(group.querySelectorAll('button'));
    act(() => buttons.find((b) => b.textContent === 'Export bundle first')!.click());
    await flush();
    expect(onExportProject).toHaveBeenCalledWith('a');
    act(() => buttons.find((b) => b.textContent === 'Delete project')!.click());
    await flush();
    expect(onDeleteProject).toHaveBeenCalledWith('a');
    expect(container.querySelector('[role="status"]')?.textContent).toMatch(/Deleted Alpha/);
  });

  // Delete project leaves the page with the focus on it, which fell to the page: the next
  // Tab started from the top. It goes to the next project in the list, else the one before it,
  // else to Start a new app; and back to the row's Delete when the delete failed or was cancelled.
  it('puts the keyboard on the next project after a delete, and back on Delete after a cancel', async () => {
    const onDeleteProject = vi.fn(async () => ({ ok: true as const }));
    mount({ onDeleteProject });
    const press = (button: HTMLButtonElement) => act(() => { button.focus(); button.click(); });
    const confirm = (label: string) => Array.from(container.querySelectorAll<HTMLButtonElement>('[role="group"][aria-label="Delete Alpha"] button')).find((b) => b.textContent === label)!;
    press(container.querySelector<HTMLButtonElement>('button[aria-label="Delete Alpha from this browser"]')!);
    press(confirm('Cancel'));
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Delete Alpha from this browser');
    press(container.querySelector<HTMLButtonElement>('button[aria-label="Delete Alpha from this browser"]')!);
    press(confirm('Delete project'));
    await flush();
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Open Ghost');
  });

  it('puts the keyboard on Start a new app when the last project is deleted', async () => {
    const onDeleteProject = vi.fn(async () => ({ ok: true as const }));
    mount({ onDeleteProject, recentProjects: [entries[0]] });
    act(() => container.querySelector<HTMLButtonElement>('button[aria-label="Delete Alpha from this browser"]')!.click());
    const del = Array.from(container.querySelectorAll<HTMLButtonElement>('[role="group"] button')).find((b) => b.textContent === 'Delete project')!;
    act(() => { del.focus(); del.click(); });
    await flush();
    expect(document.activeElement?.textContent).toContain('Start a new app');
  });

  // A bundle exported and imported again is a second project with the same name, and the list
  // read "Open Tea Log", "Open Tea Log": the two could not be told apart without looking.
  it('tells two projects of the same name apart by when they were saved', () => {
    mount({
      recentProjects: [
        { id: 't1', name: 'Tea Log', target: 'web', lastModified: '21/10/2026, 09:00:00', saved: true, active: false },
        { id: 't2', name: 'Tea Log', target: 'web', lastModified: '20/10/2026, 17:30:00', saved: true, active: false },
        { id: 'a', name: 'Alpha', target: 'web', lastModified: 'today', saved: true, active: false },
      ],
    });
    const opens = Array.from(container.querySelectorAll('button.st-recent-open')).map((b) => b.getAttribute('aria-label'));
    expect(opens).toEqual(['Open Tea Log (saved 21/10/2026, 09:00:00)', 'Open Tea Log (saved 20/10/2026, 17:30:00)', 'Open Alpha']);
    expect(new Set(Array.from(container.querySelectorAll('button[aria-label]')).map((b) => b.getAttribute('aria-label'))).size)
      .toBe(container.querySelectorAll('button[aria-label]').length);
  });

  it('an entry with no saved copy says so and does not open', async () => {
    const onOpenRecent = vi.fn(async () => ({ ok: true as const }));
    mount({ onOpenRecent });
    const row = container.querySelector<HTMLButtonElement>('button[aria-label="Open Ghost"]')!;
    expect(row.getAttribute('aria-disabled')).toBe('true');
    expect(row.textContent).toMatch(/No saved copy/);
    act(() => row.click());
    await flush();
    expect(onOpenRecent).not.toHaveBeenCalled();
    expect(container.querySelector('button[aria-label="Delete Ghost from this browser"]')).toBeNull();
    expect(container.querySelector('button[aria-label="Remove Ghost from the recent list"]')).not.toBeNull();
  });

  it('announces a failed open', async () => {
    const onOpenRecent = vi.fn(async () => ({ ok: false as const, message: 'the store is gone' }));
    mount({ onOpenRecent });
    act(() => container.querySelector<HTMLButtonElement>('button[aria-label="Open Alpha"]')!.click());
    await flush();
    const alert = container.querySelector('[role="alert"]');
    expect(alert?.textContent).toMatch(/Could not open Alpha: the store is gone/);
  });
});
