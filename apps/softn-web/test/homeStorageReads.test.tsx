/** @vitest-environment jsdom */
/**
 * Home asks of every build on every card whether it holds data, as it draws.
 * Each question walked every key in storage, and an older build was asked up
 * to six times: with 36 builds and 488 keys a drawing made 64,416 reads of a
 * key's name (about 130 ms here). Every key's name is read once a drawing now,
 * and each build is asked once; what the cards say is as it was.
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Launcher } from '../src/components/Launcher';
import { currentBuildId, type CachedApp } from '../src/lib/appCache';

vi.mock('../src/components/DirectoryShelf', () => ({ DirectoryShelf: () => null }));

let root: Root;
let container: HTMLDivElement;

beforeEach(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  localStorage.clear();
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.restoreAllMocks();
  localStorage.clear();
});

const origin = (app: number, build: number): string => `${app}${build}`.padStart(64, 'a');

/** Builds of four apps, three each: the newest of each used, the two before it used too. */
function library(): CachedApp[] {
  const apps: CachedApp[] = [];
  let opened = 1_000_000;
  for (let app = 0; app < 4; app++) {
    for (let build = 0; build < 3; build++) {
      const id = origin(app, build);
      apps.push({ id: `id-${app}-${build}`, name: `App ${app}`, version: `1.0.${build}`, origin: id, bundleData: new Uint8Array(1), cachedAt: opened, lastOpened: opened-- } as CachedApp);
      localStorage.setItem(`xdb:${id}:notes`, JSON.stringify([{ id: 'n1', text: 'mine' }]));
      localStorage.setItem(`xdb:${id}::collections`, '["notes"]');
      localStorage.setItem(`softn:${id}:save`, '1');
    }
  }
  for (let i = 0; i < 40; i++) localStorage.setItem(`unrelated-${i}`, 'v');
  return apps;
}

