/** @vitest-environment jsdom */
/**
 * The brief: the start page's question with room for more.
 *
 * It was three steps, with the name first and a language and an API to choose
 * before anything could be made. It asks for a description now and nothing
 * else; the rest is under More choices, with what it stands at on the fold.
 * What it hands over is made into a project by lib/newProject.ts, as it is
 * here.
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BriefWizard, type BriefSubmission } from '../src/components/brief/BriefWizard';
import { newBrief, placeProject, prepareProject } from '../src/lib/newProject';
import { generateBlueprintFromBrief, scaffoldProjectFiles } from '../src/lib/studioProject';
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
  useWorkspaceStore.getState().reset();
  useVFSStore.getState().reset();
  useAIStore.getState().resetSession();
  useAIStore.setState({ providers: [], activeProviderId: null, setupDialog: null });
  submitted.mockReset();
  submitted.mockImplementation(async (brief) => placeProject(await prepareProject(brief)));
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const READY = { providers: [{ id: 'local', type: 'custom' as const, name: 'Local', apiKey: '', modelId: 'test' }], activeProviderId: 'local' };
/** What the app does with a brief: makes the project from it. */
const submitted = vi.fn<(brief: ProjectBrief, submission: BriefSubmission) => Promise<void>>();
const draw = (props: Partial<React.ComponentProps<typeof BriefWizard>> = {}) =>
  act(() => root.render(<BriefWizard initial={BRIEF} onBack={() => {}} onSubmit={submitted} {...props} />));
