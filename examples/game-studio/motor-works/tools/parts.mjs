// The solid parts of the machine. One unit is a decimetre, the wood is at Y = 0.
import { arch, bent, centre, scoop, slings, walls } from '../src/table.js'
import { rails } from '../src/play.js'
import { material, solid } from '../../arcade/tools/solid.mjs'
import { outline, skin, within, melt } from '../../arcade/tools/sculpt.mjs'
import { smooth } from '../../arcade/tools/noise.mjs'
import { linear } from '../../arcade/tools/gltf.mjs'
import { tones } from './art.mjs'
import { writing } from '../../arcade/tools/ink.mjs'

const { night, cream, amber, cherry, mint } = tones
const chrome = material('Chrome', { rough: 0.09, metal: 1 }), steel = material('Steel', { rough: 0.34, metal: 1 }), black = material('Black', { rough: 0.42, coat: 0.5, coatRough: 0.2 }), wood = material('Lacquer', { rough: 0.35, coat: 1, coatRough: 0.06 }),
  rubber = material('Rubber', { rough: 0.62 }), gloss = material('Plastic', { rough: 0.25, coat: 1, coatRough: 0.04 }), clear = material('Clear plastic', { rough: 0.08, coat: 1, coatRough: 0.03, clear: 0.2 }), bulb = material('Bulb', { rough: 0.3, glow: [3.4, 2.3, 1.15] }), tube = (name, glow) => material(name, { rough: 0.3, glow })
const shine = '#dfe3e8', iron = '#b8bec6', wall = 0.44
const flat = (points, s, mat, colour, y, thick) => {
  // Counted against the clock, whichever way round they came.
  const list = points.map(([x, z]) => [x, -z]), turn = list.reduce((n, [x, y1], i) => n + x * list[(i + 1) % list.length][1] - list[(i + 1) % list.length][0] * y1, 0)
  s.at([0, y, 0], (q) => q.plate(mat, colour, turn > 0 ? list : list.reverse(), thick), [-90, 0, 0])
}

/** Points where a bent line has no sharp corner, and the corners between them. */
function runs(points) {
  const out = [[points[0]]]
  for (let i = 1; i < points.length; i++) {
    out.at(-1).push(points[i])
    const [a, b, c] = [points[i - 1], points[i], points[i + 1]]
    if (!c) break
    let turn = Math.abs(Math.atan2(c[1] - b[1], c[0] - b[0]) - Math.atan2(b[1] - a[1], b[0] - a[0]))
    if (turn > Math.PI) turn = Math.PI * 2 - turn
    if (turn > 0.5) out.push([b])
  }
  return out
}
/** A standing strip along a line, `r` thick to each side. */
function fence(s, mat, colour, points, r, y0 = 0, y1 = wall) {
  for (const run of runs(points)) {
    const n = run.length - 1, at = (u, side) => {
      const f = Math.min(n - 1e-6, u * n), i = Math.floor(f), t = f - i, normal = (k) => {
        const a = run[Math.max(0, k - 1)], b = run[Math.min(n, k + 1)], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1
        return [-(b[1] - a[1]) / l, (b[0] - a[0]) / l]
      }, m = normal(i), q = normal(i + 1), nx = m[0] + (q[0] - m[0]) * t, nz = m[1] + (q[1] - m[1]) * t
      return [run[i][0] + (run[i + 1][0] - run[i][0]) * t + nx * r * side, run[i][1] + (run[i + 1][1] - run[i][1]) * t + nz * r * side, nx * side, nz * side]
    }
    for (const side of [1, -1]) s.sheet(mat, colour, n, 1, (u, v) => {
      const [x, z] = at(side > 0 ? u : 1 - u, side)
      return [x, y0 + (y1 - y0) * v, z]
    }, (u) => {
      const [, , nx, nz] = at(side > 0 ? u : 1 - u, side)
      return [nx, 0, nz]
    })
    s.sheet(mat, colour, n, 1, (u, v) => {
      const [x, z] = at(u, 1 - v * 2)
      return [x, y1, z]
    }, () => [0, 1, 0])
    for (const [x, z] of [run[0], run.at(-1)]) s.at([x, y0, z], (q) => q.cylinder(mat, colour, r, y1 - y0, 10, r, 0))
  }
}
const post = (s, x, z, tone, high = 0.44) => s.at([x, 0, z], (q) => {
  q.lathe(gloss, tone, [[0.075, 0], [0.075, 0.05], [0.045, 0.09], [0.04, 0.16], [0.04, 0.24], [0.052, 0.3], [0.052, high - 0.02], [0.04, high], [0, high]], 14)
  q.at([0, high, 0], (g) => g.lathe(chrome, shine, [[0.034, 0], [0.034, 0.03], [0.02, 0.05], [0, 0.052]], 10))
})
const lit = (s, x, z, y = 0.1) => s.at([x, y, z], (q) => q.ball(bulb, '#fff0d0', 0.05, 8))

