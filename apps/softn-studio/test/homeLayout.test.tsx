/** @vitest-environment jsdom */
/**
 * The start page: a box to say what you want to make, the person's own
 * projects, and finished things to start from, in that order in the page
 * itself, so that one column reads the same way. (Widths and the fold are
 * measured in Chromium.)
 *
 * A first visit used to be a provider form with the rest of the page locked
 * under it. Nothing is locked now: without an AI, Build it shows what was
 * typed with the two ways on from there, to connect an AI or to change
 * something that works, and the build begins when the person says so.
 */
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Idea } from '@softn/bundle-format/links';
import { STARTER_APPS } from '@softn/editor-shared/webStarters';
import { Dashboard, type RecentEntry } from '../src/components/layout/Dashboard';
import { ProviderSetupDialog } from '../src/components/ai/ProviderSetupDialog';
import { useInstalled } from '../src/lib/installed';
import { useAIStore } from '../src/stores';

const entry = (id: string, name = id): RecentEntry => ({ id, name, target: 'web', lastModified: 'today', saved: true, active: false });
const READY = { providers: [{ id: 'l', type: 'local' as const, serverKind: 'ollama' as const, name: 'Ollama', apiKey: '', modelId: 'chosen-model' }], activeProviderId: 'l' };

let root: Root;
let container: HTMLDivElement;
type Props = React.ComponentProps<typeof Dashboard>;

beforeEach(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  Element.prototype.scrollIntoView ??= () => {};
  useAIStore.setState({ providers: [], activeProviderId: null, setupDialog: null });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  useAIStore.setState({ providers: [], activeProviderId: null, setupDialog: null });
  useInstalled.setState({ offline: false, news: null, install: null });
});

function Page(props: Partial<Props>) {
  const [idea, setIdea] = useState<Idea>(props.idea ?? { text: '', kind: 'app' });
  return <><Dashboard onBuild={async () => {}} onMore={() => {}} {...props} idea={idea} onIdea={setIdea} /><ProviderSetupDialog /></>;
}
const draw = (props: Partial<Props> = {}) => act(() => root.render(<Page {...props} />));
const box = () => container.querySelector<HTMLTextAreaElement>('#make-idea')!;
const button = (name: string) => [...container.querySelectorAll('button')].find((b) => b.textContent?.trim() === name)!;
const press = (name: string) => act(async () => { button(name).click(); });
const type = (text: string) => act(() => {
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(box(), text);
  box().dispatchEvent(new Event('input', { bubbles: true }));
});
/** Whether `first` comes before `second` in the page. */
const before = (first: Element, second: Element) => Boolean(first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING);

describe('the order of the page', () => {
  it('is the box, then the person’s projects, then things to start from', () => {
    draw({ recentProjects: [entry('Alpha')], onOpenExample: () => {}, onOpenStarter: async () => {} });
    const [title, recent, examples] = ['.softn-make-heading', '#studio-recent-heading', '#studio-examples-heading'].map((s) => container.querySelector(s)!);
    expect(before(title, recent)).toBe(true);
    expect(before(recent, examples)).toBe(true);
    expect([...container.querySelectorAll('h1')].map((h) => h.textContent)).toEqual(['What do you want to make?']);
    // The question is the field's name.
    expect(box().labels![0].textContent).toBe('What do you want to make?');
  });

  it('has no empty project list on a first visit, and nothing locked', () => {
    draw({ onOpenExample: () => {} });
    expect(container.querySelector('#studio-recent-heading')).toBeNull();
    expect(container.querySelector('.st-cards')).not.toBeNull();
    expect(container.querySelector('[inert], .st-setup')).toBeNull();
    expect(document.activeElement).toBe(document.body);
  });

  it('lists five projects and brings the rest when asked, with the keyboard on the first of them', async () => {
    draw({ recentProjects: ['One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven'].map((name) => entry(name)) });
    expect(container.querySelectorAll('.st-recent-item')).toHaveLength(5);
    await press('Show all 7 projects');
    expect(container.querySelectorAll('.st-recent-item')).toHaveLength(7);
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Open Six');
    expect(button('Show all 7 projects')).toBeUndefined();
  });

  it('takes a file dropped anywhere on it, and leaves other drags alone', async () => {
    const onImportProject = vi.fn(async () => ({ ok: true as const }));
    draw({ onImportProject });
    const drag = (kind: string, types: string[], files: File[] = []) => {
      const event = new Event(kind, { bubbles: true, cancelable: true });
      Object.defineProperty(event, 'dataTransfer', { value: { types, files } });
      act(() => { container.querySelector('.softn-make')!.dispatchEvent(event); });
      return event.defaultPrevented;
    };
    expect(drag('dragover', ['text/plain'])).toBe(false);
    expect(drag('dragover', ['Files'])).toBe(true);
    expect(container.querySelector('.st-home')!.hasAttribute('data-drag')).toBe(true);
    drag('drop', ['Files'], [new File(['x'], 'Notes.softn')]);
    await act(async () => {});
    expect(onImportProject).toHaveBeenCalledOnce();
    expect(container.querySelector('.st-home')!.hasAttribute('data-drag')).toBe(false);
  });

  it('says that Agent works offline, and offers to install it, at its foot', async () => {
    draw();
    expect(container.querySelector('.st-home-foot')!.childElementCount).toBe(0);
    const install = vi.fn();
    act(() => useInstalled.setState({ offline: true, install }));
    expect(container.querySelector('.st-home-foot')!.textContent).toContain('Works offline');
    await press('Install Agent as an app');
    expect(install).toHaveBeenCalledOnce();
  });
});

