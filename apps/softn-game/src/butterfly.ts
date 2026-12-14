import { zlibSync } from 'fflate';

// The example is ordinary glTF 2.0. Generate it locally so the same asset can
// be opened by the editor and used by tests without a CDN or binary fixture.
function base64(bytes: Uint8Array) {
  let result = '';
  for (let i = 0; i < bytes.length; i += 4096) result += String.fromCharCode(...bytes.subarray(i, i + 4096));
  return btoa(result);
}

function pngChunk(type: string, data: Uint8Array) {
  const chunk = new Uint8Array(12 + data.length);
  const view = new DataView(chunk.buffer);
  view.setUint32(0, data.length);
  chunk.set(new TextEncoder().encode(type), 4);
  chunk.set(data, 8);
  let crc = -1;
  for (const byte of chunk.subarray(4, -4)) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  view.setUint32(chunk.length - 4, ~crc);
  return chunk;
}

// Radial UVs. U follows the scalloped edge and V follows a vein out from
// the thorax. Both sides share the atlas, with body swatches on its last row.
function wingTexture() {
  const n = 256;
  const rgb = new Uint8Array(n * (3 * n + 1));
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const u = (x + .5) / n, v = (y + .5) / 224;
      const sector = u * 8 + .09 * Math.sin(v * 5 + u * 9);
      const vein = Math.abs(sector - Math.round(sector));
      const arc = v + .035 * Math.cos(2 * Math.PI * sector);
      const light = Math.sin(Math.PI * clamp((arc - .05) * 1.3)) * (.74 + .26 * Math.sin(vein * Math.PI));
      let color = [10 + 10 * light, 48 + 161 * light, 119 + 136 * Math.sqrt(light)];
      if (vein < .026 + .067 * v || u < .016 || u > .984 || arc > .795 || v < .065) color = [10, 19, 40];
      if (arc > .697 && arc < .768 && vein > .18) color = [65, 233, 255];
      if (Math.hypot((vein - .5) * 3.7, (arc - .843) * 31) < 1) color = [242, 254, 255];
      if (Math.hypot((vein - .32) * 10, (arc - .906) * 68) < 1) color = [153, 225, 255];
      if (y >= 232) color = x < 64 ? [12, 20, 39] : x < 128 ? [23, 63, 95] : x < 192 ? [50, 198, 223] : [237, 253, 255];
      rgb.set(color, y * (3 * n + 1) + 1 + 3 * x);
    }
  }
  const header = new Uint8Array(13);
  const view = new DataView(header.buffer);
  view.setUint32(0, n);
  view.setUint32(4, n);
  header.set([8, 2], 8);
  return base64(new Uint8Array([
    137, 80, 78, 71, 13, 10, 26, 10, ...pngChunk('IHDR', header),
    ...pngChunk('IDAT', zlibSync(rgb)), ...pngChunk('IEND', new Uint8Array()),
  ]));
}

const clamp = (n: number) => Math.min(1, Math.max(0, n));
type Point = [number, number, number];