const button = (name: string) => [...host.querySelectorAll('button')].find((b) => b.textContent?.trim() === name)!;
const press = (name: string) => act(async () => { button(name).click(); });
/** One of the answers with a line under it. */
const pick = (name: string) => [...host.querySelectorAll<HTMLButtonElement>('.st-pick')].find((b) => b.querySelector('strong')?.textContent === name)!;
const radio = (name: string) => [...host.querySelectorAll('.st-segment')].find((label) => label.textContent?.trim() === name)?.querySelector('input');
const said = () => host.querySelector('#brief-said')!.textContent;
const type = (id: string, value: string) => {
  const field = host.querySelector<HTMLInputElement | HTMLTextAreaElement>(`#${id}`)!;
  const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value')!.set!;
  act(() => { setter.call(field, value); field.dispatchEvent(new Event('input', { bubbles: true })); });
};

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
      draw({ initial: newBrief({ text: '', kind: 'game' }), onBack: back });
      const trigger = host.querySelector<HTMLButtonElement>('button[aria-haspopup="dialog"]')!;
      const choice = (name: string) => [...host.querySelectorAll<HTMLButtonElement>('#brief-provider-picker button')].find((b) => b.textContent === name)!;
      expect(trigger.getAttribute('aria-label')).toContain('Second provider');
      trigger.focus();
      act(() => trigger.click());
      expect(document.activeElement).toBe(choice('Second provider'));
      expect(trigger.getAttribute('aria-expanded')).toBe('true');
      act(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
      expect(document.activeElement).toBe(trigger);
      expect(trigger.getAttribute('aria-expanded')).toBe('false');
      expect(back).not.toHaveBeenCalled();
      act(() => trigger.click());
      act(() => choice('First provider').click());
      expect(document.activeElement).toBe(trigger);
      expect(trigger.getAttribute('aria-label')).toContain('First provider');
      act(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
      expect(back).toHaveBeenCalledOnce();
    } finally {
      act(() => useAIStore.setState(initial));
      vi.unstubAllGlobals();
    }
  });

  it('opens with the keyboard in the description, the one thing it needs, with what the box held', () => {
    draw({ initial: newBrief({ text: 'A tea diary', kind: 'app' }) });
    expect(document.activeElement?.id).toBe('brief-description');
    expect((document.activeElement as HTMLTextAreaElement).value).toBe('A tea diary');
    expect(host.querySelector('#brief-wizard-title')!.textContent).toBe('New app');
    // The name is asked for in the open, and is not made out of the sentence above it.
    const name = host.querySelector<HTMLInputElement>('#brief-app-name')!;
    expect(name.closest('details')).toBeNull();
    expect(name.value + name.placeholder).toBe('');
    expect(document.getElementById(name.getAttribute('aria-describedby')!)!.textContent).toBe('It is called “New app” until you or the AI name it.');
    // The box on the page before this one has a More choices; this is what it led to.
    expect(host.querySelector('.st-brief-more')!.textContent).not.toContain('More choices');
    expect(host.querySelector<HTMLDetailsElement>('.st-brief-more')!.open).toBe(false);
    expect([...host.querySelectorAll('.st-brief-summary > span')].map((line) => line.textContent)).toEqual([
      'Runs in: browser', 'Written in: JavaScript', 'Saves data: on this device',
    ]);
  });

  it('builds from the description alone, without a plan to approve on the way', async () => {
    useAIStore.setState(READY);
    draw({ initial: newBrief({ text: 'A tea diary', kind: 'app' }) });
    await press('Build it');
    expect(submitted).toHaveBeenCalledOnce();
    expect(submitted.mock.calls[0][1]).toMatchObject({ plan: false, build: true });
    expect(useWorkspaceStore.getState().brief).toMatchObject({ appName: 'New app', description: 'A tea diary', appFormat: 'container' });
    expect(useVFSStore.getState().files.has('index.html')).toBe(true);
  });

  it('says what is missing when there is no description, and goes to it', async () => {
    useAIStore.setState(READY);
    draw({ initial: newBrief({ text: '', kind: 'app' }) });
    await press('Build it');
    expect(submitted).not.toHaveBeenCalled();
    expect(document.activeElement?.id).toBe('brief-description');
    expect(document.activeElement?.getAttribute('aria-invalid')).toBe('true');
    expect(said()).toBe('Say what it should do first.');
  });

  it('shows the plan first when something in it was named, or when asked', async () => {
    useAIStore.setState(READY);
    draw({ initial: BRIEF });
    const plan = () => [...host.querySelectorAll('label')].find((label) => label.textContent === 'Show me the plan first')!.querySelector('input')!;
    expect(plan().checked).toBe(false);
    type('brief-pages', 'Jobs');
    expect(plan().checked).toBe(true);
    await press('Show the plan');
    expect(submitted.mock.calls[0][1]).toMatchObject({ plan: true });
    // What the person ticks stands, whatever else they name.
    act(() => plan().click());
    type('brief-collections', 'Customers');
    expect(plan().checked).toBe(false);
    await press('Build it');
    expect(submitted.mock.calls[1][1]).toMatchObject({ plan: false, build: true });
  });

  it('with no AI, connects one and builds then, or makes the empty app', async () => {
    draw({ initial: BRIEF });
    expect(button('Build it')).toBeUndefined();
    expect(host.querySelector('.st-brief-ai')).toBeNull();
    await press('Connect AI and build');
    expect(submitted).not.toHaveBeenCalled();
    const { waiting } = useAIStore.getState().setupDialog!;
    await act(async () => { useAIStore.setState(READY); useAIStore.getState().closeProviderSetup(); waiting!.build(); });
    expect(submitted.mock.calls[0][1]).toMatchObject({ build: true });

    act(() => useAIStore.setState({ providers: [], activeProviderId: null }));
    await press('Make an empty app');
    expect(submitted.mock.calls[1][1]).toMatchObject({ build: false });
    expect(useAIStore.getState().setupDialog).toBeNull();
  });

  it('offers 3D and 2D scenes for a game, and the name’s limit is said where it is typed', async () => {
    useAIStore.setState(READY);
    draw({ initial: newBrief({ text: 'Spot five coins on the island.', kind: 'game' }) });
    expect(host.querySelector('#brief-wizard-title')?.textContent).toBe('New game');
    type('brief-app-name', 'a'.repeat(65));
    expect(said()).toContain('64 characters');
    expect(host.querySelector('#brief-app-name')?.getAttribute('aria-invalid')).toBe('true');
    await press('Build it');
    expect(submitted).not.toHaveBeenCalled();
    type('brief-app-name', 'Lantern Lane');
    expect(said()).toBe('');
    expect(pick('Coin Arena').getAttribute('aria-pressed')).toBe('true');
    expect([...host.querySelectorAll('.st-scenes strong')].map((name) => name.textContent)).toEqual(['Coin Arena', 'Maple Shrine', 'Flag Run', 'Garden Walk', 'Sky Raid']);
    act(() => pick('Maple Shrine').click());
    act(() => pick('TypeScript').click());
    await press('Build it');
    expect(submitted.mock.calls[0][0]).toMatchObject({ appName: 'Lantern Lane', gameStudio: true, gameTemplate: 'grove', logicLanguage: 'typescript', appFormat: 'container' });
  });

  it('turns an app into a game without keeping what a game cannot have', () => {
    draw({ initial: { ...BRIEF, appFormat: 'container', logicLanguage: 'python', containerBackend: 'php' } });
    expect(radio('PHP')!.checked).toBe(true);
    act(() => radio('Game')!.click());
    expect(pick('Python')).toBeUndefined();
    expect(pick('JavaScript').getAttribute('aria-pressed')).toBe('true');
    expect(pick('Not kept').getAttribute('aria-pressed')).toBe('true');
    act(() => pick('In a database').click());
    expect(radio('PHP')).toBeUndefined();
    expect(radio('JavaScript')!.checked).toBe(true);
  });

  it('takes the press back when the brief is changed while its files are on their way', async () => {
    useAIStore.setState(READY);
    let signal!: AbortSignal;
    draw({ initial: newBrief({ text: 'A maze', kind: 'game' }), onSubmit: (_brief, submission) => { signal = submission.signal; return new Promise<void>(() => {}); } });
    await press('Build it');
    expect(said()).toBe('Getting the game’s files…');
    type('brief-description', 'A maze with a lantern');
    expect(signal.aborted).toBe(true);
    expect(said()).toBe('');
  });

  // Enter also confirms a candidate in an input method (Japanese, Chinese, Korean). The page and
  // collection fields took that Enter as "add": a name half typed became a page, and the field
  // was emptied under the input method. The chat and the file editor already let it pass.
  it.each([{ isComposing: true }, { keyCode: 229 }])('adds a page or a collection on Enter, not on the Enter that confirms a candidate (%j)', (composing) => {
    draw();
    for (const [id, kind] of [['brief-pages', 'page'], ['brief-collections', 'list']] as const) {
      const input = host.querySelector<HTMLInputElement>(`#${id}`)!;
      const added = () => [...host.querySelectorAll(`button[aria-label^="Remove ${kind} "]`)].map((b) => b.getAttribute('aria-label')!.slice(`Remove ${kind} `.length));
      type(id, '予約');
      act(() => input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, ...composing })));
      expect(added(), kind).toEqual([]);
      expect(input.value).toBe('予約');
      type(id, '予約一覧');
      act(() => input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })));
      expect(added(), kind).toEqual(['予約一覧']);
      expect(input.value).toBe('');
    }
  });

  // The field's own example is a list with commas ("Dashboard, Settings, Profile"): typed that
  // way it made one page of that name. And a name typed and left in its field, the Add button
  // not pressed, was dropped when the plan was generated, with nothing said.
  it('takes several names typed with commas as several, and a name left in its field as added', async () => {
    useAIStore.setState(READY);
    draw();
    const added = (kind: string) => [...host.querySelectorAll(`button[aria-label^="Remove ${kind} "]`)].map((b) => b.getAttribute('aria-label')!.slice(`Remove ${kind} `.length));

    type('brief-pages', 'Dashboard, Settings ,, dashboard');
    act(() => host.querySelector<HTMLButtonElement>('button[aria-label="Add page"]')!.click());
    expect(added('page')).toEqual(['Dashboard', 'Settings']);

    // Left in the fields, with the plan asked for next.
    type('brief-pages', 'Profile');
    type('brief-collections', 'Tasks, Users');
    await press('Show the plan');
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
      draw({ onBack });
      const escape = () => act(() => { document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); });
      type('brief-app-name', 'Garden notes');

      escape();
      expect(confirm).toHaveBeenCalledWith('Leave this page? What you entered here is not kept.');
      expect(onBack).not.toHaveBeenCalled();
      expect(host.querySelector<HTMLInputElement>('#brief-app-name')!.value).toBe('Garden notes');

      confirm.mockReturnValue(true);
      act(() => button('Home').click());
      expect(onBack).toHaveBeenCalledTimes(1);

      // Put back as it opened, there is nothing to lose and nothing is asked.
      confirm.mockClear();
      type('brief-app-name', BRIEF.appName);
      act(() => button('Home').click());
      expect(confirm).not.toHaveBeenCalled();
      expect(onBack).toHaveBeenCalledTimes(2);
    } finally {
      confirm.mockRestore();
    }
  });

  // Opened from a plan's "Change it", the brief was titled "New app" and its way back was
  // "Home", which is where it went: away from the plan being reviewed.
  it('says when it is revising a plan’s brief, and names its way back for the plan', () => {
    const onBack = vi.fn();
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    try {
      draw({ revising: true, onBack });
      expect(host.querySelector('#brief-wizard-title')!.textContent).toBe('Change the brief');
      // What was chosen is open to be changed, and the way on is the plan it came from.
      expect(host.querySelector<HTMLDetailsElement>('.st-brief-more')!.open).toBe(true);
      expect(button('Show the plan')).toBeDefined();
      expect(button('Home')).toBeUndefined();
      act(() => button('Plan').click());
      expect(confirm).not.toHaveBeenCalled();
      expect(onBack).toHaveBeenCalledTimes(1);

      // A change to the brief is asked about, in words that say where the way back goes.
      type('brief-app-name', 'Counter Club 2');
      act(() => button('Plan').click());
      expect(confirm).toHaveBeenCalledWith('Go back to the plan? The changes you made here are not kept.');
      expect(onBack).toHaveBeenCalledTimes(1);
    } finally {
      confirm.mockRestore();
    }
  });

  // There were two buttons called "Add", one beside each field.
  it('names each Add button for what it adds', () => {
    draw();
    const adds = [...host.querySelectorAll('button')].filter((b) => b.textContent?.trim() === 'Add').map((b) => b.getAttribute('aria-label'));
    expect(adds).toEqual(['Add page', 'Add list']);
  });

  // Clean, Bold and Playful were drawn light and made dark apps, and every swatch was drawn in
  // Studio's colours, whichever theme Studio was in. Each is drawn now on the ground of the
  // theme its style writes into the manifest, with its heading in the style's accent.
  it('draws each style swatch on the theme the style makes, with its accent', () => {
    draw();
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
