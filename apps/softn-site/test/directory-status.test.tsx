/**
 * The front page when one directory request fails and the others do not.
 *
 * Categories and the featured shelf are two requests. The page used to treat a
 * failed categories request as "the directory is down" and skip the apps, so an
 * optional taxonomy endpoint could make a working directory look empty. Pinned
 * here: the apps and their Play links are shown whatever the categories did,
 * and a shelf that could not be had is the last one this browser saw.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { AppCard } from '../src/lib/api';

const listApps = vi.fn();
vi.mock('../src/lib/api', async () => {
  const actual = await vi.importActual<typeof import('../src/lib/api')>('../src/lib/api');
  return { ...actual, listApps: (...args: unknown[]) => listApps(...args) };
});

import { HomePage } from '../src/pages/HomePage';
import { recallFeatured, rememberFeatured } from '../src/components/directory/featured';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function card(slug: string, overrides: Partial<AppCard> = {}): AppCard {
  return {
    slug,
    name: slug[0].toUpperCase() + slug.slice(1),
    description: '',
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
    runs: 3,
    launches: 4,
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

const page = (items: AppCard[]) => ({ items, page: 1, perPage: 8, total: items.length, pages: 1, sort: 'trending' });

let container: HTMLElement;
let root: Root;

function mount(props: { categoriesError: string | null; onRetryCategories?: () => void }): void {
  act(() => {
    root.render(<HomePage categories={[]} categoriesError={props.categoriesError} onRetryCategories={props.onRetryCategories ?? (() => {})} />);
  });
}

async function settle(): Promise<void> {
  // Let the mocked requests resolve and React commit what they returned.
  for (let i = 0; i < 4; i++) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

beforeEach(() => {
  listApps.mockReset();
  localStorage.clear();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe('the front page with the categories request failed', () => {
  it('still asks for and shows the apps, with their Play links', async () => {
    listApps.mockImplementation(async (params: { sort?: string }) => page(params.sort === 'runs' ? [card('notes'), card('snake'), card('pocket')] : []));
    mount({ categoriesError: 'The directory answered 500.' });
    await settle();

    expect(listApps).toHaveBeenCalled();
    expect(container.textContent).toContain('Notes');
    expect(container.textContent).toContain('Snake');
    expect(container.querySelectorAll('#directory .stage-names button')).toHaveLength(3);
    expect(container.querySelectorAll('#directory a[aria-label^="Play "]')).toHaveLength(1);
    // Without the categories the cards only go without their labels: there is nothing here to press for them.
    expect(container.textContent).not.toContain('Categories could not be loaded');
    expect(container.textContent).not.toContain('The directory is not answering');
  });
});

describe('the featured shelf during an outage', () => {
  it('shows the last shelf this browser saw, marked with when', async () => {
    rememberFeatured([card('pocket'), card('notes'), card('snake')], Date.UTC(2026, 8, 1));
    listApps.mockImplementation(async (params: { sort?: string }) => {
      if (params.sort === 'runs') throw new Error('offline');
      return page([]);
    });
    mount({ categoriesError: null });
    await settle();
    const shelf = container.querySelector('.hero-shelf');
    expect(shelf?.textContent).toContain('Pocket');
    expect(shelf?.textContent).toMatch(/not answering right now\. These apps are as they were on .*2026/);
  });

  it('remembers a live shelf and shows it unmarked', async () => {
    listApps.mockImplementation(async (params: { sort?: string }) => page(params.sort === 'runs' ? [card('pocket'), card('notes'), card('snake'), card('doom')] : []));
    mount({ categoriesError: null });
    await settle();
    expect(container.querySelector('.hero-shelf')?.textContent).not.toContain('as they were on');
    expect(recallFeatured()?.items.map((a) => a.slug)).toContain('pocket');
  });

  it('ignores a remembered shelf that does not parse', () => {
    localStorage.setItem('softn.site.featured', '{not json');
    expect(recallFeatured()).toBeNull();
    localStorage.setItem('softn.site.featured', JSON.stringify({ at: 'yesterday', items: [] }));
    expect(recallFeatured()).toBeNull();
  });
});
