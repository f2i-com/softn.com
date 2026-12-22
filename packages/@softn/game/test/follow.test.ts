import { describe, expect, it } from 'vitest';
import { Vector3, type OrthographicCamera, type PerspectiveCamera } from 'three';
import { followDefaults, followModes, openingCamera, type CameraFollow, type FollowMode } from '../src/follow';
import { Game, type GameHooks } from '../src/game';
import { createProject, makeNode, validateProject, type CameraPose, type GameProject } from '../src/project';
import { createGameCamera, frameCamera } from '../src/scene';

const pose = { position: [8, 8.5, 15] as [number, number, number], target: [0, 0.3, 0] as [number, number, number], fov: 50 };
function scene(follow: Partial<CameraFollow> & { mode: FollowMode }, fields: Partial<GameProject> = {}) {
  return { ...createProject('Follow'), radius: 400, nodes: [makeNode('fox', 'hero', { role: 'player' })],
    camera: { ...pose, follow: { ...followDefaults[follow.mode], ...follow } }, ...fields };
}
function play(project: GameProject, hooks: GameHooks = {}) {
  const game = new Game(project, hooks, undefined, false, true);
  game.restart();
  return game;
}
function hold(game: Game, keys: string, seconds: number, rate = 60) {
  for (const key of keys) game.setKey(key, true);
  for (let i = 0; i < Math.round(seconds * rate); i++) game.step(1 / rate);
  for (const key of keys) game.setKey(key, false);
}
/** Where the player is in the picture: 0, 0 is the middle and 1 the edge. */
function onScreen(game: Game) {
  game.camera.updateMatrixWorld(true);
  return game.player!.getWorldPosition(new Vector3()).project(game.camera);
}

