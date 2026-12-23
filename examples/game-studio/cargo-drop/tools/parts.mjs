// The ship, the crane, the trucks and the harbour around them, built from plain shapes.
import { linear } from '../../arcade/tools/gltf.mjs'
import { writing } from '../../arcade/tools/ink.mjs'
import { blend, clamp, cloud2, mix, noise2, random, ridges2, smooth } from '../../arcade/tools/noise.mjs'
import { material, solid } from '../../arcade/tools/solid.mjs'
import { box, crane as frame, hold, quay, raft as float_, ship as hull } from '../src/harbour.js'

const paint = material('Paint', { rough: 0.5 }), gloss = material('Gloss', { rough: 0.32, coat: 0.6, coatRough: 0.12 }), steel = material('Steel', { rough: 0.42, metal: 0.85 }), rubber = material('Rubber', { rough: 0.92 }), glass = material('Glass', { rough: 0.06, metal: 0.2, coat: 1, coatRough: 0.03 }), dull = material('Dull', { rough: 0.85 })
const lampOn = material('Lamp', { rough: 0.3, glow: [1.6, 1.4, 1.1] })
const white = '#e4e5e0', navy = '#16325a', red = '#8e2a20', dark = '#23282d', orange = '#d9542b', yellow = '#e2a71f', deckTone = '#6d3a30'
/** Paint that has been outside: a colour with rust and dirt where noise puts them. */
const worn = (tone, much = 1, size = 0.7) => {
  const c = linear(tone), rust = linear('#6f3b22'), dirt = linear('#4d4a44')
  return ([x, y, z]) => {
    const n = cloud2(x * size + z * 1.7, y * size * 0.45 + z * 0.8 + 40, 4), m = noise2(x * 2.3 + z, y * 0.5 + 9)
    return blend(blend(c, dirt, clamp((n - 0.45) * 1.6) * 0.5 * much), rust, clamp((n + m * 0.35 - 0.88) * 3.2) * 0.8 * much)
  }
}