describe('things that work', () => {
  it('are three apps and a game, and the rest when they are asked for, each a picture with its name', async () => {
    const onOpenStarter = vi.fn(async () => {});
    const onOpenGame = vi.fn(async () => {});
    draw({ onOpenExample: () => {}, onOpenStarter, onOpenGame });
    const find = () => [...container.querySelectorAll<HTMLButtonElement>('.st-card')];
    expect(find().map((card) => card.textContent)).toEqual([
      'Trail Pack Hiking checklist · JavaScript',
      'Ratio Bar Coffee calculator · React',
      'Swatchbook Color palettes · Vue',
      'Maple Shrine Coins to collect as a fox · 3D game',
    ]);
    await press('More examples');
    const cards = find();
    expect(cards.slice(4).map((card) => card.textContent)).toEqual([
      'Reading list Books to read',
      'Bird log Birds seen, and how many · TypeScript',
      'Shop notes Notes kept in a database · PHP',
    ]);
    // The button went; the keyboard goes on from the first card it brought.
    expect(button('More examples')).toBeUndefined();
    expect(document.activeElement).toBe(cards[4]);
    for (const card of cards) {
      expect(card.querySelector('img')!.getAttribute('src')).toBeTruthy();
      expect(card.querySelector('img')!.alt).toBe('');
    }
    await act(async () => { cards[1].click(); });
    expect(onOpenStarter).toHaveBeenCalledWith(STARTER_APPS[1]);
    await act(async () => { cards[3].click(); });
    expect(onOpenGame).toHaveBeenCalledOnce();
  });

  it('say so above themselves when one could not be opened', async () => {
    draw({ onOpenStarter: async () => { throw new Error('The Trail Pack files are unavailable.'); } });
    await act(async () => { container.querySelector<HTMLButtonElement>('.st-card')!.click(); });
    expect(container.querySelector('.st-home-section [role="alert"]')!.textContent).toBe('Could not open Trail Pack. The Trail Pack files are unavailable.');
    expect(container.querySelector('[aria-busy="true"]')).toBeNull();
  });
});

