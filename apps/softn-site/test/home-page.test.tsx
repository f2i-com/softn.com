/**
 * The front page's order and its addresses.
 *
 * It was fifteen sections, eleven of them for somebody who had already decided to use SoftN. It is one sentence now:
 * open an app, change it, share it. Links to the sections it had are out there, so each old address must still land on
 * something that answers it.
 */
import fs from 'node:fs';
import path from 'node:path';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import App from '../src/App';
import { BUILDER_HREF, GAME_HREF } from '../src/lib/appUrls';
import { HOME_DESCRIPTION, HOME_TITLE } from '../src/lib/meta';
import { movedAddress } from '../src/lib/router';
import { DEMO_GROUPS } from '../src/components/runtimes/demos';
import starters from '../../../examples/offline-web-apps/catalog.json';
import games from '../../../examples/game-studio/starters.json';

let host: HTMLDivElement;
let root: Root;
beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})));
  window.scrollTo = vi.fn();
  Element.prototype.scrollIntoView = vi.fn();
  localStorage.clear();
  window.history.replaceState({}, '', '/');
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(<App />));
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('asks for one thing after another: play, make, change, and only then explains', () => {
  expect([...host.querySelectorAll('h1, #main h2')].filter((h) => h.id !== 'featured-title').map((h) => h.textContent?.replace(/\s+/g, ' ').trim())).toEqual([
    'Open an app. Change it. Share it as one file.',
    'What do you want to make?',
    'Play a game, then make it yours',
    'How it works',
    'Runs older files too',
    'For developers',
    'Questions',
  ]);
  expect(host.querySelector('nav[aria-label="On this page"]')).toBeNull();
});

it.each([
  'top', 'create', 'try-it', 'offline-examples', 'games', 'game-skybound', 'game-offshore', 'game-snowcap-sprint', 'game-dune-rally', 'game-skyport',
  'game-motor-works', 'game-cargo-drop', 'game-tilt-garden', 'game-parcel-express', 'game-maple-shrine', 'game-amber-run', 'game-manta-school',
  'flash-showcase', 'office-bi-showcase', 'native-apps-showcase', 'directory', 'how', 'why', 'developers', 'docs', 'faq',
])('still has a place for /#%s', (id) => {
  expect(host.querySelectorAll('#' + id)).toHaveLength(1);
});

it('has the box right under the first screen, where the links to it lead', async () => {
  expect(host.querySelector('.hero + #create #idea')).toBe(host.querySelector('textarea'));
  expect(host.querySelector('.hero a[href="#create"]')?.textContent).toBe('Make your own');
  // And beside it the editors for somebody without an AI key.
  expect([...host.querySelectorAll<HTMLAnchorElement>('#create .by-hand a')].map((a) => [a.querySelector('strong')?.textContent, a.getAttribute('href')])).toEqual([['Builder', BUILDER_HREF], ['Game Studio', GAME_HREF]]);
  await act(async () => {
    window.history.replaceState({}, '', '/#idea');
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  });
  await vi.waitFor(() => expect(document.activeElement?.id).toBe('idea'));
  expect(host.querySelector('textarea')!.tabIndex).toBe(0);
});

it('shows each game with its own still and clip', () => {
  const files = games.map(({ file }) => file).sort(), kept = (type: string) => fs.readdirSync(path.resolve(__dirname, '../src/previews')).filter((name) => name.endsWith(type)).map((name) => name.slice(0, -type.length)).sort();
  expect(kept('.webp')).toEqual(files);
  expect(kept('.mp4')).toEqual(files);
  expect([...host.querySelectorAll('#games article')].map((game) => game.id)).toEqual(games.map(({ id }) => 'game-' + id));
});