describe('a camera that follows the player', () => {
  it('keeps a running player in the middle of the picture in every mode', () => {
    for (const mode of followModes.filter(m => m !== 'first-person')) for (const key of 'wasd') {
      const game = play(scene({ mode }));
      hold(game, key, 3);
      expect(Math.hypot(game.player!.position.x, game.player!.position.z), mode + key).toBeGreaterThan(mode === 'behind' && 'ad'.includes(key) ? 1 : 10);
      const { x, y } = onScreen(game);
      expect(Math.abs(x), mode + ' ' + key).toBeLessThan(1 / 3);
      expect(Math.abs(y), mode + ' ' + key).toBeLessThan(1 / 3);
      game.dispose();
    }
  });

  it('stands behind, to the side, above and in the eyes of the player', () => {
    const hero = makeNode('fox', 'hero', { role: 'player', position: [4, 0, -2], rotation: [0, 90, 0] });
    const at = (follow: Partial<CameraFollow> & { mode: FollowMode }) => {
      const project = scene(follow, { nodes: [hero] });
      const game = play(project);
      const eye = game.camera.position.toArray(), look = new Vector3(0, 0, -1).applyQuaternion(game.camera.quaternion).toArray();
      const opening = openingCamera(project)!;
      eye.forEach((n, i) => expect(opening.position[i]).toBeCloseTo(n));
      new Vector3(...opening.target).sub(game.camera.position).normalize().toArray().forEach((n, i) => expect(n).toBeCloseTo(look[i]));
      game.dispose();
      return { eye, look };
    };
    // Facing +X, so behind is -X.
    let view = at({ mode: 'behind', distance: 6, height: 3 });
    [-2, 3, -2].forEach((n, i) => expect(view.eye[i]).toBeCloseTo(n));
    expect(view.look[0]).toBeGreaterThan(0.8);
    view = at({ mode: 'side', distance: 10, height: 1, angle: -90 });
    [-6, 1, -2].forEach((n, i) => expect(view.eye[i]).toBeCloseTo(n));
    view = at({ mode: 'above', distance: 0, height: 12 });
    [4, 12, -2].forEach((n, i) => expect(view.eye[i]).toBeCloseTo(n));
    expect(view.look[1]).toBeCloseTo(-1);
    view = at({ mode: 'first-person', height: 1.1 });
    [4, 1.1, -2].forEach((n, i) => expect(view.eye[i]).toBeCloseTo(n));
    [1, 0, 0].forEach((n, i) => expect(view.look[i]).toBeCloseTo(n));
  });

  it('takes the same path at 30 and 120 steps a second', () => {
    for (const mode of followModes) {
      const states = [30, 120].map(rate => {
        const game = play(scene({ mode }));
        for (const keys of ['w', 'd', 'wa', '', 's', 'sd', '']) hold(game, keys, 0.7, rate);
        const state = { player: [...game.player!.position.toArray(), game.player!.rotation.y],
          camera: [...game.camera.position.toArray(), ...game.camera.quaternion.toArray()] };
        game.dispose();
        return state;
      });
      states[0].player.forEach((n, i) => expect(n, mode + ' ' + i).toBeCloseTo(states[1].player[i], 9));
      // The camera also trails the bounce in the player's walk, which is no straight line.
      states[0].camera.forEach((n, i) => expect(n, mode + ' camera ' + i).toBeCloseTo(states[1].camera[i], 3));
    }
  });

  it('keeps up as away from the camera while the view turns', () => {
    const game = play(scene({ mode: 'behind' }));
    hold(game, 'd', 1);
    const away = new Vector3(0, 0, -1).applyQuaternion(game.camera.quaternion).setY(0).normalize();
    const before = game.player!.position.clone();
    hold(game, 'w', 0.1);
    const step = game.player!.position.clone().sub(before).setY(0).normalize();
    expect(step.dot(away)).toBeGreaterThan(0.99);
    game.dispose();
  });

  it('walks towards the camera without spinning, and swings back behind a player at rest', () => {
    const game = play(scene({ mode: 'behind' }));
    hold(game, 's', 2);
    expect(game.player!.position.x).toBeCloseTo(0);
    expect(game.player!.position.z).toBeCloseTo(-7);
    hold(game, 'd', 0.1);
    const heading = game.player!.rotation.y;
    hold(game, '', 6);
    const look = new Vector3(0, 0, -1).applyQuaternion(game.camera.quaternion);
    expect(Math.cos(Math.atan2(look.x, look.z) - heading)).toBeGreaterThan(0.99);
    game.dispose();
  });

  it('turns with A and D in first person, and draws without the player model', () => {
    const game = play(scene({ mode: 'first-person' }));
    hold(game, 'd', 0.5);
    expect(game.player!.position.toArray()).toEqual([0, 0, 0]);
    // Facing +Z, right is -X.
    expect(Math.sin(game.player!.rotation.y)).toBeLessThan(-0.8);
    hold(game, 'w', 0.5);
    expect(game.player!.position.x).toBeLessThan(-1);
    let drawn = true;
    game.drawView(() => { drawn = game.player!.visible; });
    expect(drawn).toBe(false);
    expect(game.player!.visible).toBe(true);
    expect(() => game.drawView(() => { throw new Error('lost'); })).toThrow('lost');
    expect(game.player!.visible).toBe(true);
    game.dispose();
  });

  it('leaves a camera that a script has moved alone until a restart', () => {
    let take = false;
    const game = play(scene({ mode: 'behind' }), { update(g) { if (take) { g.camera.position.set(1, 30, 1); take = false; } } });
    const start = game.camera.position.clone();
    hold(game, 'w', 0.2);
    expect(game.camera.position.equals(start)).toBe(false);
    take = true;
    hold(game, 'w', 0.5);
    expect(game.camera.position.toArray()).toEqual([1, 30, 1]);
    game.restart();
    expect(game.camera.position.toArray()).toEqual(start.toArray());
    expect(game.followCamera({ mode: 'above' })).toBe(true);
    expect(game.camera.position.y).toBeCloseTo(followDefaults.above.height);
    expect(game.followCamera(null)).toBe(true);
    const still = game.camera.position.clone();
    hold(game, 'w', 0.5);
    expect(game.camera.position.toArray()).toEqual(still.toArray());
    game.dispose();
    const owner = play(scene({ mode: 'side' }), { start(g) { g.camera.position.set(0, 50, 0); } });
    hold(owner, 'w', 0.2);
    expect(owner.camera.position.toArray()).toEqual([0, 50, 0]);
    owner.dispose();
  });

  it('starts at the place a start hook gives the player', () => {
    const game = play(scene({ mode: 'side', distance: 10, height: 2 }), { start(g) { g.player!.position.set(40, 0, 7); } });
    [40, 2, 17].forEach((n, i) => expect(game.camera.position.toArray()[i]).toBeCloseTo(n));
    game.dispose();
  });

  it('moves in front of a wall and back out again', () => {
    const wall = makeNode('box', 'wall', { position: [0, 2, 3], scale: [20, 4, 1], body: { type: 'static', shape: 'box' } as never });
    const run = (avoidWalls: boolean) => {
      const project = scene({ mode: 'side', distance: 9, height: 2, smoothing: 0, avoidWalls },
        { physics: { gravity: 9.8, floor: 0 } as never });
      project.nodes.push(wall);
      const game = play(project);
      game.step(1 / 60);
      const near = game.camera.position.z;
      game.objects.get('wall')!.visible = false;
      for (let i = 0; i < 180; i++) game.step(1 / 60);
      const far = game.camera.position.z;
      game.dispose();
      return [near, far];
    };
    expect(run(false)[0]).toBeCloseTo(9);
    const [near, far] = run(true);
    expect(near).toBeLessThan(2.5);
    expect(far).toBeCloseTo(9, 1);
  });

  it('shows some sky from behind', () => {
    const game = play(scene({ mode: 'behind' }));
    game.camera.updateMatrixWorld(true);
    const far = game.camera.position.clone().add(new Vector3(0, 0, -400).applyQuaternion(game.camera.quaternion).setY(0));
    const horizon = far.project(game.camera).y;
    // The player's feet are still in the picture, with ground in front of them.
    expect((1 - horizon) / 2).toBeGreaterThan(0.25);
    expect((1 - horizon) / 2).toBeLessThan(0.4);
    expect(onScreen(game).y).toBeGreaterThan(-0.6);
    game.dispose();
  });

  type Flat = OrthographicCamera & { aspect: number };
  /** Degrees from side to side. */
  const across = (camera: { fov: number; aspect: number }) => Math.atan(Math.tan(camera.fov * Math.PI / 360) * camera.aspect) * 360 / Math.PI;

  it('shows at least 45 degrees from side to side on a narrow screen, and as before on a wide one', () => {
    const camera = createGameCamera(pose) as PerspectiveCamera;
    const at = (aspect: number, fields: Partial<CameraPose> = {}) => {
      frameCamera(camera, aspect, { ...pose, follow: followDefaults.side, ...fields });
      return [camera.fov, across(camera)].map(Math.round);
    };
    expect(at(16 / 9)).toEqual([50, 79]);
    expect(at(1)).toEqual([50, 50]);
    expect(at(390 / 844)).toEqual([84, 45]);
    expect(at(390 / 844, { follow: undefined })).toEqual([50, 24]);
    // A long lens stays long, a wide one is not made narrower, and nothing turns inside out.
    expect(at(390 / 844, { fov: 20 })[1]).toBe(26);
    expect(at(390 / 844, { fov: 120 })[0]).toBe(120);
    expect(at(0.05)[0]).toBe(110);
    const flat = createGameCamera({ ...pose, orthoHeight: 10 }) as Flat;
    frameCamera(flat, 0.5, { ...pose, orthoHeight: 10, follow: followDefaults.side });
    expect([flat.right - flat.left, flat.top - flat.bottom]).toEqual([9, 18]);
    frameCamera(flat, 0.5, { ...pose, orthoHeight: 10 });
    expect([flat.right - flat.left, flat.top - flat.bottom]).toEqual([5, 10]);
  });

  it('fits the lens when the screen turns or the view changes, and leaves one that a script has chosen', () => {
    const turn = (game: Game, aspect: number) => { game.camera.aspect = aspect; game.fitView(); return Math.round((game.camera as PerspectiveCamera).fov); };
    const game = play(scene({ mode: 'side' }));
    expect([0.46, 1.8, 0.46].map(aspect => turn(game, aspect))).toEqual([84, 50, 84]);
    game.restart();
    expect(turn(game, 0.46)).toBe(84);
    (game.camera as PerspectiveCamera).fov = 30;
    expect(turn(game, 1.8)).toBe(30);
    game.dispose();
    const fixed = play({ ...scene({ mode: 'side' }), camera: pose });
    expect(turn(fixed, 0.46)).toBe(50);
    fixed.followCamera({ mode: 'above' });
    expect(turn(fixed, 0.46)).toBe(84);
    fixed.dispose();
    const flat = play({ ...scene({ mode: 'side' }), camera: { ...pose, orthoHeight: 10, follow: followDefaults.side } });
    const camera = flat.camera as Flat;
    // As the page does it: the width follows the screen first.
    for (const [aspect, height] of [[0.5, 18], [2, 10]]) {
      camera.right = (camera.top - camera.bottom) * aspect / 2;
      camera.left = -camera.right;
      camera.aspect = aspect;
      flat.fitView();
      expect([camera.top - camera.bottom, camera.right - camera.left]).toEqual([height, height * aspect]);
    }
    flat.dispose();
  });

  it('refuses unknown fields, wild numbers and a flat first person view', () => {
    const follow = followDefaults.behind;
    for (const bad of [null, {}, 'behind', { ...follow, mode: 'orbit' }, { ...follow, distance: 501 }, { ...follow, distance: '6' },
      { ...follow, height: NaN }, { ...follow, smoothing: 3 }, { ...follow, distance: 0, height: 0 },
      { ...follow, avoidWalls: 1 }, { ...follow, angle: Infinity }, { ...follow, extra: 1 }]) {
      expect(() => validateProject(scene({ mode: 'behind' }, { camera: { ...pose, follow: bad as never } }))).toThrow(/follows the player/);
    }
    expect(() => validateProject(scene({ mode: 'first-person' }, { camera: { ...pose, orthoHeight: 10, follow: followDefaults['first-person'] } })))
      .toThrow(/Perspective/);
    for (const mode of followModes) expect(validateProject(scene({ mode })).camera!.follow!.mode).toBe(mode);
  });

  it('is a fixed camera when the scene has no player', () => {
    const project = scene({ mode: 'behind' }, { nodes: [] });
    expect(openingCamera(project)).toBe(project.camera);
    const game = play(project);
    game.step(1 / 60);
    expect(game.camera.position.toArray()).toEqual(pose.position);
    game.dispose();
  });
});
