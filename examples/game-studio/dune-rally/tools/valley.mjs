// The valley: dunes, buttes and a canyon, with the three roads graded into it.
import { base64 } from '../../arcade/tools/bytes.mjs'
import { clamp, cloud2, mix, noise2, ridges2, smooth } from '../../arcade/tools/noise.mjs'
import { cells, routes, side, tiles, wayOf, wide } from '../src/routes.js'

const half = side / 2, step = side / (tiles * cells), n = tiles * cells + 1

/** Rocks that stand by themselves: x, z, radius at the top, height, stretch, turn. */
export const buttes = [
  [-40, 300, 26, 46, 1.6, 0.4], [-236, 268, 13, 40, 1, 0], [-8, 88, 15, 33, 1.5, 1.1], [-120, 158, 12, 27, 1.2, 0.2], [-118, 32, 13, 30, 1.7, 2.2], [40, -58, 14, 42, 1.1, 0], [146, -136, 24, 52, 1.5, 0.9],
  [232, 0, 13, 30, 1.3, 2.6], [330, 30, 24, 50, 1.4, 1.5], [216, -270, 28, 48, 1.4, 0.3], [30, -258, 18, 44, 1.2, 1.9], [340, 330, 20, 38, 1.4, 2.4], [48, 262, 9, 22, 1, 0],
]
/** Where the canyon has been cut into the high ground of the north-west. */
const high = (x, z) => {
  const a = smooth(-20, -120, x + 0.35 * (z + 200)) * smooth(120, 20, z + 0.25 * x + 60)
  return a * smooth(384, 330, Math.max(-x, -z) + 18 * noise2(x / 30, z / 30))
}
const duny = (x, z) => smooth(60, 190, x + 0.42 * z) * smooth(384, 330, Math.max(Math.abs(x), Math.abs(z)))

function dunes(x, z) {
  // Wind from the west: long backs, steep fronts that wander.
  const bend = 26 * cloud2(x / 150 + 3, z / 150, 3) + 9 * noise2(x / 40, z / 40 + 7)
  const wave = (u, sharp) => {
    const t = u - Math.floor(u)
    return t < sharp ? smooth(0, 1, t / sharp) : 1 - smooth(0, 1, (t - sharp) / (1 - sharp))
  }
  const a = wave((x * 0.94 + z * 0.34 + bend * 2) / 74, 0.72), b = wave((x * 0.7 - z * 0.7 + bend * 1.4) / 47 + 0.3, 0.68)
  return a * a * 7.5 * (0.5 + noise2(x / 90, z / 90 + 5)) + b * 2.4
}
/** The land before anyone built a road, and how much of it is bare rock. */
export function land(x, z, path) {
  const edge = smooth(half, half - 46, Math.max(Math.abs(x), Math.abs(z)))
  let y = 9 * (cloud2(x / 190 + 8, z / 190 + 2, 4) - 0.42) + 1.1 * noise2(x / 21, z / 21), rock = 0
  y += dunes(x, z) * duny(x, z)
  const top = high(x, z)
  if (top > 0) {
    // Walls stand back from the road, now near and now far, in steps.
    const near = path + 9 * (cloud2(x / 34 + 40, z / 34, 3) - 0.5), room = 11 + 8 * noise2(x / 70 + 20, z / 70)
    const rise = clamp((near - room) / 24), steps = 3, s = rise * steps, k = Math.floor(s)
    const shelf = clamp((k + smooth(0.1, 0.62, s - k)) / steps)
    const crown = 21 + 13 * cloud2(x / 80, z / 80 + 9, 3)
    y += top * shelf * crown
    rock = Math.max(rock, top * smooth(0.02, 0.16, rise))
  }
  for (const [cx, cz, r, h, long, turn] of buttes) {
    const dx = x - cx, dz = z - cz
    if (Math.abs(dx) > r * long + 60 || Math.abs(dz) > r * long + 60) continue
    const c = Math.cos(turn), q = Math.sin(turn), u = (dx * c + dz * q) / long, v = dz * c - dx * q
    const d = Math.hypot(u, v) + 7 * (cloud2(x / 14 + cx, z / 14, 3) - 0.5) - r
    const cliff = smooth(6, -1.5, d), shoulder = smooth(3.5, -3, d - 7)
    const talus = smooth(30, 2, d) ** 1.8
    y += h * (0.64 * cliff + 0.12 * shoulder + 0.24 * talus) + cliff * 3 * noise2(x / 9, z / 9)
    rock = Math.max(rock, smooth(9, 2, d), 0.5 * smooth(26, 10, d))
  }
  return [y * edge, rock * edge]
}

