import { afterEach, describe, expect, it, vi } from 'vitest';
import { Mesh, type BufferGeometry, type Material } from 'three';
import { Game, GameScene, createProject, createShader, makeNode, validateProject, type GameHooks } from '@softn/game';
import { glassReef } from '../../../examples/game-studio/Glass-Reef';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function mesh(scene: GameScene, id: string): Mesh<BufferGeometry, Material> {
  const object = scene.objects.get(id);
  if (!(object instanceof Mesh)) throw new Error('Missing mesh ' + id);
  return object;
}

describe('Glass Reef', () => {
  it('uses real keyboard input to centre the lens, collect three pearls, win and replay', async () => {
    const project = glassReef();
    const url = 'data:text/javascript;charset=utf-8,' + encodeURIComponent(project.code!);
    const hooks: GameHooks = await import(/* @vite-ignore */ url);
    const hud = { score: { textContent: '' }, message: { textContent: '' } };
    vi.stubGlobal('document', { getElementById: (id: string) => hud[id as keyof typeof hud] ?? null });
    const game = new Game(project,hooks);
    const step = (frames: number, key?: string) => {
      if (key) game.keys.add(key);
      for (let i=0; i<frames; i++) game.step(1/60);
      if (key) game.keys.delete(key);
    };
    try {
      game.camera.aspect = 16/9;
      game.restart();
      expect(hud.score.textContent).toBe('0 / 3');
      expect(hud.message.textContent).toContain('Centre the lens');
      const lens = mesh(game,'lens'), grip = mesh(game,'lens-Grip');
      const start = lens.position.clone(), handleOffset = grip.position.clone().sub(start);
      const fish = mesh(game,'fish0-Body'), fishStart = fish.position.clone();
      const bubble = mesh(game,'bubble0'), bubbleStart = bubble.position.clone();
      // Centre each projected pearl, then wait for the dwell timer.
      const collect = (index: number) => {
        const pearl = mesh(game,'pearl'+index), glint = mesh(game,'shine'+index);
        expect(pearl.visible).toBe(true);
        expect(glint.visible).toBe(true);
        expect(grip.position.clone().sub(lens.position).distanceTo(handleOffset)).toBeLessThan(1e-6);
        step(24);
        expect(pearl.visible).toBe(false);
        expect(glint.visible).toBe(false);
        expect(hud.score.textContent).toBe((index+1)+' / 3');
      };
      step(56,'a');
      step(15,'s');
      expect(hud.score.textContent).toBe('0 / 3');
      expect(fish.position).not.toEqual(fishStart);
      expect(bubble.position).not.toEqual(bubbleStart);
      collect(0);
      expect(hud.message.textContent).toContain('Pearl collected');
      step(51,'arrowup');
      step(64,'arrowright');
      collect(1);
      step(47,'d');
      step(56,'s');
      collect(2);
      expect(hud.message.textContent).toContain('Reef complete!');
      game.restart();
      expect(hud.score.textContent).toBe('0 / 3');
      expect(hud.message.textContent).toContain('Centre the lens');
      expect(lens.position).toEqual(start);
      expect(fish.position).toEqual(fishStart);
      for (let i=0; i<3; i++) {
        expect(mesh(game,'pearl'+i).visible).toBe(true);
        expect(mesh(game,'shine'+i).visible).toBe(true);
      }
      step(56,'a');
      step(15,'s');
      collect(0);
    } finally { game.dispose(); }
  });

  it('shares the lens sphere with pearls while retaining independent materials and custom meshes', () => {
    const project = glassReef();
    expect(project.sharePrimitives).toBe(true);
    const scene = new GameScene(project);
    const sphere = mesh(scene,'lens').geometry;
    const dispose = vi.spyOn(sphere,'dispose');
    try {
      const pearls = [mesh(scene,'pearl0'),mesh(scene,'pearl1')];
      for (const pearl of pearls) expect(pearl.geometry).toBe(sphere);
      expect(pearls[0].material).not.toBe(pearls[1].material);
      expect(pearls[0].material).not.toBe(mesh(scene,'lens').material);
      expect(mesh(scene,'lens-rim').geometry).not.toBe(mesh(scene,'lens-seal').geometry);
      expect(mesh(scene,'lens-Grip').geometry).not.toBe(sphere);
    } finally { scene.dispose(); }
    expect(dispose).toHaveBeenCalledTimes(1);
  });
});

describe('primitive geometry ownership', () => {
  const first = makeNode('box','first'), second = makeNode('box','second');
  const project = { ...createProject(), nodes:[first,second] };

  it('opts in per scene, retains shared buffers on removal and replacement, then releases them on opt-out', () => {
    expect(() => validateProject({ ...project,sharePrimitives:'yes' })).toThrow(/project/);
    const scene = new GameScene(project);
    try {
      const old = mesh(scene,first.id).geometry;
      expect(old).not.toBe(mesh(scene,second.id).geometry);
      const disposeOld = vi.spyOn(old,'dispose');
      const shared = { ...project,sharePrimitives:true };
      scene.sync(shared);
      expect(disposeOld).toHaveBeenCalledTimes(1);
      const a = mesh(scene,first.id), b = mesh(scene,second.id);
      expect(a.geometry).toBe(b.geometry);
      const release = vi.spyOn(a.geometry,'dispose');
      const remove = vi.spyOn(a.material,'dispose'), replace = vi.spyOn(b.material,'dispose');
      scene.sync({ ...shared,nodes:[second] });
      expect(scene.objects.has(first.id)).toBe(false);
      expect(remove).toHaveBeenCalledTimes(1);
      expect(mesh(scene,second.id)).toBe(b);
      expect(release).not.toHaveBeenCalled();
      scene.sync({ ...shared,nodes:[{ ...second,color:'#123456' }] });
      expect(replace).toHaveBeenCalledTimes(1);
      expect(mesh(scene,second.id).material).not.toBe(b.material);
      expect(mesh(scene,second.id).geometry).toBe(a.geometry);
      expect(release).not.toHaveBeenCalled();
      scene.sync({ ...project,sharePrimitives:false });
      expect(release).toHaveBeenCalledTimes(1);
      expect(mesh(scene,first.id).geometry).not.toBe(a.geometry);
      expect(mesh(scene,first.id).geometry).not.toBe(mesh(scene,second.id).geometry);
    } finally { scene.dispose(); }
  });

  it('keeps subdivided Water boxes separate from plain boxes and releases each layout once', () => {
    const shader = createShader('Water');
    const scene = new GameScene({ ...project,sharePrimitives:true,nodes:[
      first,second,makeNode('box','pond',{ shader }),makeNode('box','lake',{ shader }),
    ] });
    const plain = mesh(scene,'first').geometry, water = mesh(scene,'pond').geometry;
    const disposePlain = vi.spyOn(plain,'dispose'), disposeWater = vi.spyOn(water,'dispose');
    try {
      expect(water).not.toBe(plain);
      expect(water.getAttribute('position').count).toBeGreaterThan(plain.getAttribute('position').count);
      expect(mesh(scene,'lake').geometry).toBe(water);
      expect(mesh(scene,'lake').material).not.toBe(mesh(scene,'pond').material);
    } finally { scene.dispose(); }
    expect(disposePlain).toHaveBeenCalledTimes(1);
    expect(disposeWater).toHaveBeenCalledTimes(1);
  });
});
