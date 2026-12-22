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
