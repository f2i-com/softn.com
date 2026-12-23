// The mountain: three runs groomed into it, woods and rock between them, and the range all around.
import { base64 } from '../../arcade/tools/bytes.mjs'
import { clamp, cloud2, mix, noise2, ridges2, smooth } from '../../arcade/tools/noise.mjs'
import { lamps, across, along, cells, drop, foot, kickersOf, lean, middle, runs, shareOf, span, top } from '../src/runs.js'

export const halfX = (span * across) / 2, halfZ = (span * along) / 2
const step = span / cells, nx = across * cells + 1, nz = along * cells + 1

/** Heights of the middle of each run, a metre apart, from the pitch of its stretches. */
const falls = runs.map((run) => {
  const n = top - foot + 1, soft = Array.from({ length: n }, (_, i) => {
    const u = (i / (n - 1)) * run.pitch.length - 0.5, k = clamp(Math.floor(u), 0, run.pitch.length - 1), t = smooth(0.15, 0.85, u - k)
    return mix(run.pitch[k], run.pitch[Math.min(run.pitch.length - 1, k + 1)], u < 0 ? 0 : t)
  })
  const all = soft.reduce((a, b) => a + b, 0), list = [0]
  for (let i = 1; i < n; i++) list.push(list[i - 1] - (soft[i] / all) * drop)
  return list
})
/** The height of a run's middle. Above the start and below the finish it runs out. */
const fallOf = (k, z) => {
  const u = top - z, n = falls[k].length - 1
  if (u < 0) return -u * 0.12
  if (u > n) return -drop - (u - n) * 0.07
  const i = Math.min(n - 1, Math.floor(u))
  return mix(falls[k][i], falls[k][i + 1], u - i)
}
/** Metres across the run to its middle. Left of it is negative. */
const aside = (k, x, z) => (x - middle(runs[k], z)) / Math.hypot(1, lean(runs[k], z))
export const nearest = (x, z) => {
  let best = { d: 1e9, k: 0, side: 0 }
  runs.forEach((_, k) => {
    const side = aside(k, x, z), d = Math.abs(side)
    if (d < best.d) best = { d, k, side }
  })
  return best
}
/** How far a place is from the groomed snow of the nearest run. */
export const outside = (x, z) => {
  const { d, k } = nearest(x, z)
  return d - runs[k].half
}

/** The slope before anyone has groomed it: height and how much of it is rock. */
export function land(x, z) {
  let y = 0, all = 0
  runs.forEach((_, k) => {
    const w = 1 / (40 + aside(k, x, z) ** 2)
    y += fallOf(k, z) * w
    all += w
  })
  y /= all
  const { d, k } = nearest(x, z), out = d - runs[k].half, t = shareOf(z), inside = smooth(-0.02, 0.05, t) * smooth(1.02, 0.93, t)
  // Between the runs the ground stands higher, on a back that rises and sinks.
  const back = smooth(3, 46, out)
  let up = back * (9 + 15 * cloud2(x / 120 + 5, z / 120, 3)) * inside
  up += back * 3.2 * (noise2(x / 23, z / 23) - 0.4) + smooth(0, 9, out) * 0.9 * (noise2(x / 8 + 3, z / 8) - 0.35)
  let rock = 0
  if (k === 1) {
    // The gully is cut into the mountain: banks to ride on, and walls of rock above them.
    const near = out + 3.5 * (cloud2(x / 26, z / 26 + 9, 3) - 0.5), deep = inside * smooth(0.05, 0.14, t) * smooth(0.95, 0.84, t)
    up += deep * (5.5 * smooth(-4, 7, near) ** 1.5 + 13 * smooth(6.5, 13, near) * (0.55 + 0.6 * cloud2(x / 40 + 7, z / 40, 2)))
    rock = Math.max(rock, deep * smooth(6, 8.5, near) * smooth(24, 14, near))
  }
  // Crags stand out of the back here and there.
  const crag = smooth(0.62, 0.72, cloud2(x / 46 + 30, z / 46 + 11, 3)) * smooth(16, 30, out) * inside
  up += crag * 9
  rock = Math.max(rock, crag * 0.9)
  return [y + up, rock]
}

