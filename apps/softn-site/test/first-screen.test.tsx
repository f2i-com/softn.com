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
import { WEB_HREF } from '../src/lib/appUrls';
import { HomePage } from '../src/pages/HomePage';
import { DirectoryPage } from '../src/pages/DirectoryPage';
import { AppGrid, chooseShelf, shelfApps, Thumb } from '../src/components/directory/AppCard';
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

/** The names under the picture on the first screen, which choose what it shows. */
const names = (): HTMLButtonElement[] => [...container.querySelectorAll<HTMLButtonElement>('.hero-shelf .stage-names button')];
const onStage = (): (string | null)[] => names().map((name) => name.textContent);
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
      ['Browse apps', '/apps'],
      ['Make your own', '#create'],
      ['Open a file', WEB_HREF],
    ]);
    // Each place on the page that a link names is there.
    for (const link of container.querySelectorAll<HTMLAnchorElement>('#main a[href^="#"]')) {
      expect(container.querySelector(link.hash), link.hash).not.toBeNull();
    }
    // With no shelf to show, games that come with the site stand in its place, and it says why.
    expect(onStage()).toEqual(['Skybound', 'Offshore', 'Snowcap Sprint', 'Dune Rally', 'Skyport']);
    expect(hero.querySelector('.hero-shelf-note')?.textContent).toMatch(/^No apps have been published here yet/);
  });

  it('asks once, for the apps chosen by hand before the most played, and shows the rest nowhere', async () => {
    listApps.mockResolvedValue(reply([...shelf, ...others]));
    act(() => root.render(<HomePage categories={[]} categoriesError={null} onRetryCategories={() => {}} />));
    await settle();
    expect(onStage()).toEqual(['Alpha', 'Beta', 'Gamma', 'Delta', 'Epsilon']);
    expect(listed()).toEqual([]);
    // The hand's apps may be far down the ranking, as new ones are.
    expect(listApps.mock.calls.map(([params]) => params)).toEqual([{ sort: 'runs', perPage: 12, first: ['powder-and-salt', 'cloverbrook', 'brewdesk-cafe-ops', 'job-invoice-management', 'the-keepsake-workshop'] }]);
  });

  it('leads with apps chosen by hand, of different kinds, and ranks the rest', () => {
    const directory = ['alpha', 'job-invoice-management', 'beta', 'powder-and-salt', 'gamma', 'cloverbrook'].map((slug, i) => card(slug, { runs: 60 - i * 10 }));
    expect(chooseShelf(directory).map((a) => a.slug)).toEqual(['powder-and-salt', 'cloverbrook', 'job-invoice-management', 'alpha', 'beta']);
    // A directory of somebody's own has none of them, and is ranked as it was.
    expect(chooseShelf(others.concat(shelf)).map((a) => a.slug)).toEqual(['alpha', 'beta', 'gamma', 'delta', 'epsilon']);
  });

  it('shows one app at a time, the one whose name is pressed, and asks for the other pictures later', async () => {
    vi.useFakeTimers();
    try {
      listApps.mockResolvedValue(reply(shelf.map((a) => ({ ...a, size: 2048, thumbnailKind: 'image' as const, thumbnail: `/api/apps/${a.slug}/thumbnail` }))));
      act(() => root.render(<HomePage categories={[GAMES]} categoriesError={null} onRetryCategories={() => {}} />));
      await settle();
      const pictures = () => [...container.querySelectorAll('.stage-view')].map((view) => [view.hasAttribute('data-on'), view.querySelectorAll('img').length]);
      const about = () => [container.querySelector('.stage-about p')!.textContent, ...[...container.querySelectorAll('.stage-about a')].map((a) => a.getAttribute('aria-label'))];
      expect(pictures()).toEqual([[true, 1], [false, 0], [false, 0], [false, 0], [false, 0]]);
      expect(about()).toEqual(['Games. One file, 2 KB', 'About it: Alpha', 'Play Alpha']);
      // Pressed before the others were asked for: its own picture comes at once.
      act(() => names()[2].click());
      expect(pictures()).toEqual([[false, 0], [false, 0], [true, 1], [false, 0], [false, 0]]);
      expect(about()).toEqual(['Games. One file, 2 KB', 'About it: Gamma', 'Play Gamma']);
      expect(names().map((b) => b.getAttribute('aria-pressed'))).toEqual(['false', 'false', 'true', 'false', 'false']);
      act(() => { vi.advanceTimersByTime(5000); });
      expect(pictures()).toEqual([[false, 1], [false, 1], [true, 1], [false, 1], [false, 1]]);
      // Only one Play to hear and to reach by keyboard. The pictures are for the pointer.
      expect([...container.querySelectorAll('.stage a[href]:not([tabindex="-1"])')].map((a) => a.textContent)).toEqual(['About it', 'Play']);
    } finally {
      vi.useRealTimers();
    }
  });

  it('says what an app is under its picture, and not who made it', async () => {
    const listed = [
      card('powder-and-salt', { description: 'Turnkey' }), card('job-invoice-management'),
      card('alpha', { runs: 5, subcategory: 'arcade' }), card('beta', { runs: 4 }), card('gamma', { runs: 3, category: 'gone' }),
    ];
    listApps.mockImplementation(async () => reply(listed));
    const kinds: Category = { ...GAMES, emoji: '🎮', subcategories: [{ id: 'games/arcade', slug: 'arcade', parent: 'games', name: 'Arcade', description: '', emoji: '🕹️', status: 'core', suggested: false, apps: 1 }] };
    act(() => root.render(<HomePage categories={[kinds]} categoriesError={null} onRetryCategories={() => {}} />));
    await settle();
    expect(names().map((name) => {
      act(() => name.click());
      return [name.textContent, container.querySelector('.stage-about p')!.textContent];
    })).toEqual([
      ['Powder-and-salt', 'A sailing adventure: five captains hold the pieces of one chart. One file, 1000 B'],
      ['Job-invoice-management', 'Quotes, jobs and invoices. One file, 1000 B'],
      ['Alpha', 'Arcade. One file, 1000 B'],
      ['Beta', 'Games. One file, 1000 B'],
      ['Gamma', 'One file, 1000 B'],
    ]);
    expect(container.querySelector('.hero-shelf')!.textContent).not.toContain('SoftN');
    expect(container.querySelector('#main, .hero')!.parentElement!.textContent).not.toMatch(/\p{Extended_Pictographic}/u);
  });

  it('names the author in a list only where there is more than one', () => {
    const authors = (list: AppCard[]) => {
      act(() => root.render(<AppGrid apps={list} categories={[]} />));
      return [...container.querySelectorAll('.app-grid .app-card-author')].map((a) => a.textContent);
    };
    expect(authors(others)).toEqual([]);
    expect(authors([...others.slice(0, 3), card('kappa', { author: 'Sam' })])).toEqual(['SoftN', 'SoftN', 'SoftN', 'Sam']);
    // One app is a list whose authors are all the same, too, and there the name says something.
    expect(authors([card('kappa', { author: 'Sam' })])).toEqual(['Sam']);
  });

  it('shows the apps of a directory too small to fill a shelf, under games that come with the site', async () => {
    listApps.mockResolvedValue(reply(shelf.slice(0, 2)));
    act(() => root.render(<HomePage categories={[]} categoriesError={null} onRetryCategories={() => {}} />));
    await settle();
    expect(onStage()).toHaveLength(5);
    expect(listed()).toEqual(['Alpha', 'Beta']);
    expect(container.querySelector('.hero-shelf-note')).toBeNull();
    // Four make a shelf of three.
    expect(shelfApps(shelf.slice(0, 4)).map((a) => a.slug)).toEqual(['alpha', 'beta', 'gamma']);
  });

  it('says one thing, with one way to try both again, when the directory is down', async () => {
    listApps.mockRejectedValue(new Error('The directory is not available on this host.'));
    const onRetryCategories = vi.fn();
    act(() => root.render(<HomePage categories={[]} categoriesError="The directory is not available on this host." onRetryCategories={onRetryCategories} />));
    await settle();

    expect(container.querySelector('.hero-shelf-note')?.textContent).toBe('The app directory is not answering right now. These games come with the site. Try again');
    expect(onStage()).toHaveLength(5);
    const again = [...container.querySelectorAll('button')].filter((b) => /again|retry/i.test(b.textContent ?? ''));
    expect(again).toHaveLength(1);
    listApps.mockResolvedValue(reply(shelf));
    again[0].focus();
    act(() => again[0].click());
    // The notice and its button go when it answers; a keyboard goes on from the shelf.
    expect(document.activeElement?.id).toBe('directory');
    await settle();
    expect(onRetryCategories).toHaveBeenCalledTimes(1);
    expect(container.querySelector('.hero-shelf-note')).toBeNull();
    expect(onStage()).toEqual(['Alpha', 'Beta', 'Gamma', 'Delta', 'Epsilon']);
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
    expect(container.querySelector('.stage')).toBeNull();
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
