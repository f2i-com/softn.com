import * as THREE from 'three';
import { makeNode, type GameProject, type GroveKind, type Vec3 } from './project';

type Paint = THREE.ColorRepresentation;
type Ring = [height: number, radius: number, depth?: number, dx?: number, dz?: number, color?: Paint];
const TAU = Math.PI * 2;
const shade = (color: Paint, light: number) => new THREE.Color(color).multiplyScalar(light);

// Bake the little parts into a single indexed mesh per editable object. No
// per-leaf scene nodes, draw calls or transform traffic across the worker.
class Model {
  private positions: number[] = [];
  private normals: number[] = [];
  private colors: number[] = [];
  private indices: number[] = [];
  private uvs: number[] = [];
  private radiusSquared = 0;
  private seed = 412;
  private parts = 0;

  /** `repeats` is how often a surface repeats in one unit. Zero leaves texture coordinates out. */
  constructor(private repeats = 0) {}

  random() {
    this.seed = (this.seed * 16807) % 2147483647;
    return this.seed / 2147483647;
  }

  // Join successive horizontal rings. Offsetting their centres bends a
  // branch or tail, varying the radius gives us hand-hewn edges.
  loft(paint: Paint, [x, y, z]: Vec3, sides: number, rings: Ring[], angle = 0, noise = 0) {
    const first = this.positions.length / 3;
    const base = new THREE.Color(paint);
    const { repeats } = this, begin = repeats && .37 * this.parts++;
    // Around to the far side and back, so that a pattern meets itself without a seam.
    const half = Math.ceil(sides / 2), wide = rings.reduce((sum, [, rx, rz = rx]) => sum + rx + rz, 0) / rings.length / 2;
    const across = Math.max(.25, Math.PI * wide * repeats);
    let along = begin;
    const sin = [], cos = [];
    for (let i = 0; i < sides; i++) {
      const a = angle + i * TAU / sides;
      sin.push(Math.sin(a));
      cos.push(Math.cos(a));
    }
    for (let j = 0; j < rings.length; j++) {
      const [h, rx, rz = rx, dx = 0, dz = 0, tint] = rings[j];
      const color = tint === undefined ? base : new THREE.Color(tint);
      const start = this.positions.length / 3;
      const ny = j === 0 ? -90 : j === rings.length - 1 ? 90 : 0;
      const radial = ny === 0 ? 127 : 90;
      if (repeats && j) {
        const [lastH, lastX, , lastDx = 0, lastDz = 0] = rings[j - 1];
        along += repeats * Math.hypot(h - lastH, rx - lastX, dx - lastDx, dz - lastDz);
      }
      for (let i = 0; i < sides; i++) {
        const r = noise ? 1 + noise * (this.random() - .5) : 1;
        const px = x + dx + rx * r * sin[i], py = y + h, pz = z + dz + rz * r * cos[i];
        this.radiusSquared = Math.max(this.radiusSquared, px * px + py * py + pz * pz);
        this.positions.push(px, py, pz);
        // Flat shading derives face normals in the GPU. Only the small
        // shadow offset needs vertex normals, so use the ring directions.
        this.normals.push(sin[i] * radial, ny, cos[i] * radial);
        this.colors.push(color.r, color.g, color.b);
        if (repeats) this.uvs.push(begin + across * (i <= half ? i / half : (sides - i) / (sides - half)), along);
        if (start > first) {
          const v = start + i;
          const next = start + (i + 1) % sides;
          this.indices.push(v - sides, next - sides, v, v, next - sides, next);
        }
      }
    }
    let low = first, last = this.positions.length / 3 - sides;
    // A lid is seen from its own side. With a surface it gets its own corners.
    if (repeats) [low, last] = [low, last].map(from => {
      const start = this.positions.length / 3;
      for (let i = from; i < from + sides; i++) {
        for (const list of [this.positions, this.normals, this.colors]) list.push(list[i * 3], list[i * 3 + 1], list[i * 3 + 2]);
        this.uvs.push(this.positions[i * 3] * repeats, -this.positions[i * 3 + 2] * repeats);
      }
      return start;
    });
    for (let i = 1; i < sides - 1; i++) {
      this.indices.push(low, low + i + 1, low + i, last, last + i, last + i + 1);
    }
  }

