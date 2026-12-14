/** @vitest-environment jsdom */
/**
 * The brief wizard: where the keyboard starts, and what its scaffold is to
 * the project's history.
 *
 * The wizard asked for the first text field by a selector the app name did
 * not match (its input has no `type` attribute), so the keyboard began in the
 * description and a person typed the name of their app into it.
 *
 * The scaffold was recorded as an AI turn. The History panel then listed the
 * whole new project as "AI turn · 14 files", and Revert AI changes, pressed
 * to take back what a run had written, went on to take back the scaffold
 * too: every file, the manifest and the plan with them, and nothing in
 * Studio to put them back. The scaffold is where the project starts, as a
 * restored project's files are, so nothing is recorded for it.
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BriefWizard } from '../src/components/brief/BriefWizard';
import { generateBlueprintFromBrief, scaffoldProjectFiles } from '../src/lib/studioProject';
import { pageScriptToEdit } from '../src/lib/sourceKinds';
import { useAIStore, useVFSStore, useWorkspaceStore } from '../src/stores';
import type { ProjectBrief } from '../src/types/studio';

let root: Root;
let host: HTMLDivElement;

const BRIEF: ProjectBrief = {
  appName: 'Counter Club',
  description: 'A counter with a button that adds one.',
  target: 'web',
  pages: [],
  collections: [],
  authNeeded: false,
  style: 'clean',
  logicLanguage: 'javascript',
  referenceImages: [],
};

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  // jsdom lays nothing out and has no Element.scrollTo; the wizard scrolls to the top on each step.
  if (!Element.prototype.scrollTo) Element.prototype.scrollTo = () => {};
  useWorkspaceStore.getState().reset();
  useVFSStore.getState().reset();
  useAIStore.getState().resetSession();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const button = (name: string) => [...host.querySelectorAll('button')].find((b) => b.textContent?.trim() === name)!;

describe('the brief wizard', () => {
  it('keeps the mobile brief open when Escape dismisses the provider picker', () => {
    const initial = useAIStore.getState();
    vi.stubGlobal('innerWidth', 360);
    const back = vi.fn();
    try {
      useAIStore.setState({ providers: [
        { id: 'a', type: 'openai', name: 'First provider', apiKey: '', modelId: 'a' },
        { id: 'b', type: 'openai', name: 'Second provider', apiKey: '', modelId: 'b' },
      ], activeProviderId: 'b' });
      act(() => root.render(<BriefWizard startGame onBack={back} />));
      const trigger = host.querySelector<HTMLButtonElement>('button[aria-haspopup="dialog"]')!;
      expect(trigger.getAttribute('aria-label')).toContain('Second provider');
      trigger.focus();
      act(() => trigger.click());
      expect(document.activeElement).toBe(button('Second provider'));
      expect(trigger.getAttribute('aria-expanded')).toBe('true');
      act(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
      expect(document.activeElement).toBe(trigger);
      expect(trigger.getAttribute('aria-expanded')).toBe('false');
      expect(back).not.toHaveBeenCalled();
      act(() => trigger.click());
      act(() => button('First provider').click());
      expect(document.activeElement).toBe(trigger);
      expect(trigger.getAttribute('aria-label')).toContain('First provider');
      act(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
      expect(back).toHaveBeenCalledOnce();
    } finally {
      act(() => useAIStore.setState(initial));
      vi.unstubAllGlobals();
    }
  });

  it('opens with the keyboard in the app name, the first thing it asks for', () => {
    act(() => root.render(<BriefWizard onBack={() => {}} onSubmit={() => {}} />));
    expect(document.activeElement?.id).toBe('brief-app-name');
  });

  it('offers both 3D starters from the game shortcut and opens the typed gameplay hooks for editing', async () => {
    const submit = vi.fn();
    const option = (name: string) => [...host.querySelectorAll('button')].find(b => b.textContent?.trim().startsWith(name))!;
    act(() => root.render(<BriefWizard startGame onBack={() => {}} onSubmit={submit} />));
    expect(host.querySelector('#brief-wizard-title')?.textContent).toBe('New game');
    const type = (id: string, value: string) => {
      const field = host.querySelector('#' + id)!;
      const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value')!.set!;
      act(() => { setter.call(field, value); field.dispatchEvent(new Event('input', { bubbles: true })); });
    };
    type('brief-app-name', 'a'.repeat(65));
    expect(host.querySelector('#brief-name-error')?.textContent).toContain('64 characters');
    expect(host.querySelector('#brief-app-name')?.getAttribute('aria-invalid')).toBe('true');
    type('brief-app-name', 'a'.repeat(64));
    expect(host.querySelector('#brief-name-error')).toBeNull();
    type('brief-app-name', 'Lantern Lane');
    type('brief-description', 'Spot five coins on the island.');
    act(() => button('Next').click());
    expect(option('Coin Arena').getAttribute('aria-pressed')).toBe('true');
    act(() => option('Maple Shrine').click());
    act(() => option('TypeScript').click());
    act(() => button('Next').click());
    await act(async () => {
      button('Generate').click();
      await vi.waitFor(() => expect(submit).toHaveBeenCalledOnce(), { timeout: 6000 });
    });
    expect(useWorkspaceStore.getState().brief).toMatchObject({ gameStudio: true, gameTemplate: 'grove' });
    const files = useVFSStore.getState().files;
    const scene = JSON.parse(String(files.get('scene.json')!.content));
    expect(scene.name).toBe('Lantern Lane');
    expect(scene.nodes.filter((node: { role: string }) => node.role === 'pickup')).toHaveLength(5);
    expect(pageScriptToEdit('index.html', String(files.get('index.html')!.content), files)).toBe('game.ts');
  }, 10000);

  it('starts a playable game with an optional XDB API and keeps the initial scene out of AI history', async () => {
    useWorkspaceStore.setState({ brief: { ...BRIEF, appFormat: 'container', logicLanguage: 'python', containerBackend: 'php' } });
    const submit = vi.fn();
    const option = (label: string) => [...host.querySelectorAll('button')].find((node) => node.textContent?.trim().startsWith(label));
    act(() => root.render(<BriefWizard onBack={() => {}} onSubmit={submit} />));
    act(() => button('Next').click());
    act(() => option('Game Studio')!.click());
    expect(option('Python')).toBeUndefined();
    expect(option('PHP + SQLite')).toBeUndefined();
    expect(option('JavaScript')?.getAttribute('aria-pressed')).toBe('true');
    act(() => option('TS API + SQLite')!.click());
    act(() => button('Next').click());
    await act(async () => {
      button('Generate').click();
      await vi.waitFor(() => expect(submit).toHaveBeenCalledOnce(), { timeout: 6_000 });
    });
    const vfs = useVFSStore.getState();
    expect(useWorkspaceStore.getState().brief).toMatchObject({ gameStudio: true, appFormat: 'container', containerBackend: 'typescript' });
    expect(vfs.readFile('game.js')).toContain('/api/scores');
    expect(pageScriptToEdit('index.html', String(vfs.readFile('index.html')), vfs.files)).toBe('game.js');
    expect(vfs.readFile('backend/index.ts')).toContain('game.db');
    expect(vfs.readFile('scene.json')).toContain('"role":"player"');
    expect(vfs.journal).toEqual([]);
  }, 10_000);

  it('scaffolds the project as its starting point, so undoing the AI can never take the project away', () => {
    useWorkspaceStore.setState({ brief: BRIEF });
    act(() => root.render(<BriefWizard onBack={() => {}} onSubmit={() => {}} />));
    act(() => button('Next').click());
    act(() => button('Next').click());
    act(() => button('Generate').click());

    const scaffolded = [...useVFSStore.getState().files.keys()].sort();
    expect(scaffolded).toContain('manifest.json');
    expect(scaffolded).toContain('index.html');
    // Nothing happened yet in this project: there is nothing to undo, and no AI turn to revert.
    expect(useVFSStore.getState().history).toEqual([]);
    expect(useVFSStore.getState().journal).toEqual([]);

    // A run writes a file; taking back everything the AI did leaves the scaffold.
    useVFSStore.getState().applyTransaction([{ op: 'update', path: 'index.html', content: '<App />' }], 'ai', 'run-step-1');
    useVFSStore.getState().revertAIChanges();
    expect([...useVFSStore.getState().files.keys()].sort()).toEqual(scaffolded);
    expect(useVFSStore.getState().readFile('index.html')).not.toBe('<App />');
  });

  // Enter also confirms a candidate in an input method (Japanese, Chinese, Korean). The page and
  // collection fields took that Enter as "add": a name half typed became a page, and the field
  // was emptied under the input method. The chat and the file editor already let it pass.
  it.each([{ isComposing: true }, { keyCode: 229 }])('adds a page or a collection on Enter, not on the Enter that confirms a candidate (%j)', (composing) => {
    useWorkspaceStore.setState({ brief: BRIEF });
    act(() => root.render(<BriefWizard onBack={() => {}} onSubmit={() => {}} />));
    for (let i = 0; i < 3 && !host.querySelector('#brief-pages'); i++) act(() => button('Next').click());
    for (const [id, kind] of [['brief-pages', 'page'], ['brief-collections', 'collection']] as const) {
      const input = host.querySelector<HTMLInputElement>(`#${id}`)!;
      const type = (value: string) => {
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
        act(() => { setter.call(input, value); input.dispatchEvent(new Event('input', { bubbles: true })); });
      };
      const added = () => [...host.querySelectorAll(`button[aria-label^="Remove ${kind} "]`)].map((b) => b.getAttribute('aria-label')!.slice(`Remove ${kind} `.length));
      type('予約');
      act(() => input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, ...composing })));
      expect(added(), kind).toEqual([]);
      expect(input.value).toBe('予約');
      type('予約一覧');
      act(() => input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })));
      expect(added(), kind).toEqual(['予約一覧']);
      expect(input.value).toBe('');
    }
  });

  // The field's own example is a list with commas ("Dashboard, Settings, Profile"): typed that
  // way it made one page of that name. And a name typed and left in its field, the Add button
  // not pressed, was dropped when the plan was generated, with nothing said.
  it('takes several names typed with commas as several, and a name left in its field as added', () => {
    useWorkspaceStore.setState({ brief: BRIEF });
    act(() => root.render(<BriefWizard onBack={() => {}} onSubmit={() => {}} />));
    act(() => button('Next').click());
    const type = (id: string, value: string) => {
      const input = host.querySelector<HTMLInputElement>(`#${id}`)!;
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      act(() => { setter.call(input, value); input.dispatchEvent(new Event('input', { bubbles: true })); });
    };
    const added = (kind: string) => [...host.querySelectorAll(`button[aria-label^="Remove ${kind} "]`)].map((b) => b.getAttribute('aria-label')!.slice(`Remove ${kind} `.length));

    type('brief-pages', 'Dashboard, Settings ,, dashboard');
    act(() => host.querySelector<HTMLButtonElement>('button[aria-label="Add page"]')!.click());
    expect(added('page')).toEqual(['Dashboard', 'Settings']);

    // Left in the fields, and on to the next step and Generate.
    type('brief-pages', 'Profile');
    type('brief-collections', 'Tasks, Users');
    act(() => button('Next').click());
    act(() => button('Generate').click());
    const { brief, blueprint } = useWorkspaceStore.getState();
    expect(brief!.pages).toEqual(['Dashboard', 'Settings', 'Profile']);
    expect(brief!.collections).toEqual(['Tasks', 'Users']);
    expect(blueprint!.pages.map((page) => page.name)).toEqual(['Dashboard', 'Settings', 'Profile']);
    expect(blueprint!.collections.map((collection) => collection.name)).toEqual(['Tasks', 'Users']);
  });

  // Escape, Home and Cancel each threw away a brief that had been typed, and asked nothing.
  it('asks before leaving a brief that has been typed, and leaves an untouched one at once', () => {
    const onBack = vi.fn();
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    try {
      act(() => root.render(<BriefWizard onBack={onBack} onSubmit={() => {}} />));
      const escape = () => act(() => { document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); });
      const name = host.querySelector<HTMLInputElement>('#brief-app-name')!;
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      act(() => { setter.call(name, 'Garden notes'); name.dispatchEvent(new Event('input', { bubbles: true })); });

      escape();
      expect(confirm).toHaveBeenCalledWith('Leave this brief? What you entered here is not kept.');
      expect(onBack).not.toHaveBeenCalled();
      expect(host.querySelector<HTMLInputElement>('#brief-app-name')!.value).toBe('Garden notes');

      confirm.mockReturnValue(true);
      act(() => button('Cancel').click());
      expect(onBack).toHaveBeenCalledTimes(1);

      // Put back as it opened, there is nothing to lose and nothing is asked.
      confirm.mockClear();
      act(() => { setter.call(name, ''); name.dispatchEvent(new Event('input', { bubbles: true })); });
      act(() => button('Home').click());
      expect(confirm).not.toHaveBeenCalled();
      expect(onBack).toHaveBeenCalledTimes(2);
    } finally {
      confirm.mockRestore();
    }
  });

  // Opened from a plan's "Revise brief", the wizard was titled "New app" and its way back was
  // "Home", which is where it went: away from the plan being reviewed.
  it('says when it is revising a plan’s brief, and names its way back for the plan', () => {
    useWorkspaceStore.setState({ brief: BRIEF });
    const onBack = vi.fn();
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    try {
      act(() => root.render(<BriefWizard revising onBack={onBack} onSubmit={() => {}} />));
      expect(host.querySelector('#brief-wizard-title')!.textContent).toBe('Revise the brief');
      expect(button('Home')).toBeUndefined();
      act(() => button('Plan').click());
      expect(confirm).not.toHaveBeenCalled();
      expect(onBack).toHaveBeenCalledTimes(1);

      // A change to the brief is asked about, in words that say where the way back goes.
      const name = host.querySelector<HTMLInputElement>('#brief-app-name')!;
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      act(() => { setter.call(name, 'Counter Club 2'); name.dispatchEvent(new Event('input', { bubbles: true })); });
      act(() => button('Plan').click());
      expect(confirm).toHaveBeenCalledWith('Go back to the plan? The changes you made to the brief here are not kept.');
      expect(onBack).toHaveBeenCalledTimes(1);
    } finally {
      confirm.mockRestore();
    }
  });

  // The step had two buttons called "Add", one beside each field.
  it('names each Add button for what it adds', () => {
    useWorkspaceStore.setState({ brief: BRIEF });
    act(() => root.render(<BriefWizard onBack={() => {}} onSubmit={() => {}} />));
    act(() => button('Next').click());
    const adds = [...host.querySelectorAll('button')].filter((b) => b.textContent?.trim() === 'Add').map((b) => b.getAttribute('aria-label'));
    expect(adds).toEqual(['Add page', 'Add collection']);
  });

  // Clean, Bold and Playful were drawn light and made dark apps, and every swatch was drawn in
  // Studio's colours, whichever theme Studio was in. Each is drawn now on the ground of the
  // theme its style writes into the manifest, with its heading in the style's accent.
  it('draws each style swatch on the theme the style makes, with its accent', () => {
    useWorkspaceStore.setState({ brief: BRIEF });
    act(() => root.render(<BriefWizard onBack={() => {}} onSubmit={() => {}} />));
    act(() => button('Next').click());
    act(() => button('Next').click());
    for (const style of ['clean', 'bold', 'minimal', 'playful', 'dark'] as const) {
      const label = style.charAt(0).toUpperCase() + style.slice(1);
      const swatch = button(label).querySelector<HTMLElement>('[data-style-theme]')!;
      const brief = { ...BRIEF, style };
      const manifest = JSON.parse(scaffoldProjectFiles(brief, generateBlueprintFromBrief(brief)).find((f) => f.path === 'manifest.json')!.content) as { config: { theme: { mode: string } } };
      expect(swatch.dataset.styleTheme, style).toBe(manifest.config.theme.mode);
      expect(swatch.style.background, style).toBe(manifest.config.theme.mode === 'dark' ? 'rgb(15, 23, 42)' : 'rgb(255, 255, 255)');
      const icon = scaffoldProjectFiles(brief, generateBlueprintFromBrief(brief)).find((f) => f.path === 'assets/icon.svg')!.content;
      const accent = /fill="(#[0-9a-f]{6})"/.exec(icon)![1];
      const hex = (rgb: string) => `#${rgb.match(/\d+/g)!.map((n) => Number(n).toString(16).padStart(2, '0')).join('')}`;
      expect(hex((swatch.firstElementChild as HTMLElement).style.background), style).toBe(accent);
    }
    // Dark is the one dark style; the others are light.
    expect([...host.querySelectorAll<HTMLElement>('[data-style-theme="dark"]')]).toHaveLength(1);
  });
});