it('moves the footage of the game that is pointed at, and of no other', async () => {
  let seen: (entries: { isIntersecting: boolean; intersectionRatio: number }[]) => void = () => {};
  vi.stubGlobal('IntersectionObserver', class { constructor(told: typeof seen, options?: { threshold?: unknown }) { if (Array.isArray(options?.threshold)) seen = told; } observe() {} disconnect() {} });
  const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
  const pause = vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
  act(() => root.unmount());
  root = createRoot(host);
  await act(async () => root.render(<App />));
  act(() => seen([{ isIntersecting: true, intersectionRatio: 1 }]));
  const moving = () => [...host.querySelectorAll('#games video[src]')].map((clip) => clip.closest('article')!.id);
  expect(moving()).toEqual([]);
  // React hears a pointer enter as one that goes over from outside.
  const over = (id: string, pointerType: string) => act(() => { host.querySelector('#' + id)!.dispatchEvent(Object.assign(new MouseEvent('pointerover', { bubbles: true }), { pointerType })); });
  over('game-offshore', 'touch');
  expect(moving()).toEqual([]);
  over('game-offshore', 'mouse');
  expect(moving()).toEqual(['game-offshore']);
  expect(play).toHaveBeenCalledTimes(1);
  pause.mockClear();
  act(() => host.querySelector<HTMLElement>('#game-skyport .game-poster')!.focus());
  expect(moving()).toEqual(['game-offshore', 'game-skyport']);
  expect(pause.mock.contexts).toEqual([host.querySelector('#game-offshore video')]);
  expect(play.mock.contexts.at(-1)).toBe(host.querySelector('#game-skyport video'));
});

it('offers the ways to change a game as Runtime does, and its file under them', () => {
  for (const game of host.querySelectorAll('#games article')) {
    const menu = game.querySelector('details')!;
    const { file, source } = games.find(({ id }) => 'game-' + id === game.id)! as { file: string; source?: string };
    expect([...game.querySelectorAll('a, button')].filter((el) => !menu.contains(el)).map((a) => a.getAttribute('aria-label'))).toEqual(['Play ' + game.querySelector('h3')!.textContent]);
    expect(menu.open).toBe(false);
    expect([...menu.querySelectorAll('a')].map((a) => a.textContent)).toEqual(['In 3DOpens a copy in Game Studio', 'With AIOpens a copy in Agent', 'By handOpens a copy in Builder',
      'DownloadThe game as one .softn file', ...(source ? ['Download its projectEvery level, for Game Studio'] : [])]);
    expect([...menu.querySelectorAll('a[download]')].map((a) => a.getAttribute('download'))).toEqual([file + '.softn', ...(source ? [source] : [])]);
  }
  expect(host.querySelector('#game-skybound a[download="Skybound-Source.zip"]')).not.toBeNull();
});