  box(paint: Paint, pos: Vec3, width: number, height: number, depth: number, lean = 0) {
    const w = width / Math.SQRT2;
    const d = depth / Math.SQRT2;
    this.loft(paint, pos, 4, [[-height / 2, w, d], [height / 2, w, d, lean]], Math.PI / 4);
  }

  // Sweep a rectangular cross section across the gate. Turning the loft
  // sideways leaves the ends closed and eliminates seams along the curve.
  beam(paint: Paint, length: number, thickness: number, depth: number, curve: (t: number) => number) {
    const start = this.positions.length;
    const rings: Ring[] = [];
    for (let i = -8; i <= 8; i++) {
      const t = i / 8;
      rings.push([t * length / 2, thickness / Math.SQRT2, depth / Math.SQRT2, -curve(t)]);
    }
    this.loft(paint, [0, 0, 0], 4, rings, Math.PI / 4);
    for (const array of [this.positions, this.normals]) {
      for (let i = start; i < array.length; i += 3) {
        const x = array[i];
        array[i] = array[i + 1];
        array[i + 1] = -x;
      }
    }
  }

  stone(paint: Paint, pos: Vec3, size: number) {
    const h = size * (.7 + this.random() * .65);
    this.loft(paint, pos, 6, [
      [-.04, size], [h * .55, size * .83], [h, size * .46, size * .49, size * .2],
    ], this.random(), .47);
  }

  mesh(emissive?: Paint, tilt = 0) {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3));
    geometry.setAttribute('normal', new THREE.Int8BufferAttribute(this.normals, 3, true));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(this.colors, 3));
    if (this.repeats) geometry.setAttribute('uv', new THREE.Float32BufferAttribute(this.uvs, 2));
    geometry.setIndex(this.indices);
    if (tilt) geometry.rotateX(tilt);
    geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), Math.sqrt(this.radiusSquared) + .001);
    const material = new THREE.MeshStandardMaterial({
      vertexColors: true, flatShading: true, roughness: .78, emissive: emissive ?? 0,
    });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.castShadow = mesh.receiveShadow = true;
    return mesh;
  }
}

