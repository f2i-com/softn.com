import { afterEach, expect, it, vi } from 'vitest';
import { createGameSession, makeNode, validateProject, type GameHooks, type GameProject, type GameSession, type GraphNode } from '@softn/game';
import { bundleGame } from '../src/bundle';
import { examples } from '../src/examples';
import { flatGroundHeight, playProblems } from '../src/projectChecks';
import { starterCode } from '../src/projectFile';
import { projectFromBundle } from '../src/restore';
import { starters } from '../src/starters';

let session: GameSession;
afterEach(() => { session?.dispose(); vi.unstubAllGlobals(); });
const make = (id: string) => validateProject(starters.find(s => s.id === id)!.create());
async function play(project: GameProject) {
  // The game runs its script as a module with these exports.
  const hooks: GameHooks = await import('data:text/javascript,' + encodeURIComponent(project.code ?? ''));
  session = createGameSession(project, hooks, { mode: 'headless', clock: 'manual', seed: 42 });
  await session.ready;
  return session.game;
}
type Key = 'forward' | 'backward' | 'left' | 'right';
/** Hold the keys that lead to a place as the camera stands. */
async function walkTo([x, , z]: number[], near: number, limit = 1500) {
  const { game } = session;
  for (let ticks = 0; ticks < limit; ticks += 4) {
    const { position: p } = game.player!, dx = x - p.x, dz = z - p.z, away = Math.hypot(dx, dz);
    if (away < near || game.outcome || game.won) return away;
    const fx = p.x - game.camera.position.x, fz = p.z - game.camera.position.z, length = Math.hypot(fx, fz);
    const ahead = (dx * fx + dz * fz) / away / length, aside = (dz * fx - dx * fz) / away / length;
    const keys: Key[] = [];
    if (Math.abs(ahead) > .38) keys.push(ahead > 0 ? 'forward' : 'backward');
    if (Math.abs(aside) > .38) keys.push(aside > 0 ? 'right' : 'left');
    await session.advance(4, keys);
  }
  throw new Error('Did not arrive at ' + x + ', ' + z);
}

it('starts from projects that open again after an export', () => {
  expect(starters.map(s => s.name)).toEqual(['Empty', 'Collect', 'Platformer', 'Explore', 'Empty 2D', '2D platformer', '2D adventure', '2D shooter']);
  for (const starter of starters) {
    const project = validateProject(starter.create());
    const { code = starterCode, language = 'js' } = project;
    expect(JSON.parse(JSON.stringify(projectFromBundle(bundleGame(project)))), starter.name).toEqual(JSON.parse(JSON.stringify({ ...project, code, language })));
    // Two new scenes share nothing that an edit of the one could change in the other.
    expect(starter.create()).toEqual(project);
    if (project.nodes.length) expect(playProblems(project), starter.name).toEqual([]);
  }
});

it('wins Collect by picking up every coin', async () => {
  const game = await play(make('collect'));
  for (const coin of game.pickups) await walkTo(coin.position, .5);
  expect(game.score).toBe(8);
  expect(game.won).toBe(true);
}, 30000);

it('wins Platformer by jumping to the gate, and loses it in a gap', async () => {
  const project = make('platformer');
  let game = await play(project);
  for (let ticks = 0; ticks < 1500 && !game.outcome; ticks += 2) {
    const { x, z } = game.player!.position;
    expect(Math.abs(z)).toBeLessThan(.01);
    // Jump at the right edge of the platform.
    const edge = project.nodes.some(n => n.kind === 'box' && n.name !== 'Finish' && Math.abs(n.position[0] + n.scale[0] / 2 - x) < .35);
    await session.advance(2, edge ? ['right', 'jump'] : ['right']);
  }
  expect(game.outcome).toBe('win');
  expect(game.player!.position.x).toBeGreaterThan(26);
  expect(game.score).toBeGreaterThan(0);
  session.dispose();
  game = await play(project);
  for (let ticks = 0; ticks < 1500 && !game.outcome; ticks += 2) await session.advance(2, ['right']);
  expect(game.outcome).toBe('lose');
}, 30000);

it('wins Explore by using the three lanterns', async () => {
  const project = make('explore'), game = await play(project);
  for (const lantern of project.nodes.filter(n => n.interaction)) {
    expect(game.outcome).toBeUndefined();
    await walkTo(lantern.position, 2);
    expect(game.interact(lantern.id)).toBe(true);
  }
  expect(game.numbers.get('found')).toBe(3);
  expect(game.outcome).toBe('win');
}, 60000);