/** Every way with its height and the slope across it in the bends. */
export const ways = routes.map((route) => {
  const way = wayOf(route), raw = Array.from({ length: way.count }, (_, i) => land(way.x[i], way.z[i], 0)[0])
  const smoothed = (list, r) => list.map((_, i) => {
    let sum = 0, share = 0
    for (let k = -r; k <= r; k++) {
      const w = Math.exp(-((k / r) ** 2) * 3), v = list[clamp(i + k, 0, list.length - 1)]
      sum += v * w
      share += w
    }
    return sum / share
  })
  const y = smoothed(raw, 11).map((v, i) => {
    for (const at of route.crests) {
      const d = i * way.step - at * way.long
      // A ramp that is steepest at its lip, and a long way down for the landing.
      v += 1.7 * (d <= 0 ? clamp(1 + d / 27) ** 2 : smooth(26, 0, d))
    }
    return v
  })
  const lean = smoothed(way.x.map((_, i) => {
    const a = Math.max(0, i - 3), b = Math.min(way.count - 1, i + 3), m = i
    const ax = way.x[m] - way.x[a], az = way.z[m] - way.z[a], bx = way.x[b] - way.x[m], bz = way.z[b] - way.z[m]
    return clamp((ax * bz - az * bx) / (Math.hypot(ax, az) * Math.hypot(bx, bz) + 1e-6) * 0.16, -0.055, 0.055)
  }), 4)
  return { ...way, y, lean }
})
/** Metres to the middle of the nearest road, its height there. */
function nearest() {
  const cell = 24, grid = new Map()
  ways.forEach((w, r) => w.x.forEach((x, i) => {
    const key = Math.floor(x / cell) + ',' + Math.floor(w.z[i] / cell)
    grid.set(key, [...(grid.get(key) ?? []), [r, i]])
  }))
  return (x, z, only) => {
    let far = 1e9, got = null
    const cx = Math.floor(x / cell), cz = Math.floor(z / cell)
    for (let a = -3; a <= 3; a++) for (let b = -3; b <= 3; b++) for (const [r, i] of grid.get(cx + a + ',' + (cz + b)) ?? []) {
      if (only !== undefined && only !== r) continue
      const w = ways[r], d = (w.x[i] - x) ** 2 + (w.z[i] - z) ** 2
      if (d < far) {
        far = d
        got = [r, i]
      }
    }
    if (!got) return { d: 99, y: 0 }
    const [r, i] = got, w = ways[r]
    let best = { d: Math.sqrt(far), y: w.y[i], r, i }
    for (const j of [i - 1, i]) {
      if (j < 0 || j >= w.count - 1) continue
      const ux = w.x[j + 1] - w.x[j], uz = w.z[j + 1] - w.z[j], t = clamp(((x - w.x[j]) * ux + (z - w.z[j]) * uz) / (ux * ux + uz * uz))
      const px = x - w.x[j] - ux * t, pz = z - w.z[j] - uz * t, d = Math.hypot(px, pz)
      if (d <= best.d + 1e-6) {
        const across = (ux * pz - uz * px) / Math.hypot(ux, uz)
        best = { d, y: mix(w.y[j], w.y[j + 1], t) - across * mix(w.lean[j], w.lean[j + 1], t), r, i: j + t }
      }
    }
    return best
  }
}
export const toRoad = nearest()

