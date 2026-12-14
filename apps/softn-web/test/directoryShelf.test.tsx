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
  it('keeps examples available on demand after launching an app and hides the picker offline', async () => {
    const onOpen = vi.fn();
    vi.stubGlobal('fetch', vi.fn(async () => reply([])));
    const connection = vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(true);
    try {
      act(() => root.render(<Launcher apps={[]} running={[{ id: '1', name: 'Notes' }]} onOpenUrl={onOpen}
        onOpenFile={vi.fn()} onOpenFolder={vi.fn()} onOpenCached={vi.fn()} onRemove={vi.fn()}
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
      onOpenCached={vi.fn()} onRemove={vi.fn()} onExportData={vi.fn()} onImportData={vi.fn()} onAdoptData={vi.fn()} />));
    await settle();
    const cards = Array.from(container.querySelectorAll('.softn-starter'));
    expect(cards).toHaveLength(3);
    for (const card of cards) act(() => card.querySelector('button')!.click());
    expect(onOpen.mock.calls).toEqual([['/examples/Maple-Shrine.softn'], ['/examples/TrailPack.softn'], ['/examples/RatioBar.softn']]);
    const links = cards.map(card => new URL(card.querySelector('a')!.href));
    expect(links.map(url => url.port)).toEqual(['1425', '1423', '1422']);
    expect(links[0].searchParams.get('example')).toBe('maple-shrine');
    for (const index of [1, 2]) expect(links[index].searchParams.get('open')).toBe(onOpen.mock.calls[index][0]);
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
      expect(container.querySelector('[aria-label="Run Fieldnotes"]')).toBeTruthy();
      changeConnection(false);
      expect(container.querySelector('[aria-label="Run Fieldnotes"]')).toBeNull();
      changeConnection(true);
      await settle();
      expect(container.querySelector('[aria-label="Run second"]')).toBeTruthy();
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
    const run = container.querySelector<HTMLButtonElement>('[aria-label="Run Fieldnotes"]')!;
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
    expect(container.querySelector('[aria-label="Run unsafe"]')).toBeNull();
    expect(container.querySelector('[aria-label="Run offsite"]')).toBeNull();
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
          onRemove={vi.fn()}
          onExportData={vi.fn()}
          onImportData={vi.fn()}
          onAdoptData={vi.fn()}
          onOpenUrl={vi.fn()}
        />
      )
    );
    await settle();
    expect(container.textContent).toContain('The directory is unavailable');
    expect(container.querySelector('.softn-launcher-open')).toBeTruthy();
    act(() => container.querySelector<HTMLButtonElement>('[title="Back to Notes"]')!.click());
    expect(onResume).toHaveBeenCalledWith('running');
    act(() =>
      [...container.querySelectorAll('button')]
        .find((button) => button.textContent === 'Retry directory')!
        .click()
    );
    await settle();
    expect(container.querySelector('[aria-label="Run Fieldnotes"]')).toBeTruthy();
    expect(container.textContent).not.toContain('The directory is unavailable');
  });

  it('keeps an empty catalogue distinct from a failed request', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => reply([]))
    );
    act(() => root.render(<DirectoryShelf onOpen={vi.fn()} />));
    await settle();
    expect(container.textContent).toContain('No published apps yet');
    expect(container.textContent).not.toContain('Retry directory');
    // This runtime is on its standalone Vite origin. Relative product links
    // there looped back to the runtime instead of opening the selected editor.
    const links = [...container.querySelectorAll('a')];
    const href = (name: string) => links.find(a => a.textContent?.startsWith(name))?.getAttribute('href');
    expect(href('Create with Agent')).toBe('http://localhost:1423');
    expect(href('Open Game Studio')).toBe('http://localhost:1425/game/');
    expect(href('Open Builder')).toBe('http://localhost:1422');
    expect(href('Publish an app')).toBe('http://localhost:1421/publish');
    expect(href('Browse all apps')).toBe('http://localhost:1421/apps');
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
    expect(container.querySelector('[aria-label="Run Fieldnotes"]')).toBeTruthy();
    expect(container.querySelector('[aria-label="Run stale"]')).toBeNull();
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
          onRemove={vi.fn()}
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