export function mountain() {
  const heights = new Float32Array(nx * nz), rocky = new Float32Array(nx * nz)
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    const x = i * step - halfX, z = j * step - halfZ, [y, rock] = land(x, z), { d, k } = nearest(x, z), out = d - runs[k].half
    // A run is flat from side to side, with a little swell, and a bank where the machine has turned.
    const flat = fallOf(k, z) + 0.35 * Math.sin(z / 17 + k * 2) * smooth(0.04, 0.1, shareOf(z)) * smooth(0.97, 0.9, shareOf(z)) + 0.55 * Math.exp(-(((out - 0.6) / 1.7) ** 2))
    heights[j * nx + i] = mix(flat, y, smooth(-1.5, k === 1 ? 5 : 9, out))
    rocky[j * nx + i] = rock * smooth(1, 5, out)
  }
  const at = (list, x, z) => {
    const u = clamp((x + halfX) / step, 0, nx - 1.001), v = clamp((z + halfZ) / step, 0, nz - 1.001), i = Math.floor(u), j = Math.floor(v), a = u - i, b = v - j
    return mix(mix(list[j * nx + i], list[j * nx + i + 1], a), mix(list[(j + 1) * nx + i], list[(j + 1) * nx + i + 1], a), b)
  }
  const height = (x, z) => at(heights, x, z)
  for (let j = 1; j < nz - 1; j++) for (let i = 1; i < nx - 1; i++) {
    const o = j * nx + i, dx = (heights[o + 1] - heights[o - 1]) / (2 * step), dz = (heights[o + nx] - heights[o - nx]) / (2 * step)
    // No snow holds on a wall.
    rocky[o] = Math.max(rocky[o] * smooth(0.55, 0.95, Math.hypot(dx, dz)), smooth(1.0, 1.5, Math.hypot(dx, dz)))
  }
  /** How much of the sky a place sees, from eight sides. */
  const seen = (x, z) => {
    const y = height(x, z) + 0.3
    let sum = 0
    for (let k = 0; k < 8; k++) {
      const a = (k * Math.PI) / 4, c = Math.cos(a), s = Math.sin(a)
      let high = 0
      for (const d of [6, 12, 21, 36]) high = Math.max(high, (height(x + c * d, z + s * d) - y) / d)
      sum += 1 - high / Math.hypot(1, high)
    }
    return sum / 8
  }
  const clear = new Float32Array(nx * nz)
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) clear[j * nx + i] = seen(i * step - halfX, j * step - halfZ)
  // Lamps stand beside the last run. Their light lies on the snow in pools.
  const lit = lamps().map((l) => ({ ...l, y: height(l.x, l.z) + 9 }))
  const glow = (x, z) => {
    let sum = 0
    for (const l of lit) {
      const dx = x - l.ax, dz = z - l.az, d = (dx * dx + dz * dz) / 150
      if (d < 7) sum += Math.exp(-d) + 0.22 * Math.exp(-d / 3)
    }
    return sum
  }
  const px = 194, tiles = []
  for (let b = 0; b < along; b++) for (let a = 0; a < across; a++) {
    const own = []
    for (let j = 0; j <= cells; j++) for (let i = 0; i <= cells; i++) own.push(heights[(b * cells + j) * nx + a * cells + i])
    const y = Math.round((Math.min(...own) + Math.max(...own)) / 2)
    const rgba = new Uint8Array(px * px * 4)
    for (let j = 0; j < px; j++) for (let i = 0; i < px; i++) {
      const x = a * span - halfX + ((i - 0.5) / (px - 2)) * span, z = b * span - halfZ + ((j - 0.5) / (px - 2)) * span, o = (j * px + i) * 4
      rgba[o] = Math.round(clamp((outside(x, z) + 14) / 32) * 255)
      rgba[o + 1] = Math.round(clamp(at(rocky, x, z)) * 255)
      rgba[o + 2] = Math.round(clamp(at(clear, x, z)) * 255)
      rgba[o + 3] = Math.round(clamp(glow(x, z) / 1.6) * 255)
    }
    tiles.push({ x: (a + 0.5) * span - halfX, y, z: (b + 0.5) * span - halfZ, heights: own.map((v) => Math.round((v - y) * 1000) / 1000), map: { width: px, height: px, rgba: base64(rgba), linear: true } })
  }
  return { tiles, height, rock: (x, z) => at(rocky, x, z), lit }
}