/** Everything that never moves, but the ramps and the box behind the table. */
export function table() {
  const s = solid()
  for (const { kind, points, r } of walls) {
    if (kind === 'steel') fence(s, steel, iron, points, Math.max(r, 0.022), 0, points[0][0] === -2.5 && points.length > 20 ? 0.62 : wall)
    if (kind === 'lane') {
      fence(s, gloss, amber, points, 0.035, 0, 0.3)
      for (const [x, z] of points) post(s, x, z, amber, 0.36)
    }
    if (kind === 'wood') fence(s, black, '#15171d', points, 0.04, 0, 0.4)
    if (kind === 'rubber' && points.length > 1 && !slings.some((g) => g.points === points)) {
      if (points.length === 2 && points[0] === points[1]) s.at([points[0][0], 0.2, points[0][1]], (q) => q.lathe(rubber, cream, [[0.05, -0.05], [0.06, 0], [0.05, 0.05]], 14))
      else s.tube(rubber, cream, points.map(([x, z]) => [x, 0.2, z]), 0.05, 8)
      for (const [x, z] of new Set(points)) post(s, x, z, cherry)
    }
  }
  // Slingshots: a rubber around three posts, under a printed plate.
  for (const { points, side } of slings) {
    s.tube(rubber, cream, points.slice(0, 3).map(([x, z]) => [x, 0.2, z]), 0.045, 8)
    for (const [x, z] of points) post(s, x, z, side > 0 ? cherry : mint)
    const [mx, mz] = [0, 1].map((k) => points.reduce((n, p) => n + p[k], 0) / 3), sized = (f) => points.map(([x, z]) => [mx + (x - mx) * f, mz + (z - mz) * f])
    flat(sized(1.16), s, gloss, cream, 0.475, 0.02)
    flat(sized(1.02), s, gloss, side > 0 ? cherry : mint, 0.484, 0.02)
    flat(sized(0.62), s, gloss, night, 0.492, 0.02)
    flat(sized(0.44), s, gloss, amber, 0.5, 0.02)
    lit(s, mx, mz)
    lit(s, mx, mz + side * 0.0 - 0.3)
  }
  // Plates over the targets, with lamps under them.
  for (const [a, tone] of [[[[-2.48, -0.14], [-2.3, -0.1], [-2.18, 1.46], [-2.2, 2.04], [-2.48, 2.34]], amber], [[[2.1, -0.1], [1.9, -0.04], [1.79, 1.28], [1.79, 2.04], [2.1, 2.34]], mint]]) {
    const [mx, mz] = [0, 1].map((k) => a.reduce((n, p) => n + p[k], 0) / a.length), sized = (f, g = f) => a.map(([x, z]) => [mx + (x - mx) * f, mz + (z - mz) * g])
    flat(sized(1), s, gloss, cream, 0.475, 0.02)
    flat(sized(0.72, 0.94), s, gloss, tone, 0.484, 0.02)
    for (const z of [0.2, 0.7, 1.2, 1.75]) lit(s, mx < 0 ? -2.38 : 2.0, z)
  }
  // The corners outside of the arch.
  for (const m of [1, -1]) {
    s.sheet(gloss, (p) => linear(Math.hypot(p[0], p[2] - arch.z) < 2.62 ? amber : night), 24, 2, (u, v) => {
      const a = (u * Math.PI) / 2, c = Math.cos(a), q = Math.sin(a), out = Math.min(2.62 / Math.max(c, 1e-6), 2.72 / Math.max(q, 1e-6)), r = v < 0.4 ? 2.51 + 0.12 * (v / 0.4) : v < 0.99 ? 2.63 : out
      return [m * c * Math.max(r, 0), 0.6, arch.z - q * r]
    }, () => [0, 1, 0])
    for (const [x, z] of [[2.35, -4.95], [2.42, -4.5], [1.95, -5.08]]) s.at([m * x, 0.6, z], (q) => q.lathe(chrome, shine, [[0.05, 0], [0.05, 0.02], [0.03, 0.045], [0, 0.05]], 12))
  }
  // The plate at the bottom, with its two cards.
  flat([[-2.55, 4.68], [-0.66, 5.2], [-0.2, 5.24], [-0.2, 5.5], [-2.55, 5.5]], s, black, '#14161c', 0.42, 0.03)
  flat([[-0.2, 5.24], [0.26, 5.2], [2.1, 4.68], [2.1, 5.5], [-0.2, 5.5]], s, black, '#14161c', 0.42, 0.03)
  for (const m of [-1, 1]) {
    const x = centre + m * 1.72, box = (w, d, y, tone) => s.at([x, y, 5.16], (q) => q.box(gloss, tone, [w, 0.01, d], 0), [0, m * 14.5, 0])
    box(0.92, 0.36, 0.44, amber)
    box(0.88, 0.32, 0.446, cream)
    for (const z of [-0.09, -0.03, 0.03, 0.09]) s.at([x, 0.452, 5.16], (q) => q.at([0, 0, z], (g) => g.box(gloss, z < -0.05 ? cherry : '#3b3f4c', [z < -0.05 ? 0.5 : 0.7, 0.006, 0.022], 0)), [0, m * 14.5, 0])
  }
  // The box around it all.
  for (const m of [1, -1]) {
    s.at([m * 2.68, -0.9, 0.02], (q) => q.box(wood, night, [0.24, 3.3, 11.2], 0.03))
    s.at([m * 2.68, 0.76, 0.02], (q) => q.box(steel, '#8d949e', [0.27, 0.05, 11.24], 0.02))
    for (const [y, tone] of [[0.1, cherry], [-0.08, amber], [-0.26, cream]]) s.at([m * 2.803, y, 0.02], (q) => q.box(wood, tone, [0.01, 0.12, 11.1], 0))
  }
  s.at([0, 0.7, 5.72], (q) => q.box(steel, '#9aa1ab', [5.64, 0.14, 0.42], 0.06))
  s.at([0, -1, 5.72], (q) => q.box(wood, night, [5.6, 3.2, 0.3], 0.05))
  s.at([0, 0.2, -5.46], (q) => q.box(black, '#14161c', [5.6, 1.1, 0.2], 0.03))
  s.at([2.325, 0.12, 5.42], (q) => q.box(black, '#14161c', [0.42, 0.42, 0.3], 0.03))
  // Warm lamps along the arch.
  for (let i = 0; i < 9; i++) {
    const a = ((20 + i * 17.5) * Math.PI) / 180
    if (i !== 4) lit(s, Math.cos(a) * 1.93, arch.z - Math.sin(a) * 1.86)
  }
  return s.gltf()
}
/** The two ramps: a floor of clear plastic that climbs, and wires that bring the ball back. */
export function ramps() {
  const s = solid()
  rails.forEach(({ points, mouth }, k) => {
    const tone = k ? mint : cherry, n = points.length - 1, last = 22, side = (i) => {
      const a = points[Math.max(0, i - 1)], b = points[Math.min(n, i + 1)], l = Math.hypot(b[0] - a[0], b[2] - a[2]) || 1
      return [-(b[2] - a[2]) / l, (b[0] - a[0]) / l]
    }
    const on = (i, out, up) => {
      const j = Math.min(n - 1, Math.floor(i)), t = i - j, [a, b] = [points[j], points[j + 1]], [p, q] = [side(j), side(j + 1)], sx = p[0] + (q[0] - p[0]) * t, sz = p[1] + (q[1] - p[1]) * t
      return [a[0] + (b[0] - a[0]) * t + sx * out, a[1] + (b[1] - a[1]) * t + up, a[2] + (b[2] - a[2]) * t + sz * out]
    }
    const half = (i) => 0.27 - 0.08 * smooth(4, last, i)
    s.sheet(gloss, tone, 6, last, (u, v) => on(v * last, (0.5 - u) * 2 * 0.06, 0.012))
    s.sheet(clear, '#dfeaf5', 6, last, (u, v) => on(v * last, (0.5 - u) * 2 * half(v * last), 0.004))
    for (const m of [1, -1]) {
      s.sheet(clear, '#dfeaf5', 1, last, (u, v) => on(v * last, m * half(v * last), u * 0.3))
      s.tube(gloss, tone, Array.from({ length: last + 1 }, (_, i) => on(i, m * half(i), 0.3)), 0.02, 6)
      s.at([mouth.x + -mouth.way[1] * m * 0.27, 0, mouth.z + mouth.way[0] * m * 0.27], (q) => post(q, 0, 0, tone, 0.34))
      // Wires from here on: two to roll on, two that hold the ball.
      s.tube(chrome, shine, Array.from({ length: n - last + 1 }, (_, i) => on(last + i, m * 0.07, 0.014)), 0.016, 6)
      s.tube(chrome, shine, Array.from({ length: n - last + 1 }, (_, i) => on(last + i, m * 0.16, 0.17)), 0.016, 6)
    }
    for (let i = last + 1; i < n; i += 5) s.tube(chrome, shine, [[0.165, 0.18], [0.15, 0.06], [0.075, -0.01], [0, -0.03], [-0.075, -0.01], [-0.15, 0.06], [-0.165, 0.18]].map(([o, y]) => on(i, o, y)), 0.013, 6)
    for (const i of [last, last + 12, 52, n - 3]) {
      const [x, y, z] = points[i]
      s.tube(steel, shine, [[x, 0, z], [x, y - 0.03, z]], 0.022, 8)
    }
  })
  return s.gltf()
}
/** The garage over the scoop, with a lift for the car on its roof. */
export const roof = { x: scoop.x, y: 0.62, z: -1.72 }
export function garage() {
  const s = solid(), { x, z } = scoop, w = 0.4
  fence(s, gloss, night, [[x - w, z + 0.36], [x - w, z - 0.36], [x, z - 0.46], [x + w, z - 0.36], [x + w, z + 0.36]], 0.03, 0, 0.5)
  s.at([x, 0.52, z - 0.06], (q) => q.box(gloss, amber, [0.92, 0.05, 0.98], 0.02))
  s.at([x, 0.55, z - 0.06], (q) => q.box(steel, iron, [0.84, 0.03, 0.9], 0.01))
  for (let i = -4; i <= 4; i++) s.at([x + i * 0.1, 0.45, z + 0.435], (q) => q.box(gloss, i % 2 ? amber : '#14161c', [0.1, 0.09, 0.012], 0))
  s.at([roof.x, roof.y - 0.04, roof.z], (q) => q.cylinder(steel, iron, 0.4, 0.03, 40))
  s.at([roof.x, roof.y - 0.01, roof.z], (q) => q.lathe(gloss, cherry, [[0.4, 0], [0.4, 0.014], [0.37, 0.014], [0.37, 0]], 40))
  lit(s, x - 0.3, z + 0.1, 0.4)
  lit(s, x + 0.3, z + 0.1, 0.4)
  return s.gltf()
}
/** Glass tubes with gas inside, bent into a word. */
export function neon(word, size, glow, r = 0.02) {
  const s = solid(), mat = tube('Neon ' + word, glow)
  for (const path of writing(word)) s.tube(mat, '#ffffff', path.map(([x, y]) => [x * size, y * size, 0]), r, 7)
  return s.gltf()
}
/** A bumper without its cap: base, skirt and the ring that comes down on a ball. */
export function bumper(tone) {
  const s = solid()
  s.lathe(gloss, cream, [[0.42, 0], [0.42, 0.012], [0.3, 0.05], [0.22, 0.05]], 32)
  s.lathe(gloss, tone, [[0.21, 0], [0.21, 0.42], [0.21, 0.42], [0.3, 0.46], [0.3, 0.46], [0.3, 0.485]], 32)
  for (let i = 0; i < 12; i++) s.at([Math.sin((i * Math.PI) / 6) * 0.213, 0.24, Math.cos((i * Math.PI) / 6) * 0.213], (q) => q.box(gloss, cream, [0.03, 0.34, 0.012], 0.004), [0, i * 30, 0])
  return s.gltf()
}
export function ring() {
  const s = solid(), n = 40
  s.tube(chrome, shine, Array.from({ length: n }, (_, i) => [Math.cos((i / n) * Math.PI * 2) * 0.325, 0, -Math.sin((i / n) * Math.PI * 2) * 0.325]), 0.022, 8, true)
  for (const m of [1, -1]) s.at([m * 0.3, 0, 0], (q) => q.box(chrome, shine, [0.1, 0.02, 0.05], 0.006))
  return s.gltf()
}
/** A lathe as the polygons of an editable mesh. */
export function turnedMesh(profile, around = 28) {
  const vertices = [], faces = []
  profile.forEach(([r, y], j) => {
    for (let i = 0; i < around; i++) vertices.push([+(Math.cos((i / around) * Math.PI * 2) * r).toFixed(4), y, +(Math.sin((i / around) * Math.PI * 2) * r).toFixed(4)])
    if (j) for (let i = 0; i < around; i++) {
      const a = (j - 1) * around + i, b = (j - 1) * around + ((i + 1) % around)
      faces.push([a, a + around, b + around, b])
    }
  })
  faces.push(Array.from({ length: around }, (_, i) => (profile.length - 1) * around + (around - 1 - i)))
  return { vertices, faces }
}
export const cap = () => turnedMesh([[0.345, 0], [0.36, 0.03], [0.35, 0.07], [0.3, 0.105], [0.2, 0.125], [0.18, 0.127]])
/** A flipper that points along +X from its pivot. */
export function flipper(long, [r0, r1]) {
  const s = solid(), out = (grow) => {
    const a = Math.asin((r0 - r1) / long), points = []
    for (let i = 0; i <= 14; i++) {
      const t = Math.PI / 2 - a + ((Math.PI + a * 2) * i) / 14
      points.push([Math.cos(t) * (r0 + grow), Math.sin(t) * (r0 + grow)])
    }
    for (let i = 0; i <= 10; i++) {
      const t = -Math.PI / 2 - a + ((Math.PI + a * 2) * i) / 10
      points.push([long + Math.cos(t) * (r1 + grow), Math.sin(t) * (r1 + grow)])
    }
    return points
  }
  const lay = (points, mat, tone, y, thick) => s.at([0, y, 0], (q) => q.plate(mat, tone, points, thick, [long * 0.4, 0]), [-90, 0, 0])
  lay(out(-0.022), gloss, cream, 0.22, 0.3)
  lay(out(0), rubber, cherry, 0.2, 0.16)
  lay(out(-0.05), gloss, amber, 0.372, 0.01)
  lay(out(-0.066), gloss, night, 0.376, 0.01)
  s.at([0, 0.375, 0], (q) => q.lathe(chrome, shine, [[0.06, 0], [0.06, 0.03], [0.035, 0.05], [0, 0.052]], 16))
  s.at([long * 0.5, 0.381, 0], (q) => q.box(gloss, cream, [0.3, 0.006, 0.02], 0))
  return s.gltf()
}
export function drop(half) {
  const s = solid()
  s.at([0, 0.2, 0], (q) => q.box(gloss, cream, [half * 2, 0.42, 0.05], 0.012))
  s.at([0, 0.26, 0.027], (q) => q.box(gloss, amber, [half * 1.5, 0.2, 0.008], 0.002))
  s.at([0, 0.26, 0.032], (q) => q.box(gloss, night, [half * 1.2, 0.05, 0.008], 0.002))
  return s.gltf()
}
export function stand() {
  const s = solid()
  s.at([0, 0.2, 0], (q) => {
    q.cylinder(gloss, mint, 0.14, 0.04, 20)
    q.at([0, 0.04, 0], (g) => g.cylinder(gloss, cream, 0.095, 0.008, 20))
    q.at([0, 0.047, 0], (g) => g.cylinder(gloss, cherry, 0.05, 0.008, 16))
  }, [90, 0, 0])
  s.at([0, 0.1, -0.03], (q) => q.box(steel, iron, [0.05, 0.22, 0.012], 0))
  return s.gltf()
}
/** The plate that turns on a wire, and the frame that carries it. */
export function spinner() {
  const s = solid()
  s.box(gloss, cream, [0.3, 0.26, 0.016], 0.006)
  for (const m of [1, -1]) {
    s.at([0, 0, m * 0.009], (q) => q.box(gloss, cherry, [0.25, 0.2, 0.004], 0))
    s.at([0, 0, m * 0.013], (q) => q.cylinder(gloss, amber, 0.07, 0.004, 20), [90, 0, 0])
  }
  s.tube(chrome, shine, [[-0.22, 0, 0], [0.22, 0, 0]], 0.011, 6)
  return s.gltf()
}
/** The rod of the plunger. Its tip is at the origin, its knob outside of the box. */
export function rod() {
  const s = solid()
  s.at([0, 0, 0], (q) => {
    q.lathe(rubber, cream, [[0, 0], [0.05, 0], [0.06, 0.02], [0.06, 0.09]], 16)
    q.lathe(chrome, shine, [[0.075, 0.09], [0.075, 0.12], [0.028, 0.13], [0.028, 1.35]], 16)
    q.lathe(chrome, shine, [[0.03, 1.35], [0.07, 1.37], [0.1, 1.42], [0.11, 1.49], [0.09, 1.56], [0.04, 1.6], [0, 1.605]], 20)
  }, [90, 0, 0])
  return s.gltf()
}
export function spring() {
  const s = solid(), turns = 9, n = turns * 10
  s.tube(steel, shine, Array.from({ length: n + 1 }, (_, i) => [Math.cos((i / 10) * Math.PI * 2) * 0.062, Math.sin((i / 10) * Math.PI * 2) * 0.062, i / n]), 0.011, 5)
  return s.gltf()
}
/** The box behind the table: a frame for the picture, a panel for the dots, two loudspeakers. */
export const back = { z: -5.95, wide: 5.7, dots: { y: 1.62, high: 1.1, wide: 4.4, z: -5.6 }, picture: { y: 4.05, high: 3.35, wide: 5.36 } }
export function backbox() {
  const s = solid(), { z, wide, dots, picture } = back
  s.at([0, 3.35, z - 0.35], (q) => q.box(wood, night, [wide + 0.3, 5.5, 1.0], 0.05))
  s.at([0, picture.y, z + 0.16], (q) => {
    for (const m of [1, -1]) {
      q.at([0, m * (picture.high / 2 + 0.06), 0], (g) => g.box(steel, shine, [picture.wide + 0.24, 0.12, 0.1], 0.03))
      q.at([m * (picture.wide / 2 + 0.06), 0, 0], (g) => g.box(steel, shine, [0.12, picture.high, 0.1], 0.03))
    }
  })
  s.at([0, dots.y, z + 0.3], (q) => {
    q.box(black, '#14161c', [wide + 0.1, dots.high + 0.36, 0.42], 0.05)
    q.at([0, 0, 0.215], (g) => {
      for (const m of [1, -1]) {
        g.at([0, m * (dots.high / 2 + 0.03), 0], (h) => h.box(steel, amber, [dots.wide + 0.12, 0.045, 0.05], 0.01))
        g.at([m * (dots.wide / 2 + 0.03), 0, 0], (h) => h.box(steel, amber, [0.045, dots.high + 0.1, 0.05], 0.01))
        g.at([m * 2.54, 0, 0], (h) => {
          h.cylinder(steel, iron, 0.26, 0.03, 28)
          h.at([0, 0.03, 0], (c) => c.lathe(black, '#0b0c10', [[0.23, 0], [0.1, -0.02], [0.08, 0.02], [0, 0.03]], 24))
        }, [90, 0, 0])
      }
    })
  })
  return s.gltf()
}
// The car that is built on the roof of the garage: a small coupe, four units long, drawn in a fifth of that.
const mirror = (points) => [...points, ...points.filter(([x]) => x > 0).reverse().map(([x, y]) => [-x, y])]
const side = outline([[-2.0, 0.34], [-2.06, 0.5], [-1.98, 0.66], [-1.5, 0.78], [-0.75, 0.86], [0.3, 0.86], [1.2, 0.9], [1.85, 0.8], [2.02, 0.62], [1.98, 0.36], [1.3, 0.24], [-1.3, 0.24]]),
  above = outline(mirror([[0, -2.08], [0.45, -2.02], [0.72, -1.8], [0.82, -1.2], [0.84, 0], [0.86, 1.1], [0.76, 1.75], [0.5, 1.99], [0, 2.04]])), front = outline(mirror([[0, 0.16], [0.76, 0.18], [0.86, 0.42], [0.85, 0.64], [0.74, 0.84], [0, 0.94]])),
  cabin = outline([[-0.72, 0.8], [-0.12, 1.24], [0.15, 1.31], [0.6, 1.29], [1.75, 0.84], [1.5, 0.7], [-0.6, 0.7]]), cabinTop = outline(mirror([[0, -0.8], [0.5, -0.74], [0.66, -0.4], [0.68, 0.5], [0.58, 1.4], [0, 1.8]])), cabinFront = outline(mirror([[0, 0.6], [0.74, 0.6], [0.7, 0.85], [0.52, 1.24], [0, 1.33]]))
