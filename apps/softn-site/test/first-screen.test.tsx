/**
 * What a visitor meets first, on the front page and on the Apps page.
 *
 * The front page began under two bars of links, and the list under its shelf
 * of five apps began with the same five. The Apps page began with that shelf
 * too, so its list started below the first screen, and each app in it was a
 * picture with no visible way to run it until a mouse was over it. A phone
 * had the filters as five rows. When the directory was down the page said so
 * twice, once for the categories and once for the list, with a Retry each.
 *
 * Pinned here: one bar; the hero's box and its two places; the shelf's own choice; a list that leaves out
 * what the shelf shows; no shelf request on the Apps page; a Play link on
 * every row; the filters as fields; one notice for one failure.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { AppCard, Category } from '../src/lib/api';

const listApps = vi.fn();
const getCategories = vi.fn();
vi.mock('../src/lib/api', async () => {
  const actual = await vi.importActual<typeof import('../src/lib/api')>('../src/lib/api');
  return { ...actual, listApps: (...args: unknown[]) => listApps(...args), getCategories: (...args: unknown[]) => getCategories(...args) };
});

import App from '../src/App';
import { STUDIO_HREF, WEB_HREF } from '../src/lib/appUrls';
import { HomePage } from '../src/pages/HomePage';
import { DirectoryPage } from '../src/pages/DirectoryPage';
import { chooseShelf, shelfApps, Thumb } from '../src/components/directory/AppCard';
import { Picture } from '../src/components/home/Picture';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function card(slug: string, overrides: Partial<AppCard> = {}): AppCard {
  return {
    slug,
    name: slug[0].toUpperCase() + slug.slice(1),
    description: `What ${slug} does`,
    author: 'SoftN',
    category: 'games',
    tags: [],
    capabilities: [],
    storagePolicies: {},
    execution: 'main',
    version: 1,
    size: 1000,
    primary: null,
    thumbnail: '',
    thumbnailKind: 'placeholder',
    icon: null,
    runs: 0,
    launches: 0,
    remixes: 0,
    rating: { average: 0, count: 0 },
    comments: 0,
    parent: null,
    source: 'seed',
    external: null,
    createdAt: '2026-09-01T00:00:00Z',
    updatedAt: '2026-09-01T00:00:00Z',
    trusted: false,
    urls: { page: `/app/${slug}`, run: '', play: '', runtime: '', bundle: '', download: '', studio: '', builder: '', remix: '' },
    ...overrides,
  };
}

const GAMES: Category = { id: 'games', name: 'Games', description: '', emoji: '', status: 'approved', suggested: false, apps: 3 };
const reply = (items: AppCard[]) => ({ items, page: 1, perPage: 24, total: items.length, pages: 1, sort: 'trending' });

let container: HTMLElement;
let root: Root;

async function settle(): Promise<void> {
  for (let i = 0; i < 5; i++) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

const listed = (): string[] => [...container.querySelectorAll('.app-grid a.app-card-name')].map((a) => a.textContent ?? '');

beforeEach(() => {
  window.scrollTo = vi.fn();
  listApps.mockReset();
  getCategories.mockReset();
  getCategories.mockResolvedValue([]);
  localStorage.clear();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.restoreAllMocks();
});

describe('the front page', () => {
  const shelf = ['alpha', 'beta', 'gamma', 'delta', 'epsilon'].map((slug) => card(slug, { runs: 9 }));
  const others = ['zeta', 'eta', 'theta', 'iota'].map((slug) => card(slug));

  it('shows the app initial for a missing screenshot and loads a replacement URL', () => {
    const app = card('alpha', { thumbnailKind: 'image', thumbnail: '/old.png' });
    act(() => root.render(<Thumb app={app} />));
    act(() => { container.querySelector('img')!.dispatchEvent(new Event('error')); });
    expect(container.querySelector('.thumb-letter')?.textContent).toBe('A');
    act(() => root.render(<Thumb app={{ ...app, thumbnail: '/new.png' }} />));
    expect(container.querySelector('img')?.getAttribute('src')).toBe('/new.png');
  });

  it('tries the picture itself where its smaller copies cannot be had, and then the letter', () => {
    const app = card('alpha', { thumbnailKind: 'image', thumbnail: '/api/apps/alpha/thumbnail?v=1' });
    act(() => root.render(<Thumb app={app} />));
    const picture = () => container.querySelector('img');
    expect(picture()?.hasAttribute('srcset')).toBe(true);
    act(() => { picture()!.dispatchEvent(new Event('error')); });
    expect(picture()?.hasAttribute('srcset')).toBe(false);
    expect(picture()?.getAttribute('src')).toBe(app.thumbnail);
    act(() => { picture()!.dispatchEvent(new Event('error')); });
    expect(container.querySelector('.thumb-letter')?.textContent).toBe('A');
  });

  it('turns a wheel in the frame of a picture until it is there', () => {
    const app = card('alpha', { thumbnailKind: 'image', thumbnail: '/api/apps/alpha/thumbnail?v=1' });
    const frame = () => container.querySelector('.thumb')!;
    act(() => root.render(<Thumb app={app} />));
    expect(frame().hasAttribute('data-waiting')).toBe(true);
    act(() => { container.querySelector('img')!.dispatchEvent(new Event('load')); });
    expect(frame().hasAttribute('data-waiting')).toBe(false);
    act(() => root.render(<Thumb app={{ ...app, thumbnail: '/api/apps/alpha/thumbnail?v=2' }} />));
    expect(frame().hasAttribute('data-waiting')).toBe(true);
    act(() => root.render(<Thumb app={{ ...app, thumbnailKind: 'placeholder' }} />));
    expect(frame().hasAttribute('data-waiting')).toBe(false);
  });

  it('turns the wheel near the screen only, and not for a picture that cannot be had', () => {
    let seen: (entries: { isIntersecting: boolean }[]) => void = () => {};
    const disconnect = vi.fn();
    vi.stubGlobal('IntersectionObserver', class { constructor(told: typeof seen) { seen = told; } observe() {} disconnect = disconnect; });
    try {
      act(() => root.render(<Picture src="/far-down.webp" width={4} height={3} />));
      const frame = container.querySelector('.picture')!;
      const waits = [frame.hasAttribute('data-waiting')];
      for (const isIntersecting of [true, false, true]) {
        act(() => seen([{ isIntersecting }]));
        waits.push(frame.hasAttribute('data-waiting'));
      }
      expect(waits).toEqual([false, true, false, true]);
      disconnect.mockClear();
      act(() => { container.querySelector('img')!.dispatchEvent(new Event('error')); });
      expect([frame.hasAttribute('data-waiting'), disconnect.mock.calls.length]).toEqual([false, 1]);
      // The first picture of a page is on the screen: its wheel does not wait to be told so.
      act(() => root.render(<Thumb priority app={card('alpha', { thumbnailKind: 'image', thumbnail: '/first.png' })} />));
      expect(container.querySelector('.thumb')!.getAttribute('data-waiting')).toBe('already');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('turns no wheel for a picture that was there before the page was taken over', () => {
    const complete = vi.spyOn(HTMLImageElement.prototype, 'complete', 'get').mockReturnValue(true);
    const wide = vi.spyOn(HTMLImageElement.prototype, 'naturalWidth', 'get').mockReturnValue(640);
    act(() => root.render(<Thumb app={card('alpha', { thumbnailKind: 'image', thumbnail: '/there.png' })} />));
    expect(container.querySelector('.thumb')!.hasAttribute('data-waiting')).toBe(false);
    // Gone wrong before that: complete, and nothing of it to see.
    wide.mockReturnValue(0);
    act(() => root.render(<Thumb key="other" app={card('beta', { thumbnailKind: 'image', thumbnail: '/not-there.png' })} />));
    expect(container.querySelector('.thumb')!.hasAttribute('data-waiting')).toBe(true);
    complete.mockRestore();
    wide.mockRestore();
  });

  it('has one bar, and the first screen’s own places to go', async () => {
    listApps.mockResolvedValue(reply([]));
    window.history.replaceState({}, '', '/');
    act(() => root.render(<App />));
    await settle();

    expect(container.querySelectorAll('nav[aria-label="SoftN"]')).toHaveLength(1);
    const hero = container.querySelector('#top')!;
    expect([...hero.querySelectorAll<HTMLAnchorElement>('.hero-copy :is(a, button)')].map((a) => [a.textContent, a.getAttribute('href')])).toEqual([
      ['Build it', STUDIO_HREF],
      ['Packing list', null],
      ['Invoice maker', null],
      ['Lantern game', null],
      ['Browse apps', '/apps'],
      ['Open a file', WEB_HREF],
    ]);
    // Each place on the page that a link names is there.
    for (const link of container.querySelectorAll<HTMLAnchorElement>('#main a[href^="#"]')) {
      expect(container.querySelector(link.hash), link.hash).not.toBeNull();
    }
    // With no shelf to show, a game that comes with the site stands in its place.
    expect(hero.querySelector('.hero-shelf .game-poster')?.getAttribute('aria-label')).toBe('Play Skybound');
  });

  it('lists more apps under the shelf, not the shelf’s own again', async () => {
    listApps.mockImplementation(async (params: { sort?: string }) => reply(params.sort === 'runs' ? shelf : [...shelf, ...others]));
    act(() => root.render(<HomePage categories={[]} categoriesError={null} onRetryCategories={() => {}} />));
    await settle();

    const onShelf = [...container.querySelectorAll('.hero-shelf a.featured-name')].map((a) => a.textContent);
    expect(onShelf).toEqual(['Alpha', 'Beta', 'Gamma', 'Delta', 'Epsilon']);
    expect(listed()).toEqual(['Zeta', 'Eta', 'Theta', 'Iota']);
    // Asked for enough that the list is still full once the shelf's apps are out of it.
    const asked = listApps.mock.calls.map(([params]) => params as { sort?: string; perPage?: number }).find((p) => p.sort === 'trending');
    expect(asked?.perPage).toBe(9);
  });

  it('leads with apps chosen by hand, of different kinds, and ranks the rest', () => {
    const directory = ['alpha', 'customer-service', 'beta', 'outerstead', 'gamma', 'potato-peeler'].map((slug, i) => card(slug, { runs: 60 - i * 10 }));
    expect(chooseShelf(directory).map((a) => a.slug)).toEqual(['outerstead', 'potato-peeler', 'customer-service', 'alpha', 'beta']);
    // A directory of somebody's own has none of them, and is ranked as it was.
    expect(chooseShelf(others.concat(shelf)).map((a) => a.slug)).toEqual(['alpha', 'beta', 'gamma', 'delta', 'epsilon']);
  });

  it('says what an app is under its name, and not who made it', async () => {
    const listed = [
      card('outerstead', { description: 'Turnkey' }), card('customer-service'),
      card('alpha', { runs: 5, subcategory: 'arcade' }), card('beta', { runs: 4 }), card('gamma', { runs: 3, category: 'gone' }),
    ];
    listApps.mockImplementation(async () => reply(listed));
    const kinds: Category = { ...GAMES, emoji: '🎮', subcategories: [{ id: 'games/arcade', slug: 'arcade', parent: 'games', name: 'Arcade', description: '', emoji: '🕹️', status: 'core', suggested: false, apps: 1 }] };
    act(() => root.render(<HomePage categories={[kinds]} categoriesError={null} onRetryCategories={() => {}} />));
    await settle();
    expect([...container.querySelectorAll('.hero-shelf .featured-body')].map((body) => [...body.children].map((line) => line.textContent))).toEqual([
      ['Outerstead', 'A strategy game: keep four settlers alive on a far world'],
      ['Customer-service', 'Support tickets'],
      ['Alpha', 'Arcade'],
      ['Beta', 'Games'],
      ['Gamma', ''],
    ]);
    expect(container.querySelector('.hero-shelf')!.textContent).not.toContain('SoftN');
    expect(container.querySelector('#main, .hero')!.parentElement!.textContent).not.toMatch(/\p{Extended_Pictographic}/u);
  });

  it('names the author in a list only where there is more than one', async () => {
    const authors = () => [...container.querySelectorAll('.app-grid .app-card-author')].map((a) => a.textContent);
    const show = async (list: AppCard[]) => {
      listApps.mockImplementation(async (params: { sort?: string }) => reply(params.sort === 'runs' ? shelf : list));
      act(() => root.unmount());
      root = createRoot(container);
      act(() => root.render(<HomePage categories={[]} categoriesError={null} onRetryCategories={() => {}} />));
      await settle();
    };
    await show(others);
    expect(authors()).toEqual([]);
    await show([...others.slice(0, 3), card('kappa', { author: 'Sam' })]);
    expect(authors()).toEqual(['SoftN', 'SoftN', 'SoftN', 'Sam']);
    // One app is a list whose authors are all the same, too, and there the name says something.
    await show([card('kappa', { author: 'Sam' })]);
    expect(authors()).toEqual(['Sam']);
  });

  it('is one row, with the Apps page for the rest: no tabs to sort it and no categories', async () => {
    listApps.mockImplementation(async () => reply([...shelf, ...others, card('lambda'), card('mu'), card('nu')]));
    act(() => root.render(<HomePage categories={[GAMES]} categoriesError={null} onRetryCategories={() => {}} />));
    await settle();
    expect(listed()).toHaveLength(4);
    expect(container.querySelector('#directory :is(.tabs, .pills)')).toBeNull();
    expect(container.querySelector('#directory .band-head-row a')!.getAttribute('href')).toBe('/apps');
  });

  it('keeps the list whole in a directory too small to have three more', async () => {
    const four = shelf.slice(0, 4);
    listApps.mockImplementation(async () => reply(four));
    act(() => root.render(<HomePage categories={[]} categoriesError={null} onRetryCategories={() => {}} />));
    await settle();
    // Four apps make a shelf of three; one more is not a list.
    expect(shelfApps(four).map((a) => a.slug)).toEqual(['alpha', 'beta', 'gamma']);
    expect(listed()).toEqual(['Alpha', 'Beta', 'Gamma', 'Delta']);
  });

  it('says one thing, with one Retry for both, when the directory is down', async () => {
    listApps.mockRejectedValue(new Error('The directory is not available on this host.'));
    const onRetryCategories = vi.fn();
    act(() => root.render(<HomePage categories={[]} categoriesError="The directory is not available on this host." onRetryCategories={onRetryCategories} />));
    await settle();

    expect(container.textContent).toContain('This list could not be loaded');
    expect(container.textContent).not.toContain('Categories could not be loaded');
    const retries = [...container.querySelectorAll('button')].filter((b) => b.textContent === 'Retry');
    expect(retries).toHaveLength(1);
    const calls = listApps.mock.calls.length;
    retries[0].focus();
    act(() => retries[0].click());
    // The notice and its button are gone while it asks again; a keyboard goes on from the list's heading.
    expect(document.activeElement?.id).toBe('directory-heading');
    await settle();
    expect(onRetryCategories).toHaveBeenCalledTimes(1);
    expect(listApps.mock.calls.length).toBeGreaterThan(calls);
  });
});

describe('the Apps page', () => {
  function mount(search = '', props: { categories?: Category[]; categoriesError?: string | null; onRetryCategories?: () => void } = {}): void {
    window.history.replaceState({}, '', `/apps${search}`);
    act(() => {
      root.render(
        <DirectoryPage
          route={{ path: '/apps', query: new URLSearchParams(search) }}
          categories={props.categories ?? []}
          categoriesError={props.categoriesError ?? null}
          onRetryCategories={props.onRetryCategories ?? (() => {})}
        />,
      );
    });
  }

  it('is the list, with no shelf in front of it and a way to run each app on its row', async () => {
    listApps.mockResolvedValue(reply([card('alpha', { runs: 3 }), card('beta', { author: 'Sam', source: 'upload' })]));
    mount('', { categories: [GAMES] });
    await settle();

    expect(listApps.mock.calls.some(([params]) => (params as { sort?: string }).sort === 'runs')).toBe(false);
    expect(container.querySelector('.featured')).toBeNull();
    const rows = [...container.querySelectorAll('.app-card')];
    expect(rows).toHaveLength(2);
    for (const row of rows) {
      // Play is a link of the row itself, not a child of its picture, and it is there without a pointer over it.
      const play = row.querySelector(':scope > a.app-card-play');
      expect(play?.getAttribute('aria-label')).toMatch(/^Play /);
      expect(play?.textContent).toBe('Play');
    }
    // What a visitor decides on, and nothing that says nothing: no count of zero.
    expect(rows[0].querySelector('.app-card-meta')?.textContent).toContain('3 runs');
    expect(rows[1].querySelector('.app-card-meta')?.textContent).not.toMatch(/\b0\b/);
    expect(rows[1].querySelector('.app-card-meta')?.textContent).toContain('Sam');
    // An app that ships with the site and is by SoftN says SoftN once.
    expect(rows[0].querySelector('.app-card-author')?.textContent?.trim()).toBe('SoftN');
  });

  it('keeps what an app asks for behind one button, in plain words, and it filters the same list', async () => {
    listApps.mockResolvedValue(reply([card('alpha')]));
    mount();
    await settle();

    const button = container.querySelector<HTMLButtonElement>('.directory-filter-button')!;
    expect(button.getAttribute('aria-expanded')).toBe('false');
    expect(container.querySelector('.pill-cap')).toBeNull();
    act(() => button.click());
    expect(button.getAttribute('aria-expanded')).toBe('true');
    const offered = [...container.querySelectorAll<HTMLButtonElement>('.directory-panel button')];
    expect(offered.map((b) => b.textContent)).toEqual([
      'Runs on your device', 'Has its own server', 'Asks for no permissions', 'Does not ask for the internet', 'Shares scores or notes',
    ]);
    act(() => offered[4].click());
    expect(window.location.search).toBe('?cap=storage');
  });

  it('says how many filters are on without the panel open, and names each with a way to remove it', async () => {
    listApps.mockResolvedValue(reply([card('alpha')]));
    mount('?cap=nonet&hosting=browser');
    await settle();
    const button = container.querySelector<HTMLButtonElement>('.directory-filter-button')!;
    expect(button.textContent).toBe('Filters2 on');
    expect([...container.querySelectorAll('[aria-label="Active filters"] a[aria-label]')].map((a) => a.getAttribute('aria-label'))).toEqual([
      'Remove Runs on your device', 'Remove Does not ask for the internet',
    ]);
    act(() => button.click());
    expect(container.querySelector('.pill-cap.on')?.textContent).toBe('Does not ask for the internet');
  });

  it.each([
    ['cap=worker', { cap: 'worker' }, 'Runs its script in the background'],
    ['hosting=hybrid', { hosting: 'hybrid' }, 'Runs on a server or your device'],
    ['hosting=backend', { hosting: 'backend' }, 'Includes a backend'],
  ])('still answers an address with %s, which no button offers', async (query, asked, name) => {
    listApps.mockResolvedValue(reply([card('alpha')]));
    mount(`?${query}`);
    await settle();
    expect(listApps.mock.lastCall?.[0]).toMatchObject(asked);
    expect(container.querySelector(`[aria-label="Remove ${name}"]`)?.getAttribute('href')).toBe('/apps');
  });

  it('says one thing, with one Retry for both, when the directory is down', async () => {
    listApps.mockRejectedValue(new Error('The directory is not available on this host.'));
    const onRetryCategories = vi.fn();
    mount('', { categoriesError: 'The directory is not available on this host.', onRetryCategories });
    await settle();

    expect(container.querySelector('[role="alert"]')?.textContent).toContain('Could not load the apps');
    expect(container.textContent).not.toContain('Categories could not be loaded');
    const retries = [...container.querySelectorAll('button')].filter((b) => /^Retry/.test(b.textContent ?? ''));
    expect(retries).toHaveLength(1);
    act(() => retries[0].click());
    await settle();
    expect(onRetryCategories).toHaveBeenCalledTimes(1);
  });

  it('still says the categories are missing when the list itself loaded', async () => {
    listApps.mockResolvedValue(reply([card('alpha')]));
    mount('', { categoriesError: 'The directory answered 500.' });
    await settle();
    expect(container.textContent).toContain('Categories could not be loaded');
    expect(listed()).toEqual(['Alpha']);
  });
});