/** Summits across the valley: x, z, height, reach, turn. */
const summits = [[-330, -2120, 850, 1240, 0.6], [560, -2420, 760, 1080, 2.1], [-1180, -2260, 800, 1150, 3.4], [1380, -2080, 830, 1150, 1.2], [60, -2520, 640, 900, 4.4]]
/** The range around the mountain, on a coarse net, as four big tiles. Where the mountain itself is, it sinks out of sight. */
export function range() {
  const wide = 5120, size = 512, scale = wide / 2 / size, tiles = [], low = -drop - 34
  const far = (x, z) => {
    const ox = Math.max(0, Math.abs(x) - halfX), oz = Math.max(0, Math.abs(z) - halfZ), d = Math.hypot(ox, oz)
    const slope = land(clamp(x, -halfX, halfX), clamp(z, -halfZ, halfZ))[0]
    // The mountain goes on to both sides and behind the start; before the finish lies the valley.
    const t = clamp((halfZ + 200 - z) / (2 * halfZ)), flank = mix(130 - z * 0.27, low, smooth(0.86, 1.05, t)), behind = smooth(halfZ - 40, halfZ + 900, z)
    const r = Math.hypot(x, z), peaks = 1750 * ridges2(x / 1250 + 3.1, z / 1250 + 7.7, 6) ** 1.15 * smooth(1000, 1950, r + 0.12 * z) + behind * 620 * ridges2(x / 700, z / 700 + 2, 5)
    let horns = 0
    for (const [hx, hz, tall, foot_, twist] of summits) {
      // Faces that meet in ridges, and gullies down each face.
      const dx = x - hx, dz = z - hz, a = Math.atan2(dz, dx) + 0.5 * (cloud2(x / 600 + 9, z / 600, 3) - 0.5), d = Math.hypot(dx, dz) * (1 + 0.20 * Math.cos(a * 4 + twist)) + 210 * (cloud2(x / 230 + twist, z / 230, 4) - 0.5), t = clamp(1 - d / foot_)
      horns = Math.max(horns, tall * (0.7 * t ** 1.35 + 0.3 * t ** 3.2) + smooth(0, 0.3, t) * 190 * (ridges2(x / 330 + twist, z / 330, 5) - 0.35))
    }
    const wild = 120 * (cloud2(x / 420 + 2, z / 420, 4) - 0.42)
    const own = mix(flank + behind * 210 + wild * smooth(0, 300, d), low + wild * 0.2, smooth(500, 1500, Math.max(-z - 300, Math.abs(x) - 500)))
    const inner = Math.min(halfX - Math.abs(x), halfZ - Math.abs(z))
    return inner > 0 ? slope - 3 - 40 * smooth(20, 120, inner) : mix(slope - 1, own + Math.max(peaks, horns), smooth(0, 420, d))
  }
  for (const [a, b] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
    const heights = []
    for (let j = 0; j <= 64; j++) for (let i = 0; i <= 64; i++) heights.push(far((a * wide) / 4 + (i / 64 - 0.5) * (wide / 2), (b * wide) / 4 + (j / 64 - 0.5) * (wide / 2)))
    const y = (Math.min(...heights) + Math.max(...heights)) / 2, tall = Math.max(1, (Math.max(...heights) - y) / 63)
    tiles.push({ x: (a * wide) / 4, y, z: (b * wide) / 4, scale: [scale, tall, scale], terrain: { size, resolution: 64, heights: heights.map((v) => Math.round(((v - y) / tall) * 1000) / 1000) } })
  }
  return tiles
}

/** The line that the grooming machine has taken, for the shader: the middle of the three runs, every 4.5 metres. */
export function lines() {
  const width = 256, rgba = new Uint8Array(width * 4 * 4)
  for (let j = 0; j < 4; j++) for (let i = 0; i < width; i++) {
    const v = Math.round(((middle(runs[Math.min(2, j)], top + 36 - (i / (width - 1)) * 1152) + 300) / 600) * 65535), o = (j * width + i) * 4
    rgba[o] = v >> 8
    rgba[o + 1] = v & 255
    rgba[o + 3] = 255
  }
  return { width, height: 4, rgba: base64(rgba), linear: true }
}

/** Grain of snow, 192 pixels that repeat: slopes in red and green, patches in blue, single crystals in alpha. */
export function grain() {
  const s = 192, tall = new Float32Array(s * s), out = new Uint8Array(s * s * 4)
  for (let j = 0; j < s; j++) for (let i = 0; i < s; i++) {
    const u = i / s, v = j / s
    // Wind has pulled it out in one direction.
    tall[j * s + i] = 0.6 * cloud2(u * 6 + 0.35 * cloud2(u * 4, v * 4, 3, 4), v * 14, 4, 0) * smooth(0, 0.08, Math.min(u, 1 - u)) * smooth(0, 0.08, Math.min(v, 1 - v)) + 0.4 * cloud2(u * 10, v * 10, 5, 10) + 0.12 * noise2(u * 96, v * 96, 96)
  }
  for (let j = 0; j < s; j++) for (let i = 0; i < s; i++) {
    const g = (a, b) => tall[((b + s) % s) * s + ((a + s) % s)], o = (j * s + i) * 4
    out[o] = clamp(0.5 + (g(i + 1, j) - g(i - 1, j)) * 2.4) * 255
    out[o + 1] = clamp(0.5 + (g(i, j + 1) - g(i, j - 1)) * 2.4) * 255
    out[o + 2] = clamp((cloud2((i / s) * 4, (j / s) * 4, 6, 4) - 0.22) * 1.8) * 255
    out[o + 3] = noise2(i * 7.31 + 0.5, j * 3.77 + 0.5) ** 6 * 255
  }
  return { width: s, height: s, rgba: base64(out), linear: true }
}
export { kickersOf }
