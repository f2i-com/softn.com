// @vitest-environment jsdom
import { act, createRef } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { PerspectiveCamera } from 'three';
import { createProject, followDefaults, Game, makeNode, type GameProject } from '@softn/game';
import { Viewport } from '../src/Viewport';
import { HudOverlay, hudShapes, setHudPreview } from '../src/HudOverlay';
import { stubBrowser } from './editorHarness';

const width = 1200, height = 800;
beforeEach(() => {
  stubBrowser();
  HTMLCanvasElement.prototype.getContext = ((kind: string) => kind === '2d' ? {} : null) as never;
  vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(width);
  vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(height);
});
afterEach(() => {
  setHudPreview({ shape: 'wide' });
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const project: GameProject = { ...createProject('Phone'), nodes: [makeNode('box', 'hero', { role: 'player' })],
  hud: { items: [{ id: 'coins', kind: 'score', at: 'top-left' }] },
  camera: { position: [0, 3, 8], target: [0, 1, 0], fov: 50, follow: followDefaults.behind } };
const tan = (degrees: number) => Math.tan(degrees * Math.PI / 360);

it('shows in the frame of a screen what the game shows on that screen', async () => {
  const root = createRoot(document.createElement('div')), nothing = () => {}, onCamera = vi.fn();
  const kept: Parameters<typeof Viewport>[0]['kept'] = { current: undefined }, view = createRef() as Parameters<typeof Viewport>[0]['view'];
  const draw = () => act(async () => root.render(<Viewport project={project} group={[]} tool="select"
    graphics={{ mode: 'software' }} setGraphics={nothing} onSelect={nothing} onCamera={onCamera} onView={nothing} previewId="" kept={kept}
    onTransform={nothing} onMove={() => true} moveLight={() => true} grid={false} space="world" face={null} brush={null} setFace={nothing} view={view}
    onSelectBox={nothing} playArea={false} onPlayArea={nothing} placing={false} onPlace={nothing} stage={{ current: null }}/>));
  await draw();
  await vi.waitFor(() => expect(view.current).toBeTruthy());
  const saved = async () => {
    onCamera.mockClear();
    await act(async () => view.current!('Save camera'));
    return onCamera.mock.lastCall![0].fov;
  };
  // Leaving the viewport hands its camera over.
  const lens = async () => {
    await act(async () => root.render(null));
    const { fov } = kept.current!.camera as PerspectiveCamera;
    kept.current = undefined;
    await draw();
    return fov;
  };
  for (const shape of ['portrait', 'landscape', 'wide'] as const) {
    await act(async () => setHudPreview({ shape }));
    const screen = hudShapes[shape], game = new Game(project, {}, undefined, false, true);
    game.restart();
    game.camera.aspect = screen.width / screen.height;
    game.fitView();
    const share = Math.min(width / screen.width, height / screen.height) * .96 * screen.height / height;
    // Nobody wants the lens of a phone in the project.
    expect(await saved()).toBe(50);
    expect(tan(await lens()) * share, shape).toBeCloseTo(tan((game.camera as PerspectiveCamera).fov), 6);
    game.dispose();
  }
  await act(async () => setHudPreview({ shape: 'window' }));
  expect(await lens()).toBeCloseTo(50, 6);
  await act(async () => root.unmount());
});

it('shows on a phone the buttons that the game will have there', async () => {
  const host = document.createElement('div'), root = createRoot(host);
  const buttons = async (more: Partial<GameProject> = {}) => {
    await act(async () => root.render(<HudOverlay project={{ ...project, ...more }}/>));
    return [...host.querySelector('.hud-preview > div')!.shadowRoot!.querySelectorAll('.pad i')].map(b => b.textContent);
  };
  await act(async () => setHudPreview({ shape: 'portrait' }));
  expect(await buttons()).toEqual(['←', '↑', '↓', '→', 'Jump']);
  const lantern = makeNode('lantern', 'lantern', { interaction: { radius: 2, objective: 'light', message: '' } });
  expect(await buttons({ nodes: [...project.nodes, lantern] })).toEqual(['←', '↑', '↓', '→', 'Use', 'Jump']);
  expect(await buttons({ nodes: [...project.nodes, lantern], controls: { stick: true } })).toEqual(['Use', 'Jump']);
  await act(async () => root.unmount());
});