describe('Build it', () => {
  it('builds what was typed, trimmed, with the kind chosen', async () => {
    useAIStore.setState(READY);
    const onBuild = vi.fn(async () => {});
    draw({ onBuild });
    type('  A maze to run through ');
    act(() => container.querySelector<HTMLInputElement>('.softn-make input[value="game"]')!.click());
    await press('Build it');
    expect(onBuild).toHaveBeenCalledExactlyOnceWith({ text: 'A maze to run through', kind: 'game' });
    expect(container.querySelector('.softn-make-note')!.textContent).toBe('The AI is Ollama, chosen-model. Change');
  });

  it('asks for a few words when the box is empty, and goes to it', async () => {
    const onBuild = vi.fn(async () => {});
    draw({ onBuild });
    type('   ');
    await press('Build it');
    expect(onBuild).not.toHaveBeenCalled();
    expect(useAIStore.getState().setupDialog).toBeNull();
    expect(document.activeElement).toBe(box());
    expect(document.getElementById(box().getAttribute('aria-describedby')!)!.textContent).toBe('Write a few words first, or pick an idea below.');
  });

  it('fills the box from an idea, with its kind, and starts nothing', async () => {
    useAIStore.setState(READY);
    const onBuild = vi.fn(async () => {});
    draw({ onBuild });
    await press('Lantern game');
    expect(box().value).toMatch(/fox collects lanterns/);
    expect(container.querySelector<HTMLInputElement>('.softn-make input[value="game"]')!.checked).toBe(true);
    await press('Packing list');
    expect(box().value).toMatch(/^A packing list/);
    expect(container.querySelector<HTMLInputElement>('.softn-make input[value="app"]')!.checked).toBe(true);
    expect(onBuild).not.toHaveBeenCalled();
  });

  it('is pressed by Ctrl or Command with Enter, not by Enter alone', async () => {
    useAIStore.setState(READY);
    const onBuild = vi.fn(async () => {});
    draw({ onBuild });
    type('A timer');
    const enter = (init: KeyboardEventInit) => act(async () => { box().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, ...init })); });
    await enter({});
    await enter({ ctrlKey: true, isComposing: true });
    expect(onBuild).not.toHaveBeenCalled();
    await enter({ ctrlKey: true });
    await enter({ metaKey: true });
    expect(onBuild).toHaveBeenCalledTimes(2);
  });

  it('says why when it could not start, and can be pressed again', async () => {
    useAIStore.setState(READY);
    const onBuild = vi.fn().mockRejectedValueOnce(new Error('A file did not download.')).mockResolvedValue(undefined);
    draw({ onBuild });
    type('A maze');
    await press('Build it');
    expect(container.querySelector('.softn-make-said')!.textContent).toBe('Could not start. A file did not download.');
    expect(box().value).toBe('A maze');
    await press('Build it');
    expect(onBuild).toHaveBeenCalledTimes(2);
    expect(container.querySelector('.softn-make-said')!.textContent).toBe('');
  });

  it('opens the brief with what the box holds', async () => {
    const onMore = vi.fn();
    draw({ onMore });
    type('A tea diary');
    await press('More choices');
    expect(onMore).toHaveBeenCalledExactlyOnceWith({ text: 'A tea diary', kind: 'app' });
  });
});

