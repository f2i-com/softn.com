// The pictures of the sea, worked out once while the game is built.
import { base64 } from '../../arcade/tools/bytes.mjs'
import { columns, firstPhase, lastPhase, reachArc, reachY, reachZ, rows, waveTable } from '../src/profile.js'

const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v))
const random = (seed) => () => {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
  return seed / 4294967296
}
const image = (width, height, bytes) => ({ width, height, linear: true, rgba: base64(bytes) })

/** Upper half: where the surface is, z and y in 16 bits each. Lower half: its length in
 * 16 bits, how open it is to the sky, and how much water the sun behind it shines through. */
export function waveImage() {
  const table = waveTable(),
    bytes = new Uint8Array(columns * rows * 2 * 4)
  const wide = (i, v, reach) => {
    const n = Math.round(clamp((v + reach) / (2 * reach)) * 65535)
    bytes[i] = n >> 8
    bytes[i + 1] = n & 255
  }
  const slope = (28 * Math.PI) / 180,
    toSun = [-Math.cos(slope), Math.sin(slope)]
  for (let r = 0; r < rows; r++) {
    const at = (c) => [table[(r * columns + c) * 3], table[(r * columns + c) * 3 + 1]]
    const line = Array.from({ length: columns }, (_, c) => at(c))
    /** All the water that a ray passes on its way out. */
    const wet = (p, d, skip, inside) => {
      const at = []
      for (let c = 0; c < columns - 1; c++) {
        if (Math.abs(c - skip) < 2 || c + 1 === skip) continue
        const a = line[c],
          e = [line[c + 1][0] - a[0], line[c + 1][1] - a[1]],
          cross = d[0] * e[1] - d[1] * e[0]
        if (Math.abs(cross) < 1e-9) continue
        const w = [a[0] - p[0], a[1] - p[1]],
          t = (w[0] * e[1] - w[1] * e[0]) / cross,
          u = (w[0] * d[1] - w[1] * d[0]) / cross
        if (t > 0.004 && u >= 0 && u < 1) at.push(t)
      }
      at.sort((m, n) => m - n)
      let sum = 0,
        from = 0,
        under = inside
      for (const t of at) {
        if (under) sum += t - from
        from = t
        under = !under
      }
      return sum
    }
    /** Distance to the next surface along a ray, or infinity. */
    const hit = (p, d, skip) => {
      let near = Infinity
      for (let c = 0; c < columns - 1; c++) {
        if (Math.abs(c - skip) < 2 || c + 1 === skip) continue
        const a = line[c],
          e = [line[c + 1][0] - a[0], line[c + 1][1] - a[1]]
        const cross = d[0] * e[1] - d[1] * e[0]
        if (Math.abs(cross) < 1e-9) continue
        const w = [a[0] - p[0], a[1] - p[1]]
        const t = (w[0] * e[1] - w[1] * e[0]) / cross,
          u = (w[0] * d[1] - w[1] * d[0]) / cross
        if (t > 0.004 && u >= 0 && u <= 1 && t < near) near = t
      }
      return near
    }
    const open = [],
      thick = []
    for (let c = 0; c < columns; c++) {
      const p = line[c],
        a = line[Math.max(0, c - 1)],
        b = line[Math.min(columns - 1, c + 1)]
      const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1,
        n = [-(b[1] - a[1]) / l, (b[0] - a[0]) / l]
      let sum = 0,
        free = 0
      for (let k = 0; k < 32; k++) {
        const t = ((k + 0.5) / 32 - 0.5) * Math.PI,
          d = [n[0] * Math.cos(t) - n[1] * Math.sin(t), n[1] * Math.cos(t) + n[0] * Math.sin(t)]
        const weight = Math.cos(t)
        sum += weight
        if (d[1] > -0.35 && hit(p, d, c) > 9) free += weight * clamp(0.6 + d[1])
      }
      open.push(clamp(free / sum))
      const inside = n[0] * toSun[0] + n[1] * toSun[1] < 0
      // Nothing shines through where the sun stands in front: that is as good as deep water.
      // The ceiling of a tube has the sky behind it, and only the lip in between.
      const ceiling = !inside && hit(p, toSun, c) < Infinity
      thick.push(inside ? Math.min(2, wet(p, toSun, c, true)) : ceiling ? Math.min(2, 0.2 + 2.5 * hit(p, [-n[0], -n[1]], c)) : 2)
    }
    const soft = (list) => list.map((_, c) => {
      let sum = 0,
        n = 0
      for (let k = -3; k <= 3; k++) if (list[c + k] !== undefined) {
        sum += list[c + k] * (4 - Math.abs(k))
        n += 4 - Math.abs(k)
      }
      return sum / n
    })
    const openly = soft(open),
      thickly = soft(thick)
    for (let c = 0; c < columns; c++) {
      const i = (r * columns + c) * 3,
        top = (r * columns + c) * 4,
        low = top + columns * rows * 4
      wide(top, table[i], reachZ)
      wide(top + 2, table[i + 1], reachY)
      wide(low, table[i + 2], reachArc)
      bytes[low + 2] = Math.round(openly[c] * 255)
      bytes[low + 3] = Math.round(clamp(thickly[c] / 2) * 255)
    }
  }
  return image(columns, rows * 2, bytes)
}

