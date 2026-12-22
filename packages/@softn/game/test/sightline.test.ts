import { describe, expect, it } from 'vitest';
import { Vector3, type InstancedMesh, type PerspectiveCamera } from 'three';
import { followDefaults, openingCamera, type CameraFollow, type FollowMode } from '../src/follow';
import { Game, type GameHooks } from '../src/game';
import { createGameCamera, frameCamera, GameScene } from '../src/scene';
import { createProject, makeNode, type GameNode, type GameProject } from '../src/project';
import { createLandscape, landscapeHeight } from '../src/terrain-field';

const hero = (fields: Partial<GameNode> = {}) => makeNode('fox', 'hero', { role: 'player', rotation: [0, 180, 0], ...fields });
function play(nodes: readonly GameNode[], follow: Partial<CameraFollow> & { mode: FollowMode } | null = { mode: 'behind' }, fields: Partial<GameProject> = {}, hooks: GameHooks = {}, headless = true) {
  const game = new Game({ ...createProject('Look'), radius: 400, nodes: [...nodes],
    camera: { position: [0, 2, 7], target: [0, 0.6, 0], fov: 50, follow: follow ? { ...followDefaults[follow.mode], smoothing: 0, ...follow } : undefined }, ...fields }, hooks, undefined, false, headless);
  game.restart();
  /** What a frame draws of an object: its height, or 0 when it is left out. */
  const drawn = (id: string) => {
    let size = 0;
    game.drawView(() => { const object = game.objects.get(id)!; size = object.visible ? object.scale.y : 0; });
    return size;
  };
  const run = (seconds: number, id: string) => {
    let size = 0;
    for (let i = 0; i < Math.round(seconds * 60); i++) { game.step(1 / 60); size = drawn(id); }
    return size;
  };
  return { game, drawn, run };
}