describe('Build it with no AI connected', () => {
  const step = () => container.querySelector<HTMLElement>('.st-step');
  /** The provider form, whose last step needs a server's own list of models. */
  const connect = async () => {
    useAIStore.setState(READY);
    await act(async () => {});
  };

  it('shows what was typed as words, with the ways to connect an AI on the page', async () => {
    const onBuild = vi.fn(async () => {});
    draw({ onBuild });
    expect(container.querySelector('.softn-make-note')!.textContent).toBe('No AI connected. Connect');
    type(' A tea diary ');
    await press('Build it');
    expect(onBuild).not.toHaveBeenCalled();
    expect(container.querySelector('.st-step-idea')!.textContent).toBe('A tea diary');
    expect(box()).toBeNull();
    expect([...step()!.querySelectorAll('h2')].map((h) => h.textContent)).toEqual(['Connect an AI to build this']);
    // The choices themselves, and not a button to a dialog that has them.
    for (const name of ['Local model', 'OpenAI API key', 'Anthropic API key']) expect(step()!.textContent).toContain(name);
    expect(useAIStore.getState().setupDialog).toBeNull();
    expect(container.querySelector('[role="dialog"]')).toBeNull();
    // What was pressed went with the box.
    expect(document.activeElement!.id).toBe('st-step-heading');
  });

  it('leads whoever has no AI past the setup, to a finished app like the one they want', async () => {
    const onOpenStarter = vi.fn(async () => {});
    draw({ onOpenExample: () => {}, onOpenStarter });
    type('Colour palettes for my paintings');
    await press('Build it');
    const jump = container.querySelector<HTMLElement>('.st-step-jump')!;
    expect(jump.textContent).toBe('No AI? Start from a similar example');
    // Above the setup, which on a phone is longer than the screen.
    expect(before(jump, container.querySelector('#st-step-connect')!)).toBe(true);
    const similar = container.querySelector<HTMLElement>('#st-step-similar')!;
    similar.scrollIntoView = vi.fn();
    act(() => jump.querySelector('button')!.click());
    expect(similar.scrollIntoView).toHaveBeenCalledOnce();
    expect(document.activeElement).toBe(similar);
    await act(async () => { container.querySelector<HTMLButtonElement>('.st-step .st-card')!.click(); });
    expect(onOpenStarter).toHaveBeenCalledWith(STARTER_APPS[2]);
  });

  it('gives the words back to the box to change, with the caret after them', async () => {
    draw();
    type('A tea diary');
    await press('Build it');
    await press('Change it');
    expect(step()).toBeNull();
    expect(box().value).toBe('A tea diary');
    expect(document.activeElement).toBe(box());
    expect(box().selectionStart).toBe('A tea diary'.length);
  });

  it('starts nothing when an AI is connected some other way: the button that names it comes in place of the setup', async () => {
    const onBuild = vi.fn(async () => {});
    draw({ onBuild });
    type('A tea diary');
    await press('Build it');
    await connect();
    expect(step()!.querySelector('#st-step-connect, #st-step-similar')).toBeNull();
    expect(onBuild).not.toHaveBeenCalled();
    await press('Build it with Ollama');
    expect(onBuild).toHaveBeenCalledExactlyOnceWith({ text: 'A tea diary', kind: 'app' });
  });

  it('names a connected AI that only lacks a model', async () => {
    useAIStore.setState({ providers: [{ ...READY.providers[0], modelId: '' }], activeProviderId: 'l' });
    draw();
    type('A tea diary');
    await press('Build it');
    expect(container.querySelector('#st-step-connect')!.textContent).toBe('Choose a model for Ollama to build this');
  });

  it.each([
    ['A checklist for packing, with checkboxes', 'app', 'Start from a similar example', 'vanilla'],
    ['Something to work out my coffee', 'app', 'Start from a similar example', 'react'],
    ['A place to write down the books I lend', 'app', 'Start from a similar example', 'reading-list'],
    ['A race through a wood', 'game', 'Start from a similar example', 'game'],
    ['An invoice maker with tax', 'app', 'Start from an example', 'vanilla'],
  ] as const)('offers the example nearest to %j beside it', async (text, kind, said, card) => {
    const opened = vi.fn();
    draw({ idea: { text, kind }, onOpenExample: opened, onOpenStarter: async () => opened(), onOpenGame: async () => opened() });
    await press('Build it');
    expect(container.querySelector('#st-step-similar')!.textContent).toBe(said);
    const cards = [...step()!.querySelectorAll<HTMLButtonElement>('.st-card')];
    expect(cards.map((one) => one.dataset.card)).toEqual([card]);
    await act(async () => { cards[0].click(); });
    expect(opened).toHaveBeenCalledOnce();
  });
});

describe('an idea that came in the address', () => {
  function Arriving(props: Partial<Props>) {
    const [arrived, setArrived] = useState(true);
    return <Page {...props} idea={{ text: 'A tea diary', kind: 'app' }} ideaArrived={arrived} onIdeaShown={() => setArrived(false)} />;
  }

  it('is not asked for again when there is no AI: it is shown, with the ways on', async () => {
    const onBuild = vi.fn(async () => {});
    await act(async () => root.render(<Arriving onBuild={onBuild} />));
    expect(container.querySelector('.st-step-idea')!.textContent).toBe('A tea diary');
    expect(box()).toBeNull();
    expect(onBuild).not.toHaveBeenCalled();
  });

  it('says which AI will build it when there is one, with the keyboard on that and nothing begun', async () => {
    useAIStore.setState(READY);
    const onBuild = vi.fn(async () => {});
    await act(async () => root.render(<Arriving onBuild={onBuild} />));
    expect(container.querySelector('.st-step-idea')!.textContent).toBe('A tea diary');
    expect(document.activeElement).toBe(button('Build it with Ollama'));
    expect(onBuild).not.toHaveBeenCalled();
    // Only on arriving: what is done next on the page keeps the keyboard.
    act(() => button('Change').focus());
    await act(async () => { useAIStore.setState({ ...READY }); });
    expect(document.activeElement).toBe(button('Change'));
    await press('Build it with Ollama');
    expect(onBuild).toHaveBeenCalledExactlyOnceWith({ text: 'A tea diary', kind: 'app' });
  });
});