export const wheelAt = { x: 0.72, y: 0.32, z: 1.22 }
function shell(x, y, z) {
  const low = within(within(side(z, y), above(x, z), 0.14), front(x, y), 0.08), top = within(within(cabin(z, y), cabinTop(x, z), 0.1), cabinFront(x, y), 0.08)
  let d = melt(low, top, 0.07)
  for (const at of [-wheelAt.z, wheelAt.z]) d = within(d, 0.41 - Math.hypot(z - at, y - wheelAt.y) - smooth(0.5, 0.4, Math.abs(x)) * 0.8, 0.02)
  return d
}
/** Its body. What is white takes the colour of the paint. */
export function body() {
  const s = solid(), paint = material('Paint', { rough: 0.34, coat: 1, coatRough: 0.03 }), glass = linear('#0c1118'), white = linear('#ffffff'), silver = linear('#6d747e')
  const { positions, normals, index } = skin(shell, [[-1, 0.1, -2.2], [1, 1.45, 2.2]], 0.045)
  s.mesh(paint, ([x, y, z]) => {
    const up = y > 0.89 && y < 1.245 && z < 1.62 && z > -0.72, pillar = Math.abs(z - 0.42) < 0.035 && Math.abs(x) > 0.5
    if (up && !pillar && (Math.abs(x) > 0.5 || z < 0.12 || z > 0.75) && !(y > 1.2)) return glass
    if (y < 0.33) return silver
    return white
  }, { positions, normals, index })
  for (const m of [1, -1]) {
    s.at([m * 0.6, 0.62, -1.93], (q) => q.ball(bulb, '#fff6e0', 0.11, 12))
    s.at([m * 0.6, 0.62, 1.93], (q) => q.box(tube('Tail light', [2.2, 0.1, 0.06]), '#ff3020', [0.26, 0.1, 0.12], 0.02))
  }
  s.at([0, 0.42, -2.03], (q) => q.box(chrome, shine, [1.5, 0.09, 0.08], 0.03))
  s.at([0, 0.44, 2.0], (q) => q.box(chrome, shine, [1.5, 0.09, 0.08], 0.03))
  return s.gltf()
}
export function frame() {
  const s = solid(), dark = '#2b3038'
  for (const m of [1, -1]) {
    s.at([m * 0.36, 0.34, 0], (q) => q.box(steel, dark, [0.1, 0.12, 3.6], 0.02))
    s.tube(steel, iron, [[-0.62, wheelAt.y, m * wheelAt.z], [0.62, wheelAt.y, m * wheelAt.z]], 0.06, 8)
  }
  for (const z of [-1.7, -0.5, 0.7, 1.7]) s.at([0, 0.34, z], (q) => q.box(steel, dark, [0.8, 0.1, 0.12], 0.02))
  for (const m of [1, -1]) s.at([m * 0.3, 0.55, 0.45], (q) => {
    q.box(gloss, cherry, [0.42, 0.14, 0.46], 0.05)
    q.at([0, 0.3, 0.24], (g) => g.box(gloss, cherry, [0.42, 0.52, 0.12], 0.05), [-14, 0, 0])
  })
  return s.gltf()
}
export function engine() {
  const s = solid()
  s.at([0, 0.46, -1.2], (q) => {
    q.box(steel, iron, [0.4, 0.3, 0.68], 0.04)
    q.at([0, 0.19, 0], (g) => g.box(gloss, amber, [0.28, 0.1, 0.62], 0.04))
    for (let i = 0; i < 4; i++) q.at([0.24, 0.1, -0.27 + i * 0.18], (g) => g.tube(chrome, shine, [[0, 0, 0], [0.12, 0, 0], [0.18, -0.12, 0.05]], 0.034, 7))
    q.at([-0.1, 0.24, 0], (g) => g.cylinder(chrome, shine, 0.15, 0.06, 24))
    q.at([0, 0, -0.4], (g) => g.cylinder(black, '#14161c', 0.2, 0.05, 20), [90, 0, 0])
  })
  return s.gltf()
}
export function gearbox() {
  const s = solid()
  s.at([0, 0.42, -0.62], (q) => q.lathe(steel, iron, [[0, -0.3], [0.2, -0.3], [0.2, -0.24], [0.13, 0.1], [0.11, 0.3], [0, 0.3]], 20), [-90, 0, 0])
  s.tube(chrome, shine, [[0, 0.4, -0.32], [0, 0.36, 1.05]], 0.05, 10)
  s.at([0, 0.34, wheelAt.z], (q) => q.ball(steel, iron, 0.17, 14))
  s.tube(chrome, shine, [[0, 0.5, -0.4], [0, 0.85, -0.2]], 0.024, 6)
  s.at([0, 0.88, -0.19], (q) => q.ball(gloss, cherry, 0.055, 10))
  return s.gltf()
}
export function wheels() {
  const s = solid()
  for (const m of [1, -1]) for (const z of [-wheelAt.z, wheelAt.z]) s.at([m * wheelAt.x, wheelAt.y, z], (q) => {
    q.lathe(rubber, '#101114', [[0.2, -0.1], [0.3, -0.11], [0.33, -0.07], [0.33, 0.07], [0.3, 0.11], [0.2, 0.1]], 28)
    q.lathe(chrome, shine, [[0.21, 0.09], [0.19, 0.06], [0.08, 0.05], [0.06, 0.1], [0, 0.11]], 20)
    q.lathe(chrome, shine, [[0, -0.11], [0.06, -0.1], [0.08, -0.05], [0.19, -0.06], [0.21, -0.09]], 20)
  }, [0, 0, -m * 90])
  return s.gltf()
}
export function exhaust() {
  const s = solid()
  s.tube(chrome, shine, bent([[0.42, 0.5, -1.2], [0.52, 0.3, -0.8], [0.52, 0.22, 0], [0.52, 0.22, 0.9], [0.5, 0.26, 1.9], [0.5, 0.28, 2.12]], 6), 0.05, 10)
  s.at([0.52, 0.22, 0.95], (q) => q.lathe(chrome, shine, [[0, -0.34], [0.1, -0.33], [0.13, -0.28], [0.13, 0.28], [0.1, 0.33], [0, 0.34]], 16), [90, 0, 0])
  return s.gltf()
}
/** Bent wires: the gates that a ball pushes aside. */
export function wire(long) {
  const s = solid()
  s.tube(chrome, shine, [[0, 0, 0], [0, -0.06, 0], [0, -0.3, 0], [long, -0.3, 0], [long, -0.06, 0], [long, 0, 0]], 0.012, 6)
  s.tube(steel, shine, [[-0.04, 0, 0], [long + 0.04, 0, 0]], 0.012, 6)
  return s.gltf()
}