const size = 512
/** Seamless cells: the distances to the nearest and the second nearest point. */
function cells(count, seed, warp) {
  const next = random(seed),
    points = Array.from({ length: count * count }, (_, i) => [((i % count) + next()) / count, (Math.floor(i / count) + next()) / count])
  const near = new Float32Array(size * size),
    second = new Float32Array(size * size)
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const k = y * size + x
    const u = (((x / size + (warp ? warp[k * 2] : 0)) % 1) + 1) % 1,
      v = (((y / size + (warp ? warp[k * 2 + 1] : 0)) % 1) + 1) % 1
    const cx = Math.floor(u * count),
      cy = Math.floor(v * count)
    let a = 9,
      b = 9
    for (let j = -2; j <= 2; j++) for (let i = -2; i <= 2; i++) {
      const px = cx + i,
        py = cy + j
      const p = points[((py + count) % count) * count + ((px + count) % count)]
      const dx = p[0] + Math.floor(px / count) - u,
        dy = p[1] + Math.floor(py / count) - v
      const d = Math.sqrt(dx * dx + dy * dy) * count
      if (d < a) {
        b = a
        a = d
      }
      else if (d < b) b = d
    }
    near[k] = a
    second[k] = b
  }
  return { near, second }
}
/** Seamless value noise in several octaves, 0 to 1. */
function clouds(first, octaves, seed, gain = 0.5) {
  const out = new Float32Array(size * size)
  let level = 1,
    total = 0
  for (let o = 0; o < octaves; o++, level *= gain) {
    const n = first << o,
      next = random(seed + o * 77),
      grid = Float32Array.from({ length: n * n }, next)
    total += level
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const u = (x / size) * n,
        v = (y / size) * n,
        i = Math.floor(u),
        j = Math.floor(v)
      const s = (u - i) ** 2 * (3 - 2 * (u - i)),
        t = (v - j) ** 2 * (3 - 2 * (v - j))
      const g = (a, b) => grid[(b % n) * n + (a % n)]
      const a = g(i, j),
        b = g(i + 1, j),
        c = g(i, j + 1),
        d = g(i + 1, j + 1)
      out[y * size + x] += level * (a + (b - a) * s + (c + (d - c) * s - a - (b - a) * s) * t)
    }
  }
  return out.map((v) => v / total)
}
/** Spread the values evenly, so that a threshold covers just that part of the picture. */
function even(values) {
  const order = Array.from(values.keys()).sort((a, b) => values[a] - values[b]),
    out = new Float32Array(values.length)
  order.forEach((k, i) => (out[k] = i / (values.length - 1)))
  return out
}
function slopes(height, scale) {
  const out = new Float32Array(size * size * 2)
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const at = (i, j) => height[((y + j + size) % size) * size + ((x + i + size) % size)]
    out[(y * size + x) * 2] = (at(1, 0) - at(-1, 0)) * scale
    out[(y * size + x) * 2 + 1] = (at(0, 1) - at(0, -1)) * scale
  }
  return out
}

