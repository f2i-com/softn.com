import { createAnimation, createProject, createShader, inspectModel, makeNode, terrainHeight,
  type GameProject, type PolygonMesh, type TerrainData, type Vec3 } from '@softn/game';
import { butterflySource } from './butterfly';

const size = 8.4;

// The water plane intersects a shallow basin. Its shoreline follows the actual
// height field, so a stroke with the terrain brush can move the water's edge.
function meadow(): TerrainData {
  const resolution = 32, heights = [];
  for (let j = 0; j <= resolution; j++) for (let i = 0; i <= resolution; i++) {
    const x = size * (i / resolution - .5), z = size * (j / resolution - .5);
    const edge = Math.min(1, (size / 2 - Math.max(Math.abs(x), Math.abs(z))) * 1.6);
    const hill = (a: number, b: number, w: number) => Math.exp(-((x - a) ** 2 + (z - b) ** 2) / w);
    const pond = Math.hypot((x - 2.1 + .22 * Math.cos(z * 3)) / 1.52, (z + .28) / 2.18);
    const h = .22 + .57 * hill(-3, -.7, 2.1) + .79 * hill(1.5, -3.1, 2.7) + .64 * hill(-1.7, -3.1, 3.2)
      + .06 * Math.cos(3 * x) * Math.sin(2 * z) - .54 * Math.min(1, Math.max(0, 2.3 * (1.13 - pond)));
    heights.push(Number((.04 + h * edge).toFixed(3)));
  }
  return { size, resolution, heights };
}

// Build the cutaway edges as editable polygon rings.
function layer(id: string, name: string, color: string, rings: number[][]) {
  const mesh: PolygonMesh = { vertices: [], faces: [[3, 2, 1, 0]] };
  rings.forEach(([y, r], i) => {
    mesh.vertices.push([-r, y, r], [r, y, r], [r, y, -r], [-r, y, -r]);
    if (i) for (let j = 0; j < 4; j++) {
      const a = 4 * i + j, b = 4 * i + (j + 1) % 4;
      mesh.faces.push([a - 4, b - 4, b, a]);
    }
  });
  return makeNode('mesh', id, { name, mesh, color });
}

// Group small details by material so an entire patch is one editable mesh.
function wildflowers(terrain: TerrainData) {
  const patch = (): PolygonMesh => ({ vertices: [], faces: [] });
  const grass = patch(), petals = patch(), pollen = patch(), stones = patch();
  const face = (mesh: PolygonMesh, ...points: Vec3[]) => mesh.faces.push(points.map(p =>
    mesh.vertices.push(p.map(n => Number(n.toFixed(3))) as Vec3) - 1));
  const circle = (x: number, y: number, z: number, r: number, a: number): Vec3 =>
    [x + Math.sin(a) * r, y, z + Math.cos(a) * r];
  function flower(x: number, y: number, z: number, r: number) {
    const heart: Vec3[] = [];
    for (let i = 0; i < 6; i++) {
      const a = i * Math.PI / 3;
      face(petals, [x, y, z], circle(x, y + .015, z, .76 * r, a - .5),
        circle(x, y + .04, z, r, a), circle(x, y + .015, z, .76 * r, a + .5));
      heart.push(circle(x, y + .022, z, .45 * r, a));
    }
    face(pollen, ...heart);
  }
  for (const [cx, cz] of [[-3.1, 3.28], [-3.4, 1.6], [-.45, 3.45], [1.24, 3.63], [3.5, 3.18],
    [3.81, -.79], [.1, .04], [.57, -2], [-2.97, -2.49], [-.27, -2.4]]) {
    for (let i = 0; i < 12; i++) {
      const [x, , z] = circle(cx, 0, cz, .17 * Math.sqrt(i), 2.4 * i + cx);
      const y = terrainHeight(terrain, x, z);
      if (y < .14) continue;
      const h = .16 + .084 * Math.sin(z * 6 + i);
      for (const d of [-1, 1]) face(grass, [x - .07, y - .03, z], [x + .07, y - .03, z],
        [x + d * .13, y + h, z + d * .13]);
      if (i % 3 === 0) flower(x, y + h, z, .147);
    }
  }
  for (const [x, z, r] of [[2, 1, .28], [1.58, .89, .17], [2.61, -.89, .32], [2.85, -.39, .21]]) {
    face(grass, [x, .135, z], ...Array.from({ length: 10 }, (_, i) => circle(x, .135, z, r, i * .6 + x)));
    if (r > .25) flower(x, .15, z, .16);
  }
  for (let i = 0; i < 23; i++) {
    const x = 2.1 + 1.58 * Math.sin(i * .294), z = -.28 + 2.1 * Math.cos(i * .294);
    const y = terrainHeight(terrain, x, z);
    if (y > .41 || y < -.04 || i % 5 === 0) continue;
    const r = .19 + .065 * Math.sin(i * 4);
    const ring = Array.from({ length: 6 }, (_, j) => circle(x, y - .05, z, r, i + j * Math.PI / 3));
    const top = ring.map(([a, , b]): Vec3 => [.6 * a + .4 * x, y + .71 * r, .6 * b + .4 * z]);
    face(stones, ...top);
    ring.forEach((p, j) => face(stones, p, ring[(j + 1) % 6], top[(j + 1) % 6], top[j]));
  }
  return [grass, petals, pollen, stones].map((mesh, i) => makeNode('mesh', 'patch' + i, {
    name: ['Meadow grass', 'Daisies', 'Pollen', 'River stones'][i],
    color: ['#3a9848', '#fff6e2', '#ffae1a', '#a8a3a3'][i], mesh,
  }));
}

