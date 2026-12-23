// The models of the garden, all made of plain shapes. One unit is the width of a thumb, a marble is 0.6 wide.
import { clamp, cloud2, cloud3, hash, mix, noise2, random, smooth } from '../../arcade/tools/noise.mjs'
import { melt, skin } from '../../arcade/tools/sculpt.mjs'
import { material, solid } from '../../arcade/tools/solid.mjs'
import { linear } from '../../arcade/tools/gltf.mjs'

const mats = {
  stone: material('stone', { rough: 0.86 }), wood: material('wood', { rough: 0.68 }), bamboo: material('bamboo', { rough: 0.42 }), lacquer: material('lacquer', { rough: 0.36, coat: 0.6, coatRough: 0.16 }),
  leaf: material('leaf', { rough: 0.62 }), petal: material('petal', { rough: 0.7 }), rope: material('rope', { rough: 0.95 }), metal: material('metal', { rough: 0.32, metal: 1 }), glaze: material('glaze', { rough: 0.24, coat: 0.7, coatRough: 0.07 }),
  snow: material('snow', { rough: 0.8 }), paper: material('paper', { rough: 0.9, glow: [1.5, 0.72, 0.24] }), koi: material('koi', { rough: 0.3, coat: 0.5 }), glass: material('glass', { rough: 0.06, coat: 1, coatRough: 0.02 }), gold: material('gold', { rough: 0.3, metal: 1 }),
}
const { PI, cos, hypot, sin } = Math, tau = PI * 2
const tint = (hex, k) => linear(hex).slice(0, 3).map((v) => v * k)
const between = (a, b, t, k = 1) => linear(a).slice(0, 3).map((v, i) => mix(v, linear(b)[i], clamp(t)) * k)
const unit = (v) => {
  const l = hypot(...v) || 1
  return v.map((n) => n / l)
}
/** A flat patch that is lit alike from both sides, so that a tree looks like one soft thing. */
function patch(s, mat, colour, points, n) {
  const index = []
  for (let i = 1; i < points.length - 1; i++) index.push(0, i, i + 1, 0, i + 1, i)
  s.mesh(mat, colour, { positions: points.flat(), normals: points.flatMap(() => n), index })
}
/** Two directions across `n`, turned by `a`. */
function across(n, a) {
  const u = unit(Math.abs(n[1]) < 0.9 ? [n[2], 0, -n[0]] : [1, 0, 0]), v = [n[1] * u[2] - n[2] * u[1], n[2] * u[0] - n[0] * u[2], n[0] * u[1] - n[1] * u[0]]
  return [u.map((q, k) => q * cos(a) + v[k] * sin(a)), v.map((q, k) => q * cos(a) - u[k] * sin(a))]
}
const mossy = (n, p, seed) => clamp((n[1] - 0.45) * 2.2 + cloud3(p[0] * 3 + seed, p[1] * 3, p[2] * 3) * 1.5 - 0.95)
/** A boulder of radius one that lies on the ground. */
export function rock(seed, { snow = false, step = 0.1 } = {}) {
  const r = random(seed * 91 + 7), cuts = Array.from({ length: 9 }, () => {
    const a = r() * tau, h = r() * 1.5 - 0.35
    return [...unit([cos(a), h, sin(a)]), 0.78 + r() * 0.26]
  }), stretch = [1 + r() * 0.12, 0.95 + r() * 0.35, 1]
  const f = (x, y, z) => {
    let d = hypot(x / stretch[0], y / stretch[1], z / stretch[2]) - 1
    for (const [a, b, c, w] of cuts) d = -melt(-d, w - (a * x + b * y + c * z) - 0, 0.12)
    return d + (cloud3(x * 2.6 + seed, y * 2.6, z * 2.6) - 0.5) * 0.22 + (cloud3(x * 8, y * 8 + seed, z * 8, 2) - 0.5) * 0.05
  }
  const made = skin(f, [[-1.35, -0.5, -1.35], [1.35, 1.5, 1.35]], step)
  return solid().mesh(mats.stone, (p, n) => {
    const grey = 0.55 + cloud3(p[0] * 5 + seed, p[1] * 5, p[2] * 5) * 0.75, speck = hash(Math.round(p[0] * 40), Math.round(p[1] * 40), Math.round(p[2] * 40)) * 0.18
    const base = between('#6f7274', '#8d8578', cloud3(p[0] * 1.3, p[1] * 1.3 + seed, p[2]), grey + speck), k = snow ? clamp((n[1] - 0.35) * 3.2) : mossy(n, p, seed)
    const top = snow ? [0.86, 0.9, 0.97] : between('#3f5a1c', '#7d9433', cloud3(p[0] * 7, p[1] * 7, p[2] * 7), 0.9)
    return base.map((v, i) => mix(v * (0.5 + 0.5 * smooth(-0.1, 0.5, p[1])), top[i], k))
  }, made).gltf()
}
/** Half a unit of low fence, stretched to where it stands: two poles, thin canes and what binds them. */
export function fence() {
  const s = solid(), cane = (t) => (p) => between('#c9b25e', '#8f9a3f', t + (noise2(p[0] * 9, p[1] * 5) - 0.5) * 0.5, 0.95)
  for (const [y, r] of [[0.16, 0.045], [0.44, 0.052]]) {
    s.tube(mats.bamboo, cane(0.25), [[-0.5, y, 0], [0.5, y, 0]], r, 8)
    s.tube(mats.bamboo, cane(0.6), [[-0.02, y, 0], [0.02, y, 0]], r * 1.1, 8)
  }
  for (let i = 0; i < 5; i++) s.tube(mats.bamboo, cane(0.1 + (i % 3) * 0.25), [[-0.4 + i * 0.2, -0.2, 0.012], [-0.4 + i * 0.2, 0.36 + (i % 2) * 0.03, 0.012]], 0.036, 6)
  for (const x of [-0.4, 0, 0.4]) s.tube(mats.rope, '#2c2118', [[x - 0.05, 0.49, 0.05], [x, 0.44, 0.066], [x + 0.05, 0.39, 0.05]], 0.012, 4)
  return s.gltf()
}
/** An upright cane, cut at a slant, with a cap of its own wall. */
export function post(high = 0.62, r = 0.085) {
  const s = solid(), rings = [[r, -0.3], [r, high * 0.4], [r * 1.12, high * 0.42], [r * 1.12, high * 0.45], [r, high * 0.47], [r, high * 0.86], [r * 1.12, high * 0.88], [r * 1.12, high * 0.91], [r, high * 0.93], [r, high], [r * 0.72, high], [r * 0.7, high * 0.9], [0, high * 0.9]]
  return s.lathe(mats.bamboo, (p) => (p[1] > high * 0.895 && hypot(p[0], p[2]) < r * 0.8 ? tint('#5c4a20', 0.6) : between('#d2bd6c', '#9aa24a', p[1] / high, 0.9 + noise2(p[0] * 40, p[1] * 8) * 0.2)), rings, 12).gltf()
}
/** One stone of an edge, half a unit long. */
export function kerb(seed) {
  const f = (x, y, z) => hypot(Math.max(0, Math.abs(x) - 0.13), Math.max(0, Math.abs(y - 0.08) - 0.1), Math.max(0, Math.abs(z) - 0.02)) - 0.125 + (cloud3(x * 6 + seed * 5, y * 6, z * 6) - 0.5) * 0.09
  return solid().mesh(mats.stone, (p, n) => {
    const k = mossy(n, p.map((v) => v * 2), seed) * 0.9
    return between('#7b7d7e', '#97907f', hash(seed, 3) + cloud3(p[0] * 9, p[1] * 9, p[2] * 9) - 0.4, 0.62 + p[1] * 1.2).map((v, i) => mix(v, linear('#5c7526')[i], k))
  }, skin(f, [[-0.4, -0.25, -0.3], [0.4, 0.42, 0.3]], 0.055)).gltf()
}
/** Half a unit of a fallen trunk. Its ends join the next piece. */
export function log(seed) {
  const s = solid()
  s.sheet(mats.wood, (p, n) => {
    const k = smooth(0.55, 0.9, n[1]) * smooth(0.42, 0.62, cloud2(p[0] * 4 + seed, p[2] * 4))
    return between('#3a2b20', '#6e5a45', cloud2(p[0] * 5, Math.atan2(p[1] - 0.14, p[2]) * 5 + seed), 0.8).map((v, i) => mix(v, linear('#5f7a28')[i], k))
  }, 20, 8, (u, v) => {
    const a = -u * tau, x = (v - 0.5) * 1.02, r = 0.17 + 0.016 * sin(a * 7 + noise2(v * 4, seed) * 3) + 0.02 * noise2(cos(a) * 3 + 4, sin(a) * 3 + v * 2)
    return [x, 0.13 + sin(a) * r, cos(a) * r]
  })
  for (const side of [-1, 1]) s.at([side * 0.505, 0.13, 0], () => s.cylinder(mats.wood, (p) => between('#c49a63', '#8a6236', 0.5 + 0.5 * sin(hypot(p[0], p[2]) * 160)), 0.165, 0.012, 20), [0, 0, 90])
  return s.gltf()
}
const grainy = (dark, light, seed) => (p) => between(dark, light, cloud2(p[0] * 0.9 + seed * 3, p[2] * 14 + seed, 3) * 1.5 - 0.25, 0.86 + 0.2 * hash(seed, 5))
/** A long board with its grain along X. */
function plankOf(s, [x, y, z], [w, h, d], dark, light, seed) {
  s.at([x, y, z], () => {
    const tone = grainy(dark, light, seed)
    s.box(mats.wood, (p) => tone([p[0], 0, p[2]]), [w, h, d], 0.02)
    s.sheet(mats.wood, tone, 24, 6, (u, v) => [(u - 0.5) * (w - 0.05), h / 2 + 0.002, (0.5 - v) * (d - 0.05)], () => [0, 1, 0])
  })
}
/** Two boards side by side on beams, one unit long and wide, with its top at 0. */
export function plank() {
  const s = solid()
  plankOf(s, [0, -0.045, 0.255], [1, 0.09, 0.485], '#4b3a2c', '#8f7558', 1)
  plankOf(s, [0, -0.045, -0.255], [1, 0.09, 0.485], '#54402f', '#9a8062', 2)
  return s.gltf()
}
/** Two short piles with a beam between them, under the end of a board. */
export function pile() {
  const s = solid()
  for (const z of [-0.36, 0.36]) s.at([0, -1.2, z], () => s.cylinder(mats.wood, (p) => between('#2b221b', '#5b4838', p[1] * 0.8 + noise2(p[0] * 30, p[1] * 3) * 0.3), 0.075, 1.24, 10))
  s.at([0, -0.14, 0], () => s.box(mats.wood, '#4a3829', [0.13, 0.12, 1.02]))
  return s.gltf()
}
/** The arched red bridge, `long` by `wide`, from the ground at one end to the ground at the other. */
export function bridge(long = 3.3, wide = 1.3, arch = 0.2) {
  const s = solid(), red = '#a8281a', high = (t) => arch * 4 * t * (1 - t), n = 17
  for (let i = 0; i < n; i++) {
    const t = (i + 0.5) / n, slope = (Math.atan2(arch * 4 * (1 - 2 * t), long) * 180) / PI
    s.at([(t - 0.5) * long, high(t) - 0.03, 0], () => s.box(mats.wood, (p) => between('#6b4a34', '#a87c58', noise2(p[0] * 30 + i * 7, p[2] * 2) + hash(i) * 0.4 - 0.2), [long / n - 0.02, 0.06, wide - 0.1], 0.012), [0, 0, slope])
  }
  for (const side of [-1, 1]) {
    const z = (side * wide) / 2, along = (y, a = 0, b = 1) => Array.from({ length: 15 }, (_, i) => [(mix(a, b, i / 14) - 0.5) * long, high(mix(a, b, i / 14)) + y, z])
    s.sheet(mats.lacquer, red, 14, 4, (u, v) => [(u - 0.5) * long * side, high(u) + [-0.13, 0.04, 0.04, -0.13, -0.13][Math.round(v * 4)], z + [0.05, 0.05, -0.05, -0.05, 0.05][Math.round(v * 4)] * side], (u, v) => [[0, 0, side], [0, 1, 0], [0, 1, 0], [0, 0, -side], [0, 0, side]][Math.round(v * 4)])
    s.tube(mats.lacquer, red, along(0.33, -0.02, 1.02), 0.036, 8)
    s.tube(mats.lacquer, red, along(0.18), 0.022, 6)
    for (const t of [0.02, 0.26, 0.5, 0.74, 0.98]) s.at([(t - 0.5) * long, high(t) - 0.1, z], () => {
      s.cylinder(mats.lacquer, red, 0.042, 0.5, 10)
      s.at([0, 0.5, 0], () => s.lathe(mats.metal, '#3a3a38', [[0.05, 0], [0.052, 0.03], [0.03, 0.045], [0.045, 0.075], [0.02, 0.11], [0, 0.13]], 10))
    })
  }
  return s.gltf()
}
/** A long flat stone, one unit long and wide, with its top at 0. */
export function slab() {
  const s = solid(), edge = (x, z) => 1 - 0.012 * noise2(x * 14, z * 14)
  s.sheet(mats.stone, (p) => between('#83878a', '#a39b8c', cloud2(p[0] * 6, p[2] * 3), 0.7 + cloud2(p[0] * 40, p[2] * 14, 3) * 0.55), 30, 14, (u, v) => {
    const a = (u - 0.5) * 2, b = (0.5 - v) * 2, drop = Math.max(0, Math.max(Math.abs(a) - 0.97, 0) * 3.2 + Math.max(Math.abs(b) - 0.9, 0) * 1.1)
    return [(a / 2) * edge(b, a), -drop + 0.012 * (cloud2(u * 9, v * 4) - 0.5), (b / 2) * edge(a, b)]
  })
  s.at([0, -0.14, 0], () => s.box(mats.stone, '#6c6e6d', [0.985, 0.24, 0.96], 0.03))
  return s.gltf()
}
export function raft(long = 1.9, wide = 1.7) {
  const s = solid(), n = 8
  for (let i = 0; i < n; i++) s.at([0, -0.07, (i - (n - 1) / 2) * (wide / n)], () => {
    const g = 0.4 + hash(i, 9) * 0.5
    s.tube(mats.bamboo, (p) => between('#cdb769', '#7f8f3b', g + (Math.abs(((p[0] * 2.3 + i * 0.37) % 1 + 1) % 1 - 0.5) < 0.05 ? 0.4 : 0), 0.9), Array.from({ length: 13 }, (_, k) => [(k / 12 - 0.5) * (long + 0.1 * hash(i)), 0, 0]), Array.from({ length: 13 }, (_, k) => wide / n / 2 + (k % 4 === 2 ? 0.008 : 0)), 10)
  })
  for (const x of [-0.6, 0.6]) s.tube(mats.rope, '#c8b48a', Array.from({ length: 33 }, (_, i) => [x + (i % 2) * 0.03, 0.012 + (i % 4 < 2 ? 0.03 : 0.012), (i / 32 - 0.5) * wide]), 0.02, 5)
  for (const z of [-1, 1]) s.tube(mats.bamboo, (p) => between('#d8c57a', '#9aa24a', noise2(p[0] * 5, 1)), [[-long / 2, 0.11, (z * wide) / 2], [long / 2, 0.11, (z * wide) / 2]], 0.06, 10)
  return s.gltf()
}
/** A lotus leaf of radius one, a little hollow, with its notch and its veins. */
export function leafPad() {
  const s = solid()
  for (const up of [1, -1]) s.sheet(mats.leaf, (p) => {
    const r = hypot(p[0], p[2]), a = Math.atan2(p[2], p[0]), vein = Math.abs(((a * 9) / PI + 40) % 1 - 0.5) > 0.44 + 0.03 * (1 - r) ? 1 : 0
    return between('#3f7a34', '#8fb552', vein * 0.7 + smooth(0.75, 1, r) * 0.45 + cloud2(p[0] * 4, p[2] * 4) * 0.35, up > 0 ? 0.85 : 0.5)
  }, 48, 6, (u, v) => {
    const a = (0.07 + u * (tau - 0.14)) * -up, r = v * (1 + 0.018 * sin(u * 60)), wave = v ** 3 * 0.03 * sin(u * tau * 6)
    return [r * cos(a), 0.09 * v * v + wave - (up < 0 ? 0.015 : 0), r * sin(a)]
  }, (u, v, p) => unit([-p[0] * 0.18, up, -p[2] * 0.18]))
  return s.gltf()
}
/** An open flower of the lotus. */
export function lotus() {
  const s = solid()
  for (const [n, long, lean, r] of [[8, 0.36, 1.05, 0.04], [8, 0.34, 0.66, 0.035], [6, 0.27, 0.3, 0.02]]) for (let i = 0; i < n; i++) {
    const a = (i / n) * tau + lean
    s.at([0, 0.05, 0], () => {
      for (const side of [1, -1]) s.sheet(mats.petal, (p) => between('#fff1f2', '#ee7fa6', smooth(0.05, 0.36, p[1] / 0.8 + hypot(p[0], p[2])) * 0.9), 5, 7, (u, v) => {
        const w = (u - 0.5) * 2 * side, half = 0.1 * sin(PI * Math.min(1, v * 0.86 + 0.14)) ** 0.7, bend = lean * (0.5 + v * 0.5), out = r + long * v * sin(bend), up = long * v * cos(bend) + w * w * 0.03
        return [out * cos(a) - w * half * sin(a), up + (side < 0 ? -0.004 : 0), out * sin(a) + w * half * cos(a)]
      })
    })
  }
  s.at([0, 0.05, 0], () => s.cylinder(mats.petal, '#e4c23c', 0.05, 0.1, 10, 0.075))
  s.tube(mats.leaf, '#4d7a35', [[0, -0.6, 0], [0, 0.07, 0]], 0.022, 6)
  return s.gltf()
}
/** Three arms of bamboo that go round, from the hub at 0. */
export function turnstile() {
  const s = solid()
  s.at([0, -0.35, 0], () => s.lathe(mats.wood, (p) => between('#3d2c20', '#6d503a', p[1]), [[0.14, 0], [0.14, 0.72], [0.17, 0.74], [0.17, 0.8], [0.06, 0.86], [0, 0.87]], 16))
  for (let i = 0; i < 3; i++) s.at([0, 0.3, 0], () => {
    s.tube(mats.bamboo, (p) => between('#d5c06c', '#98a548', noise2(p[0] * 4, i)), Array.from({ length: 9 }, (_, k) => [0.1 + k * 0.111, 0, 0]), Array.from({ length: 9 }, (_, k) => 0.066 + (k % 3 === 1 ? 0.009 : 0)), 10)
    s.tube(mats.rope, '#a8321f', Array.from({ length: 9 }, (_, k) => [0.86 + k * 0.012, cos(k * 1.6) * 0.075, sin(k * 1.6) * 0.075]), 0.015, 5)
  }, [0, i * -120, 0])
  return s.gltf()
}
/** The pipe that fills and tips, along X from the axle at 0. It is stretched to 1.6 or 1.9. */
export function pipe() {
  const s = solid(), rows = 25
  s.tube(mats.bamboo, (p) => between('#7f9a3c', '#c6b45f', p[0] * 0.5 + noise2(p[0] * 6, Math.atan2(p[1], p[2]) * 3) * 0.6, 0.85), Array.from({ length: rows }, (_, k) => [-0.24 + k * 0.0517, 0, 0]), Array.from({ length: rows }, (_, k) => 0.15 + (k % 8 === 4 ? 0.014 : k % 8 === 5 ? 0.01 : 0)), 16)
  for (const x of [-0.05, 0.05]) s.tube(mats.rope, '#2c2118', Array.from({ length: 17 }, (_, k) => [x, cos(k * 0.3927) * 0.158, sin(k * 0.3927) * 0.158]), 0.018, 5)
  return s.gltf()
}
/** What holds it, and the thin cane that brings the water. */
export function stand() {
  const s = solid()
  for (const z of [-0.24, 0.24]) s.at([0, -0.3, z], () => s.cylinder(mats.bamboo, (p) => between('#8a7a45', '#c4ae66', p[1]), 0.06, 0.95, 10))
  s.tube(mats.wood, '#3a2a1e', [[0, 0.3, -0.32], [0, 0.3, 0.32]], 0.03, 8)
  s.at([-0.28, -0.3, 0], () => s.cylinder(mats.bamboo, '#8f9a45', 0.075, 1.5, 10))
  s.tube(mats.bamboo, '#a5ab52', [[-0.4, 1.02, 0], [0.3, 0.9, 0]], 0.05, 10)
  return s.gltf()
}
/** A drum that is let into the ground: only its skin and the ring of nails look out. */
export function drum() {
  const s = solid(), r = 0.72
  s.at([0, -0.28, 0], () => s.lathe(mats.lacquer, '#8f1f14', [[r, 0], [r + 0.05, 0.15], [r + 0.03, 0.27], [r + 0.03, 0.27], [r - 0.03, 0.31]], 40))
  s.lathe(mats.petal, (p) => between('#efe2c4', '#cdb78c', smooth(0.45, 0.7, hypot(p[0], p[2]))), [[r - 0.02, 0.032], [r - 0.02, 0.032], [0.01, 0.028]], 40)
  for (let k = 0; k < 3; k++) s.at([0, 0.036, 0], () => {
    // Three commas that chase each other, as they are painted on drums.
    const pts = Array.from({ length: 14 }, (_, i) => {
      const t = i / 13, a = t * 2.5, q = 0.17 + t * 0.16
      return [q * cos(a), 0, q * sin(a)]
    })
    s.tube(mats.petal, '#201612', pts, pts.map((_, i) => 0.105 * (1 - i / 14) ** 0.8 + 0.004), 8)
  }, [0, k * 120, 0], [1, 0.05, 1])
  for (let i = 0; i < 28; i++) s.at([cos((i / 28) * tau) * (r + 0.005), 0.035, sin((i / 28) * tau) * (r + 0.005)], () => s.ball(mats.metal, '#4d4a45', 0.024, 6))
  return s.gltf()
}
/** A stone lantern as high as two marbles. Its window is a model of its own, so that it can be lit. */
export function lantern(snow = false) {
  const s = solid(), six = (r, h, low = r) => (u, v) => {
    const a = -u * tau, k = cos(PI / 6) / cos((((a % (PI / 3)) + PI / 3) % (PI / 3)) - PI / 6), q = mix(low, r, v) * k
    return [q * cos(a), h * v, q * sin(a)]
  }
  const tone = (p, n) => between('#777b7c', '#a49c8d', cloud3(p[0] * 9, p[1] * 9, p[2] * 9), 0.62 + cloud3(p[0] * 26, p[1] * 26, p[2] * 26, 2) * 0.6).map((v, i) => mix(v, linear('#58702a')[i], clamp((n?.[1] ?? 0) * 0.8 - 0.35 + cloud3(p[0] * 5, p[1] * 5, p[2] * 5) * 0.6) * (snow ? 0 : 0.9)))
  s.lathe(mats.stone, tone, [[0.25, -0.3], [0.25, 0.05], [0.25, 0.05], [0.2, 0.1], [0.11, 0.13], [0.1, 0.42], [0.13, 0.46], [0.24, 0.5], [0.24, 0.5], [0.25, 0.56], [0.25, 0.56], [0, 0.56]], 18)
  for (let i = 0; i < 6; i++) s.at([cos((i / 6) * tau) * 0.17, 0.54, sin((i / 6) * tau) * 0.17], () => s.cylinder(mats.stone, tone, 0.03, 0.26, 6))
  s.at([0, 0.79, 0], () => {
    s.sheet(mats.stone, tone, 36, 1, six(0.31, 0.05, 0.27))
    s.at([0, 0.05, 0], () => s.sheet(snow ? mats.snow : mats.stone, snow ? '#e8eef8' : tone, 36, 6, (u, v) => {
      const p = six(1, 0)(u, 1), r = mix(0.31, 0.06, v ** 0.62), lift = 0.05 * (1 - v) ** 3 * (0.5 + 0.5 * cos(u * tau * 6))
      return [p[0] * r, 0.17 * v ** 1.25 + lift, p[2] * r]
    }))
    s.at([0, 0.2, 0], () => s.lathe(snow ? mats.snow : mats.stone, snow ? '#eef3fb' : tone, [[0.06, 0], [0.085, 0.04], [0.075, 0.09], [0.03, 0.13], [0, 0.17]], 12))
  })
  return s.gltf()
}
export function flame() {
  const s = solid()
  return s.lathe(mats.paper, (p) => between('#ffb765', '#fff0c4', 1 - Math.abs(p[1] - 0.66) * 7), [[0.145, 0.565], [0.145, 0.79]], 6).gltf()
}
/** Where the way ends: a round stone with a ring in it, almost level with the ground. */
export function goal() {
  const s = solid(), grey = (p) => between('#8b8d8c', '#b3aa99', cloud2(p[0] * 5, p[2] * 5), 0.72 + cloud2(p[0] * 30, p[2] * 30, 2) * 0.5)
  s.lathe(mats.stone, grey, [[0.62, -0.2], [0.62, -0.005], [0.59, 0.022], [0.47, 0.024], [0.45, 0.012], [0.44, 0.012], [0.42, 0.024], [0.3, 0.02], [0.02, 0.01]], 44)
  s.lathe(mats.gold, '#d9a441', [[0.452, 0.012], [0.45, 0.022], [0.436, 0.022], [0.434, 0.012]], 44)
  return s.gltf()
}
/** A ring around one of the three hollows in the sand. */
export function moon() {
  return solid().lathe(mats.gold, '#c9c4b4', [[0.5, -0.05], [0.505, 0.018], [0.485, 0.026], [0.47, 0.012], [0.47, -0.05]], 48).gltf()
}
/** The blossom that is worth a detour. */
export function blossom() {
  const s = solid()
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * tau
    for (const side of [1, -1]) s.sheet(mats.petal, (p) => between('#ffe9f0', '#f07ca8', 1 - smooth(0.02, 0.16, hypot(p[0], p[2])), 1), 6, 6, (u, v) => {
      const w = (u - 0.5) * 2 * side, notch = 1 - 0.14 * Math.max(0, 1 - Math.abs(w) * 2.6), half = 0.1 * sin(PI * (0.12 + v * 0.7)) ** 0.8, r = 0.015 + 0.2 * v * notch, y = 0.05 * v * v + 0.02 * w * w * v
      return [r * cos(a) - w * half * sin(a), y - (side < 0 ? 0.004 : 0), r * sin(a) + w * half * cos(a)]
    })
  }
  for (let i = 0; i < 9; i++) s.at([cos(i * 2.4) * 0.035, 0.045 + (i % 3) * 0.008, sin(i * 2.4) * 0.035], () => s.ball(mats.petal, '#e9b431', 0.011, 6))
  return s.gltf()
}
/** Branches as lists of points that get thinner, and where their tips are. */
function limbs(seed, { high, lean = 0.35, forks = 5, depth = 2, r = 0.11, spread = 0.8, wild = 0.2 }) {
  const rnd = random(seed), list = [], tips = []
  const grow = (from, way, long, thick, left) => {
    const n = 7, points = [from]
    let p = from, d = way
    for (let i = 0; i < n; i++) {
      d = unit(d.map((v, k) => v + (rnd() - 0.5) * wild + (k === 1 ? (left === depth ? 0.06 : 0.03) : 0)))
      p = p.map((v, k) => v + (d[k] * long) / n)
      points.push(p)
    }
    list.push({ points, r: points.map((_, i) => thick * (1 - (i / n) * 0.62)) })
    if (!left) return tips.push({ p, d })
    const m = left === depth ? forks : 3, turn = rnd() * tau
    for (let i = 0; i < m; i++) {
      const a = turn + (i / m) * tau + (rnd() - 0.5) * 0.5, at = points[left === depth ? 4 + (i % 4) : 4 + i], up = left === depth ? 0.42 + rnd() * 0.4 : 0.25 + rnd() * 0.3
      grow(at, unit([cos(a) * spread + d[0] * 0.4, up, sin(a) * spread + d[2] * 0.4]), long * (0.5 + rnd() * 0.18), thick * 0.5, left - 1)
    }
    return tips.push({ p, d })
  }
  const a = rnd() * tau
  grow([0, -0.15, 0], unit([cos(a) * lean, 1, sin(a) * lean]), high, r, depth)
  return { list, tips }
}
function bark(s, list, dark, light) {
  for (const { points, r } of list) s.tube(mats.wood, (p) => between(dark, light, cloud3(p[0] * 9, p[1] * 5, p[2] * 9) * 1.5 - 0.2, 0.9), points, r, 8)
  // Roots, so that it does not stand like a stick.
  for (let i = 0; i < 5; i++) {
    const a = i * 1.257 + 0.4
    s.tube(mats.wood, tint(dark, 1.2), [[0, 0.16, 0], [cos(a) * 0.13, 0.04, sin(a) * 0.13], [cos(a) * 0.3, -0.05, sin(a) * 0.3]], [0.07, 0.05, 0.015], 6)
  }
}
/** Small leaves or petals all over a soft ball around `at`. */
function cloudOf(s, rnd, at, [rx, ry, rz], n, make) {
  for (let i = 0; i < n; i++) {
    const h = rnd() * 2 - 1, a = rnd() * tau, w = Math.sqrt(1 - h * h), out = [w * cos(a), h, w * sin(a)], k = 0.55 + 0.45 * rnd() ** 0.5
    const p = [at[0] + out[0] * rx * k, at[1] + out[1] * ry * k, at[2] + out[2] * rz * k]
    make(p, unit([out[0], out[1] * 0.8 + 0.45, out[2]]), k * (0.62 + 0.38 * smooth(-0.7, 0.8, h)), rnd)
  }
}
export function cherry(seed = 5) {
  const s = solid(), rnd = random(seed), { list, tips } = limbs(seed, { high: 1.25, lean: 0.4, forks: 5, r: 0.12 })
  bark(s, list, '#2c211e', '#64504a')
  for (const { p } of tips) cloudOf(s, rnd, [p[0], p[1] + 0.04, p[2]], [0.34, 0.24, 0.34], 84, (q, n, light) => {
    const [u, v] = across(n, rnd() * tau), w = 0.05 + rnd() * 0.025, c = between('#f7b7cb', '#fff3f5', rnd() * 0.75 + light * 0.3, 0.55 + light * 0.5)
    // Five petals make a flower: a star of five short patches would be too fine to see, so one patch has five corners.
    patch(s, mats.petal, c, [0, 1, 2, 3, 4].map((k) => q.map((o, i) => o + (u[i] * cos(k * 1.2566) + v[i] * sin(k * 1.2566)) * w)), n)
  })
  return s.gltf()
}
export function maple(seed = 9) {
  const s = solid(), rnd = random(seed), { list, tips } = limbs(seed, { high: 1.15, lean: 0.5, forks: 5, r: 0.1, spread: 1 })
  bark(s, list, '#2e2723', '#6b5f55')
  for (const { p } of tips) cloudOf(s, rnd, p, [0.42, 0.16, 0.42], 58, (q, n, light) => {
    const [u, v] = across(unit([n[0] * 0.5, 1, n[2] * 0.5]), rnd() * tau), w = 0.075 + rnd() * 0.03, t = rnd()
    patch(s, mats.leaf, between(t < 0.75 ? '#a81d12' : '#c4371a', '#ee8a2c', t * 0.7 + light * 0.2, 0.5 + light * 0.6), [[1, 0], [0.42, 0.36], [0.35, 0.95], [-0.05, 0.42], [-0.72, 0.5], [-0.4, 0], [-0.72, -0.5], [-0.05, -0.42], [0.35, -0.95], [0.42, -0.36]].map(([a, b]) => q.map((o, i) => o + (u[i] * a + v[i] * b) * w)), n)
  })
  return s.gltf()
}
/** A pine of the garden, whose needles are kept in flat clouds. With `snow` they carry some. */
export function pine(seed = 4, snow = false) {
  const s = solid(), rnd = random(seed), { list, tips } = limbs(seed, { high: 1.3, lean: 0.55, forks: 5, depth: 1, r: 0.13, spread: 1, wild: 0.42 })
  bark(s, list, '#3a2a20', '#7d5a44')
  for (const { p } of tips) {
    const size = 0.36 + rnd() * 0.12, at = [p[0], p[1] + 0.02, p[2]]
    cloudOf(s, rnd, at, [size, size * 0.34, size], snow ? 60 : 105, (q, n, light) => {
      const way = unit([n[0] * 0.9, 0.75, n[2] * 0.9])
      for (let k = 0; k < 7; k++) {
        const [u, v] = across(way, k * 0.9 + rnd()), out = unit(way.map((o, i) => o + u[i] * 0.85)), tip = q.map((o, i) => o + out[i] * 0.14)
        patch(s, mats.leaf, between('#1f3d1c', '#6d8f3a', light * 0.8 + rnd() * 0.3 - 0.15, 0.55 + light * 0.6), [q.map((o, i) => o + v[i] * 0.011), tip, q.map((o, i) => o - v[i] * 0.011)], unit([n[0], n[1] + 0.4, n[2]]))
      }
    })
    if (snow) {
      const f = (x, y, z) => hypot(x / (size * 0.92), y / (size * 0.28), z / (size * 0.92)) * 0.3 - 0.3 + (cloud3(x * 7 + seed, y * 7, z * 7) - 0.5) * 0.17
      s.at([at[0], at[1] + size * 0.24, at[2]], () => s.mesh(mats.snow, (q, n) => between('#b9c8e0', '#f6f9ff', n[1] * 0.5 + 0.5), skin(f, [[-size * 1.2, -size * 0.12, -size * 1.2], [size * 1.2, size * 0.5, size * 1.2]], 0.055)))
    }
  }
  return s.gltf()
}
export function willow(seed = 12) {
  const s = solid(), rnd = random(seed), { list, tips } = limbs(seed, { high: 1.35, lean: 0.3, forks: 6, depth: 1, r: 0.12, spread: 0.9 })
  bark(s, list, '#3b3227', '#7a6b54')
  for (const { p } of tips) for (let k = 0; k < 20; k++) {
    // A twig goes out a little and hangs down, with narrow leaves on both sides.
    const a = rnd() * tau, out = 0.12 + rnd() * 0.3, long = Math.min(p[1] - 0.15, 0.55 + rnd() * 0.8), n = 13
    let before = p
    for (let i = 1; i <= n; i++) {
      const t = i / n, q = [p[0] + cos(a) * out * Math.sqrt(t), p[1] + 0.12 * sin(t * PI) - long * t ** 1.6, p[2] + sin(a) * out * Math.sqrt(t)], b = a + (i % 2 ? 1 : -1) * 0.9, leaf = 0.15, up = unit([cos(a), 0.7, sin(a)])
      patch(s, mats.leaf, between('#55772c', '#b4c95c', t * 0.7 + rnd() * 0.4, 0.75 + t * 0.2), [q, [q[0] + cos(b) * leaf * 0.3 + 0.02, q[1] - leaf * 0.4, q[2] + sin(b) * leaf * 0.3], [q[0] + cos(b) * leaf * 0.45, q[1] - leaf, q[2] + sin(b) * leaf * 0.45], [q[0] + cos(b) * leaf * 0.3 - 0.02, q[1] - leaf * 0.4, q[2] + sin(b) * leaf * 0.3]], up)
      patch(s, mats.leaf, '#6d7a35', [before, q, [q[0] + 0.006, q[1], q[2] + 0.006]], up)
      before = q
    }
  }
  return s.gltf()
}
/** A few living canes with their leaves. */
export function cane(seed = 3) {
  const s = solid(), rnd = random(seed)
  for (let c = 0; c < 5; c++) {
    const a = c * 1.9, x = cos(a) * 0.13 * (c > 0), z = sin(a) * 0.13 * (c > 0), high = 1.7 + rnd() * 0.7, lean = (rnd() - 0.5) * 0.2, at = (t) => [x + lean * t * t * high + x * t, t * high - 0.1, z + z * t * 1.5]
    s.tube(mats.bamboo, (p) => between('#55802f', '#a3b455', p[1] * 0.3 + (((p[1] * 4.5) % 1) + 1) % 1 * 0.35, 0.85), Array.from({ length: 19 }, (_, i) => at(i / 18)), Array.from({ length: 19 }, (_, i) => (0.05 - i * 0.0018) * (i % 3 === 1 ? 1.13 : 1)), 8)
    for (let i = 0; i < 26; i++) {
      const t = 0.42 + rnd() * 0.58, p = at(t), b = rnd() * tau, l = 0.16 + rnd() * 0.12, o = 0.07 + rnd() * 0.16, q = [p[0] + cos(b) * o, p[1] + 0.05, p[2] + sin(b) * o], w = 0.02
      patch(s, mats.leaf, between('#3f6d25', '#a5c257', rnd(), 0.9), [q, [q[0] + cos(b) * l * 0.4 - sin(b) * w, q[1] - l * 0.08, q[2] + sin(b) * l * 0.4 + cos(b) * w], [q[0] + cos(b) * l, q[1] - l * 0.5, q[2] + sin(b) * l], [q[0] + cos(b) * l * 0.4 + sin(b) * w, q[1] - l * 0.08, q[2] + sin(b) * l * 0.4 - cos(b) * w]], unit([cos(b) * 0.4, 1, sin(b) * 0.4]))
    }
  }
  return s.gltf()
}
/** Blades of grass, fern or reed around a point. */
export function tuft(kind, seed = 1) {
  const s = solid(), rnd = random(seed * 31), { n, high, wide, bow, dark, light } = {
    grass: { n: 26, high: 0.26, wide: 0.014, bow: 0.16, dark: '#38571a', light: '#94ab44' }, dry: { n: 24, high: 0.24, wide: 0.013, bow: 0.18, dark: '#75602c', light: '#cdb269' },
    reed: { n: 16, high: 0.75, wide: 0.018, bow: 0.2, dark: '#3b5a22', light: '#8fa64b' }, fern: { n: 9, high: 0.3, wide: 0.07, bow: 0.34, dark: '#2f5a22', light: '#79a642' },
  }[kind]
  for (let i = 0; i < n; i++) {
    const a = (i / n) * tau + rnd(), h = high * (0.6 + rnd() * 0.5), o = bow * (0.4 + rnd() * 0.8), x = cos(a), z = sin(a), base = rnd() * 0.05, rows = 4
    const at = (t) => [x * (base + o * t * t), h * (t - 0.32 * t * t * (kind === 'fern' ? 1.6 : 0.6)) - 0.02, z * (base + o * t * t)]
    for (let k = 0; k < rows; k++) {
      const p = at(k / rows), q = at((k + 1) / rows), w = wide * (kind === 'fern' ? sin(((k + 0.4) / rows) * PI) : 1 - k / rows), v = wide * (kind === 'fern' ? sin(((k + 1) / rows) * PI * 0.98) : 1 - (k + 1) / rows)
      patch(s, mats.leaf, between(dark, light, k / rows + rnd() * 0.25, 0.7 + (k / rows) * 0.4), [[p[0] - z * w, p[1], p[2] + x * w], [q[0] - z * v, q[1], q[2] + x * v], [q[0] + z * v, q[1], q[2] - x * v], [p[0] + z * w, p[1], p[2] - x * w]], unit([x * 0.35, 1, z * 0.35]))
    }
  }
  return s.gltf()
}
/** A cushion of tiny flowers, white with yellow or violet. */
export function flowers(petal, heart, seed = 2) {
  const s = solid(), rnd = random(seed * 17)
  for (let i = 0; i < 9; i++) {
    const a = i * 2.4, r = 0.05 + 0.055 * Math.sqrt(i), x = cos(a) * r, z = sin(a) * r, y = 0.09 + rnd() * 0.06, turn = rnd() * 6
    patch(s, mats.leaf, '#4c6d26', [[x * 0.6 - 0.004, 0, z * 0.6], [x, y, z], [x * 0.6 + 0.004, 0, z * 0.6]], [0, 1, 0])
    for (let k = 0; k < 5; k++) {
      const b = turn + k * 1.2566, w = 0.018, l = 0.034
      patch(s, mats.petal, petal, [[x, y, z], [x + cos(b - 0.5) * w, y + 0.006, z + sin(b - 0.5) * w], [x + cos(b) * l, y + 0.004, z + sin(b) * l], [x + cos(b + 0.5) * w, y + 0.006, z + sin(b + 0.5) * w]], [0, 1, 0])
    }
    s.at([x, y + 0.006, z], () => s.ball(mats.petal, heart, 0.008, 6))
  }
  return s.gltf()
}
/** One leaf or petal that lies about. It curls a little. */
export function fallen(kind) {
  const s = solid(), w = kind === 'maple' ? 0.12 : 0.065, corners = kind === 'maple' ? [[1, 0], [0.42, 0.32], [0.38, 0.95], [-0.02, 0.4], [-0.7, 0.55], [-0.42, 0.02], [-0.42, -0.02], [-0.7, -0.55], [-0.02, -0.4], [0.38, -0.95], [0.42, -0.32]] : [[1, 0], [0.75, 0.42], [0.1, 0.56], [-0.7, 0.2], [-0.8, 0], [-0.7, -0.2], [0.1, -0.56], [0.75, -0.42]]
  patch(s, kind === 'maple' ? mats.leaf : mats.petal, (p) => (kind === 'maple' ? between('#b3200f', '#ef8c2e', 0.35 + hypot(p[0], p[2]) * 3) : between('#ffdfe8', '#f6a9c2', 0.4 - p[0] * 5)), [[-0.1, 0], ...corners, corners[0]].map(([a, b]) => [a * w, (a * a + b * b) * w * 0.28, b * w]), [0, 1, 0])
  return s.gltf()
}
/** Pebbles and a few larger stones for the edge of water. */
export function pebbles(seed = 1) {
  const s = solid(), rnd = random(seed * 13)
  for (let i = 0; i < 13; i++) {
    const a = rnd() * tau, d = rnd() * 0.32, r = 0.035 + rnd() * 0.05
    s.at([cos(a) * d, r * 0.25, sin(a) * d], () => s.ball(mats.stone, between(['#8b8f90', '#b5ab98', '#6d7174', '#a9a49a'][i % 4], '#ffffff', 0, 0.75 + rnd() * 0.5), r, 9), [0, rnd() * 360, 0], [1.25, 0.6, 1])
  }
  return s.gltf()
}
/** A carp, half a unit long, that swims towards +X. */
export function koi(kind) {
  const s = solid(), body = (t) => 0.062 * sin(PI * Math.min(1, t * 0.94 + 0.06) ** 0.72) ** 0.85 + 0.004, spots = kind ? ['#fbe9da', '#e03a0c'] : ['#ee6a10', '#f7a63a']
  const at = (t, u) => [0.27 - t * 0.5, sin(u) * body(t) * 1.1, cos(u) * body(t)]
  s.sheet(mats.koi, (p) => (p[1] < -0.02 ? linear('#fff6ec').slice(0, 3) : between(spots[0], spots[1], smooth(0.5, 0.56, cloud3(p[0] * 9 + kind * 3, p[1] * 5, p[2] * 9 + 2)))), 12, 20, (u, v) => at(v, -u * tau))
  const fin = (points) => patch(s, mats.petal, between(spots[0], '#ffffff', 0.4), points, [0, 1, 0])
  for (const z of [-1, 1]) fin([[0.12, -0.01, z * 0.05], [0.05, -0.02, z * 0.15], [0.0, -0.02, z * 0.12], [0.06, -0.01, z * 0.045]])
  fin([[-0.2, 0, 0], [-0.34, 0.01, 0.09], [-0.29, 0.01, 0], [-0.34, 0.01, -0.09]])
  fin([[0.07, 0.06, 0], [-0.02, 0.1, 0.006], [-0.1, 0.045, 0]])
  return s.gltf()
}
/** Tea beside the tray, in a bowl as wide as three marbles. */
export function teaBowl() {
  const s = solid(), wall = (r, y, a) => r * (1 + 0.02 * sin(a * 2 + 1) + 0.012 * sin(a * 5)) + (y > 1.6 ? 0.02 * sin(a * 3) : 0)
  const out = [[0.75, 0], [0.8, 0.16], [1.15, 0.24], [1.62, 0.7], [1.8, 1.35], [1.84, 1.95], [1.8, 2.05], [1.72, 1.98], [1.66, 1.35], [1.4, 0.7], [0.9, 0.4], [0.01, 0.34]]
  s.sheet(mats.glaze, (p) => {
    const a = Math.atan2(p[2], p[0]), run = 0.95 + 0.3 * noise2(a * 3 + 9, 1) + 0.12 * noise2(a * 11, 4)
    return p[1] > run || hypot(p[0], p[2]) < 1.2 && p[1] > 0.3 ? between('#1d2c33', '#5d7f86', cloud2(a * 4, p[1] * 5) * 0.9 + (p[1] > 1.85 ? 0.35 : 0)) : between('#6b4630', '#97694a', cloud2(a * 9, p[1] * 9))
  }, 56, 44, (u, v) => {
    const a = -u * tau, t = v * (out.length - 1), i = Math.min(out.length - 2, Math.floor(t)), k = t - i, q = (n) => out[clamp(n, 0, out.length - 1)], c = (n) => 0.5 * (2 * q(i)[n] + (q(i + 1)[n] - q(i - 1)[n]) * k + (2 * q(i - 1)[n] - 5 * q(i)[n] + 4 * q(i + 1)[n] - q(i + 2)[n]) * k * k + (3 * q(i)[n] - q(i - 1)[n] - 3 * q(i + 1)[n] + q(i + 2)[n]) * k ** 3), r = Math.max(0.004, c(0)), y = c(1)
    return [wall(r, y, a) * cos(a), y, wall(r, y, a) * sin(a)]
  })
  s.at([0, 1.02, 0], () => s.lathe(mats.petal, (p) => {
    const n = cloud2(p[0] * 9, p[2] * 9, 4), ring = smooth(1.2, 1.5, hypot(p[0], p[2]))
    return between('#6f8f2c', '#b5cc68', n * 1.3 - 0.35 + ring * 0.5)
  }, [[1.56, 0], [1.2, 0.012], [0.6, 0.014], [0.01, 0.014]], 48))
  return s.gltf()
}
/** The whisk that has beaten it, lying on its side. */
export function whisk() {
  const s = solid()
  s.at([0, 0, 0], () => {
    s.lathe(mats.bamboo, '#d8c48a', [[0, 0], [0.42, 0], [0.42, 0], [0.42, 1.15], [0.44, 1.18], [0.44, 1.24]], 24)
    s.tube(mats.rope, '#23201d', Array.from({ length: 41 }, (_, i) => [cos(i * 0.6) * 0.44, 1.12 + i * 0.004, sin(i * 0.6) * 0.44]), 0.03, 5)
    for (let i = 0; i < 44; i++) {
      const a = (i / 44) * tau, k = i % 2 ? 1 : 0.55
      s.tube(mats.bamboo, '#e6d6a4', [0, 0.25, 0.5, 0.75, 1].map((t) => [cos(a) * k * (0.42 + 0.34 * sin(t * PI * 0.75)), 1.2 + t * 1.25, sin(a) * k * (0.42 + 0.34 * sin(t * PI * 0.75))]), 0.02, 4)
    }
  }, [0, 0, 90])
  return s.gltf()
}
/** A shallow dish for the marbles that the player has won. */
export function dish() {
  return solid().lathe(mats.glaze, (p) => between('#dfe6e4', '#3c5f8c', smooth(0.42, 0.5, noise2(Math.atan2(p[2], p[0]) * 8 + 20, hypot(p[0], p[2]) * 5)) * smooth(0.6, 1.1, hypot(p[0], p[2])) * (p[1] > 0.1 ? 1 : 0)), [[0.8, 0], [0.8, 0], [0.86, 0.08], [1.5, 0.22], [1.86, 0.46], [1.88, 0.5], [1.82, 0.5], [1.45, 0.3], [0.9, 0.2], [0.01, 0.18]], 48).gltf()
}
/** A lamp of paper that stands on the floor in winter evenings. */
export function andon() {
  const s = solid()
  for (const [x, z] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) s.at([x * 0.95, 0, z * 0.95], () => s.box(mats.lacquer, '#241812', [0.16, 5.2, 0.16]), [0, 0, 0])
  s.at([0, 2.6, 0], () => {
    for (const y of [-2, 0, 2.1]) for (let i = 0; i < 4; i++) s.at([0, y, 0], () => s.at([0, 0, 0.95], () => s.box(mats.lacquer, '#241812', [1.9, 0.09, 0.1])), [0, i * 90, 0])
    s.box(mats.paper, (p) => between('#ff9d45', '#ffe2ab', 1 - hypot(p[0], p[1] * 0.4 + 0.3, p[2]) * 0.35), [1.8, 4.1, 1.8], 0.02)
  })
  return s.gltf()
}
/** Leaves over the veranda that nobody sees. Their shadows move over the tray. */
export function shade(seed = 8) {
  const s = solid(), rnd = random(seed)
  // Twigs of a maple reach in from one side, with leaves on both sides of them.
  for (let c = 0; c < 6; c++) {
    let x = -13 + rnd() * 4, z = [-7.5, -5.4, -1.2, 3.4, 5.9, 7.4][c], way = (rnd() - 0.5) * 0.9
    const points = []
    for (let i = 0; i < [16, 13, 8, 11, 17, 18][c]; i++) {
      points.push([x, 0.05 * i, z])
      for (let k = 0; k < 3; k++) {
        const b = way + (k % 2 ? 1.25 : -1.25) + (rnd() - 0.5) * 0.9, l = 0.3 + rnd() * 0.26, d = 0.25 + rnd() * 0.65, q = [x + cos(b) * d, rnd() * 0.5, z + sin(b) * d]
        patch(s, mats.leaf, '#4c6b2a', [[-0.2, 0], [1, 0], [0.42, 0.3], [0.38, 0.95], [-0.02, 0.36], [-0.7, 0.55], [-0.42, 0.02], [-0.42, -0.02], [-0.7, -0.55], [-0.02, -0.36], [0.38, -0.95], [0.42, -0.3], [1, 0]].map(([u, v]) => [q[0] + (cos(b) * u - sin(b) * v) * l, q[1], q[2] + (sin(b) * u + cos(b) * v) * l]), [0, 1, 0])
      }
      way += (rnd() - 0.5) * 0.6
      x += cos(way) * 0.85
      z += sin(way) * 0.85
    }
    s.tube(mats.wood, '#3a2a20', points, points.map((_, i) => 0.07 - i * 0.004), 5)
  }
  return s.gltf()
}
export const models = () => ({
  'rock-0': rock(1), 'rock-1': rock(2), 'rock-2': rock(3), 'rock-3': rock(5, { snow: true }), 'rock-4': rock(6, { snow: true }),
  fence: fence(), post: post(), 'kerb-0': kerb(1), 'kerb-1': kerb(2), log: log(1), plank: plank(), pile: pile(), bridge: bridge(), slab: slab(), raft: raft(), pad: leafPad(), lotus: lotus(),
  turnstile: turnstile(), pipe: pipe(), stand: stand(), drum: drum(), 'lantern-0': lantern(), 'lantern-1': lantern(true), flame: flame(), goal: goal(), moon: moon(), blossom: blossom(),
  cherry: cherry(), maple: maple(), pine: pine(), snowpine: pine(7, true), willow: willow(), cane: cane(),
  grass: tuft('grass'), dry: tuft('dry', 2), reed: tuft('reed', 3), fern: tuft('fern', 4), 'flower-0': flowers('#fffdf6', '#e8b92c'), 'flower-1': flowers('#a98be0', '#f2df7a', 3), petal: fallen('petal'), leaf: fallen('maple'), pebbles: pebbles(),
  'koi-0': koi(0), 'koi-1': koi(1), bowl: teaBowl(), whisk: whisk(), dish: dish(), andon: andon(), shade: shade(),
})
