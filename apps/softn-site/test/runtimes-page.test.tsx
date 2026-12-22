/**
 * /runtimes: files from other systems, running in the page.
 *
 * The three sections were the front page's, each with a copy of the code that starts an app, stops it and puts
 * another in its place. Pinned here: every published example is a valid bundle; each demo on the page is one of
 * them, with its picture; nothing runs until it is asked to; and stopping, moving on and trying again leave the page
 * in one piece.
 */
import fs from 'node:fs';
import path from 'node:path';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { validateBundleBytes } from '@softn/bundle-format';
import flash from '../../../examples/flash-arcade/catalog.json';
import office from '../../../examples/office-bi-suite/catalog.json';
import native from '../../../examples/native-apps-suite/catalog.json';

const mountSoftNContainer = vi.fn();
vi.mock('@softn/container/mount', () => ({ mountSoftNContainer: (...args: unknown[]) => mountSoftNContainer(...args) }));

import { DEMO_GROUPS } from '../src/components/runtimes/demos';
import { RuntimesPage } from '../src/pages/RuntimesPage';

const [FLASH, OFFICE, NATIVE] = DEMO_GROUPS;
const examples = path.resolve(__dirname, '../public/examples');
const pictures = path.resolve(__dirname, '../src/previews/formats');

/** The size a WebP says it is. */
function webpSize(file: string): [number, number] {
  const bytes = fs.readFileSync(file);
  expect(bytes.toString('latin1', 8, 15)).toBe('WEBPVP8');
  return bytes.toString('latin1', 12, 16) === 'VP8X'
    ? [1 + bytes.readUIntLE(24, 3), 1 + bytes.readUIntLE(27, 3)]
    : [bytes.readUInt16LE(26) & 0x3fff, bytes.readUInt16LE(28) & 0x3fff];
}

describe('the files behind the demos', () => {
  it.each([...flash, ...office, ...native].map((item) => item.file))('publishes a valid %s.softn', (file) => {
    const report = validateBundleBytes(new Uint8Array(fs.readFileSync(path.join(examples, `${file}.softn`))));
    expect(report.valid, report.errors.join('; ')).toBe(true);
  });

  it('shows each once, in the group its catalogue belongs to', () => {
    const shown = (group: typeof FLASH) => group.demos.map((demo) => demo.id).sort();
    expect(shown(FLASH)).toEqual(flash.map((item) => item.id).sort());
    expect(shown(OFFICE)).toEqual(office.map((item) => item.id).sort());
    // The hub is every one of the others in one app, which this page is already.
    expect(shown(NATIVE)).toEqual(native.filter((item) => item.platform !== 'multi' && item.kind === 'standalone').map((item) => item.id).sort());
  });

  it('keeps what a visitor saved in a demo before it moved here', () => {
    expect(DEMO_GROUPS.map((group) => group.storagePrefix)).toEqual(['softn-site-flash-', 'softn-site-office-bi-', 'softn-site-native-']);
  });

  it('has a picture of each, of the shape it is drawn in and small enough to send', () => {
    for (const demo of DEMO_GROUPS.flatMap((group) => group.demos)) {
      const file = path.join(pictures, `stage-${demo.id}.webp`);
      expect(fs.statSync(file).size, demo.id).toBeLessThanOrEqual(60_000);
      const [width, height] = webpSize(file);
      const [w, h] = demo.size ?? [979, 558];
      expect(Math.abs(width / height - w / h), `${demo.id} is ${width}x${height}`).toBeLessThan(0.02);
    }
    for (const name of ['flash', 'excel', 'access', 'dotnet', 'android']) {
      const file = path.join(pictures, `card-${name}.webp`);
      expect(webpSize(file)).toEqual([480, 360]);
      expect(fs.statSync(file).size).toBeLessThanOrEqual(60_000);
    }
  });
});