function island(m: Model, moss: Paint) {
  const rock = '#504e64';
  m.loft(rock, [0, 0, 0], 23, [
    [-2.68, 1.58, 1.44, -.4, .3, '#333345'],
    [-2.08, 3.41, 3.3, 0, 0, '#413d55'],
    [-1, 4.77, 4.75, 0, 0, '#796573'], [-.17, 4.79],
  ], .12, .18);
  // Staggered basalt columns beneath the overhanging turf.
  for (let i = 0; i < 27; i++) {
    const a = i * TAU / 27;
    const x = Math.sin(a), z = Math.cos(a);
    const h = 1 + m.random() * 1.4;
    m.loft(shade(rock, .86 + m.random() * .9), [4.32 * x, 0, 4.32 * z], 6, [
      [-h, .31, .38, -x * .63, -z * .63, '#403c56'], [-.86, .72], [-.18, .66],
    ], a, .23);
  }
  m.loft(moss, [0, 0, 0], 30, [
    [-.63, 4.9, 4.9, 0, 0, '#8d5740'], [-.28, 5.19, 5.19, 0, 0, '#c98c4a'],
    [-.27, 5.25, 5.25, 0, 0, shade(moss, .59)], [-.09, 5.24],
    [0, 5.04, 5.04, 0, 0, shade(moss, .7)], [0, 3.54],
  ], 0, .04);
  for (let i = 0; i < 16; i++) {
    const z = 4.41 - i * .56;
    const x = Math.sin(z * 1.44) * .42;
    for (const d of [-1, 1]) {
      const w = .32 + m.random() * .15;
      m.loft(shade('#e8ce98', .72 + m.random() * .39), [x + d * .38, .025, z], 6, [
        [-.03, w, .27], [.028, w * .92, .25],
      ], .15 * m.random(), .2);
    }
  }
  for (let i = 0; i < 25; i++) {
    const a = TAU * i / 25;
    const x = 4.68 * Math.sin(a), z = 4.68 * Math.cos(a);
    if (Math.abs(x) < 1) continue;
    const size = .14 + m.random() * (z > 2 ? .28 : .39);
    m.stone('#838495', [x, 0, z], size);
    m.stone('#ada59c', [x + .34, 0, z - .28], size * .5);
    if (i % 3 !== 0) {
      const dx = Math.cos(a) * .41, dz = -Math.sin(a) * .41;
      m.stone('#588f49', [x + dx, 0, z + dz], .32);
      m.stone('#a7c543', [x + dx * 1.61, 0, z + dz * 1.61], .24);
    }
  }
  for (let i = 0; i < 115; i++) {
    const a = m.random() * TAU;
    const r = 1.46 + m.random() * 3.47;
    const x = Math.sin(a) * r, z = Math.cos(a) * r;
    if (Math.abs(x) < 1.13) continue;
    for (const side of [-1, 1]) {
      const h = .09 + m.random() * .2;
      m.loft(side === 1 ? '#bbdc52' : '#609348', [x, 0, z], 3, [[0, .08], [h, .006, .006, side * .12]]);
    }
    if (i % 3 === 0) {
      m.stone(i % 2 ? '#ffab2e' : '#fff6d0', [x, .145, z], .092);
      m.stone('#fff1c4', [x + .13, .08, z], .064);
    }
  }
  // Tufts of hanging grass break up the silhouette of the island.
  for (const a of [-2.7, -1.9, -1.2, -.69, .39, .96, 2.24, 2.7]) {
    for (let i = -1; i <= 1; i++) {
      const x = Math.sin(a + i * .051), z = Math.cos(a + i * .051);
      const h = (i === 0 ? .8 : .45) + .36 * m.random();
      m.loft(i === 0 ? '#659646' : moss, [5.21 * x, 0, 5.21 * z], 5, [
        [-h, .026, .026, -.09 * x, -.09 * z], [-.24, .195], [-.016, .13, .15, -.184 * x, -.184 * z],
      ]);
    }
  }
}

function maple(m: Model, color: Paint) {
  const bark = '#603736';
  m.loft(bark, [0, 0, 0], 7, [[0, .46], [.37, .26], [1.24, .19, .2, .18], [2.12, .12, .12, -.15], [3.1, .06]]);
  for (let i = 0; i < 5; i++) {
    const a = i * TAU / 5;
    m.loft(bark, [0, 0, 0], 5, [[0, .2, .2, .43 * Math.cos(a), .43 * Math.sin(a)], [.47, .13]]);
  }
  // Long sweeping lateral branches and overlapping pads of autumn leaves.
  const branches = [
    [-1.02, 2.14, .42, .82], [.95, 1.96, .03, .72], [-.95, 2.68, -.64, .87],
    [.71, 2.83, -.49, 1.01], [.28, 2.64, .9, .76], [-.35, 3.31, .25, 1.11],
  ];
  for (const [x, y, z, size] of branches) {
    m.loft(bark, [0, 0, 0], 5, [
      [y - 1.36, .128, .128, .03], [y - .64, .093, .093, x * .75, z * .78],
      [y, .068, .068, x, z],
    ]);
    for (let i = 0; i < 5; i++) {
      const a = TAU * i / 5;
      const w = (.54 + m.random() * .23) * size;
      const tint = shade(color, .68 + m.random() * .56);
      m.loft(tint, [x + .51 * size * Math.cos(a), y + m.random() * .26, z + .5 * size * Math.sin(a)], 7, [
        [-w * .51, w * .54, w * .54, 0, 0, shade(tint, .63)],
        [-w * .21, w], [w * .29, w * .85], [w * .61, w * .39, w * .52, -.11, 0, shade(tint, 1.38)],
      ], m.random(), .31);
    }
  }
  for (let i = 0; i < 30; i++) {
    const a = i * 2.4;
    const r = .6 + m.random() * 1.23;
    const h = i % 2 ? .045 : .3 + m.random() * 1.9;
    m.loft(color, [r * Math.sin(a), h, r * Math.cos(a)], 3, [[0, .07], [.062, .008, .006, .09]]);
  }
}

