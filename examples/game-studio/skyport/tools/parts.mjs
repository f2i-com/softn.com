// The models of the harbour, all made of plain shapes, in metres. What one stands on has its top at 0.
import { linear } from '../../arcade/tools/gltf.mjs'
import { cloud2, hash, mix, noise2, random, smooth } from '../../arcade/tools/noise.mjs'
import { material, solid } from '../../arcade/tools/solid.mjs'

const { PI, abs, cos, max, min, sin, sqrt } = Math
const mats = {
  wood: material('wood', { rough: 0.78 }), steel: material('steel', { rough: 0.42, metal: 0.75 }), paint: material('paint', { rough: 0.45, coat: 0.3, coatRough: 0.25 }), brass: material('brass', { rough: 0.26, metal: 1 }), rope: material('rope', { rough: 0.95 }),
  canvas: material('canvas', { rough: 0.72 }), glass: material('glass', { rough: 0.18, coat: 1 }), lamp: material('lamp', { rough: 0.4, glow: [2.4, 1.5, 0.6] }), dark: material('dark', { rough: 0.6 }),
  pane: material('pane', { rough: 0.12, coat: 1, glow: [2.1, 1.2, 0.42] }),
}
const iron = '#4b5359', rust = linear('#6b3d24')
/** Boards: each has its own tone, with grain along it. `along` is the axis of the grain. */
const boards = (hex, seed = 0, along = 2) => (p) => {
  const c = linear(hex), q = along === 2 ? [p[0], p[2]] : [p[2] + p[1] * 3, p[0]], g = noise2(q[0] * 60 + seed, q[1] * 3.1, 0), h = noise2(q[0] * 9 + seed * 7, q[1] * 1.3)
  return c.map((v) => v * (0.72 + 0.34 * g) * (0.82 + 0.3 * h))
}
const worn = (hex, seed = 0) => (p) => {
  const c = linear(hex), n = cloud2(p[0] * 1.7 + seed, p[1] * 1.7 + p[2] * 1.3, 4), t = smooth(0.62, 0.74, n) * 0.8
  return c.map((v, k) => mix(v * (0.75 + 0.45 * n), rust[k], t))
}
const box = (s, mat, tone, at, size, turn, r) => s.at(at, (q) => q.box(mat, tone, size, r ?? min(...size) * 0.12), turn)
const pole = (s, mat, tone, a, b, r, n = 8) => s.tube(mat, tone, [a, b], r, n)

