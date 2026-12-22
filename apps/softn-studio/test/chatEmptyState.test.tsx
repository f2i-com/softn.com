/** @vitest-environment jsdom */
/**
 * What the chat says before anything has been said in it.
 *
 * A project that has a brief and a plan was greeted with "Imported app
 * ready: this bundle is loaded into Studio" and three suggestions about
 * "this imported app". But an import and an example each open with a message
 * of their own, so the only project that ever met that greeting was one just
 * laid out from a brief and not yet built: a person who had imported nothing
 * was told they had, and the one thing they were there to do, build the app
 * they had described, was not among the suggestions.
 *
 * With no AI there was a card that asked for one and a greeting under it with
 * five offers, each of which opened the same setup. The card is the person's
 * own brief now, with the one button that connects an AI and builds it.
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AIChat } from '../src/components/ai/AIChat';
import { buildFromBrief } from '../src/lib/agent/buildFromBrief';
import { greetCopy } from '../src/lib/copyOpened';
import { sessionUse } from '../src/lib/agent/sessionUse';
import { runAgentTurn } from '../src/lib/agentOrchestrator';
import { generateBlueprintFromBrief, inferBlueprintFromFiles } from '../src/lib/studioProject';
import { useAIStore, useVFSStore, useWorkspaceStore } from '../src/stores';
import { useCanvasView } from '../src/stores/canvasView';
import type { ProjectBrief } from '../src/types/studio';

vi.mock('../src/lib/agentOrchestrator', () => ({ runAgentTurn: vi.fn(), abortAgentTurn: vi.fn() }));
vi.mock('../src/lib/agent/buildFromBrief', () => ({ buildFromBrief: vi.fn(() => true), canBuildFromBrief: vi.fn(() => true) }));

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

let root: Root;
let container: HTMLDivElement;

beforeEach(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.clearAllMocks();
  useWorkspaceStore.getState().reset();
  useWorkspaceStore.setState({ brief: BRIEF, blueprint: generateBlueprintFromBrief(BRIEF), blueprintApproved: true });
  useAIStore.getState().resetSession();
  useAIStore.setState({ providers: [], activeProviderId: null, setupDialog: null });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => { act(() => root.unmount()); container.remove(); });

const READY = { providers: [{ id: 'local', type: 'custom' as const, name: 'Local', apiKey: '', modelId: 'test' }], activeProviderId: 'local' };
const named = (text: string) => [...container.querySelectorAll('button')].find((b) => b.textContent === text);
const offer = () => named('Build Counter Club as I described it');
const card = () => container.querySelector('[aria-label="AI setup"]')!;

describe('the chat of a project laid out from a brief, before anything is said', () => {
  it('does not call the app imported, and offers to build it, which starts the build', () => {
    useAIStore.setState({ providers: [{ id: 'local', type: 'custom', name: 'Local', apiKey: '', modelId: 'test' }], activeProviderId: 'local' });
    act(() => root.render(<AIChat />));
    const log = container.querySelector('[role="log"]')!;
    expect(log.textContent).not.toMatch(/import|bundle/i);
    expect(log.textContent).toMatch(/Ready to build/);
    act(() => offer()!.click());
    // The build run, with the brief as its request: not an edit run with the suggestion's words.
    expect(buildFromBrief).toHaveBeenCalledOnce();
    expect(runAgentTurn).not.toHaveBeenCalled();
  });

  // The header was three rows above every conversation: "0/15 runs | 0 tokens" of a session in
  // which nothing had run, and two pills ("Plan ready", "2 pages"; before that "Blueprint
  // ready" and "1 page targets") that repeated the Pages panel and the greeting. It is one
  // line now, there only when it has something to say.
  const header = () => container.querySelector('[data-chat-header]');

  it('offers edits when the plan describes pages that already exist in the source', () => {
    useAIStore.setState(READY);
    const file = { path: 'index.html', content: '<h1>Practice set</h1>', mimeType: 'text/html', version: 1, lastModifiedBy: 'user' as const, lastModified: 0 };
    useWorkspaceStore.setState({ blueprint: inferBlueprintFromFiles('Practice set', new Map([[file.path, file]])) });
    act(() => root.render(<AIChat />));
    expect(container.querySelector('[role="log"]')?.textContent).toContain('What would you like to change?');
    expect(offer()).toBeUndefined();
  });

  it('makes the same offer when a kept brief has no plan', () => {
    useAIStore.setState(READY);
    useWorkspaceStore.setState({ blueprint: null });
    act(() => root.render(<AIChat />));
    expect(offer()).toBeDefined();
    expect(container.querySelector('[role="log"]')!.textContent).not.toMatch(/blueprint|data model|generat/i);
  });

  it('adds a suggestion to an existing draft for review', () => {
    useAIStore.setState({ ...READY, draftMessage: 'Keep the high-contrast theme.' });
    act(() => root.render(<AIChat />));
    const text = 'Improve the main page and make it feel more polished';
    const button = [...container.querySelectorAll('button')].find((item) => item.textContent === text)!;
    act(() => button.click());
    act(() => button.click());
    expect(useAIStore.getState().draftMessage).toBe(`Keep the high-contrast theme.\n\n${text}`);
    expect(document.activeElement).toBe(container.querySelector('textarea'));
    expect(useAIStore.getState().setupDialog).toBeNull();
    expect(runAgentTurn).not.toHaveBeenCalled();
  });

  it('has no header at all with no provider and nothing used: the setup card is the top', () => {
    act(() => root.render(<AIChat />));
    expect(header()).toBeNull();
    expect(container.textContent).not.toMatch(/Plan ready|Brief ready|\d+ pages?\b|0 tokens|runs/);
    expect(container.firstElementChild?.firstElementChild?.querySelector('[aria-label="AI setup"]')).not.toBeNull();
  });

  it('with no provider, shows the brief with one button, and nothing under it that opens the same setup', () => {
    useAIStore.setState({ draftMessage: 'Save this thought for later.' });
    act(() => root.render(<AIChat />));
    expect(card().querySelector('h3')!.textContent).toBe('What you want to make');
    expect(card().textContent).toContain('A counter with a button that adds one.');
    expect([...card().querySelectorAll('button')].map((b) => b.textContent)).toEqual(['Connect AI and build this']);
    expect(container.querySelector('[role="log"]')!.textContent).toBe('');
    act(() => named('Connect AI and build this')!.click());
    expect(useAIStore.getState().setupDialog).not.toBeNull();
    expect(buildFromBrief).not.toHaveBeenCalled();
    expect(useAIStore.getState().draftMessage).toBe('Save this thought for later.');
  });

  it('keeps the greeting of a copy for when there is an AI to ask', () => {
    useWorkspaceStore.setState({ brief: null, blueprint: null });
    greetCopy('Service Desk');
    act(() => root.render(<AIChat />));
    expect(card().querySelector('h3')!.textContent).toBe('Connect an AI to change this app');
    expect([...card().querySelectorAll('button')].map((b) => b.textContent)).toEqual(['Connect an AI']);
    expect(container.textContent).not.toContain('your copy of');
    act(() => useAIStore.setState(READY));
    expect(container.querySelector('[role="log"]')!.textContent).toContain('This is your copy of Service Desk. Say what to change, for example:');
    expect(container.querySelector('[aria-label="AI setup"]')).toBeNull();
  });

  it('says that an app with files can be changed without an AI, and leads to its code', () => {
    const file = { path: 'index.html', content: '<h1>Practice set</h1>', mimeType: 'text/html', version: 1, lastModifiedBy: 'user' as const, lastModified: 0 };
    useVFSStore.getState().hydrateFiles([file]);
    useWorkspaceStore.setState({ brief: null, blueprint: inferBlueprintFromFiles('Practice set', new Map([[file.path, file]])) });
    useCanvasView.getState().show('preview');
    const onShowCode = vi.fn();
    try {
      act(() => root.render(<AIChat onShowCode={onShowCode} />));
      act(() => named('Or change it yourself')!.click());
      expect(useCanvasView.getState().mode).toBe('code');
      // On a phone the code is another panel, which the app around the chat shows.
      expect(onShowCode).toHaveBeenCalledOnce();
    } finally {
      useVFSStore.getState().reset();
      useCanvasView.getState().show('preview');
    }
  });

  it('starts that build once an AI is connected, and not when the setup is closed', () => {
    act(() => root.render(<AIChat />));
    act(() => named('Connect AI and build this')!.click());
    act(() => useAIStore.getState().closeProviderSetup());
    act(() => useAIStore.setState(READY));
    expect(buildFromBrief).not.toHaveBeenCalled();

    act(() => useAIStore.setState({ providers: [], activeProviderId: null }));
    act(() => named('Connect AI and build this')!.click());
    const { waiting } = useAIStore.getState().setupDialog!;
    act(() => { useAIStore.setState(READY); useAIStore.getState().closeProviderSetup(); });
    act(() => waiting!.build());
    expect(buildFromBrief).toHaveBeenCalledOnce();
    expect(runAgentTurn).not.toHaveBeenCalled();
  });

  it('asks for the model alone when that is all that is missing', () => {
    useAIStore.setState({ providers: [{ ...READY.providers[0], modelId: '' }], activeProviderId: 'local' });
    act(() => root.render(<AIChat />));
    expect([...card().querySelectorAll('button')].map((b) => b.textContent)).toEqual(['Choose a model and build this']);
  });

  it('with a provider and nothing used, names the model and counts nothing', () => {
    useAIStore.setState(READY);
    act(() => root.render(<AIChat />));
    expect(header()!.querySelector('.st-ai-pill')).not.toBeNull();
    expect(header()!.querySelector('[data-level]')).toBeNull();
    expect(header()!.textContent).not.toMatch(/runs|tokens|ready|page/i);
  });

  it('says what the session has used once it has used something, quietly while there is room', () => {
    useAIStore.setState({ ...READY, iterationsUsed: 3, maxIterations: 15, tokensUsed: 12340, tokenBudget: 500000 });
    act(() => root.render(<AIChat />));
    const use = header()!.querySelector('[data-level]')!;
    expect(use.getAttribute('data-level')).toBe('quiet');
    expect(use.textContent).toBe(`3 of 15 runs · ${(12340).toLocaleString()} tokens`);
    expect(use.getAttribute('title')).toMatch(/Settings, under Limits/);
  });

  it('speaks up when the limit is close, and when it is reached, with or without a provider', () => {
    useAIStore.setState({ ...READY, iterationsUsed: 13, maxIterations: 15, tokensUsed: 1000, tokenBudget: 500000 });
    act(() => root.render(<AIChat />));
    expect(header()!.querySelector('[data-level="near"]')!.textContent).toBe('2 runs left of 15');
    act(() => useAIStore.setState({ iterationsUsed: 15 }));
    expect(header()!.querySelector('[data-level="spent"]')!.textContent).toBe('No runs left: 15 of 15 used');
    act(() => useAIStore.setState({ providers: [], activeProviderId: null }));
    expect(header()!.querySelector('[data-level="spent"]')).not.toBeNull();
  });

  it('counts the tokens against their budget too', () => {
    expect(sessionUse({ iterationsUsed: 0, maxIterations: 15, tokensUsed: 0, tokenBudget: 1000 })).toBeNull();
    expect(sessionUse({ iterationsUsed: 1, maxIterations: 15, tokensUsed: 850, tokenBudget: 1000 })).toEqual({ text: '85% of the token budget used', level: 'near' });
    expect(sessionUse({ iterationsUsed: 1, maxIterations: 15, tokensUsed: 1000, tokenBudget: 1000 })?.level).toBe('spent');
    // A small limit: close means the last run.
    expect(sessionUse({ iterationsUsed: 1, maxIterations: 3, tokensUsed: 10, tokenBudget: 1000 })).toEqual({ text: '1 of 3 runs · 10 tokens', level: 'quiet' });
    expect(sessionUse({ iterationsUsed: 2, maxIterations: 3, tokensUsed: 10, tokenBudget: 1000 })).toEqual({ text: '1 run left of 3', level: 'near' });
  });

  it('builds a game from its brief, and says that its scene can be played meanwhile', () => {
    useVFSStore.getState().hydrateFiles(['scene.json', 'sdk.js', 'game.ts', 'backend/schema.sql'].map(path => ({ path, content: '' })));
    try {
      act(() => root.render(<AIChat />));
      expect(card().textContent).toContain('The starting scene is ready to play and edit now.');
      act(() => useAIStore.setState(READY));
      const build = [...container.querySelectorAll('button')].find(b => b.textContent === 'Build this game');
      act(() => build!.click());
      expect(buildFromBrief).toHaveBeenCalledOnce();
      expect(runAgentTurn).not.toHaveBeenCalled();
    } finally {
      act(() => useVFSStore.getState().reset());
    }
  });

  it('with a provider, greets with what to do next', () => {
    useAIStore.setState({ providers: [{ id: 'local', type: 'custom', name: 'Local', apiKey: '', modelId: 'test' }], activeProviderId: 'local' });
    act(() => root.render(<AIChat />));
    const log = container.querySelector('[role="log"]')!;
    expect(log.textContent).toMatch(/The pages are laid out and waiting/);
    expect(log.firstElementChild?.firstElementChild?.querySelector('svg')).not.toBeNull();
  });
});
