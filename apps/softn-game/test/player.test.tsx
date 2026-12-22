// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { createProject } from '@softn/game';
import { Player } from '../src/Player';
import { PreviewId } from '../src/projectState';

const mount = vi.hoisted(() => vi.fn());
vi.mock('@softn/container/mount', () => ({ mountSoftNContainer: mount }));
vi.mock('@softn/runtime-shell/containerHost', () => ({ hostedContainerOptions: () => ({}) }));
vi.mock('../src/bundle', () => ({ playFiles: () => ({}) }));

afterEach(() => {
  mount.mockReset();
  vi.unstubAllGlobals();
});

it('pauses a booting gallery demo and resumes the same worker without using the open project database', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const handle = { shadowRoot: document.createDocumentFragment(), setActive: vi.fn(), dispose: vi.fn() };
  const canvas = document.createElement('canvas');
  canvas.id = 'view';
  const release = vi.fn();
  canvas.addEventListener('softn:pause', release);
  handle.shadowRoot.append(canvas);
  let finish!: (value: typeof handle) => void;
  mount.mockReturnValueOnce(new Promise(resolve => { finish = resolve; })).mockResolvedValue(handle);
  const game = createProject();
  game.backend = { language: 'js', code: 'export function handle() {}', schema: '' };
  const render = async (paused: boolean, temporary = true) => {
    await act(async () => root.render(<PreviewId.Provider value={'a'.repeat(32)}>
      <Player project={game} temporary={temporary} paused={paused} />
    </PreviewId.Provider>));
  };
  try {
    await render(false);
    await render(true);
    await act(async () => finish(handle));
    expect(mount.mock.calls[0][1]).toMatchObject({ persistStorage: false });
    expect(mount.mock.calls[0][1]).not.toHaveProperty('storagePrefix');
    expect(handle.setActive).toHaveBeenLastCalledWith(false);
    expect(release).toHaveBeenCalledBefore(handle.setActive);
    await render(false);
    expect(handle.setActive).toHaveBeenLastCalledWith(true);
    expect(document.activeElement).toBe(host.querySelector('.game-host'));
    await render(true);
    expect(release).toHaveBeenCalledTimes(2);
    await render(false);
    expect(handle.setActive.mock.calls).toEqual([[false], [true], [false], [true]]);
    expect(mount).toHaveBeenCalledTimes(1);
    expect(handle.dispose).not.toHaveBeenCalled();
    await render(false, false);
    expect(handle.dispose).toHaveBeenCalledOnce();
    expect(mount.mock.calls[1][1]).toMatchObject({ persistStorage: true, appId: 'game-preview-' + 'a'.repeat(32) });
  } finally {
    act(() => root.unmount());
    host.remove();
  }
});

it('gives the keys back to a game that paused itself, and leaves alone what has the focus in it', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  const pause = document.createElement('button');
  document.body.append(pause, host);
  const root = createRoot(host);
  let handle!: { shadowRoot: ShadowRoot; setActive: ReturnType<typeof vi.fn>; dispose: ReturnType<typeof vi.fn> };
  let view!: HTMLCanvasElement;
  mount.mockImplementation(async (box: HTMLElement) => {
    const page = box.appendChild(document.createElement('div'));
    page.tabIndex = -1;
    view = Object.assign(document.createElement('canvas'), { id: 'view', tabIndex: 0 });
    view.dataset.gameState = 'playing';
    // As a game answers: it pauses, and stays awake.
    view.addEventListener('softn:game-pause', () => { view.dataset.gameState = 'paused'; });
    view.addEventListener('softn:game-resume', () => { view.dataset.gameState = 'playing'; });
    const shadowRoot = page.attachShadow({ mode: 'open' });
    shadowRoot.append(view);
    return handle = { shadowRoot, setActive: vi.fn(), dispose: vi.fn() };
  });
  const project = createProject();
  const render = (paused: boolean) => act(async () => root.render(<Player project={project} paused={paused} />));
  try {
    await render(false);
    pause.focus();
    await render(true);
    // Paused, and not put to sleep: that would move the focus by itself.
    expect(view.dataset.gameState).toBe('paused');
    expect(handle.setActive).not.toHaveBeenCalledWith(false);
    expect(document.activeElement).toBe(pause);
    await render(false);
    expect(document.activeElement).toBe(host.querySelector('.game-host'));
    // Resumed by the game's own button, whose focus is in it already.
    await render(true);
    view.focus();
    await render(false);
    expect(handle.shadowRoot.activeElement).toBe(view);
  } finally {
    act(() => root.unmount());
    host.remove();
    pause.remove();
  }
});

it('clears a failed preview when a new project starts in the same player',async()=>{
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);
  const host=document.createElement('div');
  const root=createRoot(host);
  const handle={shadowRoot:document.createDocumentFragment(),setActive:vi.fn(),dispose:vi.fn()};
  let finish!:(handle:unknown)=>void;
  mount.mockRejectedValueOnce(new Error('Invalid scene'))
    .mockReturnValueOnce(new Promise(resolve=>{finish=resolve;}));
  try {
    await act(async()=>root.render(<Player project={createProject('Broken')} />));
    expect(host.textContent).toContain('Invalid scene');
    await act(async()=>root.render(<Player project={createProject('Working')} />));
    expect(host.querySelector('.play-view')!.textContent).toBe('Starting ZIPP…');
    await act(async()=>finish(handle));
    expect(host.querySelector('.play-view')!.textContent).toBe('');
  } finally {act(()=>root.unmount());}
});