describe('what stands between the camera and the player', () => {
  it('goes away quickly, comes back when the way is free, and stays in the world', () => {
    const { game, run } = play([hero(), makeNode('box', 'wall', { position: [0, 1, 4], scale: [6, 3, 0.5] })]);
    const wall = game.objects.get('wall')!;
    expect(run(1 / 60, 'wall')).toBeGreaterThan(0.5);
    expect(run(0.25, 'wall')).toBe(0);
    // Left out of the picture alone.
    expect([wall.visible, wall.scale.toArray()]).toEqual([true, [6, 3, 0.5]]);
    wall.position.x = 40;
    expect(run(0.1, 'wall')).toBe(0);
    const coming = run(0.2, 'wall');
    expect(coming).toBeGreaterThan(0);
    expect(coming).toBeLessThan(3);
    expect(run(0.4, 'wall')).toBe(3);
    game.dispose();
  });

  it('shrinks what the player looks for, and never hides it', () => {
    const lantern = makeNode('lantern', 'lantern', { position: [0, 0, 1.6], interaction: { radius: 2.5, objective: 'light', message: 'Lit.' } });
    const { game, run, drawn } = play([hero(), lantern, makeNode('coin', 'coin', { role: 'pickup', position: [0, 0.8, 2.5], scale: [2, 2, 2] }), makeNode('box', 'wall', { position: [0, 1, 4], scale: [6, 3, 0.5] })]);
    // Their shapes are taken in bit by bit.
    run(2, 'wall');
    for (const [id, size] of [['lantern', 1 / 3], ['coin', 2 / 3], ['wall', 0]] as const) expect(drawn(id), id).toBeCloseTo(size, 5);
    // It stays that size once it is used, for a lantern that vanishes reads as a fault.
    expect(game.interact('lantern')).toBe(true);
    expect(run(0.6, 'lantern')).toBeCloseTo(1 / 3, 5);
    for (const id of ['lantern', 'coin']) game.objects.get(id)!.position.x = 30;
    for (const [id, size] of [['lantern', 1], ['coin', 2]] as const) expect(run(0.6, id), id).toBe(size);
    game.dispose();
  });

  it('leaves alone what covers little, stands behind, is ground or is clear', () => {
    const glass = makeNode('box', 'glass', { position: [0, 1, 4], scale: [6, 3, 0.1], opacity: 0.4 } as never);
    const { game, run } = play([hero(),
      makeNode('cylinder', 'post', { position: [0, 1, 4], scale: [0.1, 4, 0.1] }), makeNode('box', 'beyond', { position: [0, 1, -3], scale: [6, 3, 0.5] }),
      makeNode('box', 'floor', { position: [0, -0.5, 0], scale: [40, 1, 40] }), glass]);
    game.objects.get('glass')!.traverse(part => { const { material } = part as InstancedMesh; if (material) (material as { transparent: boolean }).transparent = true; });
    for (const id of ['post', 'beyond', 'floor', 'glass']) expect(run(0.3, id), id).toBeGreaterThan(0);
    expect(game.sightlineStats!.hidden).toBe(0);
    game.dispose();
  });

  it('looks through a gate, but not through its beam', () => {
    const { game, run } = play([hero(), makeNode('gate', 'gate', { position: [0, 0, 3.5] })], { mode: 'behind', height: 1.2 });
    expect(run(0.3, 'gate')).toBe(1);
    // Moved a little to the side, a pillar stands in the way.
    const box = 1.4;
    let hidden = 0;
    for (let x = -box; x <= box; x += 0.1) { game.objects.get('gate')!.position.x = x; if (run(0.6, 'gate') === 0) hidden++; }
    expect(hidden).toBeGreaterThan(1);
    expect(hidden).toBeLessThan(20);
    game.dispose();
  });

  it('acts for a camera that follows alone', () => {
    const wall = makeNode('box', 'wall', { position: [0, 1, 4], scale: [6, 3, 0.5] });
    const fixed = play([hero(), wall], null);
    expect(fixed.run(0.5, 'wall')).toBe(3);
    expect(fixed.game.sightlineStats).toBeUndefined();
    fixed.game.dispose();
    const taken = play([hero(), wall], { mode: 'behind' }, {}, { update(game) { game.camera.position.set(0, 2, 7.5); } });
    taken.run(0.1, 'wall');
    expect(taken.run(0.5, 'wall')).toBe(3);
    taken.game.dispose();
  });

  it('cuts off what is within a unit of the eye, and less when a wall has pushed it close', () => {
    const near = (distance: number) => {
      const { game } = play([hero()], { mode: 'behind', distance });
      const camera = game.camera as PerspectiveCamera, own = camera.near;
      let used = 0;
      game.drawView(() => { used = camera.near; });
      expect(camera.near).toBe(own);
      game.dispose();
      return used;
    };
    expect(near(12)).toBe(1);
    expect(near(7)).toBeCloseTo(1, 0);
    expect(near(1)).toBeLessThan(0.35);
  });

  it('shrinks the landscape tree in the way, puts it back, and forgets it when its tile moves on', () => {
    const landscape = { ...createLandscape('autumn', 37), trees: 24, clearing: 0 };
    const { game, run } = play([hero()], { mode: 'behind' }, { landscape }, {}, false);
    game.step(1 / 60);
    const groves = () => { const list: InstancedMesh[] = []; game.scene.traverse(o => { if (o.name === 'Trees') list.push(o as InstancedMesh); }); return list; };
    const state = () => groves().map(mesh => Array.from(mesh.instanceMatrix.array.slice(0, mesh.count * 16)));
    const before = state();
    // Stand right behind a tree, seen from the camera.
    const mesh = groves().find(m => m.count > 3 && Math.abs(m.position.x) < 1 && Math.abs(m.position.z) < 1)!, at = mesh.instanceMatrix.array;
    const [x, z] = [mesh.position.x + at[12], mesh.position.z + at[14]];
    const stand = (dz: number) => { game.player!.position.set(x, landscapeHeight(landscape, x, z + dz), z + dz); };
    game.hooks.update = () => stand(-3);
    run(0.5, 'hero');
    expect(at[5]).toBeLessThan(0.01);
    expect([at[12], at[14]]).toEqual([before[groves().indexOf(mesh)][12], before[groves().indexOf(mesh)][14]]);
    expect(game.sightlineStats!.hidden).toBeGreaterThan(0);
    game.hooks.update = () => stand(6);
    run(1.5, 'hero');
    // Other trees may be in the way there. This one is as it was.
    expect(Array.from(at.slice(0, 16))).toEqual(before[groves().indexOf(mesh)].slice(0, 16));
    // A restart gives every tree back at once.
    game.hooks.update = () => stand(-3);
    run(0.5, 'hero');
    game.hooks.update = undefined;
    game.restart();
    game.step(1 / 60);
    const sorted = (tiles: number[][]) => tiles.map(tile => tile.join()).sort();
    expect(sorted(state())).toEqual(sorted(before));
    game.dispose();
  });

  it('leaves the same out of a still picture of the opening, at once, and puts it back', () => {
    // More than one frame of a game looks at, with the wall as the last of them.
    const crowd = Array.from({ length: 180 }, (_, i) => makeNode('box', 'far' + i, { position: [40 + i, 0, 0] }));
    const wall = makeNode('box', 'wall', { position: [0, 1, 4], scale: [6, 3, 0.5] });
    const lantern = makeNode('lantern', 'lantern', { position: [0, 0, 1.6], interaction: { radius: 2.5, objective: 'light', message: 'Lit.' } });
    const landscape = { ...createLandscape('autumn', 37), trees: 48, clearing: 0 };
    const still = (follow: CameraFollow | undefined, land?: typeof landscape, at = [0, 0, 0] as [number, number, number]) => {
      const project: GameProject = { ...createProject('Still'), nodes: [hero({ position: at }), ...land ? [] : [lantern, ...crowd, wall]], landscape: land,
        camera: { position: [0, 2, 7], target: [0, 0.6, 0], fov: 50, follow } };
      const world = new GameScene(project), pose = openingCamera(project), camera = createGameCamera(pose);
      frameCamera(camera, 16 / 9, pose);
      world.updateWorld(camera);
      const trees = () => {
        const all: { x: number; z: number; size: number }[] = [];
        world.scene.traverse(o => {
          const { name, position, instanceMatrix, count } = o as InstancedMesh;
          if (name === 'Trees') for (let i = 0, m = instanceMatrix.array; i < count; i++) all.push({ x: position.x + m[16 * i + 12], z: position.z + m[16 * i + 14], size: m[16 * i + 5] });
        });
        return all;
      };
      const size = (id: string) => { const object = world.objects.get(id); return object?.visible ? object.scale.y : 0; };
      const read = () => ({ hero: size('hero'), lantern: size('lantern'), wall: size('wall'), near: camera.near, trees: trees() });
      const before = read();
      let drawn = before;
      world.drawOpening(project, camera, () => {
        drawn = read();
        // A tile that has just moved is still to be uploaded as a whole.
        world.scene.traverse(o => { if (o.name === 'Trees') expect((o as InstancedMesh).instanceMatrix.updateRanges).toEqual([]); });
      });
      expect(read()).toEqual(before);
      world.dispose();
      return { before, drawn };
    };
    const { behind, 'first-person': inside } = followDefaults;
    const { drawn } = still(behind);
    expect(drawn).toMatchObject({ hero: 1, wall: 0, near: 1 });
    expect(drawn.lantern).toBeCloseTo(1 / 3, 5);
    expect(still(inside).drawn).toMatchObject({ hero: 0, lantern: 1, wall: 3 });
    expect(still(undefined).drawn).toMatchObject({ hero: 1, lantern: 1, wall: 3, near: 0.05 });

    // Right behind a tree of the landscape, seen from the camera.
    for (const { x, z } of still(behind, landscape).before.trees.slice(0, 4)) {
      const { drawn: { trees } } = still(behind, landscape, [x, landscapeHeight(landscape, x, z - 3), z - 3]);
      const near = trees.reduce((a, b) => Math.hypot(a.x - x, a.z - z) < Math.hypot(b.x - x, b.z - z) ? a : b);
      expect(near.x).toBeCloseTo(x, 3);
      expect(near.size).toBeLessThan(0.01);
    }
  });

  it('keeps the eye over the hills of a landscape', () => {
    const landscape = { ...createLandscape('alpine', 5), clearing: 0 };
    const project = (x: number, z: number, mode: FollowMode) => [[hero({ position: [x, landscapeHeight(landscape, x, z), z] })], { mode }, { landscape }] as const;
    const target = new Vector3();
    for (const mode of ['behind', 'side'] as const) for (let i = 0; i < 24; i++) {
      const [x, z] = [i * 7 - 80, i * 5 - 60];
      const { game } = play(...project(x, z, mode));
      const eye = game.camera.position, player = game.player!.position;
      for (let part = 0; part <= 1; part += 0.125) {
        target.lerpVectors(player, eye, part);
        target.y = player.y + 0.6 + (eye.y - player.y - 0.6) * part;
        expect(target.y, mode + ' ' + i + ' ' + part).toBeGreaterThan(landscapeHeight(landscape, target.x, target.z) - 0.25);
      }
      expect(eye.y).toBeGreaterThan(landscapeHeight(landscape, eye.x, eye.z) + 0.75);
      openingCamera(game.project)!.position.forEach((n, k) => expect(n).toBeCloseTo(eye.toArray()[k], 5));
      game.dispose();
    }
  });

  it('rises and sinks calmly on a walk through the hills', () => {
    const landscape = { ...createLandscape('alpine', 5), clearing: 0 };
    let hidden = 0, jump = 0, above = 0;
    for (const x of [-60, -20, 20, 60]) {
      const { game } = play([hero({ position: [x, landscapeHeight(landscape, x, 60), 60] })], { mode: 'behind' }, { landscape, physics: {} } as never);
      const eye = game.camera.position, player = game.player!.position;
      game.setKey('w', true);
      let before = eye.y - player.y;
      for (let i = 0; i < 1200; i++) {
        game.step(1 / 60);
        expect(eye.y).toBeGreaterThan(landscapeHeight(landscape, eye.x, eye.z) + 0.45);
        const now = eye.y - player.y;
        jump = Math.max(jump, Math.abs(now - before));
        above = Math.max(above, now);
        before = now;
        for (let part = 0.1; part < 1; part += 0.1) {
          const [a, b] = [player.x + (eye.x - player.x) * part, player.z + (eye.z - player.z) * part];
          if (player.y + 0.5 + (now - 0.5) * part < landscapeHeight(landscape, a, b)) { hidden++; break; }
        }
      }
      game.dispose();
    }
    // It did have hills to look over, and went up to them bit by bit.
    expect(above).toBeGreaterThan(3);
    expect(jump).toBeLessThan(0.13);
    expect(hidden).toBe(0);
  });

  it('keeps what the player stands on, even in a view from below', () => {
    const { game, run } = play([hero(), makeNode('box', 'floor', { position: [0, -0.5, 0], scale: [6, 1, 6] })], { mode: 'side', height: -2 });
    expect(game.camera.position.y).toBe(-2);
    expect(run(0.5, 'floor')).toBe(1);
    game.dispose();
  });
});
