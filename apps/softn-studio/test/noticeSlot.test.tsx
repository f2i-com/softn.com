/** @vitest-environment jsdom */
/**
 * A notice is drawn over nothing.
 *
 * The service worker's notices float in a dock fixed to the window's bottom
 * right corner. "Agent is ready to work offline" came up there on every first
 * visit, for twelve seconds, on Send, on the plan's title or on a phone's
 * project. It asks for nothing, so it is no card now: it is read out, and
 * stands in the status bar and at the foot of the start page. The two that
 * do ask for something, an update and a failed install, are cards still.
 * The brief has a slot for them above its bar of actions, in the flow, and
 * over any other dialog they wait until it is closed.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BriefWizard } from '../src/components/brief/BriefWizard';
import { NoticeSlot } from '../src/components/common/NoticeSlot';
import { PWAPrompt } from '../src/components/common/PWAPrompt';
import { StatusBar } from '../src/components/layout/StatusBar';
import { useInstalled } from '../src/lib/installed';
import { newBrief } from '../src/lib/newProject';
import { useAIStore, useVFSStore, useWorkspaceStore } from '../src/stores';
import { pwaTest } from './helpers/pwaHook';

let root: Root;
let host: HTMLDivElement;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  if (!window.matchMedia) {
    Object.defineProperty(window, 'matchMedia', { configurable: true, value: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) });
  }
  useWorkspaceStore.getState().reset();
  useVFSStore.getState().reset();
  useAIStore.getState().resetSession();
  pwaTest.offlineReady = false;
  pwaTest.needRefresh = true;
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  pwaTest.offlineReady = false;
  pwaTest.needRefresh = false;
  pwaTest.error = null;
  useInstalled.setState({ offline: false, news: null, install: null });
  vi.useRealTimers();
});

const dock = () => host.querySelector<HTMLElement>('.st-pwa-dock')!;

const spoken = () => dock().querySelector('[role="status"]')!.textContent;
const bar = () => [...host.querySelectorAll('.st-status-item')].map((item) => item.textContent);

describe('that Agent works offline', () => {
  it('is read out and stands in the status bar, and lies over nothing', () => {
    pwaTest.offlineReady = true;
    pwaTest.needRefresh = false;
    act(() => root.render(<><StatusBar /><PWAPrompt /></>));
    expect(spoken()).toBe('Agent now works offline.');
    expect(dock().querySelector('[role="status"]')!.className).toBe('st-visually-hidden');
    expect(dock().querySelector('.st-pwa-card')).toBeNull();
    expect(bar()).toContain('Works offline');
  });

  it('is a card, to be put away, when it could not be made so', () => {
    pwaTest.needRefresh = false;
    pwaTest.error = new Error('The disk is full.');
    act(() => root.render(<><StatusBar /><PWAPrompt /></>));
    const card = dock().querySelector('[role="alert"]')!;
    expect(card.textContent).toContain('Could not install SoftN Agent for offline use. The disk is full. It still works while you are online');
    expect(host.textContent).not.toContain('Works offline');
    act(() => card.querySelector<HTMLButtonElement>('[aria-label="Dismiss"]')!.click());
    // Nothing is left of it: a page with no trouble has no alert in it.
    expect(host.querySelector('[role="alert"]')).toBeNull();
  });

  it('is not said before it is true', () => {
    pwaTest.needRefresh = false;
    act(() => root.render(<><StatusBar /><PWAPrompt /></>));
    expect(spoken()).toBe('');
    expect(host.textContent).not.toMatch(/offline/i);
  });

  it('names a compiler once it is kept, once per syntax in this tab, and then stands as before', () => {
    vi.useFakeTimers();
    pwaTest.offlineReady = true;
    pwaTest.needRefresh = false;
    act(() => root.render(<><StatusBar /><PWAPrompt /></>));
    const saved = (format: string) => act(() => {
      window.dispatchEvent(new CustomEvent('softn:compiler-offline-ready', { detail: format }));
    });
    saved('jsx');
    expect(spoken()).toBe('JSX is ready to edit offline.');
    expect(bar()).toContain('JSX is ready to edit offline.');
    expect(dock().querySelector('.st-pwa-card')).toBeNull();
    act(() => vi.advanceTimersByTime(12_000));
    expect(bar()).toContain('Works offline');
    saved('jsx');
    expect(bar()).toContain('Works offline');
    saved('vue');
    expect(bar()).toContain('Vue components are ready to edit offline.');
  });
});

describe('the notices’ dock', () => {
  it('floats in its corner on a page that has no place for it', () => {
    act(() => root.render(<><main>the page</main><PWAPrompt /></>));
    expect(dock().textContent).toContain('Update ready');
    expect(dock().classList.contains('st-pwa-dock-inline')).toBe(false);
    expect(dock().closest('.st-notice-slot')).toBeNull();
  });

  it('is drawn in the page’s own slot while there is one, and floats again when it has gone', () => {
    const page = (slot: boolean) => (
      <>
        <main>the page</main>
        {slot && <NoticeSlot />}
        <footer><button type="button">Next</button></footer>
        <PWAPrompt />
      </>
    );
    act(() => root.render(page(true)));
    expect(dock().closest('.st-notice-slot')).not.toBeNull();
    expect(dock().classList.contains('st-pwa-dock-inline')).toBe(true);
    expect(dock().textContent).toContain('Update ready');
    // In the flow, before the bar of actions: nothing of it is over a button.
    expect(host.querySelector('.st-notice-slot')!.nextElementSibling?.tagName).toBe('FOOTER');

    act(() => root.render(page(false)));
    expect(host.querySelector('.st-notice-slot')).toBeNull();
    expect(dock().classList.contains('st-pwa-dock-inline')).toBe(false);
    expect(dock().textContent).toContain('Update ready');
  });

  it('has its place in the brief, above the button that builds', () => {
    act(() => root.render(<><BriefWizard initial={newBrief({ text: '', kind: 'app' })} onBack={() => {}} onSubmit={async () => {}} /><PWAPrompt /></>));
    const slot = host.querySelector('.st-notice-slot')!;
    expect(slot.contains(dock())).toBe(true);
    // The brief is a dialog, and the notice is drawn all the same: it has a place in it.
    expect(dock().textContent).toContain('Update ready');
    expect([...slot.nextElementSibling!.querySelectorAll('button')].map((b) => b.textContent?.trim())).toContain('Make an empty app');
  });

  it('waits while another dialog is open, which it would lie on', async () => {
    const page = (dialog: boolean) => <>{dialog && <div role="dialog" aria-modal="true">The plan</div>}<PWAPrompt /></>;
    await act(async () => root.render(page(true)));
    expect(dock().querySelector('.st-pwa-card')).toBeNull();
    await act(async () => root.render(page(false)));
    expect(dock().textContent).toContain('Update ready');
    await act(async () => root.render(page(true)));
    expect(dock().querySelector('.st-pwa-card')).toBeNull();
  });

  it('stands in the flow there: the rule that fixes it to the window is taken off', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/styles/start.css'), 'utf8');
    const inline = /\.st-pwa-dock\.st-pwa-dock-inline \{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(inline).toMatch(/position:\s*static/);
  });
});