function gate(m: Model, red: Paint) {
  const timber = '#34283b', slate = '#324255', gold = '#f7b538';
  for (const d of [-1, 1]) {
    m.loft(red, [d * 1.32, 0, 0], 12, [[0, .184], [3.34, .155, .155, -d * .16]]);
    m.loft(timber, [d * 1.32, 0, 0], 12, [[0, .246], [.15, .243], [.2, .203], [.68, .197, .197, -d * .03]]);
    m.loft(gold, [d * 1.29, .68, 0], 12, [[0, .21], [.064, .21]]);
    m.box(timber, [d * 1.17, 3.15, 0], .48, .13, .48);
    m.box(gold, [d * 1.17, 3.07, 0], .39, .055, .39);
    m.box(gold, [d * 1.67, 2.68, 0], .075, .21, .194);
    m.box(timber, [d * 1.73, 2.68, 0], .045, .22, .21);
    m.box(timber, [d * 1.59, 2.38, 0], .032, .51, .032);
    m.loft(shade('#ff921f', 2.5), [d * 1.59, 2.08, 0], 9, [[-.23, .086], [-.16, .164], [.16, .164], [.23, .086]]);
    for (const y of [1.84, 2.32]) m.box(timber, [d * 1.59, y, 0], .19, .07, .19);
  }
  m.box(red, [0, 2.68, 0], 3.34, .2, .19);
  m.beam(red, 4.01, .23, .34, t => 3.33 + .12 * t ** 4);
  m.box(gold, [0, 2.99, .13], .43, .69, .13);
  m.box(timber, [0, 2.99, .16], .337, .59, .14);
  m.loft(gold, [0, 3, .235], 4, [[-.2, .01], [0, .107, .03], [.2, .01]]);
  m.beam(timber, 4.48, .18, .48, t => 3.52 + .18 * t ** 4);
  m.beam(slate, 4.55, .125, .57, t => 3.655 + .19 * t ** 4);
  m.beam('#eeb95e', 2.43, .071, .082, t => 2.25 + .25 * t ** 2);
  for (let i = -2; i <= 2; i++) {
    const y = 2.25 + .25 * (i * .42) ** 2;
    m.box('#fff6dc', [i * .507, y - .11, 0], .086, .18, .025, -.049);
    m.box('#fff6dc', [i * .507 + .05, y - .255, 0], .083, .17, .025, -.052);
  }
}

function lantern(m: Model, slate: Paint) {
  m.loft(slate, [0, 0, 0], 6, [
    [0, .36], [.13, .32], [.22, .15], [.63, .104], [.74, .33], [.81, .33],
  ]);
  m.box(shade('#ffcb57', 2.9), [0, 1, 0], .33, .41, .33);
  for (const x of [-.18, .18]) for (const z of [-.18, .18]) {
    m.box(slate, [x, 1, z], .051, .44, .051);
  }
  m.loft(slate, [0, 1.19, 0], 6, [[0, .417], [.067, .426], [.238, .117], [.26, .104]]);
  m.stone(slate, [0, 1.47, 0], .092);
}