/** Ripples: slope in red and green, height in blue. Alpha is the lace that foam leaves behind. */
export function rippleImage() {
  const next = random(11),
    height = new Float32Array(size * size)
  // Wind sea: many waves of whole numbers per tile, most of them down the wind.
  const waves = []
  while (waves.length < 190) {
    const k = 3 + 62 * next() ** 1.5,
      turn = (next() + next() + next() - 1.5) * 1.25
    const kx = Math.round(k * Math.sin(turn)),
      ky = Math.round(k * Math.cos(turn)),
      l = Math.hypot(kx, ky)
    if (l < 2) continue
    waves.push([kx, ky, next() * Math.PI * 2, 1 / l ** 1.22])
  }
  const sine = new Float32Array(size),
    cosine = new Float32Array(size)
  for (const [kx, ky, shift, level] of waves) {
    for (let i = 0; i < size; i++) {
      sine[i] = Math.sin((i * 2 * Math.PI) / size)
      cosine[i] = Math.cos((i * 2 * Math.PI) / size)
    }
    const a = Math.cos(shift) * level,
      b = Math.sin(shift) * level
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const i = (((kx * x + ky * y) % size) + size) % size
      height[y * size + x] += cosine[i] * a - sine[i] * b
    }
  }
  let most = 0
  for (const h of height) most = Math.max(most, Math.abs(h))
  // Crests are sharper than troughs.
  const water = height.map((h) => 1 - (1 - (h / most + 1) / 2) ** 0.8)
  const slope = slopes(water, 13)

  const drift = clouds(3, 4, 5),
    drift2 = clouds(3, 4, 9),
    warp = new Float32Array(size * size * 2)
  for (let i = 0; i < size * size; i++) {
    warp[i * 2] = (drift[i] - 0.5) * 0.16
    warp[i * 2 + 1] = (drift2[i] - 0.5) * 0.16
  }
  const large = cells(7, 3, warp),
    middle = cells(17, 23, warp),
    fine = cells(52, 41),
    patches = clouds(4, 5, 31)
  const web = new Float32Array(size * size)
  for (let i = 0; i < size * size; i++) {
    const edge = (c, w) => Math.exp(-((c.second[i] - c.near[i]) / w) * 1.4)
    web[i] = 0.62 * edge(large, 0.34) + 0.4 * edge(middle, 0.36) + 0.62 * (patches[i] - 0.5) + 0.15 * (1 - fine.near[i])
  }
  const lace = even(web),
    bytes = new Uint8Array(size * size * 4)
  for (let i = 0; i < size * size; i++) {
    bytes[i * 4] = Math.round(clamp(slope[i * 2] * 0.5 + 0.5) * 255)
    bytes[i * 4 + 1] = Math.round(clamp(slope[i * 2 + 1] * 0.5 + 0.5) * 255)
    bytes[i * 4 + 2] = Math.round(clamp(water[i]) * 255)
    bytes[i * 4 + 3] = Math.round(lace[i] * 255)
  }
  return image(size, size, bytes)
}

/** White water: slope and height of its billows, and small bubbles in alpha. */
export function foamImage() {
  const drift = clouds(4, 4, 105),
    drift2 = clouds(4, 4, 109),
    warp = new Float32Array(size * size * 2)
  for (let i = 0; i < size * size; i++) {
    warp[i * 2] = (drift[i] - 0.5) * 0.1
    warp[i * 2 + 1] = (drift2[i] - 0.5) * 0.1
  }
  const height = new Float32Array(size * size)
  let level = 1,
    total = 0
  for (const [count, seed] of [[5, 7], [11, 17], [23, 29], [47, 37], [90, 53]]) {
    const { near } = cells(count, seed, warp)
    for (let i = 0; i < height.length; i++) height[i] += level * Math.max(0, 1 - near[i] * near[i] * 1.15)
    total += level
    level *= 0.56
  }
  const billow = height.map((h) => h / total),
    slope = slopes(billow, 9),
    ranked = Float32Array.from(billow).sort(),
    low = ranked[Math.floor(ranked.length * 0.01)],
    top = ranked[Math.floor(ranked.length * 0.995)]
  const bubbles = cells(70, 61),
    small = cells(125, 67),
    grain = clouds(32, 4, 71)
  const bytes = new Uint8Array(size * size * 4)
  for (let i = 0; i < size * size; i++) {
    bytes[i * 4] = Math.round(clamp(slope[i * 2] * 0.5 + 0.5) * 255)
    bytes[i * 4 + 1] = Math.round(clamp(slope[i * 2 + 1] * 0.5 + 0.5) * 255)
    bytes[i * 4 + 2] = Math.round(clamp((billow[i] - low) / (top - low)) * 255)
    bytes[i * 4 + 3] = Math.round(clamp(0.45 * (1 - bubbles.near[i] * 0.8) + 0.3 * (1 - small.near[i] * 0.8) + 0.45 * grain[i]) * 255)
  }
  return image(size, size, bytes)
}
export const phases = { firstPhase, lastPhase }