describe('Home, drawing a card for each saved app', () => {
  it('combines offline and game filters, excluding stale and installing apps, and restores all results', () => {
    const offline = { ready: true, build: currentBuildId(), at: Date.now(), features: ['engine:lite'] };
    const records = library();
    const apps = [
      { ...records[0], offline, name: 'Notes' },
      { ...records[3], offline: { ...offline, build: 'old-release' }, name: 'Garden', gameStudio: true },
      { ...records[6], offline, name: 'Racer', gameStudio: true },
      { ...records[9], name: 'Untested' },
    ];
    const draw = (installing = new Set<string>()) => act(() => root.render(
      <Launcher apps={apps} installing={installing} onOpenFile={vi.fn()} onOpenFolder={vi.fn()} onOpenCached={vi.fn()}
        onRemove={vi.fn()} onChange={vi.fn()} onRemoveAll={vi.fn()} onExportData={vi.fn()} onImportData={vi.fn()} onAdoptData={vi.fn()} />
    ));
    const names = () => [...container.querySelectorAll('.softn-launcher-card-name')].map(item => item.textContent);
    const click = (selector: string) => act(() => container.querySelector<HTMLButtonElement>(selector)!.click());
    draw(new Set([apps[2].id]));
    click('.softn-library-offline');
    expect(names()).toEqual(['Notes']);
    expect(container.querySelector<HTMLButtonElement>('.softn-launcher-section-action--danger')!.disabled).toBe(true);
    click('.softn-library-games');
    expect(names()).toEqual([]);
    expect(container.querySelector('.softn-launcher-no-results')?.textContent).toContain('No saved games are ready');
    draw();
    expect(names()).toEqual(['Racer']);
    draw(new Set([apps[2].id]));
    click('.softn-launcher-no-results button');
    expect(names()).toHaveLength(4);
    expect(container.querySelector('.softn-library-offline')?.getAttribute('aria-pressed')).toBe('false');
    expect(document.activeElement).toBe(container.querySelector('.softn-library-search'));
  });

  it('is one landmark called Your apps, and leaves engine names to the title of Offline ready', () => {
    const [app] = library();
    const offline = { ready: true, build: currentBuildId(), at: Date.now(), features: ['engine:lite', 'engine:full'] };
    act(() => root.render(
      <Launcher apps={[{ ...app, format: 'web', offline }]} onOpenFile={vi.fn()} onOpenFolder={vi.fn()} onOpenCached={vi.fn()}
        onRemove={vi.fn()} onChange={vi.fn()} onExportData={vi.fn()} onImportData={vi.fn()} onAdoptData={vi.fn()} />
    ));
    const main = container.querySelectorAll('main');
    expect(main).toHaveLength(1);
    expect([main[0].id, main[0].tabIndex, container.querySelector('#' + main[0].getAttribute('aria-labelledby'))?.textContent])
      .toEqual(['softn-workspace', -1, 'Your apps']);
    expect([...main[0].querySelectorAll('h2')].map(h => h.textContent)).toContain('Saved on this device');
    const saved = main[0].querySelector('.softn-launcher-card')!;
    expect(saved.textContent).not.toMatch(/engine|JavaScript|Web app|Classic/);
    expect(saved.querySelector('.softn-launcher-offline')?.getAttribute('title')).toMatch(/Saved with it: Lite JavaScript \+ Full engine\.$/);
  });

  it('keeps a game and a same-titled app separate, including earlier versions and filters', () => {
    const [current, old, other] = library();
    const game = { ...old, gameStudio: true };
    const open = vi.fn();
    act(() => root.render(
      <Launcher apps={[current, game, other]} onOpenFile={vi.fn()} onOpenFolder={vi.fn()} onOpenCached={open}
        onRemove={vi.fn()} onChange={vi.fn()} onExportData={vi.fn()} onImportData={vi.fn()} onAdoptData={vi.fn()} />
    ));
    expect(container.querySelectorAll('.softn-launcher-card')).toHaveLength(2);
    expect(container.querySelectorAll('.softn-launcher-chip')).toHaveLength(1);
    act(() => container.querySelector<HTMLButtonElement>('.softn-library-games')!.click());
    expect(container.querySelector('.softn-launcher-chip')).toBeNull();
    act(() => container.querySelector<HTMLButtonElement>('.softn-launcher-card-open')!.click());
    expect(open).toHaveBeenCalledWith(game);
  });

  it('resumes the running game by tab id, separately from opening its saved copy', () => {
    const resume = vi.fn();
    const open = vi.fn();
    const game = { ...library()[0], name: 'Amber Run', format: 'web' as const, gameStudio: true };
    act(() => root.render(
      <Launcher apps={[game]} running={[{ id: 'running', name: game.name, gameStudio: true }]}
        onResume={resume} onOpenFile={vi.fn()} onOpenFolder={vi.fn()} onOpenCached={open}
        onRemove={vi.fn()} onChange={vi.fn()} onExportData={vi.fn()} onImportData={vi.fn()} onAdoptData={vi.fn()} />
    ));
    const button = container.querySelector<HTMLButtonElement>('.softn-launcher-run-open')!;
    expect(button.textContent).toContain('Resume');
    act(() => button.click());
    expect(resume).toHaveBeenCalledWith('running');
    expect(open).not.toHaveBeenCalled();
  });

  it('filters games without changing launch targets, and resets after the last game is removed', () => {
    const game = { ...library()[0], name: 'Amber Run', format: 'web' as const, gameStudio: true };
    const app = { ...library()[3], name: 'Notes', format: 'web' as const };
    const open = vi.fn();
    const render = (apps: CachedApp[]) => act(() => root.render(
      <Launcher apps={apps} onOpenFile={vi.fn()} onOpenFolder={vi.fn()} onOpenCached={open}
        onRemove={vi.fn()} onChange={vi.fn()} onRemoveAll={vi.fn()} onExportData={vi.fn()} onImportData={vi.fn()} onAdoptData={vi.fn()} />
    ));
    render([game, app]);
    const toggle = container.querySelector<HTMLButtonElement>('.softn-library-games')!;
    expect(container.querySelectorAll('.softn-launcher-card')).toHaveLength(2);
    act(() => toggle.click());
    expect(toggle.getAttribute('aria-pressed')).toBe('true');
    expect(container.querySelectorAll('.softn-launcher-card')).toHaveLength(1);
    expect(container.querySelector('.softn-launcher-card-meta')?.textContent).toContain('Game');
    expect(container.querySelector<HTMLButtonElement>('.softn-launcher-section-action--danger')!.disabled).toBe(true);
    act(() => container.querySelector<HTMLButtonElement>('[aria-label="Play Amber Run"]')!.click());
    expect(open).toHaveBeenCalledWith(game);
    render([app]);
    expect(container.querySelector('.softn-library-games')).toBeNull();
    expect(container.querySelector<HTMLButtonElement>('.softn-launcher-section-action--danger')!.disabled).toBe(false);
    render([game, app]);
    expect(container.querySelectorAll('.softn-launcher-card')).toHaveLength(2);
  });

  it('reads each stored key once a drawing, and says the same of each build', () => {
    const apps = library();
    const noop = () => {};
    const draw = () =>
      root.render(
        <Launcher apps={apps} installing={new Set()} running={[]} onOpenFile={noop} onOpenFolder={noop} onOpenCached={noop} onRemove={noop} onChange={vi.fn()} onExportData={noop} onImportData={noop} onAdoptData={noop} />
      );
    act(() => draw());
    const names = vi.spyOn(Object.getPrototypeOf(localStorage) as Storage, 'key');
    act(() => draw());
    expect(names.mock.calls.length).toBeLessThanOrEqual(localStorage.length);

    // What the cards say: every build here holds data of its own, so each has
    // its export, each older build says so, and nothing offers to bring data forward.
    expect(container.querySelectorAll('.softn-launcher-card')).toHaveLength(4);
    const exports = [...container.querySelectorAll<HTMLButtonElement>('[aria-label^="More for"]')].filter((more) => {
      act(() => more.click());
      return [...more.parentElement!.querySelectorAll('[role="menuitem"]')].some((item) => item.textContent?.startsWith('Export data'));
    });
    expect(exports).toHaveLength(4);
    expect([...container.querySelectorAll('.softn-launcher-chip > button:first-child')].map((b) => b.textContent?.endsWith(' · has data'))).toEqual(Array(8).fill(true));
    expect(container.querySelector('.softn-launcher-adopt')).toBeNull();
  });

  it('still offers an older build’s data to a newer one that holds nothing of its own', () => {
    const apps = library();
    // The newest build of App 0 was opened and never used.
    for (const key of Object.keys(localStorage)) if (key.includes(origin(0, 0))) localStorage.removeItem(key);
    const noop = () => {};
    act(() =>
      root.render(
        <Launcher apps={apps} installing={new Set()} running={[]} onOpenFile={noop} onOpenFolder={noop} onOpenCached={noop} onRemove={noop} onChange={vi.fn()} onExportData={noop} onImportData={noop} onAdoptData={noop} />
      )
    );
    const offers = [...container.querySelectorAll('.softn-launcher-adopt')].map((b) => b.textContent);
    expect(offers).toEqual(['Bring my data forward from v1.0.1']);
  });
});