function fox(m: Model, fur: Paint) {
  const black = '#352538', cream = '#fff3d6';
  m.loft(fur, [0, 0, -.12], 9, [[.22, .194, .29], [.42, .244, .43], [.69, .187, .32, 0, .095]]);
  // Curl the tail out to the right, tipping the brush in cream.
  m.loft(fur, [0, 0, -.31], 8, [
    [.28, .092], [.42, .213, .175, .18, -.21], [.68, .29, .26, .43, -.383],
    [.84, .225, .214, .48, -.393],
  ]);
  m.loft(cream, [.48, .84, -.703], 8, [[0, .225, .214], [.125, .168], [.346, .018, .018, .12]]);
  for (const d of [-1, 1]) {
    for (const z of [-.369, .156]) {
      m.loft(black, [d * .144, 0, z], 7, [[.03, .092, .122], [.165, .081], [.38, .105, .101, 0, 0, fur]]);
    }
    m.loft(fur, [d * .226, .992, .136], 5, [[0, .176, .126], [.31, .08, .071, d * .088], [.435, .01, .019, d * .11, 0, black]]);
    m.loft(black, [d * .226, 1.078, .206], 4, [[0, .106, .06], [.225, .009, .016, d * .089]]);
  }
  m.loft(cream, [0, .43, .231], 6, [[-.14, .019], [.08, .178, .084], [.244, .169]]);
  m.loft('#1da2a2', [0, .62, .122], 10, [[-.04, .269, .202], [.096, .265, .209]]);
  m.loft(fur, [0, .901, .164], 10, [[-.24, .22, .209], [-.115, .402, .306], [.124, .38, .316], [.273, .215, .2]]);
  for (const d of [-1, 1]) {
    m.loft(cream, [d * .153, .79, .358], 6, [[-.113, .12, .083], [.019, .229, .114], [.074, .11, .068, d * .081]]);
    m.loft(black, [d * .158, .93, .442], 8, [[-.054, .029], [0, .05], [.066, .032]]);
    m.box('#ffffff', [d * .158, .95, .486], .022, .023, .013);
  }
  m.loft(cream, [0, .78, .467], 6, [[-.063, .064], [.02, .164, .134], [.102, .075, .109]]);
  m.loft(black, [0, .842, .581], 6, [[-.041, .018], [.036, .062]]);
}

function coin(m: Model, gold: Paint) {
  m.loft(gold, [0, 0, 0], 16, [[-.074, .266], [-.051, .301], [.051, .301], [.074, .266]]);
  for (const d of [-1, 1]) {
    m.loft(shade(gold, .67), [0, .074 * d, 0], 16, [[-.008, .229], [.008, .229]]);
    m.loft('#fff5a7', [0, .082 * d, 0], 4, [[-.017, .124, .185], [.017, .124, .185]]);
  }
}

export function buildGroveModel(kind: GroveKind, color: string, repeats = 0): THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial> {
  const m = new Model(repeats);
  const build = { island, maple, gate, lantern, fox, coin };
  build[kind](m, color);
  return kind === 'coin' ? m.mesh('#9a650d', Math.PI / 2) : m.mesh();
}

/** A small, fully editable level. Use stage coordinates facing the camera. */
export function createGrove(): GameProject {
  function place(kind: GroveKind, id: string, name: string, x: number, z: number, scale = 1, angle = 25) {
    return makeNode(kind, id, {
      name,
      position: [Math.round((15 * x + 8 * z) / 17 * 100) / 100, kind === 'coin' ? .77 : 0,
        Math.round((15 * z - 8 * x) / 17 * 100) / 100],
      rotation: [0, angle, 0],
      scale: [scale, scale, scale],
      role: kind === 'fox' ? 'player' : kind === 'coin' ? 'pickup' : kind === 'maple' || kind === 'lantern' ? 'solid' : 'scenery',
    });
  }

  return {
    version: 1, name: 'Maple Shrine', background: '#252a35', sun: 2.15, speed: 3.5, radius: 4.45,
    nodes: [
      place('island', 'island', 'Floating island', 0, 0),
      place('gate', 'gate', 'Torii gate', 0, -2.4, 1, 17),
      place('maple', 'maple', 'Red maple', -3.52, -1.15, 1.05, 34),
      { ...place('maple', 'gold', 'Golden maple', 3.45, -1.43, .91, 124), color: '#ff9d1f' },
      place('lantern', 'left', 'Stone lantern L', -1.67, -.56, .84),
      place('lantern', 'right', 'Stone lantern R', 1.67, -.56, .84),
      place('fox', 'fox', 'Fox', 0, 1.63, 1.04, -3),
      ...[[-3.56, .82], [-1.77, 2.89], [1.84, 2.92], [3.62, .74], [0, -2.4]]
        .map(([x, z], i) => place('coin', 'coin' + i, 'Coin ' + (i + 1), x, z, 1, 14 + i * 9)),
    ],
  };
}