export function butterflySource(): string {
  const positions: number[] = [], normals: number[] = [], uv: number[] = [];
  const joints: number[] = [], weights: number[] = [], indices: number[] = [];
  function vertex(p: Point, normal: Point, u: number, v: number, joint = 0, weight = 1) {
    positions.push(...p);
    normals.push(...normal);
    uv.push(u, v);
    joints.push(joint, 0, 0, 0);
    weights.push(weight, 1 - weight, 0, 0);
  }

  // Front and rear wings each fan out from the hinge. A short transition
  // between the thorax and each wing blends the two bone weights.
  function wing(side: number, front: boolean, edge: number[][]) {
    const base = positions.length / 3;
    const pivotZ = front ? .07 : -.045;
    for (const [ring, t] of [.015, .11, .5, .85, 1].entries()) {
      for (let i = 0; i < edge.length; i++) {
        const [x, z] = edge[i];
        const px = .024 + (x - .024) * t;
        const y = (front ? .009 : -.008) + .09 * px + .034 * Math.sin(t * Math.PI);
        vertex([side * px, y, pivotZ + t * (z - pivotZ)], [0, 1, 0],
          i / (edge.length - 1), t * .875, side > 0 ? 1 : 2, clamp(t * 8));
        if (ring && i) {
          const a = base + ring * edge.length + i, b = a - edge.length;
          if (side > 0) indices.push(b - 1, a - 1, a, b - 1, a, b);
          else indices.push(b - 1, a, a - 1, b - 1, b, a);
        }
      }
    }
  }

  // Successive cross sections along Z, with one palette index per ring.
  function tube(rings: [x: number, y: number, z: number, radius: number, swatch: number][]) {
    for (let j = 0; j < rings.length; j++) {
      const [x, y, z, radius, swatch] = rings[j];
      const start = positions.length / 3;
      for (let i = 0; i < 8; i++) {
        const dx = Math.cos(i * Math.PI / 4), dy = Math.sin(i * Math.PI / 4);
        vertex([x + dx * radius, y + dy * radius, z], [dx, dy, 0], (swatch + .5) / 4, .96);
        const a = start + i, b = start + (i + 1) % 8;
        if (j) indices.push(a - 8, b - 8, a, b - 8, b, a);
      }
    }
  }
  tube([[0, 0, -.326, .002, 0], [0, 0, -.26, .022, 1], [0, 0, -.11, .032, 1], [0, 0, -.09, .033, 2],
    [0, 0, -.077, .037, 0], [0, 0, .04, .054, 1], [0, .005, .106, .035, 0], [0, .012, .15, .052, 0],
    [0, .015, .196, .002, 0]]);
  for (const side of [-1, 1]) {
    wing(side, true, [
      [.047, .126], [.103, .224], [.214, .308], [.33, .374], [.47, .415], [.604, .43],
      [.688, .408], [.709, .359], [.696, .316], [.662, .272], [.661, .229], [.611, .17],
      [.606, .131], [.555, .074], [.532, .032], [.405, -.036], [.063, -.052],
    ]);
    wing(side, false, [
      [.08, .025], [.295, .029], [.456, .004], [.521, -.05], [.509, -.101], [.52, -.14],
      [.49, -.21], [.437, -.225], [.425, -.28], [.361, -.315], [.307, -.308], [.264, -.36],
      [.214, -.363], [.164, -.344], [.117, -.356], [.069, -.317], [.04, -.15],
    ]);
    tube([[side * .02, .028, .152, .007, 0], [side * .06, .092, .242, .005, 0],
      [side * .14, .133, .327, .004, 0], [side * .16, .14, .35, .012, 2], [side * .165, .142, .357, .001, 2]]);
    tube([[side * .035, .03, .134, .011, 0], [side * .035, .03, .163, .02, 2],
      [side * .035, .03, .18, .012, 0], [side * .035, .03, .19, .002, 3]]);
  }

  const bytes: number[] = [];
  const bufferViews: { buffer: number; byteOffset: number; byteLength: number }[] = [];
  const accessors: object[] = [];
  function add(values: number[], type: 'SCALAR' | 'VEC2' | 'VEC3' | 'VEC4' | 'MAT4', component = 5126) {
    const width = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 }[type];
    const array = component === 5126 ? new Float32Array(values) :
      component === 5123 ? new Uint16Array(values) : new Uint8Array(values);
    while (bytes.length % 4) bytes.push(0);
    const bufferView = bufferViews.push({ buffer: 0, byteOffset: bytes.length, byteLength: array.byteLength }) - 1;
    bytes.push(...new Uint8Array(array.buffer));
    const min = new Array(width).fill(Infinity), max = new Array(width).fill(-Infinity);
    array.forEach((v, i) => {
      min[i % width] = Math.min(min[i % width], v);
      max[i % width] = Math.max(max[i % width], v);
    });
    return accessors.push({ bufferView, componentType: component, type, count: values.length / width, min, max }) - 1;
  }
  const attributes = {
    POSITION: add(positions, 'VEC3'), NORMAL: add(normals, 'VEC3'), TEXCOORD_0: add(uv, 'VEC2'),
    JOINTS_0: add(joints, 'VEC4', 5121), WEIGHTS_0: add(weights, 'VEC4'),
  };
  const primitive = { attributes, indices: add(indices, 'SCALAR', 5123), material: 0 };
  const inverseBindMatrices = add([0, -.024, .024].flatMap(x =>
    [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, 0, 0, 1]), 'MAT4');
  const times = Array.from({ length: 17 }, (_, i) => i / 24);
  const input = add(times, 'SCALAR');
  const samplers = [1, -1].map(side => ({
    input, interpolation: 'LINEAR',
    output: add(times.flatMap((_, i) => {
      const half = side * (.205 + .365 * Math.sin(i * Math.PI / 8));
      return [0, 0, Math.sin(half), Math.cos(half)];
    }), 'VEC4'),
  }));
  return JSON.stringify({
    asset: { version: '2.0', generator: 'SoftN Game Studio' },
    scene: 0, scenes: [{ nodes: [0, 1] }],
    nodes: [
      { name: 'Cerulean', mesh: 0, skin: 0 }, { name: 'Thorax', children: [2, 3] },
      { name: 'Wing_R', translation: [.024, 0, 0] }, { name: 'Wing_L', translation: [-.024, 0, 0] },
    ],
    meshes: [{ primitives: [primitive] }],
    skins: [{ inverseBindMatrices, joints: [1, 2, 3], skeleton: 1 }],
    animations: [{ name: 'Flutter', samplers, channels: [0, 1].map(sampler => ({
      sampler, target: { node: sampler + 2, path: 'rotation' },
    })) }],
    materials: [{ doubleSided: true, pbrMetallicRoughness: {
      baseColorTexture: { index: 0 }, metallicFactor: .06, roughnessFactor: .54,
    } }],
    textures: [{ source: 0 }], images: [{ uri: 'data:image/png;base64,' + wingTexture() }],
    buffers: [{ byteLength: bytes.length, uri: 'data:application/octet-stream;base64,' + base64(new Uint8Array(bytes)) }],
    bufferViews, accessors,
  });
}