export function valley() {
  const heights = new Float32Array(n * n), rocky = new Float32Array(n * n)
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const x = i * step - half, z = j * step - half
    const road = toRoad(x, z), canyon = toRoad(x, z, 1).d
    let [y, rock] = land(x, z, canyon)
    const w = wide / 2, blendTo = smooth(w + 1.5, w + 13, road.d)
    // A low bank of loose stones on both sides, as a grader leaves it.
    const bank = 0.34 * Math.exp(-(((road.d - w - 1.6) / 1.5) ** 2)) * (0.5 + noise2(x / 7, z / 7))
    y = mix(road.y, y, blendTo) + bank
    rock *= smooth(w + 2, w + 8, road.d)
    heights[j * n + i] = clamp(y, -60, 63)
    rocky[j * n + i] = rock
  }
  const at = (list, x, z) => {
    const u = clamp((x + half) / step, 0, n - 1.001), v = clamp((z + half) / step, 0, n - 1.001), i = Math.floor(u), j = Math.floor(v), a = u - i, b = v - j
    return mix(mix(list[j * n + i], list[j * n + i + 1], a), mix(list[(j + 1) * n + i], list[(j + 1) * n + i + 1], a), b)
  }
  const height = (x, z) => at(heights, x, z)
  /** How much of the sky a point sees, from eight sides. */
  const seen = (x, z) => {
    const y = height(x, z) + 0.3
    let sum = 0
    for (let k = 0; k < 8; k++) {
      const a = (k * Math.PI) / 4, c = Math.cos(a), s = Math.sin(a)
      let top = 0
      for (const d of [6, 12, 21, 36]) top = Math.max(top, (height(x + c * d, z + s * d) - y) / d)
      sum += 1 - top / Math.hypot(1, top)
    }
    return sum / 8
  }
  // A steep slope is bare rock, whatever lies beside it.
  for (let j = 1; j < n - 1; j++) for (let i = 1; i < n - 1; i++) {
    const o = j * n + i, steep = Math.hypot(heights[o + 1] - heights[o - 1], heights[o + n] - heights[o - n]) / (2 * step)
    rocky[o] = Math.max(rocky[o], smooth(0.62, 1.05, steep))
  }
  const clear = new Float32Array(n * n)
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) clear[j * n + i] = seen(i * step - half, j * step - half)
  const span = side / tiles, px = 194
  const list = []
  for (let b = 0; b < tiles; b++) for (let a = 0; a < tiles; a++) {
    const own = []
    for (let j = 0; j <= cells; j++) for (let i = 0; i <= cells; i++) own.push(Math.round(heights[(b * cells + j) * n + a * cells + i] * 1000) / 1000)
    // One texel more on each side, so that neighbours meet without a line.
    const rgba = new Uint8Array(px * px * 4)
    for (let j = 0; j < px; j++) for (let i = 0; i < px; i++) {
      const x = a * span - half + ((i - 0.5) / (px - 2)) * span, z = b * span - half + ((j - 0.5) / (px - 2)) * span, o = (j * px + i) * 4, road = toRoad(x, z)
      rgba[o] = Math.round(clamp(road.d / 32) * 255)
      rgba[o + 1] = Math.round(clamp(at(rocky, x, z)) * 255)
      rgba[o + 2] = Math.round(clamp(at(clear, x, z)) * 255)
      rgba[o + 3] = Math.round(clamp(duny(x, z) * smooth(wide / 2, wide / 2 + 12, road.d)) * 255)
    }
    list.push({ x: (a + 0.5) * span - half, z: (b + 0.5) * span - half, heights: own, map: { width: px, height: px, rgba: base64(rgba), linear: true } })
  }
  return { list, height, rock: (x, z) => at(rocky, x, z), heights, n }
}

/** Grain for the ground, 192 pixels that repeat: slopes in red and green, patches in blue, stones in alpha. */
export function grain() {
  const s = 192, tall = new Float32Array(s * s), stones = new Float32Array(s * s), out = new Uint8Array(s * s * 4)
  for (let j = 0; j < s; j++) for (let i = 0; i < s; i++) {
    const u = i / s, v = j / s
    let stone = 0
    // Pebbles: the nearest of a scattered point in every cell.
    for (const [many, size, seed] of [[14, 0.5, 1], [34, 0.42, 5]]) {
      const x = u * many, y = v * many, cx = Math.floor(x), cy = Math.floor(y)
      for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) {
        const wx = (cx + a + many) % many, wy = (cy + b + many) % many, h = noise2(wx * 7.13 + seed, wy * 3.77 + 0.5)
        if (h < 0.52) continue
        const px = cx + a + 0.2 + 0.6 * noise2(wx * 1.7 + 9, wy * 2.3 + seed), py = cy + b + 0.2 + 0.6 * noise2(wx * 2.9, wy * 1.3 + 4 + seed)
        const d = Math.hypot((x - px) * (0.8 + h * 0.5), (y - py) * (1.5 - h * 0.6)) / (size * (0.35 + h * 0.5))
        if (d < 1) stone = Math.max(stone, Math.sqrt(1 - d * d) * (many < 20 ? 1 : 0.6))
      }
    }
    stones[j * s + i] = stone
    tall[j * s + i] = 0.55 * cloud2(u * 8, v * 8, 5, 8) + 0.35 * ridges2(u * 0.0001, v * 0.0001, 1) + 0.42 * stone + 0.16 * noise2(u * 128, v * 128, 128)
  }
  for (let j = 0; j < s; j++) for (let i = 0; i < s; i++) {
    const g = (a, b) => tall[((b + s) % s) * s + ((a + s) % s)], o = (j * s + i) * 4
    out[o] = clamp(0.5 + (g(i + 1, j) - g(i - 1, j)) * 1.9) * 255
    out[o + 1] = clamp(0.5 + (g(i, j + 1) - g(i, j - 1)) * 1.9) * 255
    out[o + 2] = clamp((cloud2((i / s) * 4, (j / s) * 4, 6, 4) - 0.22) * 1.8) * 255
    out[o + 3] = clamp(stones[j * s + i]) * 255
  }
  return { width: s, height: s, rgba: base64(out), linear: true }
}
