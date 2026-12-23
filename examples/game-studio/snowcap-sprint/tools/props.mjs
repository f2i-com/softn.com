// What stands on the mountain: gates, nets, lamps, a chairlift, a hut and the people at the finish.
import { linear } from '../../arcade/tools/gltf.mjs'
import { blend, noise2, random } from '../../arcade/tools/noise.mjs'
import { material, solid } from '../../arcade/tools/solid.mjs'

const paint = material('Paint', { rough: 0.45 }), cloth = { ...material('Cloth', { rough: 0.75 }), doubleSided: true }, wood = material('Wood', { rough: 0.85 }), snow = material('Snow', { rough: 0.9 }), steel = material('Steel', { rough: 0.42, metal: 0.75 })

/** A pole of a gate with its flag, which points to +X. It stands at the origin, which is also its hinge. */
export function gate(tone) {
  const s = solid(), white = linear('#f3f2ec'), main = linear(tone)
  s.tube(paint, (p) => (p[1] > 1.62 || p[1] < 0.25 ? white : main), [0, 0.24, 0.26, 0.9, 1.6, 1.64, 1.92].map((y) => [0, y, 0]), 0.0155, 8)
  s.at([0, 1.93, 0], (q) => q.ball(paint, white, 0.022, 10))
  // The flag hangs a little loose.
  s.sheet(cloth, ([x, y]) => (Math.abs(y - 1.35) < 0.035 && x > 0.03 ? white : main), 14, 12, (u, v) => {
    const x = 0.012 + u * 0.68, y = 1.6 - v * (0.5 - 0.09 * u)
    return [x, y - 0.03 * u * u, 0.03 * Math.sin(u * 5 + v * 1.6) * u]
  })
  return s.gltf()
}
/** Eight metres of safety net along X, with its poles. */
export function net() {
  const s = solid(), red = '#d23a2a', tall = 1.75
  for (const x of [0, 4]) {
    s.tube(paint, '#e8b31f', [[x, 0, 0], [x, tall + 0.12, 0]], 0.02, 6)
    s.at([x, tall + 0.12, 0], (q) => q.ball(paint, '#f3f2ec', 0.032, 8))
  }
  const sag = (x) => 0.05 * Math.abs(Math.sin((x / 4) * Math.PI))
  for (let j = 0; j <= 8; j++) s.tube(cloth, red, Array.from({ length: 9 }, (_, i) => [i, 0.1 + (j / 8) * (tall - 0.1) - sag(i) * (j / 8), 0.02 * Math.sin(i * 2 + j)]), j === 8 || j === 0 ? 0.011 : 0.0055, 3)
  for (let i = 0; i < 40; i++) s.tube(cloth, red, [[i * 0.2, 0.1, 0], [i * 0.2, tall - sag(i * 0.2), 0]], 0.0055, 3)
  return s.gltf()
}
/** A long banner between two poles, along X. */
export function banner(tone, other) {
  const s = solid(), a = linear(tone), b = linear(other), white = linear('#f5f4ee')
  for (const x of [-1.52, 1.52]) s.tube(paint, '#2b3036', [[x, 0, 0], [x, 1.18, 0]], 0.022, 6)
  s.sheet(cloth, ([x, y]) => {
    // Slanted bars like those on the board.
    const d = x + (y - 0.7) * 0.8, k = Math.abs(d)
    return k < 0.3 ? white : k < 0.62 ? b : a
  }, 60, 12, (u, v) => [-1.5 + u * 3, 1.12 - v * 0.82, 0.02 * Math.sin(u * 9 + v * 2)])
  return s.gltf()
}
/** A mast with two heads. Their light goes to +X and down. */
export function lamp() {
  const s = solid(), dark = '#4a525a', glass = material('Lamp', { rough: 0.3, glow: [1, 0.9, 0.72] })
  s.lathe(steel, dark, [[0.13, -0.6], [0.12, 0.3], [0.075, 8.7], [0.07, 9.1], [0, 9.1]], 12)
  s.lathe(snow, '#eef3f8', [[0.5, -0.1], [0.34, 0.12], [0.14, 0.24], [0.12, 0.24]], 12)
  s.at([0, 8.85, 0], (q) => q.box(steel, dark, [0.09, 0.09, 1.5], 0.01))
  for (const z of [-0.6, 0.6]) s.at([0.12, 8.95, z], (q) => {
    q.box(steel, '#33393f', [0.2, 0.42, 0.52], 0.03)
    q.at([0.11, 0, 0], (g) => g.box(glass, '#fff3da', [0.02, 0.34, 0.44], 0))
    q.at([0, 0.24, 0], (g) => g.box(snow, '#eef3f8', [0.22, 0.07, 0.54], 0.03))
  }, [0, 0, -38])
  return s.gltf()
}
/** A tower of the chairlift. The cables run along Z, 2.6 m to each side, 11 m up. */
export const lift = { high: 11, wide: 2.6 }
export function tower() {
  const s = solid(), grey = '#7d878f', { high, wide } = lift
  s.lathe(steel, grey, [[0.36, -2], [0.34, 0], [0.24, high - 0.5], [0, high - 0.5]], 16)
  s.lathe(snow, '#eef3f8', [[1.1, -0.15], [0.8, 0.12], [0.4, 0.3], [0.33, 0.3]], 14)
  s.at([0, high - 0.3, 0], (q) => q.box(steel, grey, [wide * 2 + 0.7, 0.3, 0.34], 0.03))
  s.at([0, high - 0.09, 0], (q) => q.box(snow, '#eef3f8', [wide * 2 + 0.5, 0.13, 0.36], 0.06))
  for (const m of [1, -1]) {
    s.at([m * wide, high - 0.1, 0], (q) => q.box(steel, '#4d565d', [0.09, 0.16, 2.3], 0.02))
    for (let i = 0; i < 6; i++) s.at([m * wide, high - 0.1, (i - 2.5) * 0.4], (q) => q.cylinder(paint, '#1c2024', 0.17, 0.07, 12), [0, 0, 90])
  }
  for (let i = 0; i < 12; i++) s.at([0.36 - i * 0.008, 1 + i * 0.75, 0], (q) => q.box(steel, '#a9b1b7', [0.06, 0.03, 0.34], 0))
  return s.gltf()
}
/** A chair for four. It hangs from the origin and goes along Z. */
export function chair() {
  const s = solid(), dark = '#2b3238', seat = '#a8212a'
  s.tube(steel, dark, [[0, 0, 0], [0, -0.35, 0], [0, -0.7, -0.25], [0, -1.9, -0.32], [0, -2.15, -0.2]], 0.032, 8)
  s.at([0, 0, 0], (q) => q.box(steel, dark, [0.1, 0.14, 0.36], 0.02))
  s.at([0, -2.45, -0.18], (q) => q.box(paint, seat, [2.1, 0.5, 0.06], 0.03), [-12, 0, 0])
  s.at([0, -2.72, 0.12], (q) => q.box(paint, seat, [2.1, 0.07, 0.5], 0.03))
  s.at([0, -2.18, -0.23], (q) => q.box(steel, dark, [2.16, 0.05, 0.05], 0.01))
  for (const m of [1, -1]) s.tube(steel, dark, [[m * 1.06, -2.18, -0.23], [m * 1.06, -2.42, 0.36], [m * 1.06, -2.76, 0.3], [m * 1.06, -2.76, -0.1]], 0.02, 6)
  s.at([0, -2.14, -0.23], (q) => q.box(snow, '#eef3f8', [2.0, 0.05, 0.07], 0.02))
  return s.gltf()
}
/** A mountain hut of dark wood under deep snow, with lit windows. Its front looks to +Z. */
export function hut() {
  const s = solid(), dark = linear('#5a3a24'), pale = linear('#7d5535'), stone = material('Stone', { rough: 0.95 }), light = material('Window', { rough: 0.25, glow: [0.95, 0.62, 0.28] }), r = random(5)
  const w = 8.6, d = 6.4, h = 2.9
  s.at([0, 0.05, 0], (q) => q.box(stone, '#77736c', [w + 0.3, 1.5, d + 0.3], 0.08))
  // Logs, one on another.
  for (let i = 0; i < 11; i++) for (const [x, z, long, turn] of [[0, d / 2, w + 0.5, 90], [0, -d / 2, w + 0.5, 90], [w / 2, 0, d + 0.5, 0], [-w / 2, 0, d + 0.5, 0]]) {
    const tone = blend(dark, pale, r())
    s.at([x, 0.92 + i * 0.27, z], (q) => q.tube(wood, tone, [[0, 0, -long / 2], [0, 0, long / 2]], 0.15, 8), [0, turn, 0])
  }
  const roof = 2.35, top = 0.8 + h + 0.3
  for (const z of [d / 2 - 0.02, -d / 2 + 0.02]) for (let i = 0; i < 9; i++) {
    const y = i * 0.27, half = (w / 2) * (1 - y / roof)
    if (half > 0.2) s.at([0, top + y, z], (q) => q.box(wood, blend(dark, pale, r()), [half * 2, 0.27, 0.16], 0.02))
  }
  const slope = Math.atan2(roof, w / 2), reach = Math.hypot(roof, w / 2) + 1.05
  for (const m of [1, -1]) s.at([(m * w) / 4 + m * 0.36, top + roof / 2 - 0.12, 0], (q) => {
    q.box(wood, dark, [reach, 0.14, d + 2], 0.02)
    // The snow on it is thick and hangs over.
    q.sheet(snow, '#f0f4f9', 24, 22, (u, v) => {
      const a = (u - 0.5) * (reach + 0.3), b = (0.5 - v) * (d + 2.3), e = Math.min(1, (1 - Math.abs(u * 2 - 1)) * 7), f = Math.min(1, (1 - Math.abs(v * 2 - 1)) * 7)
      return [a, 0.02 + 0.56 * Math.sqrt(Math.max(0, e * (2 - e))) * Math.sqrt(Math.max(0, f * (2 - f))) + 0.06 * noise2(a * 1.3 + m * 9, b * 1.3) * e * f, b]
    })
  }, [0, 0, (-m * slope * 180) / Math.PI])
  s.at([2.3, top + roof - 0.2, -1.4], (q) => {
    q.box(stone, '#6d6861', [0.8, 2.3, 0.8], 0.05)
    q.at([0, 1.22, 0], (g) => g.box(snow, '#f0f4f9', [0.94, 0.26, 0.94], 0.12))
  })
  const window = (x, y, z, turn, wide = 1.15) => s.at([x, y, z], (q) => {
    q.box(light, '#ffcf8a', [wide, 0.95, 0.05], 0)
    for (const m of [1, -1]) {
      q.at([(m * wide) / 2, 0, 0.03], (g) => g.box(wood, '#d9cdb8', [0.09, 1.1, 0.1], 0.01))
      q.at([0, m * 0.5, 0.03], (g) => g.box(wood, '#d9cdb8', [wide + 0.16, 0.09, 0.1], 0.01))
      q.at([m * (wide / 2 + 0.33), 0, 0.02], (g) => g.box(wood, '#9c2b26', [0.5, 1.06, 0.06], 0.01))
    }
    q.at([0, 0, 0.03], (g) => g.box(wood, '#d9cdb8', [0.05, 1, 0.07], 0.01))
    q.at([0, -0.6, 0.1], (g) => g.box(snow, '#f0f4f9', [wide + 0.2, 0.1, 0.2], 0.04))
  }, [0, turn, 0])
  window(-2.6, 2.4, d / 2 + 0.16, 0)
  window(2.6, 2.4, d / 2 + 0.16, 0)
  window(0, top + 0.85, d / 2 + 0.08, 0, 0.9)
  for (const z of [-1.5, 1.5]) {
    window(w / 2 + 0.16, 2.4, z, 90)
    window(-w / 2 - 0.16, 2.4, z, -90)
  }
  s.at([0, 1.85, d / 2 + 0.12], (q) => {
    q.box(wood, '#3a2415', [1.15, 2.15, 0.12], 0.02)
    q.at([0, 0.45, 0.07], (g) => g.box(light, '#ffcf8a', [0.5, 0.5, 0.04], 0))
  })
  s.at([0, 0.35, d / 2 + 0.9], (q) => q.box(stone, '#8b877f', [2.2, 0.8, 1.4], 0.06))
  // Snow has blown against the walls.
  s.sheet(snow, '#eef3f8', 48, 5, (u, v) => {
    const a = -u * Math.PI * 2, k = 1.0 + v * 0.45, c = Math.cos(a), q = Math.sin(a), sq = Math.max(Math.abs(c), Math.abs(q)) ** 0.8
    return [(c / sq) * (w / 2 + 0.1) * k * 1.02, 0.9 * (1 - v) ** 1.6 * (0.7 + 0.5 * noise2(c * 3 + 7, q * 3)) - 0.45 * v, (q / sq) * (d / 2 + 0.1) * k * 1.05]
  })
  return s.gltf()
}
/** Somebody who watches, in one of a few outfits. Their arms are up when they cheer. */
export function fan(kind) {
  const [coat, legs, hat] = [['#c8352b', '#22314a', '#f1ede2'], ['#1f5fc4', '#2a2d33', '#f2b21b'], ['#e0a11c', '#3a3f48', '#8f1d2c'], ['#2d7a5f', '#1d2533', '#e8e4da']][kind], s = solid(), up = kind % 2 === 1, m = cloth
  for (const x of [-0.1, 0.1]) {
    s.tube(m, legs, [[x, 0.1, 0], [x, 0.5, 0.02], [x * 0.9, 0.92, 0]], [0.085, 0.09, 0.115], 10)
    s.at([x, 0.07, 0.05], (q) => q.box(m, '#1a1c20', [0.12, 0.15, 0.3], 0.05))
  }
  s.lathe(m, coat, [[0.2, 0.78], [0.235, 0.82], [0.225, 1.05], [0.235, 1.28], [0.17, 1.45], [0.1, 1.53], [0.09, 1.57]], 16)
  for (const x of [-1, 1]) {
    const line = up ? [[x * 0.2, 1.4, 0], [x * 0.4, 1.58, 0.05], [x * 0.36, 1.92, 0.08]] : [[x * 0.2, 1.4, 0], [x * 0.34, 1.12, 0.06], [x * 0.16, 1.1, 0.3]]
    s.tube(m, coat, line, [0.085, 0.075, 0.062], 10)
    s.at(line[2], (q) => q.ball(m, '#1a1c20', 0.075, 10))
  }
  s.at([0, 1.67, 0.01], (q) => q.ball(m, '#c08a68', 0.115, 14), [0, 0, 0], [0.92, 1.1, 1])
  s.lathe(m, hat, [[0.126, 1.69], [0.13, 1.71], [0.12, 1.79], [0.07, 1.855], [0, 1.87]], 14)
  s.at([0, 1.9, 0], (q) => q.ball(m, hat, 0.045, 10))
  s.at([0, 1.545, 0], (q) => q.lathe(m, hat, [[0.1, -0.05], [0.13, 0], [0.1, 0.05]], 12))
  return s.gltf()
}