it('wins the 2D platformer by running to the flag, and loses it by standing in the spikes', async () => {
  const project = make('2d-platformer'), game = await play(project), flat = game.flat!, map = project.nodes.find(n => n.tiles)!.tiles!;
  const foes = project.nodes.filter(n => n.flat?.touch === 'hurt');
  for (let ticks = 0; ticks < 3600 && !game.outcome; ticks++) {
    const { x, y } = game.player!.position, feet = y - .45;
    const touch = (dx: number, dy: number) => map.key[flat.tileAt(x + dx, feet + dy) ?? '']?.touch;
    const holds = (dy: number) => ['solid', 'platform', 'bounce'].includes(touch(.7, dy) ?? '');
    const foe = foes.some(({ id }) => { const { visible, position: p } = game.objects.get(id)!; return visible && Math.abs(p.x - x - 1.1) < .7 && Math.abs(p.y - y) < 1; });
    const ahead = touch(.9, .3) === 'solid' || touch(.5, .3) === 'solid' || !holds(-.3) && !holds(-1.3) || touch(1.2, -.3) === 'hurt' || foe;
    // Holding the key makes the jump a high one.
    await session.advance(1, flat.vy > 0 || flat.grounded && ahead ? ['right', 'jump'] : ['right']);
  }
  expect(game.outcome).toBe('win');
  expect(game.score).toBeGreaterThan(0);
  session.dispose();
  const again = await play(project);
  for (let ticks = 0; ticks < 6000 && !again.outcome; ticks += 4) await session.advance(4, ['right']);
  expect(again.outcome).toBe('lose');
}, 30000);

it('wins the 2D adventure by walking round the hedges to every coin, slimes or not', async () => {
  const project = make('2d-adventure'), game = await play(project), flat = game.flat!, map = project.nodes.find(n => n.tiles)!.tiles!;
  const wide = map.rows[0].length, high = map.rows.length, cell = (p: { x: number; y: number }) => [Math.floor(p.x), Math.floor(p.y)];
  const free = (x: number, y: number) => map.key[flat.tileAt(x + .5, y + .5) ?? '']?.touch === undefined;
  /** The next square on the shortest way to a coin, searched from the coins to the player. */
  const step = () => {
    const left = game.pickups.filter(coin => game.objects.get(coin.id)!.visible).map(coin => cell(game.objects.get(coin.id)!.position));
    const [px, py] = cell(game.player!.position), seen = new Set(left.map(String)), queue = [...left];
    for (const [x, y] of queue) for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      if (x + dx === px && y + dy === py) return [x, y];
      const to = [x + dx, y + dy];
      if (to[0] < 0 || to[1] < 0 || to[0] >= wide || to[1] >= high || seen.has(String(to)) || !free(to[0], to[1])) continue;
      seen.add(String(to));
      queue.push(to);
    }
  };
  for (let ticks = 0; ticks < 9000 && !game.outcome && !game.won; ticks += 2) {
    const to = step(), { x, y } = game.player!.position, keys: ('left' | 'right' | 'forward' | 'backward')[] = [];
    if (to && Math.abs(to[0] + .5 - x) > .12) keys.push(to[0] + .5 > x ? 'right' : 'left');
    if (to && Math.abs(to[1] + .5 - y) > .12) keys.push(to[1] + .5 > y ? 'forward' : 'backward');
    await session.advance(2, keys);
  }
  expect(game.score).toBe(6);
  expect(game.won).toBe(true);
}, 30000);

it('wins the 2D shooter by firing from under the raiders, and loses the ship among them', async () => {
  const project = make('2d-shooter'), game = await play(project), flat = game.flat!;
  const raiders = project.nodes.filter(n => n.flat?.health).map(n => game.objects.get(n.id)!);
  for (let ticks = 0; ticks < 9000 && !game.outcome; ticks += 2) {
    const { x } = game.player!.position, there = raiders.filter(r => r.visible).sort((a, b) => Math.abs(a.position.x - x) - Math.abs(b.position.x - x))[0];
    flat.shoot(0, 1);
    await session.advance(2, there && Math.abs(there.position.x - x) > .3 ? [there.position.x > x ? 'right' : 'left'] : []);
  }
  expect(game.numbers.get('defeated')).toBe(12);
  expect(game.outcome).toBe('win');
  session.dispose();
  const again = await play(project);
  for (let ticks = 0; ticks < 6000 && !again.outcome; ticks += 4) await session.advance(4, again.player!.position.y < 4 ? ['forward'] : []);
  expect(again.outcome).toBe('lose');
}, 30000);