describe('the page', () => {
  let host: HTMLDivElement;
  let root: Root;
  const dispose = vi.fn(async () => {});

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    mountSoftNContainer.mockReset();
    dispose.mockClear();
    mountSoftNContainer.mockImplementation(async (at: HTMLElement) => {
      at.textContent = 'running';
      return { dispose, setActive: vi.fn(), setTheme: vi.fn() };
    });
    window.history.replaceState({}, '', '/runtimes');
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  });

  const draw = () => act(async () => { root.render(<RuntimesPage />); });
  const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 5)); });
  const section = (id: string) => host.querySelector('#' + id)!;
  const button = (at: Element, name: string) => [...at.querySelectorAll('button')].find((b) => (b.getAttribute('aria-label') ?? b.textContent) === name)!;
  const started = () => mountSoftNContainer.mock.calls.map(([, options]) => (options as { source: string }).source);

  it('has one heading, three kinds of file, and runs nothing by itself', async () => {
    await draw();
    await settle();
    expect(host.querySelectorAll('h1')).toHaveLength(1);
    expect([...host.querySelectorAll('section')].map((s) => s.id)).toEqual(['flash-showcase', 'office-bi-showcase', 'native-apps-showcase']);
    expect(started()).toEqual([]);
    for (const group of DEMO_GROUPS) {
      const at = section(group.id);
      expect(at.querySelector('.demo-licence')?.textContent?.replace(/\s+/g, ' ')).toBe(`${group.licence} free for personal use and learning. Commercial use and public hosting need a licence.`);
      expect(at.querySelector('.demo-licence a')?.getAttribute('href')).toBe('/docs/web-containers/#section-runtime-extensions');
    }
  });

  it('plays where the picture was, stops, and plays another in its place', async () => {
    await draw();
    const at = section('flash-showcase');
    await act(async () => button(at, 'Play Brick Breaker').click());
    await settle();
    expect(started()).toEqual(['/examples/BrickBreaker.softn']);
    expect(mountSoftNContainer.mock.calls[0][1]).toMatchObject({ appId: 'softn-site-flash-brick-breaker', permissionMode: 'deny' });
    expect(at.querySelector('.demo-stage')?.getAttribute('data-live')).toBe('true');

    await act(async () => button(at, 'Stop').click());
    await settle();
    expect(dispose).toHaveBeenCalledTimes(1);
    expect(button(at, 'Play Brick Breaker')).toBeTruthy();

    // Pressing another plays it, and puts it in the address, which can be sent to somebody.
    await act(async () => at.querySelector<HTMLButtonElement>('#demo-tab-vector-clock')!.click());
    await settle();
    expect(started().at(-1)).toBe('/examples/VectorClock.softn');
    expect(window.location.search).toBe('?flash=vector-clock');
    await act(async () => at.querySelector<HTMLButtonElement>('#demo-tab-starfield-shooter')!.click());
    await settle();
    expect(dispose).toHaveBeenCalledTimes(2);
    expect(at.querySelector('.demo-host')?.textContent).toBe('running');
  });

  it('moves along the list with the arrows, and starts nothing on the way', async () => {
    await draw();
    const at = section('flash-showcase');
    const tabs = [...at.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
    const key = (name: string) => act(() => { document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true })); });
    tabs[0].focus();
    key('End');
    expect(document.activeElement).toBe(tabs.at(-1));
    key('ArrowDown');
    expect(document.activeElement).toBe(tabs[0]);
    expect(started()).toEqual([]);

    // With one running, each step used to download and start the next.
    await act(async () => tabs[0].click());
    await settle();
    key('ArrowDown');
    key('ArrowDown');
    await settle();
    expect(document.activeElement).toBe(tabs[2]);
    expect(started()).toEqual(['/examples/BrickBreaker.softn']);
    expect(dispose).not.toHaveBeenCalled();
    expect(tabs[0].getAttribute('aria-selected')).toBe('true');
    expect(at.querySelectorAll('[role="tab"][tabindex="0"]')).toHaveLength(1);
    await act(async () => tabs[2].click());
    await settle();
    expect(started()).toHaveLength(2);
  });

  it('keeps a keyboard where it was when a button is gone once pressed', async () => {
    await draw();
    const at = section('flash-showcase');
    const press = async (name: string) => {
      button(at, name).focus();
      await act(async () => button(at, name).click());
      await settle();
    };
    await press('Play Brick Breaker');
    expect(document.activeElement).toBe(at.querySelector('.demo-stage'));
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Brick Breaker');
    await press('Stop');
    expect(document.activeElement).toBe(button(at, 'Play Brick Breaker'));
    mountSoftNContainer.mockRejectedValueOnce(new Error('It broke'));
    await press('Play Brick Breaker');
    await press('Try again');
    expect(document.activeElement).toBe(at.querySelector('.demo-stage'));
  });

  it('opens on the demo its address names', async () => {
    window.history.replaceState({}, '', '/runtimes?officebi=office-access-crm#office-bi-showcase');
    await draw();
    expect(section('office-bi-showcase').querySelector('[aria-selected="true"]')?.textContent).toContain('Customer list');
    const open = [...section('office-bi-showcase').querySelectorAll('a')].find((a) => a.textContent === 'Open in Runtime')!;
    expect(new URL(open.href).searchParams.get('back')).toBe('/runtimes?officebi=office-access-crm#office-bi-showcase');
  });

  /** A browser in which every stage is in view, and motion is welcome or not. */
  const inView = (reduced: boolean) => {
    vi.stubGlobal('Worker', class {});
    vi.stubGlobal('matchMedia', () => ({ matches: reduced, addEventListener: () => {}, removeEventListener: () => {} }));
    vi.stubGlobal('IntersectionObserver', class {
      constructor(private seen: (entries: unknown[]) => void) {}
      observe() { this.seen([{ isIntersecting: true, intersectionRatio: 1 }]); }
      disconnect() {}
    });
  };
  const aMoment = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 250)); });

  it('starts nothing for coming into view, except the demo the address names', async () => {
    inView(false);
    await draw();
    await aMoment();
    expect(started()).toEqual([]);
    act(() => root.unmount());
    root = createRoot(host);
    window.history.replaceState({}, '', '/runtimes?flash=vector-clock#flash-showcase');
    await draw();
    await aMoment();
    expect(started()).toEqual(['/examples/VectorClock.softn']);
  });

  it('leaves the named demo to be pressed where less motion is asked for', async () => {
    inView(true);
    window.history.replaceState({}, '', '/runtimes?flash=vector-clock#flash-showcase');
    await draw();
    await aMoment();
    expect(started()).toEqual([]);
  });

  it('fills the window, and Escape comes back', async () => {
    await draw();
    const at = section('native-apps-showcase');
    await act(async () => button(at, 'Play Budget Studio').click());
    await settle();
    await act(async () => button(at, 'Full screen').click());
    expect(at.querySelector('.demo.is-full')).not.toBeNull();
    expect(document.body.style.overflow).toBe('hidden');
    await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); });
    expect(at.querySelector('.demo.is-full')).toBeNull();
    expect(document.body.style.overflow).toBe('');
  });

  it('says why a demo did not start, and tries again', async () => {
    mountSoftNContainer.mockRejectedValueOnce(new Error('zipp-flash is not on this site'));
    await draw();
    const at = section('flash-showcase');
    await act(async () => button(at, 'Play Brick Breaker').click());
    await settle();
    expect(at.querySelector('[role="alert"]')?.textContent).toContain('zipp-flash is not on this site');
    expect(at.querySelector('[role="alert"] a[download="BrickBreaker.softn"]')).not.toBeNull();
    await act(async () => button(at, 'Try again').click());
    await settle();
    expect(at.querySelector('[role="alert"]')).toBeNull();
    expect(at.querySelector('.demo-host')?.textContent).toBe('running');
  });

  it('tells a visitor that an add-on is missing, not how to install one', async () => {
    mountSoftNContainer.mockRejectedValueOnce(Object.assign(new Error('Run sync-extension-assets.mjs to stage verified packs.'), { code: 'not-installed' }));
    await draw();
    const at = section('flash-showcase');
    await act(async () => button(at, 'Play Brick Breaker').click());
    await settle();
    const alert = at.querySelector('[role="alert"]')!;
    expect(alert.textContent).toContain('This site does not have the add-on it needs.');
    expect(alert.textContent).not.toMatch(/sync-extension|stage verified/);
    expect(alert.querySelector('a[download="BrickBreaker.softn"]')).not.toBeNull();
  });

  // On a dense screen the container drew a frameless Android app at twice its size, so that a corner of it was seen.
  it('leaves Android its own frame, and allows the iPhone add-on only where it is said to be early', async () => {
    const options = async (id: string) => {
      await act(async () => section('native-apps-showcase').querySelector<HTMLButtonElement>('#demo-tab-' + id)!.click());
      await settle();
      return (mountSoftNContainer.mock.lastCall![1] as { extensionRuntime: Record<string, unknown> }).extensionRuntime;
    };
    await draw();
    expect(await options('android-pocket-pulse')).toMatchObject({ frameless: false, allowExperimental: false });
    expect(await options('dotnet-budget-studio')).toMatchObject({ frameless: true, allowExperimental: false });
    expect(await options('ios-counter')).toMatchObject({ frameless: true, allowExperimental: true });
    for (const demo of NATIVE.demos) expect(demo.kind.endsWith('early'), demo.id).toBe(demo.experimental);
  });
});