/** A spring diorama with an animated glTF, two dynamic bodies and a playable coin trail. */
export async function createMeadow(): Promise<GameProject> {
  const model = await inspectModel(butterflySource());
  const terrain = meadow();
  const at = (x: number, z: number, lift = 0): Vec3 =>
    [x, Number((terrainHeight(terrain, x, z) + lift).toFixed(3)), z];
  const tree = (id: string, name: string, color: string, x: number, z: number, scale: number) =>
    makeNode('maple', id, { name, color, position: at(x, z, -.09), scale: [scale, scale, scale],
      role: 'solid', rotation: [0, x * 28, 0], shader: { ...createShader('Toon'), strength: .6 } });
  function spring(id: string, name: string, x: number, z: number, height: number, color: string) {
    return [
      makeNode('cylinder', id + '-base', { name: name + ' base', position: at(x, z, .1),
        scale: [.93, .38, .93], color: '#49435f', body: { type: 'static' } }),
      makeNode('cylinder', id + '-rim', { name: name + ' rim', position: at(x, z, .234),
        scale: [.956, .055, .956], color: '#ffbb4b', metalness: .24 }),
      makeNode('sphere', id, { name, position: at(x, z, height), color, scale: [.61, .61, .61],
        roughness: .22, metalness: .18, body: { type: 'dynamic', restitution: .77, shape: 'sphere' } }),
    ];
  }
  return {
    ...createProject('Flutter Meadow'), background: '#222b42', radius: 3.84, physics: { gravity: 12 },
    nodes: [
      makeNode('gltf', 'butterfly', { name: 'Butterfly', model, animation: createAnimation(model),
        position: [1.35, 2.31, 1.32], scale: [1.65, 1.65, 1.65], rotation: [22, 18, 0] }),
      makeNode('fox', 'fox', { name: 'Fox', role: 'player', position: at(-.47, 2.14),
        rotation: [0, 55, 0], scale: [1.08, 1.08, 1.08] }),
      makeNode('terrain', 'meadow', { name: 'Meadow', terrain, color: '#99d65f' }),
      makeNode('box', 'pond', { name: 'Lily pond', color: '#087bb1', position: [2.03, .058, -.29],
        scale: [3.78, .108, 5.15], shader: { ...createShader('Water'), accent: '#5dffef', strength: .8 } }),
      tree('blossom', 'Blossom maple', '#ff618b', -3, -.25, .89),
      tree('honey', 'Honey maple', '#ffa22d', 2.64, -2.78, .82),
      tree('mint', 'Mint maple', '#29bb91', -1.66, -3.22, .69),
      ...spring('ball', 'Spring ball', -1.96, 2.77, 1.85, '#fa4761'),
      ...spring('pearl', 'Pearl', 3.17, 1.83, 1.23, '#56e2f3'),
      ...[[-1.95, .37], [-2.42, -1.94], [-.23, -3.13], [1.85, -2.24], [1.84, 2.58]].map(([x, z], i) =>
        makeNode('coin', 'coin' + i, { name: 'Coin ' + (i + 1), role: 'pickup', position: at(x, z, .72),
          rotation: [0, 14 + 9 * i, 0] })),
      ...wildflowers(terrain),
      layer('turf', 'Grass verge', '#6db647', [[-.31, 4.19], [-.16, 4.28], [-.02, 4.28], [.04, 4.2]]),
      layer('soil', 'Clay', '#c48457', [[-.66, 4.08], [-.35, 4.19], [-.31, 4.19]]),
      layer('rock', 'Bedrock', '#605673', [[-1.37, 3.56], [-.88, 4.07], [-.66, 4.08]]),
    ],
    graph: { nodes: [
      { id: 'key', kind: 'key', key: 'e', x: 30, y: 35, next: 'launch' },
      { id: 'launch', kind: 'impulse', target: 'ball', axis: 'y', value: 6, x: 300, y: 35 },
      { id: 'win', kind: 'win', x: 30, y: 205, next: 'cheer' },
      { id: 'cheer', kind: 'impulse', target: 'pearl', axis: 'y', value: 7, x: 300, y: 205 },
    ] },
    code: `// Press E to launch the red ball. Open Logic to change the impulse.
let hoverHeight = 0;

export function start(game) {
  const butterfly = game.objects.get('butterfly');
  if (butterfly) hoverHeight = butterfly.position.y;

  device(game);
}

// Again when the player goes over to a gamepad or back to the keys. A touch screen has no button to bounce with.
export function device(game) {
  const tip = document.getElementById('message'), { input } = game;
  if (tip && !game.won) tip.textContent = input.device === 'touch' ? 'Hold an arrow to collect the coins'
    : 'Collect the coins  ·  ' + input.nameOf('move') + ' to move  ·  ' + input.nameOf('use') + ' to bounce';
}

export function update(game) {
  const butterfly = game.objects.get('butterfly');
  if (butterfly) butterfly.position.y = hoverHeight + 0.14 * Math.sin(2.5 * game.time);
}`,
  };
}