it('names what keeps a game from being played', () => {
  const collect = make('collect'), about = (project: GameProject) => playProblems(project).map(({ id, text, radius }) => ({ id, text, radius }));
  const coins = collect.nodes.filter(n => n.role === 'pickup').length;
  const change = (id: string, fields: object) => ({ ...collect, nodes: collect.nodes.map(n => n.id === id ? { ...n, ...fields } : n) });
  expect(about(change('player', { role: 'scenery' }))[0]).toMatchObject({ id: 'player', text: 'Nobody can pick up Coin 1, Coin 2 and ' + (coins - 2) + ' more. Give an object the Player role.' });
  const far = change('coin3', { position: [20, .77, 0] });
  expect(about(far)).toEqual([{ id: 'reach', radius: 20.5, text: 'Coin 3 is outside the play area, where the player cannot go.' }]);
  expect(about({ ...far, radius: 20.5 })).toEqual([]);
  // The edge of the area is still within arm's reach, and a script may move the coin.
  expect(about(change('coin3', { position: [collect.radius + .5, .77, 0] }))).toEqual([]);
  expect(about({ ...far, physics: {} }).map(p => p.id)).toEqual(['reach']);
  expect(about({ ...far, code: 'export function start(game) { game.objects.get("coin3").position.x = 2; }' })).toEqual([]);
  expect(about(change('coin3', { position: [20, .77, 0], hidden: true }))).toEqual([]);
  const box = { ...make('empty'), nodes: [{ ...collect.nodes[0], role: 'player' as const, position: [0, 0, 60] as [number, number, number], scale: [1, 1, 1] as [number, number, number] }] };
  expect(about(box).map(p => p.id)).toEqual(['view']);
  expect(about(make('empty')).map(p => p.text)).toEqual(['The scene is empty. Add an object to see something.']);
});

it('counts every place the player has to reach', () => {
  const land = make('explore'), at = (x: number, z = 0) => [x, 0, z] as [number, number, number];
  const player = land.nodes.find(n => n.role === 'player')!, gate = makeNode('gate', 'gate', { position: at(0, -34) });
  const arrive = (target = 'gate', radius = 1.5): GraphNode => ({ id: 'arrive', kind: 'enter', target, radius, x: 0, y: 0, next: 'end' });
  const end: GraphNode = { id: 'end', kind: 'end', result: 'win', x: 240, y: 0 };
  const walk: GameProject = { ...land, radius: 4.45, code: undefined, nodes: [player, gate], graph: { nodes: [arrive(), end] } };
  const about = (more: Partial<GameProject>) => playProblems({ ...walk, ...more }).filter(p => p.id === 'reach').map(({ text, radius, nodes }) => [text, radius, nodes.length]);
  const outside = (what: string) => what + ' outside the play area, where the player cannot go.';
  expect(about({})).toEqual([[outside('Gate is'), 34.5, 1]]);
  expect(about({ radius: 34.5 })).toEqual([]);
  // The player arrives as soon as it is near enough, here at the edge of the area.
  expect(about({ graph: { nodes: [arrive('gate', 30), end] } })).toEqual([]);
  // A place can be marked by an object that is not drawn. Scenery is only to look at.
  expect(about({ nodes: [player, { ...gate, hidden: true }] })).toEqual([[outside('Gate is'), 34.5, 1]]);
  expect(about({ graph: undefined })).toEqual([]);
  expect(about({ graph: { nodes: [arrive('$player'), end] } })).toEqual([]);

  const coin = makeNode('coin', 'coin', { position: at(12), role: 'pickup' });
  const lantern = makeNode('lantern', 'lantern', { position: at(20), interaction: { radius: 2.5, objective: 'light', message: '' } });
  // One area for all of them, or the next Play stops short of the gate.
  expect(about({ nodes: [player, coin, gate, lantern] })).toEqual([[outside('Coin, Gate, Lantern are'), 34.5, 3]]);
  expect(about({ nodes: [player, lantern], graph: undefined })).toEqual([[outside('Lantern is'), 20.5, 1]]);
  expect(about({ nodes: [player, lantern], graph: undefined, radius: 17.5 })).toEqual([]);
  // Used only after Logic has shown it.
  const use: GraphNode = { id: 'use', kind: 'interact', target: 'lantern', x: 0, y: 0 };
  expect(about({ nodes: [player, { ...lantern, hidden: true }], graph: { nodes: [use] } })).toEqual([[outside('Lantern is'), 20.5, 1]]);

  // What moves by itself can come to the player.
  const moves: GraphNode = { id: 'come', kind: 'move', target: 'gate', axis: 'z', value: 1, x: 0, y: 200 };
  const motion = { clips: [{ name: 'Come', duration: 2, tracks: [{ node: 'gate', keys: [{ time: 0, position: at(0, -34) }, { time: 2, position: at(0) }] }] }] };
  expect(about({ graph: { nodes: [arrive(), end, moves] } })).toEqual([]);
  expect(about({ motion } as unknown as Partial<GameProject>)).toEqual([]);
});

