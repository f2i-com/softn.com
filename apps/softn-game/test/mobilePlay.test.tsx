// @vitest-environment jsdom
import { act, useLayoutEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { createProject, makeNode, type GameProject } from '@softn/game';
import { Player } from '../src/Player';
import { playFiles } from '../src/bundle';

const mount = vi.hoisted(() => vi.fn());
vi.mock('@softn/container/mount', () => ({ mountSoftNContainer: mount }));
vi.mock('@softn/runtime-shell/containerHost', () => ({ hostedContainerOptions: () => ({}) }));

afterEach(() => {
  mount.mockReset();
  vi.unstubAllGlobals();
});

function fixture(mobile: boolean) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: mobile && query === '(pointer: coarse)' }));
  const project: GameProject = {
    ...createProject('Harbour'),
    nodes: [makeNode('box', 'crate')],
    lights: [{ id: 'west', name: 'West', type: 'directional', position: [2, 5, 1], target: [0, 0, 0],
      color: '#ffffff', intensity: 1, shadow: true }],
    lens: { supersample: true }, bloom: 0.5, occlusion: 0.6, reflectionPlanes: 1,
    environment: { preset: 'studio', intensity: 1, rotation: 0, background: true },
    renderScale: 1, playQuality: 'full', code: 'export function start(game) { game.speed = 3; }',
  };
  const handle = { shadowRoot: document.createDocumentFragment(), setActive: vi.fn(), dispose: vi.fn() };
  const host = document.createElement('div');
  const root = createRoot(host);
  const editorMounted = vi.fn();
  function Editor() {
    useLayoutEffect(() => { editorMounted(); }, []);
    return null;
  }
  return { project, root, host, handle, editorMounted, Editor };
}

it.each([false, true])('uses a reduced mobile render profile before Play starts, gallery = %s', async temporary => {
  const { project, root, handle, editorMounted, Editor } = fixture(true);
  mount.mockResolvedValue(handle);
  const original = playFiles(project);
  try {
    await act(async () => root.render(<Player project={project} temporary={temporary} />));
    const { source, signal } = mount.mock.calls[0][1];
    const scene = JSON.parse(source['scene.json']);
    expect(scene).toMatchObject({ playQuality: 'performance', renderScale: 0.5, bloom: 0, occlusion: 0,
      reflectionPlanes: 0, lights: [{ id: 'west', shadow: false }] });
    expect(scene).not.toHaveProperty('lens');
    expect(scene).not.toHaveProperty('environment');
    expect(JSON.parse(source['studio-render.json']).post).toBe(false);
    expect(scene.nodes).toEqual(project.nodes);
    expect(source['game.js']).toBe(project.code);
    expect(playFiles(project)).toEqual(original);
    await act(async () => root.render(<Editor/>));
    expect(signal.aborted).toBe(true);
    expect(handle.dispose).toHaveBeenCalledOnce();
    expect(handle.dispose).toHaveBeenCalledBefore(editorMounted);
  } finally { act(() => root.unmount()); }
});

it('keeps desktop rendering settings and aborts a pending mount before the editor takes over', async () => {
  const { project, root, handle, editorMounted, Editor } = fixture(false);
  let finish!: (result: typeof handle) => void;
  mount.mockReturnValue(new Promise(resolve => { finish = resolve; }));
  try {
    await act(async () => root.render(<Player project={project}/>));
    const { source, signal } = mount.mock.calls[0][1];
    expect(source).toEqual(playFiles(project));
    const aborted = vi.fn();
    signal.addEventListener('abort', aborted);
    await act(async () => root.render(<Editor/>));
    expect(aborted).toHaveBeenCalledBefore(editorMounted);
    await act(async () => finish(handle));
    expect(handle.dispose).toHaveBeenCalledOnce();
  } finally { act(() => root.unmount()); }
});

it.each([
  ['Web page caused context loss and was blocked', true],
  ['Graphics startup failed. WebGL 2 or WebGPU is unavailable.', true],
  ['The game script could not be loaded', false],
] as const)('only offers graphics guidance for known rendering failures: %s', async (message, graphics) => {
  const { root, project, host } = fixture(true);
  mount.mockRejectedValue(new Error(message));
  try {
    await act(async () => root.render(<Player project={project} />));
    const text = host.querySelector('[role=alert]')?.textContent;
    expect(text).toContain(message);
    expect(text?.includes('Software 3D supports editing only.')).toBe(graphics);
  } finally { act(() => root.unmount()); }
});
