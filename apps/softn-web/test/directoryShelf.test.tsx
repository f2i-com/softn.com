/** @vitest-environment jsdom */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DirectoryShelf } from '../src/components/DirectoryShelf';
import { Launcher } from '../src/components/Launcher';

let root: Root;
let container: HTMLDivElement;
const card = (slug = 'fieldnotes') => ({
  slug,
  name: slug === 'fieldnotes' ? 'Fieldnotes' : slug,
  description: 'A small workspace',
  urls: { bundle: `/api/apps/${slug}/bundle.softn` },
  external: null,
  thumbnail: '',
});
const reply = (apps: unknown[]) => ({
  ok: true,
  status: 200,
  text: async (): Promise<string> =>
    JSON.stringify({ ok: true, apps, total: apps.length, pages: 1, page: 1, perPage: 6 }),
});
async function settle() {
  await act(async () => {
    await vi.dynamicImportSettled();
  });
}
beforeEach(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

describe('runtime directory integration', () => {
  it('takes the small copy of a picture where the directory has one, and any other as it is', async () => {
    const pictures: Record<string, { thumbnail: string; thumbnailKind: string }> = {
      drawn: { thumbnail: '/api/apps/drawn/thumbnail?v=3', thumbnailKind: 'image' },
      icon: { thumbnail: '/api/apps/icon/icon.svg', thumbnailKind: 'icon' },
    };
    vi.stubGlobal('fetch', vi.fn(async () => reply(Object.entries(pictures).map(([slug, picture]) => ({ ...card(slug), ...picture })))));
    act(() => root.render(<DirectoryShelf onOpen={vi.fn()} />));
    await settle();
    const [drawn, icon] = Array.from(container.querySelectorAll<HTMLImageElement>('.softn-explore-picture img'));
    expect(drawn.getAttribute('srcset')).toMatch(/w=200 200w, .*w=320 320w, /);
    expect(drawn.sizes).toBe('88px');
    expect(new URL(drawn.src).pathname).toBe('/api/apps/drawn/thumbnail');
    expect(icon.hasAttribute('srcset')).toBe(false);
    // A wheel until it is there; without its copies the picture itself, and without that the letter.
    const frame = drawn.parentElement!;
    const now = () => frame.querySelector('img');
    expect([frame.hasAttribute('data-waiting'), frame.textContent]).toEqual([true, '']);
    act(() => { drawn.dispatchEvent(new Event('error')); });
    expect(now()?.hasAttribute('srcset')).toBe(false);
    act(() => { now()!.dispatchEvent(new Event('load')); });
    expect([frame.hasAttribute('data-waiting'), frame.textContent]).toEqual([false, '']);
    act(() => { now()!.dispatchEvent(new Event('error')); });
    expect([now(), frame.hasAttribute('data-waiting'), frame.textContent]).toEqual([null, false, 'D']);
  });

  it('keeps examples available on demand after launching an app and hides the picker offline', async () => {
    const onOpen = vi.fn();
    vi.stubGlobal('fetch', vi.fn(async () => reply([])));
    const connection = vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(true);
    try {
      act(() => root.render(<Launcher apps={[]} running={[{ id: '1', name: 'Notes' }]} onOpenUrl={onOpen}
        onOpenFile={vi.fn()} onOpenFolder={vi.fn()} onOpenCached={vi.fn()} onRemove={vi.fn()} onChange={vi.fn()}
        onExportData={vi.fn()} onImportData={vi.fn()} onAdoptData={vi.fn()} />));
      await settle();
      const toggle = container.querySelector<HTMLButtonElement>('.softn-library-examples button')!;
      expect(toggle.getAttribute('aria-expanded')).toBe('false');
      expect(container.querySelector('.softn-starter')).toBeNull();
      act(() => toggle.click());
      await settle();
      expect(toggle.getAttribute('aria-expanded')).toBe('true');
      expect(container.querySelectorAll('.softn-starter')).toHaveLength(3);
      act(() => container.querySelector<HTMLButtonElement>('[aria-label="Run Trail Pack"]')!.click());
      expect(onOpen).toHaveBeenCalledWith('/examples/TrailPack.softn');
      connection.mockReturnValue(false);
      act(() => window.dispatchEvent(new Event('offline')));
      expect(container.querySelector('.softn-library-examples')).toBeNull();
      expect(container.querySelector('.softn-launcher-run-open')?.textContent).toContain('Notes');
    } finally {
      connection.mockRestore();
    }
  });

  it('opens starter bundles within Runtime and links to the matching projects on all three editors', async () => {
    const onOpen = vi.fn();
    vi.stubGlobal('fetch', vi.fn(async () => reply([])));
    act(() => root.render(<Launcher apps={[]} onOpenUrl={onOpen} onOpenFile={vi.fn()} onOpenFolder={vi.fn()}
      onOpenCached={vi.fn()} onRemove={vi.fn()} onChange={vi.fn()} onExportData={vi.fn()} onImportData={vi.fn()} onAdoptData={vi.fn()} />));
    await settle();
    const cards = Array.from(container.querySelectorAll('.softn-starter'));
    expect(cards).toHaveLength(3);
    for (const card of cards) act(() => card.querySelector('button')!.click());
    expect(onOpen.mock.calls).toEqual([['/examples/Maple-Shrine.softn'], ['/examples/TrailPack.softn'], ['/examples/RatioBar.softn']]);
    const ways = cards.map(card => {
      act(() => card.querySelector<HTMLButtonElement>('.softn-starter-change-btn')!.click());
      return [...card.querySelectorAll<HTMLAnchorElement>('a[role="menuitem"]')].map(a => [a.firstChild!.textContent, new URL(a.href)] as const);
    });
    expect(ways.map(all => all.map(([label, url]) => label + ' ' + url.port))).toEqual([
      ['In 3D 1425', 'With AI 1423', 'By hand 1422'], ['With AI 1423', 'By hand 1422'], ['With AI 1423', 'By hand 1422']]);
    expect([...ways[0][0][1].searchParams]).toEqual([['example', 'maple-shrine']]);
    // Nothing else: Builder asked for its preview alone shows no code, and nothing to change.
    for (const [index, all] of ways.entries()) for (const [label, url] of all) {
      if (label !== 'In 3D') expect([...url.searchParams]).toEqual([['open', onOpen.mock.calls[index][0]]]);
    }
    const offline = vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(false);
    act(() => window.dispatchEvent(new Event('offline')));
    expect(container.querySelector('.softn-starter')).toBeNull();
    expect(container.querySelector('.softn-launcher-open')).not.toBeNull();
    offline.mockRestore();
  });

  it('waits for a connection and refreshes the shelf when it comes back', async () => {
    const connection = vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(false);
    const fetch = vi.fn().mockResolvedValueOnce(reply([card()])).mockResolvedValueOnce(reply([card('second')]));
    vi.stubGlobal('fetch', fetch);
    const changeConnection = (online: boolean) => {
      connection.mockReturnValue(online);
      act(() => window.dispatchEvent(new Event(online ? 'online' : 'offline')));
    };
    try {
      act(() => root.render(<DirectoryShelf onOpen={vi.fn()} />));
      expect(container.querySelector('[role="status"]')?.textContent).toContain('offline');
      expect(fetch).not.toHaveBeenCalled();
      changeConnection(true);
      await settle();
      expect(container.querySelector('[aria-label="Play Fieldnotes"]')).toBeTruthy();
      changeConnection(false);
      expect(container.querySelector('[aria-label="Play Fieldnotes"]')).toBeNull();
      changeConnection(true);
      await settle();
      expect(container.querySelector('[aria-label="Play second"]')).toBeTruthy();
      expect(fetch).toHaveBeenCalledTimes(2);
    } finally {
      connection.mockRestore();
    }
  });

  it('opens a listed bundle through the runtime callback without navigation', async () => {
    const fetch = vi.fn(async (_url: string, _init?: RequestInit) => reply([card()]));
    vi.stubGlobal('fetch', fetch);
    const onOpen = vi.fn();
    const location = window.location.href;
    act(() => root.render(<DirectoryShelf onOpen={onOpen} />));
    await settle();
    const run = container.querySelector<HTMLButtonElement>('[aria-label="Play Fieldnotes"]')!;
    expect(run).toBeTruthy();
    act(() => run.click());
    expect(onOpen).toHaveBeenCalledWith(
      `${window.location.origin}/api/apps/fieldnotes/bundle.softn`
    );
    expect(window.location.href).toBe(location);
    expect(fetch.mock.calls[0][0]).toContain('/api/apps?');
    expect(container.querySelector('[aria-label="About Fieldnotes"]')?.getAttribute('href')).toBe(
      'http://localhost:1421/app/fieldnotes'
    );
  });

  it('keeps linked apps as native external links and refuses unsafe destinations', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        reply([
          {
            ...card('linked'),
            external: { url: 'https://example.com/app' },
            urls: { bundle: null },
          },
          { ...card('unsafe'), external: { url: 'javascript:alert(1)' } },
          { ...card('offsite'), urls: { bundle: 'https://example.com/private.softn' } },
        ])
      )
    );
    const onOpen = vi.fn();
    act(() => root.render(<DirectoryShelf onOpen={onOpen} />));
    await settle();
    const link = container.querySelector<HTMLAnchorElement>(
      '[aria-label="Open linked in a new tab"]'
    )!;
    expect(link.href).toBe('https://example.com/app');
    expect(link.target).toBe('_blank');
    expect(link.rel).toContain('noopener');
    expect(container.querySelector('[aria-label="Play unsafe"]')).toBeNull();
    expect(container.querySelector('[aria-label="Play offsite"]')).toBeNull();
    expect(onOpen).not.toHaveBeenCalled();
  });

  it('keeps file and running-app controls usable when the directory fails, then retries', async () => {
    let directoryCalls = 0;
    const fetch = vi.fn(async () => {
      directoryCalls += 1;
      if (directoryCalls === 1) throw new Error('offline');
      return reply([card()]);
    });
    vi.stubGlobal('fetch', fetch);
    const onResume = vi.fn();
    act(() =>
      root.render(
        <Launcher
          apps={[]}
          running={[{ id: 'running', name: 'Notes' }]}
          onResume={onResume}
          onOpenFile={vi.fn()}
          onOpenFolder={vi.fn()}
          onOpenCached={vi.fn()}
          onRemove={vi.fn()} onChange={vi.fn()}
          onExportData={vi.fn()}
          onImportData={vi.fn()}
          onAdoptData={vi.fn()}
          onOpenUrl={vi.fn()}
        />
      )
    );
    await settle();
    expect(container.textContent).toContain('The apps couldn’t be loaded.');
    expect(container.querySelector('.softn-launcher-open')).toBeTruthy();
    act(() => container.querySelector<HTMLButtonElement>('[title="Back to Notes"]')!.click());
    expect(onResume).toHaveBeenCalledWith('running');
    act(() =>
      [...container.querySelectorAll('button')]
        .find((button) => button.textContent === 'Try again')!
        .click()
    );
    await settle();
    expect(container.querySelector('[aria-label="Play Fieldnotes"]')).toBeTruthy();
    expect(container.textContent).not.toContain('The apps couldn’t be loaded.');
  });

  it('keeps an empty catalogue distinct from a failed request', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => reply([]))
    );
    act(() => root.render(<DirectoryShelf onOpen={vi.fn()} />));
    await settle();
    expect(container.textContent).toContain('No published apps yet');
    expect(container.textContent).not.toContain('Try again');
    // This runtime is on its standalone Vite origin. Relative product links
    // there looped back to the runtime instead of opening the selected editor.
    const links = [...container.querySelectorAll('a')];
    const href = (name: string) => links.find(a => (a.getAttribute('aria-label') ?? a.textContent)?.startsWith(name))?.getAttribute('href');
    expect(href('Make an app with AI')).toBe('http://localhost:1423');
    expect(href('Make a game')).toBe('http://localhost:1425/game/');
    expect(href('Make an app by hand')).toBe('http://localhost:1422');
    expect(href('Publish an app')).toBe('http://localhost:1421/publish');
    expect(href('Browse all apps')).toBe('http://localhost:1421/apps');
  });

  it('draws nothing it would push down the page afterwards', async () => {
    let answer!: (value: ReturnType<typeof reply>) => void;
    vi.stubGlobal('fetch', vi.fn(() => new Promise((resolve) => { answer = resolve; })));
    // Each time a part of the page is added: with something under it already, that something moved.
    const moved: string[] = [];
    const seen = new MutationObserver((changes) => {
      for (const { addedNodes, nextSibling } of changes)
        for (const node of addedNodes) if (node instanceof HTMLElement && nextSibling instanceof HTMLElement) moved.push(`${nextSibling.className} by ${node.className}`);
    });
    seen.observe(container, { childList: true, subtree: true });
    act(() => root.render(<Launcher apps={[]} onOpenUrl={vi.fn()} onOpenFile={vi.fn()} onOpenFolder={vi.fn()} onChange={vi.fn()}
      onOpenCached={vi.fn()} onRemove={vi.fn()} onExportData={vi.fn()} onImportData={vi.fn()} onAdoptData={vi.fn()} />));
    await settle();
    expect(container.querySelectorAll('.softn-starter')).toHaveLength(3);
    expect(container.querySelector('.softn-explore')?.textContent).toContain('Loading apps…');
    expect(container.querySelector('.softn-explore-create')).toBeNull();
    await act(async () => answer(reply([card()])));
    await settle();
    expect(container.querySelector('.softn-explore-card')).not.toBeNull();
    expect(container.querySelector('.softn-explore-create')).not.toBeNull();
    seen.disconnect();
    expect(moved).toEqual([]);
  });

  it('says Play for everything in the directory, as its own pages do', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => reply([{ ...card('Hopper'), category: 'games' }, { ...card('Ledger'), category: 'business' }])));
    act(() => root.render(<DirectoryShelf onOpen={vi.fn()} />));
    await settle();
    expect([...container.querySelectorAll('.softn-explore-card-actions button')].map(b => [b.textContent, b.getAttribute('aria-label')]))
      .toEqual([['Play', 'Play Hopper'], ['Play', 'Play Ledger']]);
  });

  it('aborts disposed shelves and ignores late replies after a fresh mount', async () => {
    let finishOld!: (value: ReturnType<typeof reply>) => void;
    const fetch = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finishOld = resolve;
          })
      )
      .mockResolvedValue(reply([card()]));
    vi.stubGlobal('fetch', fetch);
    act(() => root.render(<DirectoryShelf key="old" onOpen={vi.fn()} />));
    await settle();
    const signal = fetch.mock.calls[0][1].signal as AbortSignal;
    act(() => root.render(<DirectoryShelf key="new" onOpen={vi.fn()} />));
    await settle();
    expect(signal.aborted).toBe(true);
    await act(async () => {
      finishOld(reply([card('stale')]));
    });
    expect(container.querySelector('[aria-label="Play Fieldnotes"]')).toBeTruthy();
    expect(container.querySelector('[aria-label="Play stale"]')).toBeNull();
  });
});

describe('an app on Home whose manifest description is not text', () => {
  it('is drawn without it, and Home is still drawn', async () => {
    // A manifest's description is written by the bundle's author; one written
    // as `{ "en": "…" }` threw while Home was drawn, and the whole runtime went
    // blank, again on every reload, because the record kept it.
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(reply([])));
    const odd = {
      id: 'odd',
      name: 'Odd',
      version: '1.0.0',
      description: { en: 'An app' } as unknown as string,
      bundleData: new Uint8Array(),
      cachedAt: 1,
      lastOpened: 1,
    };
    act(() =>
      root.render(
        <Launcher
          apps={[odd]}
          onOpenFile={vi.fn()}
          onOpenFolder={vi.fn()}
          onOpenCached={vi.fn()}
          onRemove={vi.fn()} onChange={vi.fn()}
          onExportData={vi.fn()}
          onImportData={vi.fn()}
          onAdoptData={vi.fn()}
        />
      )
    );
    await settle();
    expect(container.textContent).toContain('Odd');
    expect(container.querySelector('.softn-launcher-card-desc')).toBeNull();
  });
});
