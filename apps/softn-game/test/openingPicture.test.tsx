// @vitest-environment jsdom
import { act, createRef } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Vector3, type InstancedMesh, type Object3D, type PerspectiveCamera } from 'three';
import { createLandscape, createProject, followDefaults, landscapeHeight, makeNode, type FollowMode, type GameProject } from '@softn/game';
import { agentCover } from '../src/agentCover';
import { Viewport, type Stage } from '../src/Viewport';
import { stubBrowser } from './editorHarness';

/** What is given to the renderer: heights of objects and trees, and the lens. */
let pictures: { shown: Record<string, number>; trees: number[]; tile: number; eye: number[]; aspect: number }[] = [];
let size = [0, 0];
vi.mock('../src/softwarePreview', () => ({ softwarePreview: () => ({
  setSize(width: number, height: number) { size = [width, height]; }, dispose() {},
  render(scene: Object3D, camera: PerspectiveCamera) {
    const picture = { shown: {} as Record<string, number>, trees: [] as number[], tile: Infinity, eye: camera.position.toArray(), aspect: size[0] / size[1] };
    scene.traverse(o => {
      if (o.name === 'Trees') {
        const { instanceMatrix: { array }, count, position } = o as InstancedMesh;
        for (let i = 0; i < count; i++) picture.trees.push(array[16 * i + 5]);
        picture.tile = Math.min(picture.tile, position.distanceTo(new Vector3(camera.position.x, position.y, camera.position.z)));
      }
      if (o.userData.nodeId) picture.shown[o.userData.nodeId] = o.visible ? o.scale.y : 0;
    });
    pictures.push(picture);
  },
}) }));

beforeEach(() => {
  pictures = [];
  stubBrowser();
  const context = { createLinearGradient: () => ({ addColorStop() {} }), fillRect() {}, fillText() {}, drawImage() {} };
  HTMLCanvasElement.prototype.getContext = ((kind: string) => kind === '2d' ? context : null) as never;
  HTMLCanvasElement.prototype.toDataURL = () => 'data:image/jpeg;base64,AAAA';
  HTMLCanvasElement.prototype.toBlob = done => done(null);
  vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(1200);
  vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(800);
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

/** The camera was saved far from where it stands once it follows the player. */
const game = (mode: FollowMode | undefined, more: Partial<GameProject> = {}): GameProject => ({ ...createProject('Opening'), nodes: [
  makeNode('fox', 'hero', { role: 'player', position: [30, 0, 0], rotation: [0, 180, 0] }), makeNode('box', 'wall', { position: [30, 1, 4], scale: [6, 3, .5] })],
camera: { position: [0, 3, 8], target: [0, 1, 0], fov: 50, follow: mode && followDefaults[mode] }, ...more });

/** The listing picture, taken from the open editor. */
async function listing(project: GameProject) {
  const root = createRoot(document.createElement('div')), nothing = () => {}, stage = { current: null as Stage | null };
  const kept: Parameters<typeof Viewport>[0]['kept'] = { current: undefined }, view = createRef() as Parameters<typeof Viewport>[0]['view'];
  await act(async () => root.render(<Viewport project={project} group={[]} tool="select"
    graphics={{ mode: 'software' }} setGraphics={nothing} onSelect={nothing} onCamera={nothing} onView={nothing} previewId="" kept={kept}
    onTransform={nothing} onMove={() => true} moveLight={() => true} grid={false} space="world" face={null} brush={null} setFace={nothing} view={view}
    onSelectBox={nothing} playArea={false} onPlayArea={nothing} placing={false} onPlace={nothing} stage={stage}/>));
  await vi.waitFor(() => expect(stage.current).toBeTruthy());
  pictures = [];
  await stage.current!.picture(640, 400);
  const [picture] = pictures;
  await act(async () => root.unmount());
  return picture;
}
const cover = (project: GameProject) => { agentCover(project); return Promise.resolve(pictures.pop()!); };

for (const [name, take] of [['listing picture', listing], ['agent cover', cover]] as const) {
  it('shows how the game opens in the ' + name, async () => {
    const behind = await take(game('behind'));
    expect(behind.eye).toEqual([30, 2, 7]);
    expect(behind.shown).toEqual({ hero: 1, wall: 0 });
    expect(behind.aspect).toBe(1.6);
    const inside = await take(game('first-person'));
    expect(inside.eye[0]).toBe(30);
    expect(inside.shown).toEqual({ hero: 0, wall: 3 });
    const fixed = await take(game(undefined));
    expect(fixed.eye).toEqual([0, 3, 8]);
    expect(fixed.shown).toEqual({ hero: 1, wall: 3 });

    // The land around the player, and not around the camera as it was saved.
    const landscape = { ...createLandscape('autumn', 37), trees: 48, clearing: 0, focus: 'camera' as const }, at = [400, landscapeHeight(landscape, 400, 0), 0] as [number, number, number];
    const land = await take(game('behind', { landscape, nodes: [makeNode('fox', 'hero', { role: 'player', position: at, rotation: [0, 180, 0] })] }));
    expect(land.trees.length).toBeGreaterThan(48);
    expect(land.tile).toBeLessThan(landscape.size);
  });
}
