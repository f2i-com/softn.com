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
import { BUILDER_HREF } from '../src/lib/appUrls';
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
  expect([...host.querySelectorAll('h1, #main h2')].filter((h) => h.id !== 'featured-heading').map((h) => h.textContent?.replace(/\s+/g, ' ').trim())).toEqual([
    'Open an app. Change it. Share it as one file.',
    'Or start from one that works',
    'Play a 3D game. Make it yours.',
    'More apps',
    'How it works',
    'Also runs older and other formats',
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

it('keeps the box on the first screen, where the old links to it lead', async () => {
  // It was a section further down, and its two addresses are out there.
  const hero = host.querySelector('.hero')!;
  expect(hero.querySelector('#create #idea')).toBe(host.querySelector('textarea'));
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
  expect(host.querySelectorAll('#games .game-lead')).toHaveLength(1);
});

it('offers the ways to change a game as Runtime does, and its file beside them', () => {
  for (const game of host.querySelectorAll('#games article')) {
    const menu = game.querySelector('details')!;
    const name = game.querySelector('h3')!.textContent;
    const shown = [...game.querySelectorAll('a[aria-label], button')].filter((el) => !menu.contains(el));
    expect(shown.map((a) => a.getAttribute('aria-label'))).toEqual(['Play ' + name, 'Download ' + name]);
    expect(menu.open).toBe(false);
    expect([...menu.querySelectorAll('a')].map((a) => a.textContent)).toEqual(['In 3DOpens a copy in Game Studio', 'With AIOpens a copy in Agent', 'By handOpens a copy in Builder']);
  }
  expect(host.querySelector('#game-skybound .game-links > a[download="Skybound-Source.zip"]')).not.toBeNull();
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
    expect(shown[i].querySelector('h3')?.textContent).toBe(app.name);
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