// The hull ------------------------------------------------------------------
const deckAt = (x) => mix(hull.deck, 2.7, smooth(20.4, 22.4, x))
const stem = (y) => 30.6 + (y - quay.water) * 0.47
/** Half of how wide the hull is at `x`, `y`. */
export function breadth(x, y) {
  const f = smooth(-3.2, 2.4, y), low = clamp((x - 9) / (stem(y) - 9)), high = clamp((x - 15) / (stem(y) - 15))
  const b = mix((1 - low ** 1.9) ** 0.95, (1 - high ** 2.6) ** 0.62, f), aft = 1 - 0.32 * clamp((-22 - x) / 6) ** 2 * (1 - f * 0.8)
  return 7.1 * b * aft * mix(1, 0.86, clamp((-3 - y) / 2))
}
export function shipModel() {
  const s = solid(), z0 = hull.z, long = 150, down = 22, sheer = worn(navy, 0.7, 0.35), below = worn(red, 0.8, 0.5), band = linear('#dfe1dc')
  const tone = (p) => (p[1] < -2.12 ? below(p) : p[1] > deckAt(p[0]) - 0.28 ? band : sheer(p))
  for (const side of [1, -1]) s.sheet(paint, tone, long, down, (u, v) => {
    const uu = side > 0 ? u : 1 - u, x0 = mix(hull.from, 33, uu ** 0.92), y = mix(-5, deckAt(x0), v), x = mix(hull.from, stem(y), uu ** 0.92)
    return [x, y, z0 + side * breadth(x, y)]
  })
  s.sheet(paint, tone, 10, 14, (u, v) => [hull.from, mix(-5, hull.deck, v), z0 + (u * 2 - 1) * breadth(hull.from, mix(-5, hull.deck, v))], () => [-1, 0, 0])
  // Decks: the main one, and the raised one at the bow with its step.
  s.sheet(dull, worn(deckTone, 0.9, 0.5), 60, 8, (u, v) => {
    const x = mix(hull.from, 21.4, u)
    return [x, hull.deck - 0.03, z0 + (1 - v * 2) * breadth(x, hull.deck)]
  }, () => [0, 1, 0])
  s.sheet(dull, worn(deckTone, 0.9, 0.5), 16, 8, (u, v) => {
    const x = mix(21.4, stem(2.7) - 0.05, u)
    return [x, 2.4, z0 + (1 - v * 2) * breadth(x, 2.4)]
  }, () => [0, 1, 0])
  s.at([21.4, 1.55, z0], (q) => q.box(paint, white, [0.12, 1.75, 11.5], 0))
  // A heavy strip along the side, and the bulwark at the bow.
  for (const side of [1, -1]) {
    for (const y of [-0.35, 0.35]) s.tube(paint, '#10243f', Array.from({ length: 40 }, (_, i) => {
      const x = mix(-27.6, 27, i / 39)
      return [x, y, z0 + side * (breadth(x, y) + 0.02)]
    }), 0.085, 6)
    rail(s, Array.from({ length: 34 }, (_, i) => {
      const x = mix(-27.4, 20.6, i / 33)
      return [x, hull.deck, z0 + side * (breadth(x, hull.deck) - 0.14)]
    }))
  }
  // Hatches: covers with ribs, and the cones that the containers stand on.
  const coam = (x, l) => {
    s.at([x, 1.05, z0], (q) => q.box(paint, worn('#a9aca6', 0.8), [l, 1.1, 13.3], 0.04))
    s.at([x, 1.72, z0], (q) => q.box(paint, worn('#5f7a6c', 0.7), [l - 0.08, 0.36, 13.5], 0.05))
    s.sheet(dull, worn('#627c6f', 1, 0.8), 14, 30, (u, v) => [x + (u - 0.5) * (l - 0.16), 1.903, z0 + (0.5 - v) * 13.4], () => [0, 1, 0])
    for (let i = 1; i < 5; i++) s.at([x, 1.9, z0 - 6.5 + i * 2.6], (q) => q.box(paint, '#3f5349', [l - 0.1, 0.03, 0.09], 0))
  }
  for (const x of [-13.1, ...hold.bays, 13.7, 20.1 - 0.05]) {
    coam(x, 6.28)
    for (const z of hold.rows) for (const a of [-1, 1]) for (const b of [-1, 1]) s.at([x + a * 2.93, 1.905, z + b * 1.13], (q) => q.box(steel, '#c9772e', [0.2, 0.05, 0.17], 0.01))
  }
  house(s, z0)
  // The bow: windlass, bollards, a mast with its lamp.
  for (const k of [-1, 1]) {
    s.at([25.6, 2.95, z0 + k * 1.5], (q) => q.cylinder(paint, '#4b5b52', 0.42, 0.9, 16), [90, 0, 0])
    s.at([25.6, 2.75, z0 + k * 1.4], (q) => q.box(paint, '#4b5b52', [1.2, 0.7, 0.3], 0.05))
    for (const x of [23.1, -26.6]) s.at([x, x > 0 ? 2.4 : hull.deck, z0 + k * (breadth(x, 1) - 0.9)], (q) => bollard(q))
  }
  s.tube(paint, white, [[28.4, 2.4, z0], [28.4, 8.6, z0]], [0.16, 0.08], 10)
  s.at([28.4, 7.4, z0], (q) => q.box(paint, white, [0.1, 0.1, 1.5], 0.02))
  s.at([28.4, 8.6, z0], (q) => q.ball(lampOn, '#fff4dd', 0.13, 10))
  return s.gltf()
}
function rail(s, points, tone = white) {
  for (const h of [0.38, 0.72, 1.06]) s.tube(paint, tone, points.map(([x, y, z]) => [x, y + h, z]), h > 1 ? 0.028 : 0.017, 4)
  points.forEach(([x, y, z], i) => i % 1 === 0 && s.tube(paint, tone, [[x, y, z], [x, y + 1.06, z]], 0.022, 4))
}
const bollard = (q) => {
  for (const x of [-0.35, 0.35]) q.at([x, 0, 0], (g) => g.lathe(paint, '#2c3134', [[0.17, 0], [0.15, 0.1], [0.15, 0.5], [0.2, 0.56], [0.2, 0.62], [0, 0.66]], 14))
  q.at([0, 0.03, 0], (g) => g.box(paint, '#2c3134', [1.2, 0.06, 0.5], 0.01))
}
/** The house where the crew lives, with the bridge on top. It looks to the bow, which is +X. */
function house(s, z0) {
  const pale = worn(white, 0.55, 0.6), pane = '#0f1a22'
  const levels = [[-20.4, 8.6, 12.4, 0.7], [-20.5, 8.2, 11.6, 3.1], [-20.6, 7.8, 10.8, 5.5]]
  for (const [x, l, w, y] of levels) {
    s.at([x, y + 1.18, z0], (q) => q.box(paint, pale, [l, 2.36, w], 0.06))
    s.at([x, y + 2.4, z0], (q) => q.box(paint, '#c8cbc6', [l + 0.9, 0.1, w + 1.2], 0.03))
    // Windows on three sides, each with its frame.
    for (let i = 0; i < 5; i++) {
      for (const k of [-1, 1]) window_(s, [x - l / 2 + 1 + i * ((l - 2) / 4), y + 1.4, z0 + k * (w / 2 + 0.01)], k > 0 ? 0 : 180, 0.62, 0.62)
      window_(s, [x + l / 2 + 0.01, y + 1.4, z0 - w / 2 + 1.3 + i * ((w - 2.6) / 4)], 90, 0.7, 0.62)
    }
    if (y > 1) {
      const a = l / 2 + 0.4, b = w / 2 + 0.55
      rail(s, [[x - a, y + 0.02, z0 + b], [x - a / 2, y + 0.02, z0 + b], [x, y + 0.02, z0 + b], [x + a / 2, y + 0.02, z0 + b], [x + a, y + 0.02, z0 + b], [x + a, y + 0.02, z0], [x + a, y + 0.02, z0 - b]])
    }
  }
  // The bridge, wide as the ship.
  const y = 7.95
  s.at([-20.2, y + 0.55, z0], (q) => q.box(paint, pale, [6.4, 1.1, 13.4], 0.08))
  s.at([-20.2, y + 1.55, z0], (q) => q.box(glass, pane, [6.1, 1, 13.1], 0.05))
  for (let i = 0; i <= 10; i++) for (const k of [-1, 1]) s.at([-20.2 + k * 3.06, y + 1.55, z0 - 6.5 + i * 1.3], (q) => q.box(paint, white, [0.06, 1.02, 0.1], 0))
  for (let i = 0; i <= 4; i++) for (const k of [-1, 1]) s.at([-23.2 + i * 1.5, y + 1.55, z0 + k * 6.57], (q) => q.box(paint, white, [0.1, 1.02, 0.06], 0))
  s.at([-20.3, y + 2.15, z0], (q) => q.box(paint, '#d2d5d0', [7.2, 0.18, 14], 0.05))
  s.at([-20.3, y + 2.3, z0], (q) => q.box(paint, orange, [7.24, 0.06, 14.04], 0))
  // Mast with radar and lamps, the funnel, and vents.
  s.tube(paint, white, [[-20.6, y + 2.2, z0], [-20.6, y + 6.8, z0]], [0.24, 0.1], 10)
  s.at([-20.6, y + 5, z0], (q) => q.box(paint, white, [0.12, 0.12, 3.4], 0.02))
  s.at([-20.3, y + 5.7, z0], (q) => q.box(paint, white, [0.22, 0.2, 2.6], 0.06))
  for (const k of [-1.6, 1.6]) s.at([-20.6, y + 5.1, z0 + k], (q) => q.ball(paint, white, 0.3, 12))
  s.at([-20.6, y + 6.85, z0], (q) => q.ball(lampOn, '#ff8a6a', 0.12, 8))
  s.at([-25.9, 5.2, z0 - 1.8], (q) => {
    q.box(paint, worn(navy, 0.6), [2.2, 9.4, 2.6], 0.4)
    q.at([0, 3.1, 0], (g) => g.box(paint, orange, [2.24, 1.1, 2.64], 0.4))
    for (const k of [-0.5, 0.5]) q.at([k, 4.6, 0], (g) => g.cylinder(steel, '#3a3a38', 0.22, 0.9, 12))
  })
  for (const k of [-1, 1]) s.at([-25.6, hull.deck, z0 + k * 4.6], (q) => q.lathe(paint, white, [[0.3, 0], [0.3, 1.5], [0.55, 1.7], [0.55, 1.95], [0, 2.05]], 14))
  // A lifeboat that nobody hopes to need.
  s.at([-21.4, 4.4, z0 + 7.0], (q) => {
    q.at([0, 0, 0], (g) => g.sheet(gloss, orange, 24, 16, (u, v) => {
      const a = v * Math.PI * 2, r = (1 - Math.abs(u * 2 - 1) ** 3.2) ** 0.5
      return [(u * 2 - 1) * 2.7, Math.sin(a) * 0.78 * r * (Math.sin(a) > 0 ? 1.05 : 0.95), -Math.cos(a) * 0.82 * r]
    }))
    for (const x of [-1.5, 1.5]) q.at([x, 0, 0], (g) => g.tube(paint, white, [[0, 1.6, -0.9], [0, 1.7, 0.1], [0, 0.8, 0.1]], 0.09, 8))
    q.at([0.2, 0.62, 0.42], (g) => g.box(glass, pane, [1.7, 0.2, 0.3], 0.05), [38, 0, 0])
  })
}
function window_(s, at, turn, w, h) {
  s.at(at, (q) => {
    q.box(paint, '#b9bdb8', [w + 0.12, h + 0.12, 0.05], 0.02)
    q.at([0, 0, 0.022], (g) => g.box(glass, '#0f1a22', [w, h, 0.03], 0.01))
  }, [0, turn, 0])
}
/** The name on the bow and on the stern, as it is painted on this hull. */
export function shipName(name) {
  const s = solid(), z0 = hull.z, size = 1.05
  for (const path of writing(name)) {
    const at = path.map(([x, y]) => {
      const px = 20.6 + x * size, py = -0.95 + y * size
      return [px, py, z0 + breadth(px, py) + 0.025]
    })
    s.tube(paint, '#f3f2ea', at, 0.085, 5)
  }
  for (const path of writing(name)) s.tube(paint, '#f3f2ea', path.map(([x, y]) => [hull.from - 0.03, -0.5 + y * 0.8, z0 + x * 0.8]), 0.065, 5)
  return s.gltf()
}

