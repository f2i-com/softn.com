import { createLandscape, createProject, followDefaults, makeNode, startingLight,
  type GameNode, type GameProject, type GraphNode, type Vec3 } from '@softn/game';
import { chooseSky, skies } from '../skies';

export interface Starter {
  id: 'empty' | 'collect' | 'platformer' | 'explore';
  name: string;
  description: string;
  create: () => GameProject;
}

/** A short chime as a WAV file: each note is a pitch in hertz and a length in seconds. */
function chime(notes: [number, number][]) {
  const rate = 11025, samples: number[] = [];
  for (const [pitch, seconds] of notes) {
    const count = Math.round(rate * seconds);
    for (let i = 0; i < count; i++) {
      const t = i / rate, fade = Math.min(1, i / 60) * Math.exp(-5 * i / count);
      samples.push(Math.round(128 + 90 * fade * (Math.sin(2 * Math.PI * pitch * t) + .25 * Math.sin(4 * Math.PI * pitch * t)) / 1.25));
    }
  }
  const text = (value: string) => Array.from(value, c => c.charCodeAt(0));
  const number = (value: number, bytes: number) => Array.from({ length: bytes }, (_, i) => value >>> 8 * i & 255);
  const bytes = [...text('RIFF'), ...number(36 + samples.length, 4), ...text('WAVEfmt '), ...number(16, 4), ...number(1, 2), ...number(1, 2),
    ...number(rate, 4), ...number(rate, 4), ...number(1, 2), ...number(8, 2), ...text('data'), ...number(samples.length, 4), ...samples];
  return 'data:audio/wav;base64,' + btoa(bytes.map(byte => String.fromCharCode(byte)).join(''));
}
const sounds = () => ({
  pickup: chime([[988, .07], [1319, .2]]),
  win: chime([[659, .12], [784, .12], [1047, .4]]),
});

function base(name: string, sky: string, fields: Partial<GameProject>): GameProject {
  const project = createProject(name);
  return { ...project, ...startingLight, ...chooseSky(skies.find(s => s.name === sky)!, project), sounds: sounds(), ...fields };
}
const coin = (index: number, position: Vec3): GameNode => makeNode('coin', 'coin' + (index + 1), {
  name: 'Coin ' + (index + 1), role: 'pickup', position, sound: { clip: 'pickup', on: 'pickup', volume: .7 } });
const row = (first: GraphNode, ...rest: GraphNode[]) => [first, ...rest].map((node, i, all) => i + 1 < all.length ? { ...node, next: all[i + 1].id } : node);

function collect(): GameProject {
  // Trees stand around the play area, for inside it they would come between the camera and the player.
  const trees: Vec3[] = [[-8, 0, -14], [2, 0, -16], [11, 0, -12], [16, 0, -1], [-16, 0, -4], [-15, 0, 7], [14, 0, 9]];
  const lamps: Vec3[] = [[3, 0, 0], [-3.5, 0, 2], [-2.5, 0, -3.5]];
  const coins: Vec3[] = [[0, .77, -3], [4, .77, -4.5], [7.5, .77, -1], [4.5, .77, 4], [0, .77, 7], [-5, .77, 5], [-7, .77, -1], [-3.5, .77, -7]];
  return base('Collect', 'Clouds', {
    radius: 13, speed: 5,
    camera: { position: [0, 4, 12], target: [0, 0, 0], follow: { ...followDefaults.behind, height: 4 } },
    controls: { look: 'drag', stick: true },
    hud: { items: [{ id: 'coins', kind: 'score', at: 'top-left' }, { id: 'time', kind: 'timer', at: 'top' }],
      win: { title: 'All coins collected', button: 'Play again' } },
    nodes: [
      makeNode('cylinder', 'ground', { name: 'Meadow', color: '#86b95a', position: [0, -.25, 0], scale: [38, .5, 38], roughness: 1 }),
      makeNode('fox', 'player', { name: 'Fox', role: 'player', position: [0, 0, 3], rotation: [0, 180, 0] }),
      ...trees.map((position, i) => makeNode('maple', 'tree' + (i + 1), {
        name: 'Maple ' + (i + 1), position, rotation: [0, i * 67 % 360, 0], color: i % 2 ? '#e2a13a' : '#7fae4a' })),
      ...lamps.map((position, i) => makeNode('lantern', 'lantern' + (i + 1), { name: 'Lantern ' + (i + 1), position, role: 'solid' })),
      ...coins.map((position, i) => coin(i, position)),
    ],
    graph: { nodes: row({ id: 'won', kind: 'win', x: 60, y: 80 }, { id: 'chime', kind: 'sound', clip: 'win', x: 340, y: 80 }) },
    code: `// Hooks run while the game plays. Press Play to try changes.
export function collect(game) {
  // A little faster with every coin.
  game.speed += 0.2;
}
`,
  });
}

