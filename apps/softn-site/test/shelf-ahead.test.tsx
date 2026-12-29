// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { AppCard } from '../src/lib/api';

const listApps = vi.fn();
vi.mock('../src/lib/api', async () => ({
  ...(await vi.importActual<typeof import('../src/lib/api')>('../src/lib/api')),
  listApps: (...args: unknown[]) => listApps(...args),
}));
import { Featured } from '../src/components/directory/AppCard';
import { listApps as ask } from '../src/lib/api';
import { SHELF, shelfAhead, useFeaturedShelf } from '../src/components/directory/featured';
import { SHELF_URL } from '../src/prerender';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const card = (slug: string, kind = 'image') => ({
  slug, name: slug, description: 'Does a thing', author: 'SoftN', category: 'games', tags: [], runs: 3, primary: '#336699',
  thumbnail: `/api/apps/${slug}/thumbnail?v=1`, thumbnailKind: kind, rating: { average: 4, count: 2 }, external: null, urls: { page: `/app/${slug}` },
}) as unknown as AppCard;

let pictures: HTMLImageElement[];
let host: HTMLElement;
let root: Root;
beforeEach(() => {
  localStorage.clear();
  listApps.mockReset();
  pictures = [];
  vi.stubGlobal('Image', function () {
    const picture = document.createElement('img');
    pictures.push(picture);
    return picture;
  });
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

function Shelf() {
  const { featured } = useFeaturedShelf({ remember: true });
  return featured ? <Featured apps={featured} categories={[]} /> : <p>Waiting</p>;
}

it('the shelf asked for ahead is the one the page draws, and its first picture is already on its way in the same size', async () => {
  listApps.mockResolvedValue({ items: ['maple', 'amber', 'cedar'].map((slug) => card(slug)) });
  shelfAhead();
  await act(async () => {});
  expect(pictures).toHaveLength(1);
  await act(async () => root.render(<Shelf />));
  expect(listApps).toHaveBeenCalledTimes(1);
  const drawn = host.querySelector('.featured-lead img')!;
  for (const name of ['src', 'srcset', 'sizes', 'fetchpriority']) expect(pictures[0].getAttribute(name), name).toBe(drawn.getAttribute(name));
  // Only the first: a page come back to asks for the shelf as it is now.
  await act(async () => root.render(<Shelf key="again" />));
  expect(listApps).toHaveBeenCalledTimes(2);
});

it('asks at the address the page is sent with', async () => {
  const { listApps: real } = await vi.importActual<{ listApps: typeof ask }>('../src/lib/api');
  const fetched = vi.fn(async (_url: string) => new Response(JSON.stringify({ ok: true, apps: [], page: 1, perPage: 12, total: 0, pages: 1, sort: 'runs' })));
  vi.stubGlobal('fetch', fetched);
  await real(SHELF);
  expect(fetched.mock.calls.map(([url]) => url)).toEqual([SHELF_URL]);
});

it('fetches no picture for a shelf that is not drawn, and a directory that is down is not an error of its own', async () => {
  listApps.mockResolvedValueOnce({ items: [card('maple')] });
  shelfAhead();
  await act(async () => {});
  listApps.mockResolvedValueOnce({ items: ['maple', 'amber', 'cedar'].map((slug) => card(slug, 'placeholder')) });
  shelfAhead();
  await act(async () => {});
  expect(pictures).toHaveLength(0);
  listApps.mockRejectedValueOnce(new Error('down'));
  shelfAhead();
  await act(async () => root.render(<Shelf />));
  expect(host.textContent).toBe('');
});

it('the page waits for the answer that names the picture, and only for a moment', async () => {
  vi.useFakeTimers();
  let answer!: (list: { items: AppCard[] }) => void;
  listApps.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
  const taken: string[] = [];
  const asked = shelfAhead();
  void asked(50).then(() => taken.push('without it'));
  await vi.advanceTimersByTimeAsync(49);
  expect(taken).toEqual([]);
  await vi.advanceTimersByTimeAsync(1);
  expect(taken).toEqual(['without it']);
  void asked(50).then(() => taken.push(`with ${pictures.length} picture`));
  answer({ items: ['maple', 'amber', 'cedar'].map((slug) => card(slug)) });
  await vi.advanceTimersByTimeAsync(0);
  expect(taken).toEqual(['without it', 'with 1 picture']);
  vi.useRealTimers();
});