/** Two metres of a dock: boards across two steel beams. */
export function dock(seed = 0, old = false) {
  const s = solid(), r = random(seed * 91 + 5), n = 8, tones = old ? ['#7b7468', '#6d655a', '#857d6f', '#5f584e'] : ['#a07c54', '#93704a', '#ad8a60', '#8a6844']
  for (let i = 0; i < n; i++) {
    const w = 2 / n - 0.018, x = -1 + (i + 0.5) * (2 / n), long = 3.2 + (r() - 0.5) * 0.1
    box(s, mats.wood, boards(tones[Math.floor(r() * 4)], i * 13 + seed * 5), [x, -0.045 - r() * 0.012, (r() - 0.5) * 0.05], [w, 0.09, long], [0, (r() - 0.5) * 0.5, 0], 0.008)
    for (const z of [-1.15, 1.15]) s.at([x, -0.002, z], (q) => q.cylinder(mats.steel, '#55504a', 0.014, 0.004, 6))
  }
  for (const z of [-1.18, 1.18]) {
    box(s, mats.steel, worn('#39454d', z), [0, -0.105, z], [2, 0.025, 0.14])
    box(s, mats.steel, worn('#39454d', z), [0, -0.2, z], [2, 0.18, 0.025])
    box(s, mats.steel, worn('#39454d', z), [0, -0.295, z], [2, 0.025, 0.14])
  }
  box(s, mats.wood, boards('#6f5538', 3, 0), [0, -0.09, 1.56], [2, 0.17, 0.05])
  return s.gltf()
}
/** Two metres of a rope railing. It stands behind. */
export function railing() {
  const s = solid()
  box(s, mats.wood, boards('#7d6040', 2, 0), [0, 0.5, 0], [0.07, 1.04, 0.07])
  s.at([0, 1.02, 0], (q) => q.ball(mats.brass, '#b98d3f', 0.05, 10))
  for (const y of [0.94, 0.52]) s.tube(mats.rope, '#c2b28f', Array.from({ length: 9 }, (_, i) => [i / 4 - 1 + 1, y - 0.07 * (1 - ((i / 8) * 2 - 1) ** 2), 0]), 0.018, 5)
  return s.gltf()
}
/** Four metres of a lattice mast, which goes down into the clouds. Its top is at 0. */
export function mast() {
  const s = solid(), a = 0.8, tone = worn('#4a565d', 4)
  for (const x of [-a, a]) for (const z of [-a, a]) box(s, mats.steel, tone, [x, -2, z], [0.11, 4, 0.11], undefined, 0.01)
  for (const y of [-0.06, -2]) for (const m of [-a, a]) {
    box(s, mats.steel, tone, [0, y, m], [2 * a, 0.08, 0.06], undefined, 0.008)
    box(s, mats.steel, tone, [m, y, 0], [0.06, 0.08, 2 * a], undefined, 0.008)
  }
  for (const y of [-2, -4]) for (const m of [-1, 1]) {
    pole(s, mats.steel, tone, [-a * m, y, a], [a * m, y + 2, a], 0.028, 5)
    pole(s, mats.steel, tone, [-a * m, y, -a], [a * m, y + 2, -a], 0.028, 5)
    pole(s, mats.steel, tone, [a, y, -a * m], [a, y + 2, a * m], 0.028, 5)
    pole(s, mats.steel, tone, [-a, y, -a * m], [-a, y + 2, a * m], 0.028, 5)
  }
  return s.gltf()
}
/** A wooden box, one metre each way, to be drawn at any size. */
export function crate(seed = 0) {
  const s = solid(), r = random(seed + 3), d = 0.055
  box(s, mats.wood, boards('#8a6a45', 7, 0), [0, -0.5, 0], [0.94, 0.94, 0.94], undefined, 0.004)
  for (const [turn, off] of [[[0, 0, 0], 0], [[0, 90, 0], 1], [[0, 180, 0], 2], [[0, 270, 0], 3], [[-90, 0, 0], 4]]) s.at([0, -0.5, 0], (q) => {
    for (let i = 0; i < 5; i++) q.at([0, -0.4 + i * 0.2, 0.478], (g) => g.box(mats.wood, boards(['#b28e60', '#a88256', '#bd9a6b'][Math.floor(r() * 3)], i * 9 + off * 31, 0), [0.9, 0.188, 0.022], 0.005))
    for (const y of [-0.45, 0.45]) q.at([0, y, 0.49], (g) => g.box(mats.wood, boards('#9a764c', off + 50, 0), [1, 0.1, 0.03], 0.006))
    for (const x of [-0.45, 0.45]) q.at([x, 0, 0.49], (g) => g.box(mats.wood, boards('#94704a', off + 60), [0.1, 0.8, 0.03], 0.006))
    q.at([0, 0, 0.494], (g) => g.box(mats.wood, boards('#946f47', off + 70, 0), [1.12, 0.09, 0.02], 0.005), [0, 0, 45])
    for (const x of [-0.45, 0.45]) for (const y of [-0.45, 0.45]) q.at([x, y, 0.505], (g) => g.box(mats.steel, '#4c4740', [d, d, 0.008], 0.002))
  }, turn)
  return s.gltf()
}
/** A steel container, six metres long and 2.4 high. */
export function container(hex = '#a83c2a') {
  const s = solid(), tone = worn(hex, 9), w = 6, h = 2.4, d = 2.4, folds = 46
  const wave = (u) => 0.035 * max(-1, min(1, 2.6 * sin(u * folds * PI)))
  for (const side of [1, -1]) s.sheet(mats.paint, tone, folds * 5, 1, (u, v) => [side * (u - 0.5) * (w - 0.2), -h + 0.1 + v * (h - 0.2), side * (d / 2 - 0.05 + wave(u))])
  for (const side of [1, -1]) s.sheet(mats.paint, tone, 80, 1, (u, v) => [side * (w / 2 - 0.05 + wave(u * 0.4)), -h + 0.1 + v * (h - 0.2), -side * (u - 0.5) * (d - 0.2)])
  s.sheet(mats.paint, tone, folds * 2, 1, (u, v) => [(u - 0.5) * w, -0.03 + 0.4 * wave(u), (0.5 - v) * d])
  for (const y of [-0.05, -h + 0.07]) for (const m of [1, -1]) {
    box(s, mats.paint, tone, [0, y, m * (d / 2 - 0.05)], [w, 0.13, 0.12])
    box(s, mats.paint, tone, [m * (w / 2 - 0.05), y, 0], [0.12, 0.13, d])
  }
  for (const x of [-1, 1]) for (const z of [-1, 1]) {
    box(s, mats.paint, tone, [x * (w / 2 - 0.06), -h / 2, z * (d / 2 - 0.06)], [0.14, h, 0.14])
    for (const y of [-0.06, -h + 0.06]) box(s, mats.steel, '#777b7d', [x * (w / 2 - 0.08), y, z * (d / 2 - 0.08)], [0.19, 0.125, 0.19])
  }
  return s.gltf()
}
/** Plates of riveted steel, one metre each way and 3.2 deep. */
export function plates() {
  const s = solid(), tone = worn('#6f7b80', 12)
  box(s, mats.steel, tone, [0, -0.5, 0], [0.96, 0.96, 3.14], undefined, 0.01)
  for (const y of [-0.04, -0.96]) box(s, mats.steel, tone, [0, y, 0], [1, 0.08, 3.2], undefined, 0.012)
  for (const x of [-0.46, 0.46]) box(s, mats.steel, tone, [x, -0.5, 1.575], [0.08, 1, 0.05], undefined, 0.01)
  for (let i = 0; i < 5; i++) for (const x of [-0.46, 0.46]) s.at([x, -0.12 - i * 0.19, 1.6], (q) => q.ball(mats.steel, '#5b6468', 0.017, 8))
  return s.gltf()
}
const deckOf = (s, w, tone, d = 2.8) => {
  const n = Math.round(w / 0.24)
  for (let i = 0; i < n; i++) box(s, mats.wood, boards(i % 3 ? '#a27e55' : '#936f49', i * 7), [-w / 2 + ((i + 0.5) * w) / n, -0.045, 0], [w / n - 0.014, 0.08, d], undefined, 0.007)
  for (const z of [-d / 2 + 0.06, d / 2 - 0.06]) box(s, mats.paint, tone, [0, -0.17, z], [w + 0.06, 0.2, 0.1])
  for (const x of [-w / 2, w / 2]) box(s, mats.paint, tone, [x, -0.17, 0], [0.07, 0.2, d])
  box(s, mats.steel, iron, [0, -0.3, 0], [w * 0.8, 0.08, 0.3])
}
/** A ferry that hangs from its cable by a frame at the back. The cable is 3.5 above the boards. */
export function ferry() {
  const s = solid(), tone = worn('#0f7f7a', 2)
  deckOf(s, 3.2, tone)
  for (const x of [-1.35, 1.35]) {
    s.tube(mats.steel, worn('#5d686e', 1), [[x, -0.12, -1.34], [x, 1.6, -1.34], [x * 0.72, 2.95, -1.3], [x * 0.5, 3.2, -0.9], [x * 0.5, 3.28, -0.1]], 0.045, 8)
    pole(s, mats.steel, iron, [x, 1.0, -1.34], [-x, 1.0, -1.34], 0.022, 6)
    // Two wheels run on the cable.
    s.at([x * 0.5, 3.5, 0], (q) => q.at([0, 0, -0.05], (g) => g.lathe(mats.steel, '#7b8286', [[0, 0], [0.17, 0], [0.17, 0], [0.17, 0.02], [0.13, 0.05], [0.17, 0.08], [0.17, 0.1], [0.17, 0.1], [0, 0.1]], 20), [90, 0, 0]))
    s.at([x * 0.5, 3.38, -0.1], (q) => q.box(mats.paint, tone, [0.16, 0.42, 0.06], 0.02))
  }
  box(s, mats.paint, tone, [0, 3.3, -0.1], [1.7, 0.14, 0.1])
  for (let k = 0; k < 3; k++) box(s, mats.paint, '#f2e6c4', [-0.5 + k * 0.5, -0.17, 1.3], [0.24, 0.1, 0.11], [0, 0, 0])
  return s.gltf()
}
/** The platform of a lift with its arm to the rail behind it. */
export function lift() {
  const s = solid(), tone = worn('#c88a1e', 3)
  deckOf(s, 2.6, tone)
  for (const x of [-0.7, 0.7]) {
    box(s, mats.paint, tone, [x, -0.42, -1.1], [0.12, 0.5, 1.2])
    box(s, mats.steel, iron, [x, -0.2, -1.78], [0.2, 0.9, 0.2])
  }
  s.at([0, -0.34, -0.9], (q) => q.cylinder(mats.steel, '#3f474c', 0.24, 0.3, 18))
  return s.gltf()
}
/** One metre of the rail that a lift runs on, along X. */
export function track() {
  const s = solid()
  for (const y of [-0.26, 0.26]) box(s, mats.steel, worn('#58636a', 6), [0, y, 0], [1, 0.09, 0.14], undefined, 0.01)
  for (const x of [-0.25, 0.25]) box(s, mats.steel, '#434c52', [x, 0, 0], [0.06, 0.5, 0.05], undefined, 0.006)
  for (let i = 0; i < 10; i++) box(s, mats.steel, '#7e868a', [-0.45 + i * 0.1, 0.32, 0], [0.045, 0.05, 0.1], undefined, 0.006)
  return s.gltf()
}
/** What a crane carries: boards in a sling, with the ring 2.4 above. */
export function load() {
  const s = solid(), w = 2.6
  deckOf(s, w, worn('#b0402c', 5), 2.6)
  for (const x of [-w / 2 + 0.08, w / 2 - 0.08]) for (const z of [-1.2, 1.2]) pole(s, mats.rope, '#8e8468', [x, -0.1, z], [0, 2.4, 0], 0.016, 5)
  s.at([0, 2.45, 0], (q) => q.tube(mats.steel, '#7c8387', Array.from({ length: 16 }, (_, i) => [cos((i / 16) * 2 * PI) * 0.12, sin((i / 16) * 2 * PI) * 0.12, 0]), 0.026, 7, true))
  return s.gltf()
}
/** The arm of a crane: it comes from a mast 6.5 behind, and the hook hangs at 0. */
export function jib() {
  const s = solid(), tone = worn('#d0962a', 8), a = 0.42
  for (const x of [-a, a]) box(s, mats.paint, tone, [x, 0.3, -3.4], [0.1, 0.1, 8.6])
  box(s, mats.paint, tone, [0, 1.05, -4], [0.1, 0.1, 7.2])
  for (let i = 0; i < 8; i++) for (const x of [-a, a]) {
    pole(s, mats.paint, tone, [x, 0.3, 0.6 - i], [0, 1.05, 0.1 - i], 0.03, 5)
    pole(s, mats.paint, tone, [0, 1.05, 0.1 - i], [x, 0.3, -0.4 - i], 0.03, 5)
  }
  box(s, mats.paint, tone, [0, 0.62, -6.6], [2.2, 1.9, 1.8])
  box(s, mats.glass, '#1d2b33', [0, 0.75, -5.68], [1.7, 0.8, 0.06])
  box(s, mats.dark, '#5d5a55', [0, 0.5, -8.6], [2, 1.2, 1.4])
  s.at([0, 0.05, 0], (q) => q.at([-0.06, 0, 0], (g) => g.cylinder(mats.steel, '#6d7579', 0.22, 0.12, 20), [0, 0, 90]))
  return s.gltf()
}
/** The big wheel with a radius of 1, behind its seats. */
export function wheel() {
  const s = solid(), ring = (r, z, t) => s.tube(mats.steel, worn('#7c3b2a', 3), Array.from({ length: 48 }, (_, i) => [cos((i / 48) * 2 * PI) * r, sin((i / 48) * 2 * PI) * r, z]), t, 6, true)
  for (const z of [-0.3, -0.38]) {
    ring(1, z, 0.012)
    ring(0.9, z, 0.007)
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * 2 * PI, b = ((i + 0.5) / 16) * 2 * PI
      pole(s, mats.steel, '#59656c', [0.07 * cos(a), 0.07 * sin(a), z], [cos(a), sin(a), z], 0.0065, 5)
      pole(s, mats.steel, '#59656c', [0.9 * cos(a), 0.9 * sin(a), z], [cos(b), sin(b), z], 0.005, 4)
    }
  }
  for (let i = 0; i < 16; i++) pole(s, mats.steel, '#59656c', [cos((i / 16) * 2 * PI), sin((i / 16) * 2 * PI), -0.3], [cos((i / 16) * 2 * PI), sin((i / 16) * 2 * PI), -0.38], 0.007, 5)
  s.at([0, 0, -0.42], (q) => q.cylinder(mats.brass, '#a8823f', 0.09, 0.16, 24), [90, 0, 0])
  return s.gltf()
}
/** A seat of the wheel, which is a small deck. */
export function seat() {
  const s = solid(), tone = worn('#7c3b2a', 6)
  deckOf(s, 2.2, tone, 2.4)
  for (const x of [-0.95, 0.95]) s.tube(mats.steel, tone, [[x, -0.15, -1.15], [x, 0.9, -1.2], [0, 1.5, -1.5], [0, 1.5, -1.95]], 0.035, 7)
  return s.gltf()
}
/** A deck on a bag of gas. */
export function float() {
  const s = solid(), w = 1.9, stripes = [linear('#c8402f'), linear('#efe3c8')]
  for (let i = 0; i < 8; i++) box(s, mats.wood, boards('#a9865c', i * 3), [-w / 2 + (i + 0.5) * (w / 8), -0.04, 0], [w / 8 - 0.012, 0.07, 1.9], undefined, 0.006)
  s.tube(mats.rope, '#bfae8a', Array.from({ length: 20 }, (_, i) => [cos((i / 20) * 2 * PI) * 0.92, -0.12, sin((i / 20) * 2 * PI) * 0.92]), 0.045, 6, true)
  s.sheet(mats.canvas, (p) => {
    const a = Math.atan2(p[2], p[0]) / (2 * PI) + 0.5, c = stripes[Math.floor(a * 12) % 2]
    return c.map((v) => v * (0.85 + 0.2 * noise2(p[0] * 5, p[1] * 5 + p[2] * 3)))
  }, 72, 20, (u, v) => {
    const a = -u * 2 * PI, b = v * PI, bulge = 1 - 0.035 * abs(sin(u * 12 * PI)) ** 0.5 * 0 - 0.04 * (1 - abs(sin(u * 12 * PI)) ** 0.4), r = 1.06 * sin(b) ** 0.72 * bulge
    return [r * cos(a), -0.14 - 0.72 * (1 - cos(b)) + 0.08 * v, r * sin(a)]
  })
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * 2 * PI
    s.tube(mats.rope, '#a89670', Array.from({ length: 8 }, (_, k) => { const b = 0.35 + (k / 7) * 2.5, r = 1.075 * sin(b) ** 0.72; return [r * cos(a), -0.14 - 0.72 * (1 - cos(b)) + 0.03, r * sin(a)] }), 0.012, 4)
  }
  s.tube(mats.rope, '#8e7f5e', [[0, -1.5, 0], [0.1, -4, 0], [0, -9, 0]], 0.02, 5)
  return s.gltf()
}
/** Three old boards. */
export function plank() {
  const s = solid()
  for (let i = 0; i < 3; i++) box(s, mats.wood, boards(['#8b8171', '#756b5d', '#90866f'][i], i * 17, 0), [(i - 1) * 0.03, -0.045 - i * 0.004, (i - 1) * 0.42], [1 + (i - 1) * 0.02, 0.07, 0.38], [0, (i - 1) * 1.2, (i - 1) * 0.4], 0.008)
  for (const x of [-0.36, 0.36]) box(s, mats.wood, boards('#5d5348', 5), [x, -0.12, 0], [0.09, 0.07, 1.3])
  return s.gltf()
}
/** Holds old boards: a thin pole behind them with a bracket. */
export function bracket() {
  const s = solid(), tone = worn('#54463a', 7)
  pole(s, mats.steel, tone, [0, 0.9, -1.05], [0, -26, -1.05], 0.055, 8)
  for (const m of [-1, 1]) pole(s, mats.steel, tone, [0, -0.62, -1.05], [m * 0.5, -0.16, -0.3], 0.028, 6)
  box(s, mats.steel, tone, [0, -0.18, -0.4], [0.08, 0.05, 1.3])
  return s.gltf()
}
/** Where a cable begins and ends: a post with a wheel on top, at 0. */
export function post() {
  const s = solid(), tone = worn('#4d5a62', 5)
  pole(s, mats.steel, tone, [0, 0.12, -1.25], [0, -4, -1.25], 0.09, 10)
  pole(s, mats.steel, tone, [0, -1.1, -1.25], [0, -0.05, -0.3], 0.035, 6)
  box(s, mats.steel, tone, [0, 0.02, -0.62], [0.1, 0.1, 1.35])
  s.at([0, 0, -0.06], (q) => q.lathe(mats.steel, '#868d91', [[0, 0], [0.2, 0], [0.2, 0], [0.2, 0.03], [0.14, 0.06], [0.2, 0.09], [0.2, 0.12], [0.2, 0.12], [0, 0.12]], 22), [90, 0, 0])
  return s.gltf()
}
/** What one holds on to while one slides along a cable. The cable is at 0. */
export function handle() {
  const s = solid()
  s.at([0, 0.06, -0.04], (q) => q.cylinder(mats.steel, '#9aa0a3', 0.075, 0.08, 16), [90, 0, 0])
  pole(s, mats.steel, '#6b7276', [0, 0.06, 0.07], [0, -0.1, 0.07], 0.014, 6)
  pole(s, mats.steel, '#6b7276', [0, -0.1, 0.07], [0, -0.1, -0.02], 0.014, 6)
  s.at([0, -0.12, -0.24], (q) => q.cylinder(mats.wood, '#8a5f38', 0.02, 0.48, 10), [90, 0, 0])
  return s.gltf()
}
/** The housing of a fan, five metres across, with its motor below. */
export function fan() {
  const s = solid(), R = 2.5, tone = worn('#8d2f26', 6)
  s.lathe(mats.paint, tone, [[R - 0.12, 0.35], [R, 0.42], [R + 0.13, 0.35], [R + 0.13, 0.35], [R + 0.02, -0.5], [R + 0.02, -0.5], [R - 0.12, -0.55], [R - 0.12, -0.55], [R - 0.12, 0.35]], 56)
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * PI + PI / 8
    pole(s, mats.steel, iron, [cos(a) * R, -0.4, sin(a) * R], [-cos(a) * R, -0.4, -sin(a) * R], 0.05, 6)
  }
  s.at([0, -1.1, 0], (q) => q.lathe(mats.paint, tone, [[0, 0], [0.3, 0.02], [0.42, 0.2], [0.45, 0.5], [0.4, 0.9], [0.4, 0.9], [0, 0.92]], 24))
  for (const r of [0.8, 1.5, 2.1]) s.tube(mats.steel, '#6b7479', Array.from({ length: 40 }, (_, i) => [cos((i / 40) * 2 * PI) * r, 0.34, sin((i / 40) * 2 * PI) * r]), 0.012, 4, true)
  for (let i = 0; i < 8; i++) pole(s, mats.steel, '#6b7479', [0, 0.35, 0], [cos((i / 8) * 2 * PI) * R, 0.35, sin((i / 8) * 2 * PI) * R], 0.014, 5)
  return s.gltf()
}
/** Blades that turn about Y, with a radius of 1. */
export function blades(n = 5) {
  const s = solid()
  for (let i = 0; i < n; i++) for (const side of [1, -1]) s.at([0, 0, 0], (q) => q.sheet(mats.paint, '#c9b27c', 6, 12, (u, v) => {
    const r = 0.12 + v * 0.86, twist = 0.62 - 0.4 * v, c = (side > 0 ? u - 0.5 : 0.5 - u) * (0.34 - 0.1 * v)
    return [r, sin(twist) * c + side * 0.008 * (1 - abs(u - 0.5) * 2), cos(twist) * c]
  }), [0, (i / n) * 360, 0])
  s.at([0, -0.09, 0], (q) => q.lathe(mats.brass, '#b98d3f', [[0, 0], [0.13, 0], [0.13, 0], [0.13, 0.1], [0.08, 0.2], [0, 0.24]], 20))
  return s.gltf()
}
/** The lamp from where one goes on after a fall. Its light is the script's. */
export function lamp() {
  const s = solid(), tone = '#22282c'
  s.lathe(mats.paint, tone, [[0.16, 0], [0.16, 0.06], [0.16, 0.06], [0.07, 0.12], [0.05, 0.3], [0.04, 0.32], [0.04, 0.32], [0.035, 2.05], [0.035, 2.05], [0.09, 2.12], [0.12, 2.14]], 16)
  s.lathe(mats.brass, '#a87f36', [[0.13, 2.5], [0.15, 2.52], [0.15, 2.52], [0.05, 2.64], [0.03, 2.7], [0.045, 2.74], [0, 2.78]], 16)
  for (let i = 0; i < 6; i++) pole(s, mats.paint, tone, [cos((i / 6) * 2 * PI) * 0.11, 2.13, sin((i / 6) * 2 * PI) * 0.11], [cos((i / 6) * 2 * PI) * 0.135, 2.52, sin((i / 6) * 2 * PI) * 0.135], 0.009, 4)
  s.lathe(mats.glass, '#6d5a38', [[0.095, 2.14], [0.118, 2.5]], 12)
  return s.gltf()
}
/** The flame of a lamp that burns. */
export function flame() {
  const s = solid()
  s.lathe(mats.lamp, '#ffd79a', [[0.0, 2.17], [0.085, 2.18], [0.105, 2.48], [0, 2.5]], 14)
  return s.gltf()
}
/** A token of brass with the sun on it. */
export function coin() {
  const s = solid(), R = 0.32
  s.at([0, 0, -0.03], (q) => q.lathe(mats.brass, '#d9a441', [[0, 0.012], [R * 0.8, 0.012], [R * 0.82, 0], [R * 0.96, 0], [R, 0.014], [R, 0.046], [R * 0.96, 0.06], [R * 0.82, 0.06], [R * 0.8, 0.048], [0, 0.048]], 40), [90, 0, 0])
  for (const side of [1, -1]) {
    s.at([0, 0, side * 0.018], (q) => q.ball(mats.brass, '#f0c566', 0.1, 18), [0, 0, 0], [1, 1, 0.24])
    for (let i = 0; i < 12; i++) s.at([0, 0, side * 0.021], (q) => q.at([0, 0.165, 0], (g) => g.box(mats.brass, '#f0c566', [0.024, i % 2 ? 0.055 : 0.085, 0.012], 0.004)), [0, 0, i * 30])
  }
  return s.gltf()
}
/** A bag that shows the wind, along X from its pole. */
export function sock() {
  const s = solid()
  s.sheet(mats.canvas, (p) => linear(Math.floor(p[0] / 0.42) % 2 ? '#efe6d2' : '#d8482c'), 18, 30, (u, v) => {
    const a = u * 2 * PI, r = (0.24 - 0.12 * v) * (1 + 0.05 * sin(v * 20))
    return [v * 2.1, r * cos(a) - 0.12 * v * v, r * sin(a)]
  })
  s.sheet(mats.canvas, (p) => linear(Math.floor(p[0] / 0.42) % 2 ? '#a89f8c' : '#7d2a1a'), 18, 30, (u, v) => {
    const a = -u * 2 * PI, r = (0.235 - 0.12 * v) * (1 + 0.05 * sin(v * 20))
    return [v * 2.1, r * cos(a) - 0.12 * v * v, r * sin(a)]
  })
  s.at([0, 0, 0], (q) => q.tube(mats.steel, '#7a8185', Array.from({ length: 16 }, (_, i) => [0, cos((i / 16) * 2 * PI) * 0.24, sin((i / 16) * 2 * PI) * 0.24]), 0.014, 5, true))
  return s.gltf()
}
/** An umbrella as it is held: the hand is at 0. Its cloth is white, the script gives it a colour. */
export function umbrella() {
  const s = solid(), n = 8, R = 0.86, top = 0.98
  s.tube(mats.wood, '#5b3a22', [[0, top + 0.06, 0], [0, -0.12, 0], [0.015, -0.19, 0], [0.055, -0.225, 0], [0.095, -0.19, 0]], 0.0125, 8)
  const shape = (u, v, k = 1) => {
    // The cloth hangs a little between the ribs.
    const a = u * 2 * PI, q = abs((((u * n) % 1) + 1) % 1 - 0.5) * 2, r = R * v * (1 - 0.055 * (1 - q * q) * v), y = top - 0.36 * v ** 1.9 - 0.03 * (1 - q * q) * v
    return [r * cos(a) * k, y - (1 - k) * 0.4, r * sin(a) * k]
  }
  const cloth = material('cloth', { rough: 0.62, coat: 0.2, coatRough: 0.4 })
  s.sheet(cloth, (p) => (Math.floor((Math.atan2(p[2], p[0]) / (2 * PI) + 1) * n) % 2 ? [1, 1, 1] : [0.72, 0.72, 0.72]), n * 6, 12, (u, v) => shape(-u, v))
  s.sheet(cloth, [0.4, 0.4, 0.4], n * 6, 12, (u, v) => shape(u, v, 0.992))
  for (let i = 0; i < n; i++) {
    const rib = Array.from({ length: 7 }, (_, k) => shape(i / n, 0.02 + (k / 6) * 0.99, 0.985))
    s.tube(mats.steel, '#8d9396', rib, 0.004, 4)
    pole(s, mats.steel, '#8d9396', [0, top - 0.42, 0], shape(i / n, 0.52, 0.985), 0.0035, 4)
  }
  s.at([0, top, 0], (q) => q.cylinder(mats.brass, '#b98d3f', 0.016, 0.11, 8, 0.005))
  return s.gltf()
}
/** The same, folded, as it hangs on the back: 0.9 long, along Y. */
export function folded() {
  const s = solid(), cloth = material('cloth', { rough: 0.62, coat: 0.2, coatRough: 0.4 })
  s.lathe(cloth, [1, 1, 1], [[0.012, -0.45], [0.02, -0.4], [0.036, -0.1], [0.05, 0.2], [0.045, 0.3], [0.012, 0.34]], 12)
  s.tube(mats.wood, '#5b3a22', [[0, 0.3, 0], [0, 0.44, 0], [0.02, 0.5, 0], [0.06, 0.52, 0], [0.09, 0.48, 0]], 0.0125, 7)
  return s.gltf()
}