function platformer(): GameProject {
  // Left edge, width and height of the top.
  const steps: [number, number, number][] = [[-4, 7, 0], [4.6, 2.6, .7], [8.8, 2.6, 1.4], [13, 4.4, .8], [19, 3, 1.5], [23.6, 6.5, 1.5]];
  const middle = ([left, width]: [number, number, number]) => left + width / 2;
  return base('Platformer', 'Sunset', {
    speed: 5, radius: 40, physics: { gravity: 12, floor: null },
    camera: { position: [0, 3, 12], target: [0, 1, 0], follow: { ...followDefaults.side } },
    hud: { items: [{ id: 'coins', kind: 'score', at: 'top-left' }],
      win: { title: 'You made it', button: 'Play again' }, lose: { title: 'You fell', button: 'Try again' } },
    nodes: [
      makeNode('fox', 'player', { name: 'Fox', role: 'player', position: [-1.5, .05, 0], rotation: [0, 90, 0],
        body: { type: 'dynamic', shape: 'capsule', capsuleRadius: .27, friction: .8, lockLinearAxes: [false, false, true] } }),
      ...steps.map((step, i) => makeNode('box', 'platform' + (i + 1), {
        name: i === 0 ? 'Start' : i === steps.length - 1 ? 'Finish' : 'Platform ' + i, color: i % 2 ? '#c9784f' : '#a95f49',
        position: [middle(step), step[2] - .5, 0], scale: [step[1], 1, 3], roughness: .9, body: { type: 'static' } })),
      ...steps.slice(1, 5).map((step, i) => coin(i, [middle(step), step[2] + .77, 0])),
      // The last coin hangs in the gate, for picking up all of them wins as well.
      coin(4, [28.3, 2.27, 0]),
      makeNode('gate', 'gate', { name: 'Goal', position: [28, 1.5, 0], rotation: [0, 90, 0], scale: [.8, .8, .8] }),
      makeNode('maple', 'tree', { name: 'Maple', position: [-3, 0, -.9], scale: [.8, .8, .8] }),
    ],
    graph: { nodes: [
      ...row({ id: 'arrive', kind: 'enter', target: 'gate', radius: 1.2, x: 60, y: 80 }, { id: 'chime', kind: 'sound', clip: 'win', x: 340, y: 80 },
        { id: 'finish', kind: 'end', result: 'win', x: 620, y: 80 }),
      // Below the platforms there is nothing to land on.
      ...row({ id: 'gap', kind: 'fall', below: -6, x: 60, y: 260 }, { id: 'lost', kind: 'end', result: 'lose', x: 340, y: 260 }),
    ] },
    code: `// Reaching the gate wins and falling loses: see the Logic tab. Coins on the way are extra.
export function start(game) {
  game.speed = game.project.speed;
}
`,
  });
}

function explore(): GameProject {
  const lamps: Vec3[] = [[-9, 0, -14], [15, 0, -6], [6, 0, 17]];
  const count: GraphNode[] = row({ id: 'add', kind: 'set', name: 'found', mode: 'add', value: 1, x: 340, y: 80 },
    { id: 'chime', kind: 'sound', clip: 'pickup', x: 620, y: 80 },
    { id: 'all', kind: 'number', name: 'found', compare: '>=', value: lamps.length, x: 900, y: 80 },
    { id: 'finish', kind: 'end', result: 'win', x: 1180, y: 80 });
  const landscape = { ...createLandscape('meadow'), size: 32, clearing: 22, amplitude: 5 };
  return base('Explore', 'Clear day', {
    speed: 6, radius: 80, landscape, physics: { gravity: 12, floor: null }, fog: { color: skies[0].sky.horizon, density: .012 },
    camera: { position: [0, 4, 12], target: [0, 1, 0], follow: { ...followDefaults.behind, avoidWalls: true } },
    controls: { look: 'drag', stick: true },
    hud: { items: [{ id: 'lanterns', kind: 'score', at: 'top-left', text: 'Lanterns', number: 'found', max: lamps.length }],
      win: { title: 'All lanterns found', button: 'Play again' } },
    nodes: [
      makeNode('fox', 'player', { name: 'Fox', role: 'player', position: [0, .05, 3], rotation: [0, 180, 0],
        body: { type: 'dynamic', shape: 'capsule', capsuleRadius: .27, friction: .8 } }),
      makeNode('gate', 'gate', { name: 'Torii gate', position: [0, 0, -4] }),
      ...lamps.map((position, i) => makeNode('lantern', 'lantern' + (i + 1), { name: 'Lantern ' + (i + 1), position, scale: [1.5, 1.5, 1.5],
        interaction: { radius: 2.5, objective: 'lantern' + (i + 1), message: 'You found a lantern.' } })),
    ],
    graph: { nodes: [
      ...lamps.map((_, i): GraphNode => ({ id: 'use' + (i + 1), kind: 'interact', target: 'lantern' + (i + 1), next: 'add', x: 60, y: 80 + i * 130 })),
      ...count,
    ] },
    code: `// Walk to a lantern and press E. The Logic tab counts them.
export function start(game) {
  game.speed = game.project.speed;
}
`,
  });
}

export const starters: Starter[] = [
  { id: 'empty', name: 'Empty', description: 'A blank scene with light and shadows', create: () => ({ ...createProject(), ...startingLight }) },
  { id: 'collect', name: 'Collect', description: 'Run through a meadow and pick up coins', create: collect },
  { id: 'platformer', name: 'Platformer', description: 'Jump from platform to platform, seen from the side', create: platformer },
  { id: 'explore', name: 'Explore', description: 'Find the lanterns in open country', create: explore },
];
