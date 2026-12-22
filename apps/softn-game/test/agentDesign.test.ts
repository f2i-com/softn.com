import { describe, expect, it } from 'vitest';
import { createGameSession, type GameHooks, type GameProject } from '@softn/game';
import { compileDesign, designSchema } from '../src/agentDesign';
import { bundleGame, playFiles } from '../src/bundle';
import { projectFromBundle } from '../src/restore';

const trail = { name: 'Lantern Trail', pickups: [{id: 'star', x: 0, z: -3}] };
const wall = { id: 'wall', x: 0, z: -1.5, width: 4, height: 2, depth: 0.5 };
const manual = {mode: 'headless', clock: 'manual'} as const;

// Exercise the compiler's own fixed guest modules in Node. No input script or
// external project is accepted here.
async function play(project: GameProject) {
  const module = 'data:text/javascript,' + encodeURIComponent(project.code!);
  const hooks: GameHooks = await import(/* @vite-ignore */ module);
  return createGameSession(project, hooks, manual);
}

describe('Game Studio agent design', () => {
  it('offers two procedural grounds without extra assets or changing collision rules', () => {
    const meadow = compileDesign(trail);
    const plain = compileDesign({...trail, terrain: 'plain', ground: '#8291a4'});
    expect(meadow.nodes.find(n => n.id === 'ground')).toMatchObject({kind: 'island', role: 'scenery'});
    expect(plain.nodes.find(n => n.id === 'ground')).toMatchObject({kind: 'cylinder', color: '#8291a4', role: 'scenery'});
    expect(meadow.physics).toEqual(plain.physics);
    expect(meadow.radius).toBe(plain.radius);
    expect(Object.keys(playFiles(meadow))).toEqual(Object.keys(playFiles(plain)));
  });

  it('produces an editable, standalone game with the real physics and win rules', async () => {
    const project = compileDesign({
      ...trail, player: {x: 0, z: 0, color: '#7124cd'}, speed: 3, ground: '#7e8e7e',
      decorations: [{id: 'tree', x: 2, z: 1, kind: 'maple', yaw: 45, scale: 1.2}],
      quests: [{id: 'guide', x: 1, z: 0, message: 'Follow the trail.'},
        {id: 'door', kind: 'gate', x: 0, z: -1, requires: 'guide', message: 'Welcome!'}],
    });
    expect(project.nodes.find(n => n.id === 'tree')).toMatchObject({kind: 'maple', rotation: [0,45,0]});
    expect(project.nodes.find(n => n.id === 'player')?.color).toBe('#7124cd');
    expect(project.backend).toBeUndefined();
    expect(project.levels).toBeUndefined();
    const restored = projectFromBundle(bundleGame(project));
    expect(restored).toMatchObject(project);
    const session = await play(restored);
    try {
      await session.ready;
      expect(session.observe().nearby.find(n => n.id === 'door')?.available).toBe(false);
      await session.perform('game.interact', {target: 'guide'});
      await session.perform('game.interact', {target: 'door'});
      const won = await session.advance(90, ['forward']);
      expect(won.state).toMatchObject({terminal: true, score: 1, inventory: ['star'], objectives: ['door', 'guide']});
      expect(won.ticksApplied).toBeGreaterThan(40);
      expect(await session.reset()).toMatchObject({terminal: false, score: 0, tick: 0, objectives: []});
    } finally { session.dispose(); }
  });

  it('can reproduce a blocking wall, adjust its height and jump past it', async () => {
    for (const blocked of [true, false]) {
      const project = compileDesign({...trail, blocks: [{...wall, height: blocked ? 2 : 0.55}]});
      const session = await play(project);
      try {
        await session.ready;
        const stuck = await session.advance(60, ['forward']);
        expect(stuck.state.player!.position[2]).toBeGreaterThan(-1.2);
        expect(stuck.state.terminal).toBe(false);
        const jump = await session.advance(90, ['forward', 'jump']);
        expect(jump.state.terminal).toBe(!blocked);
      } finally { session.dispose(); }
    }
  });

  it('keeps the final prize hidden until every guide is reached, then relocks on reset', async () => {
    const project = compileDesign({...trail, unlockFinal: true, quests: [
      {id: 'fox', x: 1, z: 0, message: 'Meet the keeper.'},
      {id: 'keeper', x: 1, z: -2, requires: 'fox', message: 'The prize is yours.'},
    ]});
    const session = await play(projectFromBundle(bundleGame(project)));
    try {
      await session.ready;
      expect(session.observe().publicState).toMatchObject({lockedPickup: 'star', requiredInteractions: ['fox', 'keeper']});
      expect(session.observe().nearby.some(n => n.id === 'star')).toBe(false);
      await session.perform('game.interact', {target: 'fox'});
      const blocked = await session.advance(60, ['forward']);
      expect(blocked.state.publicState?.requiredInteractions).toEqual(['keeper']);
      const unlocked = await session.perform('game.interact', {target: 'keeper'});
      expect(unlocked.state.publicState?.lockedPickup).toBeNull();
      expect(unlocked.state.nearby.some(n => n.id === 'star')).toBe(true);
      const won = await session.advance(30, ['forward']);
      expect(won.state).toMatchObject({terminal: true, score: 1, inventory: ['star']});
      expect((await session.reset()).publicState?.lockedPickup).toBe('star');
    } finally { session.dispose(); }
  });

  it('restarts on sensor contact and allows a jump to clear it on a second attempt', async () => {
    const lava = {id: 'lava', x: 0, z: -1.7, width: 2, depth: 0.35};
    const project = compileDesign({...trail, hazards: [lava]});
    const session = await play(project);
    try {
      await session.ready;
      const initial = session.observe();
      expect(initial.publicState?.restartPads).toEqual([{id: 'lava', centre: [0,0.09,-1.7], size: [2,0.18,0.35]}]);
      const hit = await session.advance(90, ['forward']);
      expect(hit.state).toMatchObject({runId: initial.runId + 1, tick: 0, terminal: false, score: 0,
        publicState: {lastHazard: 'lava'}});
      expect(hit.state.player).toEqual(initial.player);
      const won = await session.advance(90, ['forward', 'jump']);
      expect(won.state).toMatchObject({terminal: true, score: 1, inventory: ['star']});
      expect((await session.reset()).publicState?.lastHazard).toBeNull();
    } finally { session.dispose(); }
  });

  it('lets a quest be used again, and once without that', async () => {
    const well = {id: 'well', x: 1, z: 0, message: 'You drink.'};
    for (const again of [undefined, false, true]) {
      const project = compileDesign({...trail, quests: [{...well, ...(again !== undefined && {again})}]});
      const session = await play(projectFromBundle(bundleGame(project)));
      try {
        await session.ready;
        await session.perform('game.interact', {target: 'well'});
        expect(session.observe().nearby.find(n => n.id === 'well')?.available).toBe(!!again);
        if (again) expect((await session.perform('game.interact', {target: 'well'})).state.events).toHaveLength(2);
      } finally { session.dispose(); }
    }
    expect(() => compileDesign({...trail, quests: [{...well, again: 'yes'}]})).toThrow('design.quests[0].again');
  });

  it('loses by a fall where there is no ground, and wins by jumping between the blocks', async () => {
    const step = {width: 2, height: 0.5, depth: 2};
    const project = compileDesign({name: 'Over the clouds', terrain: 'none', pickups: [{id: 'star', x: 0, y: 1, z: -3.5}],
      blocks: [{id: 'start', x: 0, y: 0.5, z: 0, ...step}, {id: 'goal', x: 0, y: 0.5, z: -3.2, ...step}]});
    expect(project.nodes.some(n => ['ground', 'rim'].includes(n.id))).toBe(false);
    const session = await play(projectFromBundle(bundleGame(project)));
    try {
      await session.ready;
      const start = session.observe();
      expect(start.player!.position[1]).toBeCloseTo(1, 1);
      expect(start.publicState?.outcome).toBeNull();
      const fell = await session.advance(200, ['forward']);
      expect(fell.state).toMatchObject({terminal: true, score: 0, publicState: {outcome: 'lose'}});
      expect(fell.state.player!.position[1]).toBeLessThan(-3);
      await session.reset();
      const won = await session.advance(90, ['forward', 'jump']);
      expect(won.state).toMatchObject({terminal: true, score: 1, inventory: ['star']});
    } finally { session.dispose(); }
    // Without ground the start is as easy to get wrong as a hazard on it.
    expect(() => compileDesign({...trail, terrain: 'none'})).toThrow('over a block');
    expect(() => compileDesign({...trail, terrain: 'none', player: {x: 5, z: 0}, blocks: [{id: 'start', x: 0, z: 0, ...step}]})).toThrow('over a block');
  });

  it('takes a camera that follows, a sky and screens, and moves the same way', async () => {
    const plain = compileDesign(trail);
    expect([plain.camera?.follow, plain.controls, plain.hud, plain.environment, plain.shadows]).toEqual([undefined, undefined, undefined, undefined, undefined]);
    for (const camera of ['behind', 'side', 'above', 'first-person'] as const) {
      const project = projectFromBundle(bundleGame(compileDesign({...trail, camera, sky: 'sunset', screens: {title: 'Lantern Trail', win: 'Home!', lose: 'Lost'}})));
      expect(project.camera?.follow?.mode).toBe(camera);
      expect(project.environment?.sky?.style).toBe('clouds');
      expect(project.hud).toMatchObject({items: [{kind: 'score'}], title: {title: 'Lantern Trail'}, win: {title: 'Home!'}, lose: {title: 'Lost'}});
      const session = await play(project);
      try {
        await session.ready;
        const won = await session.advance(90, ['forward']);
        expect(won.state, camera).toMatchObject({terminal: true, inventory: ['star']});
      } finally { session.dispose(); }
    }
    expect(compileDesign({...trail, camera: 'overview'})).toEqual(plain);
    for (const bad of [{camera: 'free'}, {sky: 'purple'}, {screens: {pause: 'x'}}]) expect(() => compileDesign({...trail, ...bad})).toThrow('design.');
  });

  it('keeps every agent-provided value out of executable source', () => {
    const text = 'throw new Error("fake")';
    const project = compileDesign({...trail, name: text, quests: [{id: 'guide', x: 1, z: 0, message: text}]});
    expect(project.code).toBe(compileDesign(trail).code);
    expect(project.code).not.toContain(text);
    expect(project.nodes.find(n => n.id === 'guide')?.interaction?.message).toBe(text);
  });

  it('bounds scene and title sizes and rejects unknown data at every depth', () => {
    expect(designSchema).toMatchObject({additionalProperties: false, required: ['name', 'pickups'],
      properties: {pickups: {maxItems: 20, items: {additionalProperties: false}}}});
    for (const patch of [
      {name: 'A'.repeat(65)}, {name: 'hidden\u202e'}, {speed: NaN}, {ground: 'red'}, {background: '#zzzzzz'},
      {player: {x: 0, z: Infinity}}, {code: 'alert(0)'}, {backend: {}}, {levels: []}, {pickups: []},
      {pickups: Array(21).fill(trail.pickups[0])}, {pickups: new Array(1)}, {pickups: [trail.pickups[0], null]},
      {pickups: [{x: 0, z: 1, id: 'player'}]}, {pickups: [trail.pickups[0], trail.pickups[0]]},
      {blocks: [{...wall, id: 'star'}]}, {blocks: [{...wall, body: {}}]}, {blocks: [{...wall, height: 0}]},
      {unlockFinal: true}, {unlockFinal: 1}, {hazards: [{id: 'pad', x: 0, z: 0, width: 1, depth: 1}]},
      {quests: [{id: 'npc', x: 1, z: 0, message: 'Hello', requires: 'missing'}]},
      {decorations: [{id: 'a', x: 0, z: 0, kind: 'gltf'}]}, {player: JSON.parse('{"x":0,"z":0,"__proto__":{}}')},
    ]) expect(() => compileDesign({...trail, ...patch})).toThrow();
  });

  it('rejects getters before reading them and points at malformed fields', () => {
    let read = false;
    const player = {z: 0, get x() { read = true; return 0; }};
    expect(() => compileDesign({...trail, player})).toThrow('design.player');
    expect(read).toBe(false);
    expect(() => compileDesign({...trail, pickups: [{id: 'star', x: 1}]})).toThrow('design.pickups[0].z');
  });
});