/** The airship. Its deck is at 0, from x 0 to 16, and the bow points along X. */
export function ship(tones = ['#e9dcc0', '#b23a2c', '#1f3447']) {
  const s = solid(), [cream, red, navy] = tones.map((t) => linear(t)), long = 62, R = 8.4, mid = 8, up = 13.6
  const skin = material('skin', { rough: 0.5, coat: 0.12, coatRough: 0.5 })
  const hull = (t) => R * (1 - (t < 0.53 ? (0.53 - t) / 0.53 : (t - 0.53) / 0.47) ** (t < 0.53 ? 2.3 : 2.1)) ** 0.62
  const point = (u, v) => {
    // Twenty flat sides between the ribs, each a little hollow.
    const n = 20, t = min(0.9999, max(0.0001, 0.001 + v * 0.998)), a = -u * 2 * PI, k = abs(((u * n) % 1) - 0.5) * 2, r = max(0.02, hull(t) || 0.02) * (0.972 + 0.028 * k * k)
    return [mid + (t - 0.5) * long, up + r * cos(a), r * sin(a)]
  }
  s.sheet(skin, (p) => {
    const y = cos(Math.round((Math.atan2(p[2], p[1] - up) / PI) * 60) * (PI / 60)), t = (p[0] - mid) / long + 0.5, seam = 0.9 + 0.1 * smooth(0.0, 0.05, abs(((t * 22) % 1) - 0.5)), soil = 0.86 + 0.24 * cloud2(p[0] * 0.24, p[1] * 0.5 + p[2] * 0.2, 4)
    const c = t > 0.955 || t < 0.04 ? navy : y < -0.63 ? navy : abs(y + 0.4) < 0.1 ? red : cream
    return c.map((v) => v * seam * soil)
  }, 120, 88, point)
  for (let i = 1; i < 22; i++) {
    const t = i / 22, r = hull(t)
    if (r > 0.6) s.tube(skin, cream.map((v) => v * 0.72), Array.from({ length: 60 }, (_, k) => point(k / 60, t)).map((p) => [p[0], up + (p[1] - up) * 1.003, p[2] * 1.003]), 0.04, 4, true)
  }
  // Fins. The one on the near side would stand in front of the picture, so there is none.
  for (const [turn, k] of [[0, 1], [180, 0.72], [270, 1]]) s.at([mid - long * 0.5, up, 0], (q) => {
    // Cloth over ribs, with a cream edge.
    const shape = (e) => [[1.5, 0.6], [12.5, 5.6], [10, 7.4], [6.8, 9.6], [2.6, 9.9], [-0.6, 8.6]].map(([x, y], i) => [x * k, (y - (i > 1 ? e : 0)) * k])
    q.plate(skin, (p) => red.map((v) => v * (0.62 + 0.5 * cloud2(p[0] * 0.5, p[1] * 0.5 + turn, 3))), shape(1.3), 0.6, [5.5 * k, 5 * k])
    q.plate(skin, cream, shape(0), 0.16, [5.5 * k, 5 * k])
    for (let i = 0; i < 5; i++) for (const z of [-0.31, 0.31]) q.tube(skin, red.map((v) => v * 0.5), [[(1.1 + i * 2.1) * k, 1.6 * k, z], [(0.6 + i * 1.85) * k, (8.3 - max(0, i - 2) * 1.05) * k, z]], 0.05, 5)
  }, [turn, 0, 0])
  // The open deck.
  const w = 16, d = 4
  for (let i = 0; i < 62; i++) box(s, mats.wood, boards(i % 4 ? '#a47d50' : '#946d43', i * 5), [(i + 0.5) * (w / 62), -0.05, 0], [w / 62 - 0.012, 0.1, d], undefined, 0.006)
  s.sheet(mats.paint, (p) => (p[1] > -0.35 ? red : navy).map((v) => v * (0.8 + 0.3 * noise2(p[0] * 2, p[1] * 3))), 60, 16, (u, v) => {
    // A hull like that of a boat hangs under it.
    const a = PI * (v - 0.5), x = u * w, e = sqrt(max(0, 1 - ((x - w / 2) / (w / 2 + 0.02)) ** 6)), k = 0.5 + 0.5 * e
    return [x, -0.08 - 1.7 * cos(a) ** 0.7 * k, sin(a) * (d / 2 + 0.02)]
  })
  for (const x of [0, w]) s.at([x, 0, 0], (q) => q.plate(mats.paint, navy, Array.from({ length: 13 }, (_, i) => { const a = PI * (i / 12 - 0.5); return [sin(a) * (d / 2), -0.08 - 0.85 * cos(a) ** 0.7] }), 0.05), [0, 90, 0])
  // Railings: none in front, where the courier comes from.
  for (const z of [-d / 2 + 0.05, d / 2 - 0.05]) {
    for (let x = z > 0 ? 7 : 0.4; x < w; x += 1.2) box(s, mats.wood, boards('#6b4a2c', x), [x, 0.5, z], [0.06, 1, 0.06])
    box(s, mats.wood, boards('#7d5634', 4, 0), [z > 0 ? w / 2 + 3.4 : w / 2, 1.02, z], [z > 0 ? w - 6.8 : w - 0.4, 0.06, 0.1])
    for (const y of [0.35, 0.68]) pole(s, mats.rope, '#c9b88f', [z > 0 ? 6.8 : 0.2, y, z], [w - 0.2, y, z], 0.014, 5)
  }
  // The cabin.
  s.at([12.2, 0, -0.35], (q) => {
    for (const [y, h, tone, more] of [[0.42, 0.84, red, 0.04], [1.42, 1.3, cream, 0], [2.18, 0.26, red, 0.04]]) q.at([0, y, 0], (g) => g.box(mats.paint, (p) => tone.map((v) => v * (0.85 + 0.2 * noise2(p[0] * 3, p[1] * 3))), [4.4 + more, h, 2.5 + more], 0.03))
    q.at([0, 2.38, 0], (g) => g.box(mats.paint, navy, [4.8, 0.14, 2.9], 0.05))
    for (const x of [-1.5, -0.5, 0.5, 1.5]) q.at([x, 1.42, 1.25], (g) => {
      g.box(mats.brass, '#a87f36', [0.78, 0.86, 0.05], 0.02)
      g.at([0, 0, 0.012], (f) => f.box(mats.pane, '#232d36', [0.66, 0.74, 0.05], 0.01))
    })
  })
  // It hangs from many ropes, and two motors push it.
  for (let i = 0; i <= 6; i++) for (const m of [-1, 1]) {
    const x = 0.3 + i * 2.55
    pole(s, mats.rope, '#7d7258', [x, 0, m * (d / 2 - 0.05)], [x + (x - w / 2) * 0.35, up - 7.6, m * 3.5], 0.022, 5)
  }
  for (const m of [-1, 1]) {
    s.at([3.5, 4.2, m * 5.4], (q) => q.at([-1.3, 0, 0], (g) => g.lathe(mats.paint, tones[1], [[0, 0], [0.26, 0.06], [0.44, 0.5], [0.5, 1.2], [0.42, 2.2], [0.2, 2.7], [0, 2.75]], 24), [0, 0, -90]))
    for (const x of [2.8, 4.4]) pole(s, mats.steel, iron, [x, 4.4, m * 5.4], [x, 7, m * 4.4], 0.05, 6)
    pole(s, mats.steel, iron, [3.5, 4.2, m * 5.2], [3.5, 0.6, m * 2], 0.04, 6)
  }
  return s.gltf()
}
/** Where the two propellers of the ship turn, about X. */
export const props = [[2.1, 4.2, 5.4], [2.1, 4.2, -5.4]]
/** A house of the harbour. Its windows are lit. */
export function house(seed = 0) {
  const s = solid(), r = random(seed * 17 + 3), wall = [['#d9c7a3', '#8c3b2a'], ['#a9b7b5', '#3d4c58'], ['#c98f63', '#4b3a34']][seed % 3], w = [3.4, 2.6, 4.2][seed % 3], h = [2.7, 4.6, 2.5][seed % 3], d = 3
  const plaster = (p) => linear(wall[0]).map((v) => v * (0.68 + 0.4 * cloud2(p[0] * 1.1 + seed * 5, p[1] * 1.1 + p[2], 4)))
  // Walls of many small faces, so that the plaster has its spots.
  for (const [a, l] of [[0, w], [90, d], [180, w], [270, d]]) s.at([0, 0, 0], (q) => q.sheet(mats.canvas, plaster, 12, 12, (u, v) => [(u - 0.5) * l, -0.8 + v * (h + 0.8), (a % 180 ? w : d) / 2]), [0, a, 0])
  for (const m of [-1, 1]) {
    s.at([0, h + 0.62, m * d * 0.27], (q) => q.box(mats.paint, (p) => linear(wall[1]).map((v) => v * (0.8 + 0.35 * noise2(p[0] * 7, p[2] * 9))), [w + 0.5, 0.1, d * 0.72], 0.02), [m * 40, 0, 0])
    s.at([m * (w / 2 - 0.02), h, 0], (q) => q.plate(mats.canvas, plaster, [[-d / 2, 0], [d / 2, 0], [0, 1.24]], 0.06), [0, 90, 0])
  }
  for (let y = 1.1; y < h; y += 1.75) for (const x of w > 3 ? [-w * 0.28, w * 0.28] : [0]) {
    if (y < 2 && x > 0) box(s, mats.wood, boards('#5a4030', 3), [x, 0.95, d / 2 + 0.02], [0.8, 1.9, 0.06])
    else {
      box(s, mats.paint, '#efe6d2', [x, y + 0.3, d / 2 + 0.01], [0.86, 1.02, 0.05])
      box(s, r() > 0.25 ? mats.pane : mats.glass, '#232d36', [x, y + 0.3, d / 2 + 0.03], [0.7, 0.86, 0.04])
      for (const k of [-1, 1]) box(s, mats.wood, boards(wall[1], 9 + k), [x + k * 0.6, y + 0.3, d / 2 + 0.03], [0.32, 1.0, 0.05])
      box(s, mats.paint, '#efe6d2', [x, y + 0.3, d / 2 + 0.05], [0.05, 0.86, 0.03])
      box(s, mats.paint, '#efe6d2', [x, y + 0.3, d / 2 + 0.05], [0.7, 0.05, 0.03])
    }
  }
  box(s, mats.dark, '#7c5a48', [w * 0.28, h + 1.25, -0.4], [0.45, 1.3, 0.45])
  return s.gltf()
}
/** A pine that has grown in the wind. */
export function pine() {
  const s = solid(), leaf = material('leaf', { rough: 0.95 })
  s.tube(mats.wood, boards('#5b4636', 2, 0), [[0, -0.5, 0], [0.05, 1, 0], [0.2, 2.4, 0], [0.3, 4.4, 0]], [0.14, 0.12, 0.09, 0.02], 7)
  for (let i = 0; i < 6; i++) {
    const y = 1.2 + i * 0.58, R = 1.28 * (1 - i / 7.2), x = 0.06 + y * 0.055
    s.sheet(leaf, (p) => linear('#33512f').map((v) => v * (0.45 + 0.8 * noise2(p[0] * 9, p[2] * 9 + p[1] * 4) + 0.35 * smooth(0.3, 1, Math.hypot(p[0] - x, p[2]) / R))), 22, 3, (u, v) => {
      const a = -u * 2 * PI, q = R * v * (0.82 + 0.3 * (hash(Math.round((u % 1) * 22), i) - 0.3) * v)
      return [x + 0.12 * v + q * cos(a), y + 0.85 - v * 0.95 - 0.12 * v * (hash(Math.round((u % 1) * 22), i + 40) - 0.3), q * sin(a)]
    })
  }
  return s.gltf()
}
/** Barrels and sacks of mail that wait for a ship. */
export function cargo(kind = 0) {
  const s = solid()
  if (!kind) for (const [x, z, y, lie] of [[-0.42, 0, 0, 0], [0.38, -0.08, 0, 0]]) s.at([x, y, z], (q) => {
    const line = Array.from({ length: 9 }, (_, i) => [0.29 + 0.07 * sin((i / 8) * PI), 0.02 + (i / 8) * 0.92])
    q.lathe(mats.wood, (p) => boards('#8d6238', Math.round(Math.atan2(p[2], p[0]) * 3) * 7, 0)(p), [[0, 0.04], [0.27, 0.04], [0.27, 0.04], [0.29, 0.02], ...line, [0.27, 0.92], [0.27, 0.92], [0, 0.91]], 22)
    for (const y of [0.12, 0.33, 0.63, 0.83]) q.at([0, y, 0], (g) => g.lathe(mats.steel, '#4b4f50', [[0.302 + 0.07 * sin(((y - 0.02) / 0.92) * PI), 0], [0.302 + 0.07 * sin(((y + 0.03) / 0.92) * PI), 0.05]], 22))
  }, [0, lie, 0])
  else for (const [x, z, y, r, turn] of [[-0.4, 0, 0, 0.36, 0], [0.33, 0.08, 0, 0.33, 50], [-0.03, -0.06, 0.42, 0.3, 90]]) s.at([x, y, z], (q) => {
    q.lathe(mats.canvas, (p) => linear(p[1] > 0.12 && p[1] < 0.2 ? '#7c3b2a' : '#b9a47a').map((v) => v * (0.75 + 0.45 * noise2(p[0] * 9 + r * 30, p[1] * 9 + p[2] * 7))), [[0, 0], [r * 0.8, 0.02], [r, 0.14], [r * 0.95, 0.3], [r * 0.6, 0.5], [r * 0.24, 0.57], [r * 0.2, 0.6], [r * 0.34, 0.68], [0, 0.66]], 18)
  }, [0, turn, 0])
  return s.gltf()
}
/** Half of a bird: a wing with its side of the body. */
export function wing(side) {
  const s = solid(), white = '#eceeec'
  s.sheet({ ...mats.canvas, name: 'wing', doubleSided: true }, (p) => linear(abs(p[2]) > 0.62 ? '#33393d' : white), 8, 3, (u, v) => {
    const z = side * u * 0.78
    return [0.06 - u * u * 0.18 + (0.5 - v) * 0.2 * (1 - u * 0.7) * side, 0.05 * sin(u * 2.4), z]
  })
  if (side > 0) s.sheet(mats.canvas, (p) => linear(p[0] > 0.27 ? '#e0a32a' : white), 10, 8, (u, v) => {
    const a = v * PI * 2, r = 0.075 * sin(PI * min(1, u * 1.02 + 0.02)) ** 0.7
    return [-0.32 + u * 0.68, sin(a) * r, -cos(a) * r]
  })
  return s.gltf()
}
/** A letter folded to a dart, which flies the best run again. */
export function dart() {
  const s = solid(), paper = { ...material('paper', { rough: 0.8, glow: [0.55, 0.5, 0.4] }), doubleSided: true }
  for (const m of [-1, 1]) {
    s.sheet(paper, '#f6efdc', 1, 1, (u, v) => [0.34 - 0.62 * v, 0.03 * v, m * (0.012 + 0.23 * u * v)])
    s.sheet(paper, '#d9cfb6', 1, 1, (u, v) => [0.34 - 0.62 * v, 0.03 * v - 0.12 * u * v, m * 0.012 * (1 - u)])
  }
  return s.gltf()
}