it('closes a game’s menu with Escape, and with a press elsewhere', () => {
  const menu = host.querySelector<HTMLDetailsElement>('#game-offshore details')!;
  menu.open = true;
  act(() => { menu.querySelector('a')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
  expect(menu.open).toBe(false);
  expect(document.activeElement).toBe(menu.querySelector('summary'));
  menu.open = true;
  act(() => { document.body.dispatchEvent(new Event('pointerdown', { bubbles: true })); });
  expect(menu.open).toBe(false);
});

it('keeps "Change it" open while a way in it is pressed in Safari, which focuses what is around it', () => {
  const menu = host.querySelector<HTMLDetailsElement>('.starter details')!;
  menu.open = true;
  host.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
  expect(menu.open).toBe(true);
  host.dispatchEvent(new Event('pointerdown', { bubbles: true }));
  expect(menu.open).toBe(false);
});

it('runs each starter, or opens it to be changed with its code in sight', () => {
  const shown = [...host.querySelectorAll('.starter')];
  expect(shown).toHaveLength(starters.length);
  starters.forEach((app, i) => {
    const links = [...shown[i].querySelectorAll('a')];
    expect(shown[i].querySelector('h4')?.textContent).toBe(app.name);
    expect(shown[i].querySelector('summary')?.getAttribute('aria-label')).toBe(`Change it: ${app.name}`);
    expect(links.map((a) => a.textContent)).toEqual(['Run it', 'With AIOpens a copy in Agent', 'By handOpens a copy in Builder']);
    const [run, ai, change] = links.map((a) => new URL(a.href));
    expect(Object.fromEntries(ai.searchParams)).toEqual({ open: `/examples/${app.file}.softn` });
    expect([run.searchParams.get('open'), run.searchParams.get('back')]).toEqual([`/examples/${app.file}.softn`, '/#offline-examples']);
    // With view=preview Builder shows the app alone, and nothing to change.
    expect(Object.fromEntries(change.searchParams)).toEqual({ open: `/examples/${app.file}.softn` });
    expect(change.href.startsWith(new URL(BUILDER_HREF, window.location.href).href)).toBe(true);
    expect(fs.existsSync(path.resolve(__dirname, `../public/examples/${app.file}.webp`))).toBe(true);
  });
});

it('sends every format card to a demo that exists, with its picture', () => {
  const cards = [...host.querySelectorAll<HTMLAnchorElement>('.formats a')];
  expect(cards.map((a) => a.querySelector('strong')?.textContent)).toEqual(['Flash', 'Excel', 'Access', '.NET', 'Android']);
  for (const card of cards) {
    const url = new URL(card.href);
    expect(url.pathname).toBe('/runtimes');
    const group = DEMO_GROUPS.find((g) => '#' + g.id === url.hash)!;
    expect(group.demos.map((d) => d.id)).toContain(url.searchParams.get(group.query));
    expect(card.querySelector('img')?.getAttribute('src')).toBeTruthy();
  }
  expect(host.querySelector('.formats-note a[href*="runtime-extensions"]')).not.toBeNull();
});

it('forwards an address that chose one of the demos to the page they moved to, and no other', () => {
  const to = (address: string) => movedAddress(new URL(address, 'https://softn.com'));
  expect(to('/?flash=vector-clock#flash-showcase')).toBe('/runtimes?flash=vector-clock#flash-showcase');
  expect(to('/?officebi=office-access-crm')).toBe('/runtimes?officebi=office-access-crm');
  expect(to('/?native=ios-counter#native-apps-showcase')).toBe('/runtimes?native=ios-counter#native-apps-showcase');
  expect(to('/')).toBeNull();
  expect(to('/#flash-showcase')).toBeNull();
  expect(to('/?starter=vue#create')).toBeNull();
  expect(to('/apps?flash=1')).toBeNull();
});

it('tells search engines what the page says', () => {
  const html = fs.readFileSync(path.resolve(__dirname, '../index.html'), 'utf8').replace(/\r\n/g, '\n');
  const sent = new DOMParser().parseFromString(html, 'text/html');
  expect(sent.title).toBe(HOME_TITLE);
  expect(sent.querySelector('meta[name="description"]')?.getAttribute('content')).toBe(HOME_DESCRIPTION);
  const graph = JSON.parse(sent.getElementById('softn-ld-json')!.textContent!)['@graph'] as Array<Record<string, unknown>>;
  const questions = graph.find((node) => node['@type'] === 'FAQPage')!.mainEntity as Array<{ name: string; acceptedAnswer: { text: string } }>;
  const said = [...host.querySelectorAll('.faq')].map((faq) => {
    const answer = faq.querySelector('.faq-a')!.cloneNode(true) as Element;
    // A link after the last sentence is where to read on, and not part of the answer.
    const last = answer.lastChild;
    if (last instanceof HTMLAnchorElement) last.remove();
    return [faq.querySelector('summary')!.textContent, answer.textContent!.replace(/\s+/g, ' ').trim()];
  });
  expect(questions.map((q) => [q.name, q.acceptedAnswer.text])).toEqual(said);
  expect(said).toHaveLength(6);
});
