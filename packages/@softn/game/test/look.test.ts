import { describe, expect, it } from 'vitest';
import { createFlatProject, createGrove, createProject, guessSurface, lookStyles, lookTimes, makeNode, upgradeRendering, validateProject, type GameNode, type GameProject } from '../src/index';

const scene = (nodes: GameNode[], more: Partial<GameProject> = {}): GameProject => ({ ...createProject('Look'), nodes, ...more });
const drawn = ['surface', 'color', 'roughness', 'metalness', 'glow', 'coat', 'shader'];
/** Everything that decides how a game plays. */
const rules = (project: GameProject) => {
  const { nodes, code, graph, hud, controls, sounds, speed, radius, camera, flat } = project;
  return { code, graph, hud, controls, sounds, speed, radius, camera, flat: flat && { ...flat, light: undefined }, nodes: nodes.map(node => Object.fromEntries(Object.entries(node).filter(([key]) => !drawn.includes(key)))) };
};

describe('the upgrade of a whole game', () => {
  it('changes no position, role, rule or script in any style and light, and gives a project that opens', () => {
    const grove = createGrove(), platformer = createFlatProject('platformer');
    for (const project of [grove, platformer]) for (const style of lookStyles) for (const time of [undefined, ...lookTimes]) {
      const { project: next, changes } = upgradeRendering(project, { style, time });
      expect(rules(next), style + ' ' + time).toEqual(rules(project));
      expect(() => validateProject(next), style + ' ' + time).not.toThrow();
      expect(changes.length).toBeGreaterThan(0);
    }
  });

  it('turns on every part of the picture that the realistic look names', () => {
    const { project } = upgradeRendering(scene([makeNode('box', 'wall', { name: 'Brick wall', role: 'solid' })]));
    expect(project.environment).toMatchObject({ preset: 'sky', background: true });
    expect(project.lens).toMatchObject({ edges: 'temporal', toneMapping: 'agx' });
    for (const part of ['contactShadows', 'reflections', 'motionBlur', 'autoExposure', 'mist'] as const) expect(project.lens![part], part).toBeGreaterThan(0);
    expect(project.bloom).toBeGreaterThan(0);
    expect(project.occlusion).toBeGreaterThan(0);
    expect(project.fog!.density).toBeGreaterThan(0);
    expect(project.shadows).toBeDefined();
    expect(project.nodes[0].surface).toEqual({ kind: 'brick' });
  });

  it('dresses every object, the ready-made models too, and keeps what the author chose', () => {
    const chosen = makeNode('box', 'mine', { name: 'Brick', surface: { kind: 'marble' } });
    const kinds = ['island', 'maple', 'gate', 'lantern', 'fox'] as const;
    const { project } = upgradeRendering(scene([chosen, ...kinds.map(k => makeNode(k, k)), makeNode('coin', 'coin', { role: 'pickup' })]));
    expect(project.nodes[0]).toEqual(chosen);
    for (const node of project.nodes.slice(1, 6)) expect(node.surface, node.id).toBeDefined();
    expect(project.nodes[6]).toMatchObject({ metalness: .9 });
  });

  it('keeps the air clear up to what the camera looks at', () => {
    const near = upgradeRendering(scene([makeNode('box', 'a')], { camera: { position: [0, 2, 6], target: [0, 0, 0] } })).project;
    const far = upgradeRendering(scene([makeNode('box', 'a')], { camera: { position: [0, 40, 120], target: [0, 0, 0] } })).project;
    expect(far.fog!.density).toBeLessThan(near.fog!.density);
    // What is lost over the way from the camera to its target.
    for (const [project, distance] of [[near, 6.3], [far, 126.5]] as const) expect(1 - Math.exp(-((project.fog!.density * distance) ** 2))).toBeLessThan(.05);
  });

  it('keeps the light of the author unless another time is asked for', () => {
    const environment = { preset: 'alpine', intensity: 1, rotation: 0, background: true } as const;
    const own = scene([makeNode('box', 'a')], { environment, sun: 1.5 });
    expect(upgradeRendering(own).project).toMatchObject({ environment, sun: 1.5 });
    expect(upgradeRendering(own, { time: 'dusk' }).project.environment!.preset).toBe('sky');
  });

  it('gives a landscape real ground, and leaves it plain in the stylised look', () => {
    const landscape = { seed: 1, biome: 'alpine', size: 200, height: 20 } as unknown as GameProject['landscape'];
    const own = scene([], { landscape });
    expect(upgradeRendering(own).project.landscape!.ground).toBe('rock');
    expect(upgradeRendering(own, { style: 'stylised' }).project.landscape!.ground).toBeUndefined();
  });
});

it('reads the material of an object from its name before its colour', () => {
  const kind = (name: string, more: Partial<GameNode> = {}) => guessSurface(makeNode('box', 'x', { name, ...more }));
  expect(kind('Wooden crate')).toBe('planks');
  expect(kind('Castle wall')).toBe('stone');
  expect(kind('Main road')).toBe('asphalt');
  expect(kind('Broad board')).not.toBe('asphalt');
  expect(kind('Tree top')).toBe('leaves');
  expect(kind('Tree trunk')).toBe('bark');
  expect(kind('Playground')).toBe('concrete');
  expect(kind('Thing', { color: '#3f8f2f', scale: [30, .5, 30] })).toBe('grass');
});