// The crane -----------------------------------------------------------------
const chrome = worn('#bfc6c5', 0.6, 0.25)
/** A beam between two points, `w` wide and `h` high. */
function beam(s, a, b, w, h, tone = chrome, mat = paint) {
  const d = b.map((v, k) => v - a[k]), l = Math.hypot(...d), yaw = (Math.atan2(-d[2], d[0]) * 180) / Math.PI, pitch = (Math.asin(d[1] / l) * 180) / Math.PI
  s.at(a.map((v, k) => (v + b[k]) / 2), (q) => q.at([0, 0, 0], (g) => {
    const n = Math.max(1, Math.round(l / 2.5))
    for (let i = 0; i < n; i++) g.at([(-0.5 + (i + 0.5) / n) * l, 0, 0], (e) => e.box(mat, tone, [l / n, h, w], n > 1 ? 0 : 0.03))
  }, [0, 0, pitch]), [0, yaw, 0])
}
/** Portal, boom, stays and machine house. The middle of the crane is x = 0; the boom runs along Z. */
export function craneModel() {
  const s = solid(), L = frame.legs, [near, far] = frame.rails, top = frame.boom + 0.9
  for (const x of [-L, L]) {
    for (const z of [near, far]) {
      beam(s, [x, 1.5, z], [x, top, z], 1, 1.1)
      // Wheels on the rail, under a rocker.
      s.at([x, 1.2, z], (q) => q.box(paint, orange, [3.4, 0.7, 0.8], 0.1))
      for (const k of [-1.2, -0.4, 0.4, 1.2]) {
        s.at([x + k, 0.42, z - 0.16], (q) => q.cylinder(steel, '#55595c', 0.38, 0.32, 18), [90, 0, 0])
        s.at([x + k, 0.62, z], (q) => q.box(paint, dark, [0.6, 0.5, 0.62], 0.06))
      }
      // Black and yellow where a truck might touch it.
      for (let i = 0; i < 6; i++) s.at([x, 1.9 + i * 0.3, z], (q) => q.box(paint, i % 2 ? '#1c1f21' : yellow, [1.04, 0.3, 1.14], 0))
    }
    beam(s, [x, 14.2, near], [x, 14.2, far], 0.8, 1.2)
    beam(s, [x, top - 0.6, near], [x, top - 0.6, far], 0.8, 1.2)
    beam(s, [x, 14.6, near + 0.4], [x, top - 1, far - 0.4], 0.35, 0.35)
    beam(s, [x, 14.6, far - 0.4], [x, top - 1, near + 0.4], 0.35, 0.35)
  }
  for (const z of [near, far]) beam(s, [-L, top - 0.6, z], [L, top - 0.6, z], 0.9, 1.3)
  // Two girders with the rails of the trolley, and the red end over the sea.
  for (const x of [-2.6, 2.6]) {
    beam(s, [x, top + 0.75, 15], [x, top + 0.75, -20], 0.7, 1.5)
    beam(s, [x, top + 0.75, -20], [x, top + 0.75, -25], 0.72, 1.52, worn(orange, 0.5, 0.3))
    for (let z = 14; z > -24; z -= 3.5) beam(s, [x + Math.sign(x) * 0.35, top + 1.5, z], [x + Math.sign(x) * 0.35, top + 2.5, z], 0.05, 0.05, yellow)
    for (const y of [2, 2.5]) s.tube(paint, yellow, [[x + Math.sign(x) * 0.35, top + y, 14.5], [x + Math.sign(x) * 0.35, top + y, -24.6]], 0.03, 4)
  }
  for (const z of [14.8, 7, -8, -16, -24.6]) beam(s, [-2.6, top + 0.9, z], [2.6, top + 0.9, z], 0.5, 0.9)
  // The frame above, with its stays.
  const peak = top + 13
  for (const x of [-2.6, 2.6]) {
    beam(s, [x * 1.9, top + 0.4, near], [x * 0.5, peak, near + 1.4], 0.6, 0.7)
    beam(s, [x * 1.9, top + 0.4, far], [x * 0.5, peak, near + 1.4], 0.4, 0.45)
    for (const [z, y] of [[-12, 1.5], [-22.5, 1.5]]) s.tube(steel, '#9aa0a2', [[x * 0.5, peak - 0.4, near + 1.3], [x, top + y, z]], 0.075, 6)
  }
  beam(s, [-1.6, peak, near + 1.4], [1.6, peak, near + 1.4], 0.6, 0.6, orange)
  s.at([0, peak + 0.7, near + 1.4], (q) => q.ball(lampOn, '#ff5a3a', 0.2, 10))
  s.at([0, top + 3.1, 11.6], (q) => {
    q.box(paint, chrome, [6.4, 3.4, 5.6], 0.08)
    q.at([0, 0.9, 0], (g) => g.box(paint, orange, [6.44, 0.5, 5.64], 0.08))
    for (const x of [-2, 0, 2]) q.at([x, -0.3, 2.83], (g) => g.box(dull, '#41484c', [1.1, 0.9, 0.06], 0.02))
  })
  // The name of the quay, on both sides of the house and along the girders.
  for (const k of [-1, 1]) {
    for (const path of writing('KESTREL QUAY')) s.tube(paint, '#f4f3ec', path.map(([x, y]) => [k * (3.24), top + 4 + y * 0.42, 11.6 - k * x * 0.42]), 0.035, 5)
    for (const path of writing('KESTREL QUAY')) s.tube(paint, orange, path.map(([x, y]) => [k * 2.98, top + 0.72 + y * 0.95, -6 - k * x * 0.95]), 0.075, 5)
  }
  // Stairs up one leg, on its outer side.
  for (let i = 0; i < 9; i++) {
    const y = 2.6 + i * 2.35, x = L + 1.15, a = i % 2 ? 1 : -1
    beam(s, [x, y, far - 1.4 * a], [x, y + 2.35, far + 1.4 * a], 0.7, 0.1, '#aeb4b2')
    beam(s, [x + 0.35, y + 1, far - 1.4 * a], [x + 0.35, y + 3.35, far + 1.4 * a], 0.04, 0.05, yellow)
    s.at([x, y + 2.35, far + 1.6 * a], (q) => q.box(paint, '#aeb4b2', [0.9, 0.08, 1], 0))
  }
  for (const k of [-1, 1]) for (const z of [near + 2.4, far - 2.4]) s.at([k * (L - 0.56), 13.9, z], (q) => flood(q), [40, -90 * k, 0])
  return s.gltf()
}
/** A floodlight that shines along Z. */
const flood = (q) => {
  q.box(paint, dark, [0.9, 0.6, 0.24], 0.04)
  q.at([0, 0, 0.13], (g) => g.box(lampOn, '#fff1d6', [0.78, 0.48, 0.03], 0.01))
}
/** The trolley with the cabin of the driver. y = 0 is where the ropes begin. */
export function trolley() {
  const s = solid()
  for (const z of [-1.7, 1.7]) beam(s, [-2.5, 0.9, z], [2.5, 0.9, z], 0.4, 0.6, worn(orange, 0.5))
  for (const x of [-2.2, 2.2]) beam(s, [x, 0.9, -1.9], [x, 0.9, 1.9], 0.4, 0.6, worn(orange, 0.5))
  for (const x of [-1.5, 1.5]) for (const z of [-0.75, 0.75]) s.at([x, 0.1, z - 0.12], (q) => q.cylinder(steel, '#7d8386', 0.36, 0.24, 20), [90, 0, 0])
  for (const x of [-1.5, 1.5]) s.at([x, 0.55, 0], (q) => q.box(paint, dark, [0.3, 0.5, 1.9], 0.04))
  s.at([4.1, -1.15, 0.4], (q) => {
    q.box(paint, white, [1.7, 0.7, 2.3], 0.1)
    q.at([0, 0.95, 0], (g) => g.box(glass, '#132029', [1.62, 1.5, 2.2], 0.1))
    q.at([0, 1.78, 0], (g) => g.box(paint, white, [1.8, 0.16, 2.4], 0.06))
    q.at([0, -0.38, -0.3], (g) => g.box(glass, '#132029', [1.3, 0.1, 1.5], 0.03))
    for (const [x, z] of [[-0.82, -1.1], [0.82, -1.1], [-0.82, 1.1], [0.82, 1.1]]) q.at([x, 0.95, z], (g) => g.box(paint, white, [0.09, 1.5, 0.09], 0.02))
  })
  beam(s, [2.4, 1, 0.4], [4.9, 1, 0.4], 0.6, 0.25, dark)
  for (const x of [-2.3, 2.3]) s.at([x, 0.3, -1.6], (q) => flood(q), [90, 0, 0])
  return s.gltf()
}
/** The frame that holds a container by its four corners. y = 0 is the underside of the locks. */
export function spreader() {
  const s = solid(), [l, , w] = box, tone = worn(yellow, 0.8, 0.9)
  beam(s, [-l / 2 + 0.2, 0.36, 0.36], [l / 2 - 0.2, 0.36, 0.36], 0.3, 0.34, tone)
  beam(s, [-l / 2 + 0.2, 0.36, -0.36], [l / 2 - 0.2, 0.36, -0.36], 0.3, 0.34, tone)
  for (const x of [-1, 1]) {
    s.at([x * (l / 2 - 0.16), 0.3, 0], (q) => q.box(paint, tone, [0.3, 0.36, w - 0.02], 0.04))
    for (const z of [-1, 1]) {
      s.at([x * (l / 2 - 0.1), 0.1, z * (w / 2 - 0.09)], (q) => q.box(steel, '#6d7174', [0.2, 0.2, 0.18], 0.02))
      // Guides that find the corner.
      s.at([x * (l / 2 + 0.05), 0.1, z * (w / 2 - 0.35)], (q) => q.plate(paint, linear('#1d2123'), [[-0.03, 0.3], [-0.03, -0.12], [0.13, -0.5], [0.17, -0.5], [0.05, 0.3]].map(([a, b]) => [a * x, b]), 0.22))
      s.at([x * (l / 2 - 0.55), 0.62, z * 0.36], (q) => q.box(lampOn, '#ffe9c2', [0.16, 0.06, 0.16], 0.01))
    }
  }
  s.at([0, 0.46, 0], (q) => q.box(paint, dark, [1.7, 0.5, 1], 0.06))
  // The block that the ropes run through.
  s.at([0, 1.05, 0], (q) => {
    q.box(paint, tone, [3.5, 0.3, 0.5], 0.05)
    for (const x of [-1.5, 1.5]) {
      q.at([x, 0.1, 0], (g) => g.box(paint, tone, [0.5, 0.5, 1.9], 0.05))
      for (const z of [-0.75, 0.75]) q.at([x, 0.4, z - 0.1], (g) => g.cylinder(steel, '#7d8386', 0.34, 0.2, 20), [90, 0, 0])
    }
    for (const x of [-0.9, 0.9]) q.at([x, -0.35, 0], (g) => g.box(steel, '#5d6163', [0.16, 0.6, 0.4], 0.02))
  })
  return s.gltf()
}

