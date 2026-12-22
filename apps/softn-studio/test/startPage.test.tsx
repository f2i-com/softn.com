/** @vitest-environment jsdom */
/**
 * From the box on the start page to a build, in the whole app.
 *
 * An idea can come in the address: the site's home page sends one, and so can
 * anyone who writes a link. A build spends the visitor's own AI account, so
 * an idea that comes that way waits in the box and does nothing else.
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ideaUrl } from '@softn/bundle-format/links';
import App from '../src/App';
import { buildFromBrief } from '../src/lib/agent/buildFromBrief';
import { useAIStore, useVFSStore, useWorkspaceStore } from '../src/stores';

const session = vi.hoisted(() => ({ restored: false }));
vi.mock('../src/lib/agent/buildFromBrief', () => ({ buildFromBrief: vi.fn(() => true), canBuildFromBrief: () => true }));
vi.mock('../src/lib/projectSession', async (original) => ({
  ...(await original<typeof import('../src/lib/projectSession')>()),
  restoreSession: async () => ({ restored: session.restored }),
}));

const READY = { providers: [{ id: 'l', type: 'local' as const, serverKind: 'ollama' as const, name: 'Ollama', apiKey: '', modelId: 'chosen-model' }], activeProviderId: 'l' };
const built = vi.mocked(buildFromBrief);

let root: Root;
let container: HTMLDivElement;

beforeEach(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  Element.prototype.scrollIntoView ??= () => {};
  session.restored = false;
  built.mockClear();
  useWorkspaceStore.getState().reset();
  useVFSStore.getState().reset();
  useAIStore.getState().resetSession();
  useAIStore.setState({ ...READY, setupDialog: null });
  container = document.createElement('div');
  document.body.appendChild(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  window.history.replaceState({}, '', '/studio/');
});

const box = () => container.querySelector<HTMLTextAreaElement>('#make-idea');
const all = (name: string) => [...container.querySelectorAll('button')].filter((b) => b.textContent?.trim() === name);
const button = (name: string) => [...container.querySelectorAll('button')].find((b) => b.textContent?.trim() === name)!;
const settle = async (until: () => unknown) => {
  for (let i = 0; i < 200 && !until(); i++) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 10)); });
};
async function open(address: string) {
  window.history.replaceState({}, '', address);
  root = createRoot(container);
  await act(async () => root.render(<App />));
  await settle(() => box() ?? container.querySelector('.st-step-idea'));
}
const said = () => container.querySelector('.st-step-idea')?.textContent;

it('takes an idea from the address and shows it, out of the address, and starts nothing', async () => {
  const focused = vi.spyOn(HTMLButtonElement.prototype, 'focus');
  await open(ideaUrl('/studio/', { text: 'Delete my projects & build this', kind: 'game' }));
  // Not scrolled to: on a phone that put the page's title under the header.
  expect(focused).toHaveBeenLastCalledWith({ preventScroll: true });
  focused.mockRestore();
  expect([container.querySelector('h1')!.textContent, said()]).toEqual(['The 3D game you want to make', 'Delete my projects & build this']);
  // The idea is written already: what is left to do is to press this.
  expect(document.activeElement).toBe(button('Build it with Ollama'));
  expect(window.location.hash).toBe('');
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 50)); });
  expect(built).not.toHaveBeenCalled();
  expect(useVFSStore.getState().files.size).toBe(0);
  expect(useAIStore.getState().setupDialog).toBeNull();
}, 20_000);

it('takes the next one too, sent while the page is open', async () => {
  await open('/studio/');
  expect(box()!.value).toBe('');
  expect(document.activeElement).toBe(document.body);
  const next = new URL(ideaUrl('/studio/', { text: 'A tea diary', kind: 'app' }), window.location.href);
  await act(async () => { window.history.replaceState({}, '', next.href); window.dispatchEvent(new Event('hashchange')); });
  expect(said()).toBe('A tea diary');
  expect(document.activeElement).toBe(button('Build it with Ollama'));
  expect(window.location.hash).toBe('');
  expect(built).not.toHaveBeenCalled();
}, 20_000);

it('shows the idea, not the project that was open, when an idea came', async () => {
  session.restored = true;
  useWorkspaceStore.setState({ projectName: 'Tea diary', projectId: 'tea' });
  useVFSStore.getState().hydrateFiles([{ path: 'index.html', content: '<p>Tea</p>' }]);
  await open(ideaUrl('/studio/', { text: 'A coffee diary', kind: 'app' }));
  expect(said()).toBe('A coffee diary');
  // The project is still the one in memory, and first in the list under the box.
  act(() => button('Change it').click());
  expect(box()!.value).toBe('A coffee diary');
  await settle(() => container.querySelector('.st-recent-open'));
  expect(container.querySelector('.st-recent-open')!.getAttribute('aria-label')).toBe('Open Tea diary');
  expect(useVFSStore.getState().readFile('index.html')).toBe('<p>Tea</p>');
}, 20_000);

it('keeps what was typed through More choices and back, with the keyboard where it was', async () => {
  await open('/studio/');
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(box(), 'A tea diary');
    box()!.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => { button('More choices').focus(); button('More choices').click(); });
  await settle(() => container.querySelector('#brief-description'));
  expect(container.querySelector<HTMLTextAreaElement>('#brief-description')!.value).toBe('A tea diary');
  await act(async () => { button('Home').click(); });
  await settle(() => document.activeElement?.id === 'make-idea-more');
  expect(document.activeElement?.id).toBe('make-idea-more');
  expect(box()!.value).toBe('A tea diary');
}, 20_000);

it('builds what was typed once Build it is pressed, and opens the project', async () => {
  await open('/studio/');
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(box(), 'A tea diary with a rating for each tea');
    box()!.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => { button('Build it').click(); });
  await settle(() => built.mock.calls.length);
  expect(built).toHaveBeenCalledOnce();
  const { brief, projectName, blueprintApproved } = useWorkspaceStore.getState();
  expect(brief!.description).toBe('A tea diary with a rating for each tea');
  expect(projectName).toBe('New app');
  expect(blueprintApproved).toBe(true);
  await settle(() => container.querySelector('#studio-main'));
  expect(container.querySelector('#studio-main')).not.toBeNull();
  expect(box()).toBeNull();
}, 20_000);

const type = (text: string) => act(() => {
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(box(), text);
  box()!.dispatchEvent(new Event('input', { bubbles: true }));
});

it('takes the idea along into an example: in the message field, not sent, with one button to connect an AI', async () => {
  useAIStore.setState({ providers: [], activeProviderId: null });
  await open(ideaUrl('/studio/', { text: 'A checklist for my allotment', kind: 'app' }));
  // Its own page, with no box, since the idea is written already.
  await settle(() => container.querySelector('.st-step-idea'));
  expect(box()).toBeNull();
  await act(async () => { container.querySelector<HTMLButtonElement>('.st-step [data-card="vanilla"]')!.click(); });
  await settle(() => container.querySelector('[aria-label="Message to AI"]'));
  expect(useWorkspaceStore.getState().projectName).toBe('Trail Pack');
  expect(container.querySelector<HTMLTextAreaElement>('[aria-label="Message to AI"]')!.value).toBe('Change this into: A checklist for my allotment');
  expect(useAIStore.getState().messages.filter((message) => message.role === 'user')).toEqual([]);
  expect(built).not.toHaveBeenCalled();
  expect(all('Connect an AI')).toHaveLength(1);
  expect(useWorkspaceStore.getState()).toMatchObject({ leftPanel: 'ai', leftPanelExpanded: true });
}, 20_000);

it('opens an example on its files, with nothing in the message field, when no idea was typed', async () => {
  await open('/studio/');
  await act(async () => { container.querySelector<HTMLButtonElement>('[data-card="vanilla"]')!.click(); });
  await settle(() => container.querySelector('#studio-main'));
  expect(useAIStore.getState().draftMessage).toBe('');
  expect(useWorkspaceStore.getState().leftPanel).toBe('files');
}, 20_000);

it('opens an empty app on the AI tab of a phone, where its brief waits, and not on the empty page', async () => {
  const width = window.innerWidth;
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 390 });
  try {
    useAIStore.setState({ providers: [], activeProviderId: null });
    await open('/studio/');
    type('A place to write down the books I lend');
    await act(async () => { button('More choices').click(); });
    await settle(() => button('Make an empty app'));
    await act(async () => { button('Make an empty app').click(); });
    await settle(() => container.querySelector('.st-mobile-nav [aria-pressed="true"]'));
    expect(container.querySelector('.st-mobile-nav [aria-pressed="true"]')!.textContent).toBe('AI');
    expect(button('Connect AI and build this')).toBeDefined();
    expect(all('Connect an AI')).toHaveLength(0);
    expect(built).not.toHaveBeenCalled();
    expect(useWorkspaceStore.getState().projectName).toBe('New app');
  } finally {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: width });
  }
}, 20_000);