it('asks for a player wherever the game is about one', () => {
  for (const id of ['collect', 'platformer', 'explore']) {
    const project = make(id), alone = { ...project, nodes: project.nodes.filter(n => n.role !== 'player') };
    expect(playProblems(alone).map(p => p.id), id).toContain('player');
  }
  const text = 'No object has the Player role, so there is nobody to steer.';
  const still = { ...make('empty'), nodes: [makeNode('box', 'crate')] }, about = (more: Partial<GameProject>) => playProblems({ ...still, ...more }).map(p => p.text);
  const show = { items: [{ id: 'title', kind: 'text' as const, at: 'top' as const, text: 'Hello' }] };
  const block = (kind: object) => ({ graph: { nodes: [{ id: 'a', x: 0, y: 0, ...kind } as GraphNode] } });
  expect(about({ hud: show })).toEqual([text]);
  for (const kind of [{ kind: 'fall', below: -5 }, { kind: 'jump' }, { kind: 'enter', target: 'crate', radius: 1 }, { kind: 'move', target: '$player', axis: 'x', value: 1 }]) {
    expect(about(block(kind)), kind.kind).toEqual([text]);
  }
  // A game of buttons and turning boxes has nobody to steer.
  for (const more of [block({ kind: 'spin', target: 'crate', axis: 'y', value: 90 }), { hud: { items: [{ id: 'go', kind: 'button' as const, at: 'bottom' as const, text: 'Go' }] } },
    { ...block({ kind: 'enter', target: 'crate', radius: 1 }), code: 'export function update(game) { game.camera.position.x += 1; }' }]) expect(about(more)).toEqual([]);
});

it('says when the flat ground carries the player over a gap, and offers open space', () => {
  const project = make('platformer'), flat = { ...project, physics: { gravity: 12 } };
  expect(flatGroundHeight(flat)).toBe(0);
  expect(flatGroundHeight(project)).toBeUndefined();
  expect(playProblems(flat).map(p => [p.id, p.text])).toEqual([['gaps', 'The player cannot fall between Start and Platform 1. The ground there is a flat plane.']]);
  const water = makeNode('box', 'sea', { name: 'Sea', position: [10, -3, 0], scale: [80, 1, 80] });
  // With something of the author's own to land on, the plane is no surprise.
  expect(playProblems({ ...flat, nodes: [...flat.nodes, water] })).toEqual([]);
  // Low walls on the ground are not platforms to jump between.
  const walls = { ...flat, nodes: flat.nodes.map(n => n.role === 'player' ? { ...n, position: [-1.5, .05, 9] as [number, number, number] } : n) };
  expect(playProblems(walls).map(p => p.id)).not.toContain('gaps');
});

it('says nothing against any of the examples', async () => {
  // Three's glTF loader needs browser image APIs to read Flutter Meadow's embedded texture.
  vi.stubGlobal('self', globalThis);
  vi.stubGlobal('ProgressEvent', Event);
  vi.stubGlobal('createImageBitmap', async () => ({ width: 1, height: 1, close() {} }));
  const warned: string[] = [];
  for (const item of examples) warned.push(...playProblems(await item.load()).map(problem => item.name + ': ' + problem.text));
  expect(warned).toEqual([]);
}, 60000);