// Trucks --------------------------------------------------------------------
/** A tractor of the terminal with its trailer. It drives to -X, and a container stands over x = 0. */
export function truck(tone) {
  const s = solid(), coat = worn(tone, 0.35, 0.9)
  for (const z of [-0.5, 0.5]) {
    beam(s, [-3.6, 1.02, z], [3.9, 1.02, z], 0.16, 0.34, '#30363a')
    beam(s, [-7.4, 0.78, z * 0.8], [-3.2, 0.78, z * 0.8], 0.14, 0.26, '#24292c')
  }
  for (const x of [-2.93, 0, 2.93]) s.at([x, 1.14, 0], (q) => q.box(paint, '#30363a', [0.34, 0.24, 2.44], 0.02))
  for (const x of [-2.93, 2.93]) for (const z of [-1.13, 1.13]) s.at([x, 1.29, z], (q) => q.box(steel, orange, [0.22, 0.07, 0.2], 0.02))
  s.at([3.86, 0.86, 0], (q) => {
    q.box(paint, '#1d2123', [0.1, 0.16, 2.4], 0.02)
    for (const z of [-1, 1]) q.at([0.05, 0, z * 0.95], (g) => g.box(lampOn, '#ff4530', [0.04, 0.11, 0.34], 0.01))
  })
  for (const z of [-1.16, 1.16]) for (const x of [2, 3.2]) s.at([x, 1.0, z * 0.93], (q) => q.box(rubber, '#15181a', [1.06, 0.05, 0.5], 0.02))
  // The cabin: one door at the back, much glass, and a low nose beside the engine.
  s.at([-6.35, 0, 0], (q) => {
    q.at([0, 1.02, 0], (g) => g.box(gloss, coat, [2.2, 0.7, 2.4], 0.12))
    q.at([0.1, 2.05, 0.32], (g) => g.box(glass, '#121d25', [1.72, 1.4, 1.66], 0.12))
    q.at([0.1, 2.86, 0.32], (g) => g.box(gloss, coat, [1.86, 0.2, 1.8], 0.08))
    for (const [x, z] of [[-0.76, -0.5], [0.94, -0.5], [-0.76, 1.12], [0.94, 1.12]]) q.at([x, 2.05, z], (g) => g.box(gloss, coat, [0.13, 1.5, 0.13], 0.03))
    q.at([-0.1, 1.6, -0.86], (g) => g.box(gloss, coat, [1.7, 0.6, 0.62], 0.12))
    q.at([-1.11, 1.0, 0], (g) => g.box(paint, '#1d2123', [0.08, 0.34, 1.7], 0.03))
    q.at([-1.12, 0.62, 0], (g) => g.box(steel, '#9ba1a3', [0.16, 0.22, 2.36], 0.05))
    for (const z of [-0.95, 0.95]) q.at([-1.13, 1.0, z], (g) => g.box(lampOn, '#fff2d8', [0.05, 0.2, 0.32], 0.03))
    q.at([0.1, 3.05, 0.9], (g) => g.cylinder(lampOn, '#ffa21f', 0.1, 0.16, 12))
    q.tube(steel, '#8d9395', [[0.95, 1.3, -0.95], [0.95, 3.1, -0.95], [1.05, 3.25, -0.95]], 0.07, 8)
    for (const z of [-0.72, 1.36]) q.tube(paint, '#1d2123', [[-0.8, 2.6, z * 0.95], [-1.05, 2.55, z * 1.06], [-1.05, 2.1, z * 1.06]], 0.03, 6)
    q.at([-0.62, 0.55, 0], (g) => g.box(dull, '#1b1f21', [0.5, 0.4, 2.3], 0.05))
  })
  return s.gltf()
}
/** Where the wheels of a truck are: x, z and how wide. */
export const axles = [[-7.05, 0.98], [-4.55, 0.93], [2, 0.93], [3.2, 0.93]]
/** One wheel, which turns about Z. */
export function wheel() {
  const s = solid(), r = 0.52, w = 0.42
  s.at([0, 0, -w / 2], (q) => {
    q.lathe(rubber, '#141617', [[0.3, 0.02], [r - 0.06, 0], [r - 0.06, 0], [r, 0.06], [r, 0.06], [r, w - 0.06], [r, w - 0.06], [r - 0.06, w], [r - 0.06, w], [0.3, w - 0.02]], 32)
    for (const y of [0.04, w - 0.04]) q.at([0, y, 0], (g) => g.lathe(steel, '#b9bdbd', [[0.3, -0.03], [0.3, 0.03], [0.24, 0.03], [0.1, y < 0.2 ? 0.05 : -0.05], [0, y < 0.2 ? 0.05 : -0.05]], 24))
    for (const y of [-0.005, w + 0.005]) for (let i = 0; i < 8; i++) q.at([0.17 * Math.cos((i * Math.PI) / 4), y - 0.02, 0.17 * Math.sin((i * Math.PI) / 4)], (g) => g.cylinder(steel, '#6e7476', 0.022, 0.04, 6))
  }, [90, 0, 0])
  return s.gltf()
}

