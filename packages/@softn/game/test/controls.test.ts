import { describe, expect, it } from 'vitest';
import { PlayerInput, validateControls, type GameControls } from '../src/controls';
import type { CameraFollow } from '../src/follow';
import { Game } from '../src/game';
import { createProject, makeNode, validateProject, type GameProject } from '../src/project';

function play(mode: CameraFollow['mode'] | undefined, controls?: GameControls) {
  const project: GameProject = { ...createProject('Controls'), radius: 500, speed: 6, nodes: [makeNode('fox', 'hero', { role: 'player', rotation: [0, 180, 0] })], controls,
    camera: { position: [0, 5, 10], target: [0, 0, 0], fov: 60, ...(mode ? { follow: { mode, distance: mode === 'first-person' ? 0 : 6, height: mode === 'first-person' ? 1 : 4, smoothing: 0 } } : {}) } };
  const game = new Game(project, {}, undefined, false, true);
  game.restart();
  const run = (seconds: number, rate = 60) => { for (let i = 0; i < Math.round(seconds * rate); i++) game.step(1 / rate); };
  const looking = () => game.camera.getWorldDirection(game.camera.position.clone());
  return { game, run, looking, at: () => game.player!.position };
}

describe('a stick and looking around', () => {
  it('walks as fast as the stick leans, and no faster than a key', () => {
    const far = (x: number, y: number) => {
      const { game, run, at } = play(undefined);
      game.input.stick(x, y);
      run(1);
      return [at().x, at().z].map(v => Math.round(v * 1000) / 1000 + 0);
    };
    expect(far(0, 1)).toEqual([0, -6]);
    expect(far(0, 0.5)).toEqual([0, -3]);
    expect(far(-0.25, 0)).toEqual([-1.5, 0]);
    expect(Math.hypot(...far(1, 1))).toBeCloseTo(6, 2);
    expect(far(NaN, 1)).toEqual([0, 0]);
  });

  it('lets a key win over the stick and stops both when the input is cleared', () => {
    const { game, run, at } = play(undefined);
    game.input.stick(0, 0.5);
    game.setKey('d', true);
    run(0.5);
    expect(at().z).toBeCloseTo(0, 6);
    expect(at().x).toBeCloseTo(3, 2);
    game.clearInput();
    run(0.5);
    expect(at().x).toBeCloseTo(3, 2);
    expect([game.input.moveX, game.input.moveY]).toEqual([0, 0]);
  });

  it('turns a first person view and walks where it looks', () => {
    const { game, run, looking, at } = play('first-person', { look: 'drag' });
    // A third of a degree for each pixel: 270 to the right is a quarter turn.
    game.input.look(270, 0);
    run(1 / 60);
    expect(looking().x).toBeCloseTo(1, 6);
    game.setKey('w', true);
    run(1);
    expect(at().x).toBeCloseTo(6, 1);
    game.clearInput();
    // A and D step aside now that something else turns the view.
    game.setKey('d', true);
    run(1);
    expect(at().z).toBeCloseTo(6, 1);
    expect(looking().x).toBeCloseTo(1, 6);
    game.clearInput();
    game.input.look(0, -90);
    run(1 / 60);
    expect(looking().y).toBeCloseTo(0.5, 6);
    game.input.look(0, -1e5);
    run(1 / 60);
    expect(looking().y).toBeGreaterThan(0.99);
    expect(looking().x).toBeGreaterThan(0);
  });

  it('turns a first person view with a stick for the thumb, unless a drag does', () => {
    const lean = (controls: GameControls) => {
      const { game, run, looking, at } = play('first-person', controls);
      game.input.stick(1, 0);
      run(0.1);
      return [Math.asin(looking().x), at().x].map(v => Math.round(v * 100) / 100 + 0);
    };
    expect([lean({ stick: true }), lean({ stick: true, look: 'drag' })]).toEqual([[0.22, 0], [0, 0.6]]);
  });

  it('leaves the arrows to a script that moves the player itself', () => {
    const { game, run } = play('first-person', { look: 'lock' });
    game.manualPlayer = true;
    game.setKey('arrowright', true);
    run(1 / 60);
    expect([game.input.moveX, game.input.held('right')]).toEqual([1, true]);
    game.manualPlayer = false;
    run(1 / 60);
    expect([game.input.moveX, game.input.held('right')]).toEqual([0, false]);
  });

  it('swings the camera around a player seen from behind and leaves it there', () => {
    const { game, run, looking, at } = play('behind', { look: 'drag' });
    const far = game.camera.position.distanceTo(at());
    game.input.look(-540, 0);
    run(1 / 60);
    expect(looking().z).toBeGreaterThan(0.7);
    expect(game.camera.position.distanceTo(at())).toBeCloseTo(far, 6);
    const before = game.camera.position.clone().sub(at());
    game.setKey('a', true);
    run(1);
    // Walking aside does not turn the view any more, and the player faces that way.
    expect(game.camera.position.clone().sub(at()).distanceTo(before)).toBeLessThan(0.1);
    expect(at().x).toBeCloseTo(6, 1);
    game.clearInput();
    // Nor does standing still bring it back behind the player.
    run(1);
    expect(game.camera.position.clone().sub(at()).distanceTo(before)).toBeLessThan(0.1);
    for (const [pixels, low, high] of [[1e5, 5, 10], [-1e5, -2, 0]]) {
      game.input.look(0, pixels);
      run(1 / 60);
      const height = game.camera.position.y - at().y;
      expect(height).toBeGreaterThan(low);
      expect(height).toBeLessThan(high);
    }
  });

  it('turns by the same angle however many steps the drag is spread over', () => {
    const [slow, fast] = [30, 120].map(rate => {
      const { game, run, looking } = play('first-person', { look: 'drag' });
      for (let i = 0; i < rate; i++) { game.input.look(120 / rate, -60 / rate); run(1 / rate, rate); }
      return looking();
    });
    expect(slow.distanceTo(fast)).toBeLessThan(1e-9);
  });

  it('turns nothing without the setting, from the side or after the end', () => {
    for (const [mode, controls] of [['first-person', undefined], ['side', { look: 'drag' }], [undefined, { look: 'drag' }]] as const) {
      const { game, run, looking } = play(mode, controls);
      const before = looking();
      game.input.look(300, 100);
      run(0.1);
      expect(looking().distanceTo(before), String(mode)).toBeLessThan(1e-9);
    }
    const { game, run, looking } = play('first-person', { look: 'drag' });
    const before = looking();
    game.finish('lose');
    game.input.look(300, 100);
    game.input.stick(0, 1);
    run(0.1);
    expect(looking().distanceTo(before)).toBeLessThan(1e-9);
    expect(game.player!.position.z).toBeCloseTo(0, 6);
  });

  it('reads actions, sensitivity and an inverted look', () => {
    const keys = new Set<string>(), input = new PlayerInput(keys, { sensitivity: 2, invert: true });
    keys.add('arrowup').add(' ');
    input.look(90, 90);
    input.sample();
    expect([input.moveX, input.moveY, input.held('jump'), input.pressed('jump'), input.pressed('use')]).toEqual([0, 1, true, true, false]);
    expect([input.lookX, input.lookY].map(v => v / Math.PI)).toEqual([expect.closeTo(1 / 3, 9), expect.closeTo(1 / 3, 9)]);
    input.sample();
    expect([input.held('jump'), input.pressed('jump'), input.lookX]).toEqual([true, false, 0]);
    keys.clear();
    input.sample();
    expect(input.held('jump')).toBe(false);
  });

  it('refuses anything else', () => {
    for (const good of [{}, { look: 'drag', sensitivity: 5, invert: true, stick: true }, { look: 'lock', gamepad: false }]) {
      expect(() => validateProject({ ...createProject('Good'), controls: good as GameControls })).not.toThrow();
    }
    for (const bad of [null, [], 'drag', { look: 'mouse' }, { sensitivity: 0 }, { sensitivity: '1' }, { sensitivity: NaN }, { stick: 1 }, { gamepad: 'on' }]) {
      expect(() => validateControls(bad), JSON.stringify(bad)).toThrow(/Check the controls/);
    }
  });
});