// The harbour ---------------------------------------------------------------
/** Bollards, fenders, ropes, lamps and a shed along the quay. */
export function furniture() {
  const s = solid(), dice = random(4)
  for (let i = -7; i <= 7; i++) {
    const x = i * 12 + 3
    s.at([x, 0, quay.edge + 0.55], (q) => q.lathe(paint, '#2b2f31', [[0.34, 0], [0.26, 0.12], [0.22, 0.4], [0.34, 0.52], [0.34, 0.62], [0, 0.7]], 18))
    for (const k of [2, 8]) {
      s.at([x + k, -1.25, quay.edge - 0.42], (q) => q.at([-0.9, 0, 0], (g) => g.cylinder(rubber, '#1a1c1d', 0.42, 1.8, 18), [0, 0, -90]))
      for (const e of [-0.8, 0.8]) s.tube(steel, '#6a5a4c', [[x + k + e, 0, quay.edge + 0.02], [x + k + e * 0.9, -1.25, quay.edge - 0.3]], 0.03, 5)
    }
  }
  return poles(s, dice)
}
/** Ropes from the ship to the bollards. */
export function moorings() {
  const s = solid()
  for (const [x0, y0, x1] of [[-26.6, 1.3, -33], [-26.6, 1.3, -21], [23.1, 3, 27], [23.1, 3, 39], [22.6, 3, 15]]) {
    const a = [x0, y0, hull.z + breadth(x0, 1) - 0.8], b = [x1, 0.45, quay.edge + 0.55]
    for (const e of [0, 0.16]) s.tube(dull, '#8b8672', Array.from({ length: 14 }, (_, i) => {
      const t = i / 13
      return [mix(a[0], b[0], t) + e, mix(a[1], b[1], t) - Math.sin(t * Math.PI) * 0.8, mix(a[2], b[2], t) + e * 0.5]
    }), 0.045, 5)
  }
  return s.gltf()
}
function poles(s, dice) {
  for (const [x, z] of [[-34, 14], [34, 14], [-60, 30], [60, 30]]) {
    s.at([x, 0, z], (q) => {
      q.lathe(paint, '#8b9294', [[0.34, 0], [0.28, 0.6], [0.14, 21.6], [0, 21.6]], 12)
      q.at([0, 0.4, 0], (g) => g.cylinder(dull, '#8f8a80', 0.8, 0.9, 16))
      q.at([0, 21.6, 0], (g) => g.box(paint, dark, [3, 0.2, 0.5], 0.04))
      for (const k of [-1.1, 0, 1.1]) q.at([k, 21.4, -0.3], (g) => flood(g), [50, 180, 0])
    })
  }
  // Cones, a few pallets and barriers, so that somebody works here.
  for (const [x, z] of [[-10.4, 1], [-10.8, 7.2], [10.6, 1], [12.4, 7.4], [22, 1.1], [-20, 1]]) s.at([x + dice() * 0.4, 0, z], (q) => {
    q.box(rubber, '#1b1d1e', [0.42, 0.06, 0.42], 0.02)
    q.lathe(paint, ([, y]) => linear(y > 0.3 && y < 0.5 ? '#eceae2' : '#e0521f'), [[0.16, 0.03], [0.13, 0.2], [0.105, 0.3], [0.105, 0.3], [0.066, 0.5], [0.066, 0.5], [0.03, 0.72], [0, 0.73]], 14)
  }, [0, dice() * 90, 0])
  return s.gltf()
}
/** The raft of the stacking game: a deck of planks on a steel float, with old tyres around it. */
export function raftModel() {
  const s = solid(), { long: l, wide: w } = float_, side = worn('#c9772e', 0.9, 0.6)
  s.at([0, -0.62, 0], (q) => q.box(paint, side, [l, 1.16, w], 0.12))
  for (let i = 0; i < 24; i++) s.at([(-0.5 + (i + 0.5) / 24) * (l - 0.3), -0.02, 0], (q) => q.box(dull, worn(i % 2 ? '#7c6950' : '#89755a', 0.8, 1.2), [(l - 0.3) / 24 - 0.03, 0.05, w - 0.3], 0.01))
  for (const k of [-1, 1]) {
    for (let i = 0; i < 5; i++) s.at([-3.8 + i * 1.9, -0.55, k * (w / 2 + 0.1)], (q) => tyre(q), [90, 0, 0])
    for (let i = 0; i < 3; i++) s.at([k * (l / 2 + 0.1), -0.55, -2 + i * 2], (q) => tyre(q), [0, 0, 90])
    for (const z of [-1, 1]) s.at([k * (l / 2 - 0.35), 0, z * (w / 2 - 0.3)], (q) => q.lathe(paint, '#2b2f31', [[0.13, 0], [0.1, 0.08], [0.1, 0.3], [0.16, 0.36], [0, 0.42]], 12))
    // Where the first container stands.
    s.at([0, 0.012, k * 1.22], (q) => q.box(paint, '#e9e6dc', [6.06, 0.012, 0.09], 0))
    s.at([k * 3.03, 0.012, 0], (q) => q.box(paint, '#e9e6dc', [0.09, 0.012, 2.44], 0))
  }
  return s.gltf()
}
const tyre = (q) => q.lathe(rubber, '#17191a', [[0.26, -0.11], [0.42, -0.13], [0.5, -0.06], [0.5, 0.06], [0.42, 0.13], [0.26, 0.11], [0.26, -0.11]], 20)
/** A long shed with doors, behind the quay. */
export function shed() {
  const s = solid(), wall = worn('#8c9a9c', 0.7, 0.2)
  for (let i = 0; i < 12; i++) s.at([-33 + i * 6, 4, 0], (q) => q.box(paint, wall, [6, 8, 24], 0))
  for (const k of [-1, 1]) for (let i = 0; i < 12; i++) s.at([-33 + i * 6, 9.2, k * 6.05], (q) => q.box(paint, worn('#5f6d70', 0.6, 0.2), [6.02, 0.3, 12.9], 0), [k * 12, 0, 0])
  for (let i = 0; i < 6; i++) {
    s.at([-30 + i * 12, 2.7, -12.05], (q) => q.box(paint, worn(i % 2 ? '#3f6c74' : '#41565c', 0.7, 0.4), [6.4, 5.4, 0.12], 0.02))
    s.at([-30 + i * 12, 6.6, -12.3], (q) => flood(q), [55, 180, 0])
  }
  return s.gltf()
}
/** The other side of the water: hills, a town with its church, a lighthouse, and a far crane or two. */
export function shore() {
  const s = solid(), dice = random(21), grass = linear('#5d7150'), wood = linear('#33503f'), rock = linear('#7a776c')
  const high = (x, z) => {
    const far = clamp((-z - 505) / 380), hill = 95 * ridges2(x / 420 + 3, z / 420 + 7, 5) + 60 * cloud2(x / 260 + 11, z / 260, 4)
    return -4 + smooth(0, 0.1, far) * 5 + far ** 1.25 * hill * (0.75 + 0.5 * Math.exp(-(((x + 260) / 300) ** 2)))
  }
  s.sheet(dull, ([x, y, z], n) => {
    const w = clamp((noise2(x / 34, z / 34) + 0.5 * noise2(x / 13, z / 13) - 0.62) * 3)
    return y < 0.5 ? rock : blend(blend(grass, wood, w), rock, clamp((0.72 - n[1]) * 4))
  }, 150, 34, (u, v) => {
    const x = (u - 0.5) * 2000, z = -505 - v * 520
    return [x, high(x, z), z + 26 * Math.sin(x / 90) * (1 - v)]
  })
  const pale = ['#e8dfcd', '#d9c4a2', '#cfa58a', '#e3e1da', '#c98f6f', '#b9c4c4']
  for (let i = 0; i < 190; i++) {
    const x = -60 + (dice() + dice() + dice() - 1.5) * 330, z = -518 - dice() ** 1.6 * 110 + 26 * Math.sin(x / 90), y = high(x, z), w = 7 + dice() * 7, h = 5 + dice() * 9, roof = dice() > 0.4 ? '#9a4b35' : '#5a5f62'
    s.at([x, y + h / 2 - 1, z], (q) => {
      q.box(dull, pale[Math.floor(dice() * 6)], [w, h, 8], 0)
      q.at([0, h / 2, 0], (g) => g.plate(dull, roof, [[-w / 2 - 0.4, 0], [w / 2 + 0.4, 0], [0, 3.2]].map(([a, b]) => [a, b]), 8.6), [0, 0, 0])
    }, [0, (dice() - 0.5) * 30, 0])
  }
  s.at([-70, high(-70, -560) - 1, -560], (q) => {
    q.at([0, 11, 0], (g) => g.box(dull, '#e6ddca', [7, 24, 7], 0))
    q.at([0, 23, 0], (g) => g.lathe(dull, '#3f5a55', [[5, 0], [0.2, 15], [0, 15]], 4), [0, 45, 0])
  })
  // The lighthouse at the end of the mole.
  for (let i = 0; i < 24; i++) s.at([250 + i * 9, -2.4, -430 + i * -3.4], (q) => q.box(dull, '#6f6d66', [12, 5 + dice() * 1.6, 13], 1), [0, dice() * 60, 0])
  s.at([246, 0, -430], (q) => {
    q.lathe(dull, ([, y]) => linear(Math.floor(y / 4.4) % 2 ? '#c4402c' : '#ecebe3'), [[4.4, 0], ...Array.from({ length: 10 }, (_, i) => [4 - i * 0.16, i * 2.2 + 0.1]), [2.5, 22]], 20)
    q.at([0, 22, 0], (g) => g.lathe(paint, '#2f3436', [[3.3, 0], [3.3, 0.7], [1.9, 0.7], [1.9, 3.8], [2.4, 3.8], [0, 6]], 16))
  })
  for (const x of [330, 392, 470]) s.at([x, 0, -560], (q) => {
    for (const k of [-9, 9]) beam(q, [k, 0, 0], [k, 40, 0], 2, 2, '#54666c')
    beam(q, [-9, 40, 0], [9, 40, 0], 2, 3, '#54666c')
    beam(q, [0, 41, 24], [0, 60, -42], 2, 2, '#54666c')
    beam(q, [0, 41, 24], [0, 58, 4], 1, 1, '#54666c')
  })
  return s.gltf()
}
/** A tank in a frame of the size of a container. */
export function tank() {
  const s = solid(), [l, h, w] = box, tone = worn('#c94a26', 0.5, 0.8)
  for (const x of [-1, 1]) {
    for (const z of [-1, 1]) beam(s, [x * (l / 2 - 0.08), -h / 2, z * (w / 2 - 0.08)], [x * (l / 2 - 0.08), h / 2, z * (w / 2 - 0.08)], 0.16, 0.16, tone)
    for (const y of [-1, 1]) beam(s, [x * (l / 2 - 0.08), y * (h / 2 - 0.08), -w / 2], [x * (l / 2 - 0.08), y * (h / 2 - 0.08), w / 2], 0.16, 0.16, tone)
    for (const z of [-1, 1]) beam(s, [x * (l / 2 - 0.1), -h / 2 + 0.2, z * (w / 2 - 0.2)], [x * (l / 2 - 0.1), 0, z * 0.5], 0.1, 0.1, tone)
  }
  for (const y of [-1, 1]) for (const z of [-1, 1]) beam(s, [-l / 2, y * (h / 2 - 0.07), z * (w / 2 - 0.07)], [l / 2, y * (h / 2 - 0.07), z * (w / 2 - 0.07)], 0.12, 0.12, tone)
  s.at([-l / 2 + 0.3, 0, 0], (q) => q.lathe(steel, '#d4d8d9', [[0, 0], [0.6, 0.05], [0.95, 0.2], [1.1, 0.45], ...[1.4, 2.7, 4].flatMap((y) => [[1.1, y - 0.06], [1.1, y - 0.06], [1.14, y - 0.05], [1.14, y + 0.05], [1.1, y + 0.06], [1.1, y + 0.06]]), [1.1, l - 1.05], [0.95, l - 0.8], [0.6, l - 0.65], [0, l - 0.6]], 40), [0, 0, -90])
  s.at([0, h / 2 - 0.12, 0], (q) => {
    q.box(steel, '#8f9596', [3.6, 0.04, 0.5], 0.01)
    q.at([-0.4, -0.12, 0], (g) => g.cylinder(steel, '#b8bcbd', 0.3, 0.2, 18))
  })
  for (const z of [-1, 1]) s.at([1.3, 0.1, z * 1.105], (q) => q.plate(paint, linear('#f08a1c'), [[0, 0.32], [0.32, 0], [0, -0.32], [-0.32, 0]], 0.02))
  return s.gltf()
}
/** A gull with its wings out. The script turns two halves of it. */
export function gull(side) {
  const s = solid(), body = '#eef0ee'
  if (!side) s.at([0, 0, 0], (q) => {
    q.sheet(dull, ([x]) => linear(x > 0.27 ? '#e0a32a' : body), 14, 10, (u, v) => {
      const a = v * Math.PI * 2, r = 0.085 * Math.sin(Math.PI * Math.min(1, u * 1.02 + 0.02)) ** 0.7
      return [-0.32 + u * 0.68, Math.sin(a) * r, -Math.cos(a) * r]
    })
  })
  else s.sheet({ ...dull, name: 'Wing', doubleSided: true }, ([, , z]) => linear(Math.abs(z) > 0.6 ? '#33393d' : '#aab2b6'), 8, 3, (u, v) => {
    const z = side * (0.04 + u * 0.74), chord = 0.2 * (1 - u * 0.72)
    return [0.06 - u * u * 0.16 + (0.5 - v) * chord * side, 0.05 * Math.sin(u * 2.4), z]
  })
  return s.gltf()
}
