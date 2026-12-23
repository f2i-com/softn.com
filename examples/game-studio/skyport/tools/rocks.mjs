// Spires of rock that stand in the clouds, and the mountains far away.
import { linear, writeGltf } from '../../arcade/tools/gltf.mjs'
import { clamp, cloud2, cloud3, mix, noise3, ridges2, smooth } from '../../arcade/tools/noise.mjs'
import { material, solid } from '../../arcade/tools/solid.mjs'

const { abs, cos, hypot, max, sign, sin, PI } = Math
/** The game draws rocks with its own shader. These colours are what one sees of them in the editor. */
const tones = ['#7d746a', '#a0968a', '#4f6d2c'].map((t) => linear(t))
const paint = (p) => (p[1] > -0.12 ? tones[2] : tones[0].map((v, k) => mix(v, tones[1][k], noise3(p[0] * 0.2, p[1] * 1.1, p[2] * 0.2))))
/** A spire `w` wide with a flat top at 0, where one can stand. Its sides are steep as far as somebody can reach. */
export function rock(w, seed) {
  const s = solid(), stone = material('stone', { rough: 0.9 }), around = Math.round(70 + w * 4), deep = 62, front = 1.25, back = -8 - w * 0.12, mz = (front + back) / 2, rz = (front - back) / 2, rx = w / 2
  /** The outline of the top, as a direction from the middle. */
  const rim = (u) => {
    const a = u * 2 * PI, c = cos(a), q = sin(a), e = 0.28
    return [sign(c) * abs(c) ** e * rx, sign(q) * abs(q) ** e * rz, c, q]
  }
  const at = (u, v) => {
    const y = -deep * v ** 1.7, [x, z, c] = rim(u), near = smooth(3.4, 1.2, abs(z + mz)) * smooth(0.6, 0.95, abs(c)), l = hypot(x, z) || 1
    // Layers of stone, and clefts from top to bottom.
    const layer = noise3(x * 0.16 + seed, y * 0.75, z * 0.16) - 0.5, big = cloud3(x * 0.13 + seed * 3, y * 0.07, z * 0.13 + 9, 4) - 0.5, cleft = ridges2(u * around * 0.12 + seed, y * 0.035 + 3, 3)
    const free = smooth(-0.1, -5, y), way = layer * mix(0.5, 1.5, free) + big * 7 * free - cleft * mix(0.35, 2.2, free) + free * (-y) * 0.17 + 0.5 * smooth(0, -1.2, y) * (1 - near)
    const out = mix(way, clamp(way, -0.16, 0.07), near * smooth(-9, -5, y))
    const lift = 0.16 * (cloud2(x * 0.6 + seed, z * 0.6, 3) - 0.5) * smooth(0.0, 0.01, v) * smooth(0.08, 0.02, v)
    return [x + (x / l) * out, y + lift, z + mz + (z / l) * out]
  }
  const e = 0.004
  s.sheet(stone, paint, around, 58, (u, v) => at(1 - (u % 1), v), (u, v) => {
    const p = (a, b) => at(((1 - (u % 1) + a) % 1 + 1) % 1, clamp(v + b)), a = p(e, 0), b = p(-e, 0), c = p(0, e * 1.5), d = p(0, -e * 1.5), g = a.map((n, k) => n - b[k]), h = d.map((n, k) => n - c[k])
    const n = [g[1] * h[2] - g[2] * h[1], g[2] * h[0] - g[0] * h[2], g[0] * h[1] - g[1] * h[0]], l = hypot(...n) || 1
    return n.map((k) => -k / l)
  })
  // The top, from the rim to the middle, with small bumps away from where one walks.
  const hill = (x, z, v) => max(0, (cloud2(x * 0.5 + seed, z * 0.5, 3) - 0.42) * 1.3 * smooth(-1.7, -4, z)) * smooth(0, 0.12, v), place = (u, v) => {
    const [x, , z] = at((1 - u) % 1, 0), k = 1 - v
    return [x * k, (z - mz) * k + mz]
  }
  s.sheet(stone, tones[2], around, 10, (u, v) => {
    const [x, z] = place(u, v)
    return [x, hill(x, z, v), z]
  }, (u, v) => {
    const [x, z] = place(u, v), g = [hill(x - 0.2, z, v) - hill(x + 0.2, z, v), 0.4, hill(x, z - 0.2, v) - hill(x, z + 0.2, v)], l = hypot(...g)
    return g.map((n) => n / l)
  })
  return s.gltf()
}
/** A mountain far away, one unit high, that stands in the clouds. */
export function peak(seed) {
  const n = 90, positions = [], index = [], f = (x, z) => {
    const r = hypot(x, z * 1.15), rough = ridges2(x * 1.7 + seed * 5.1, z * 1.7 + seed * 2.7, 6)
    return max(-0.2, (1 - r) ** 1.25 * 0.86 * (0.62 + 0.62 * rough) + (r < 1 ? 0.12 * (rough - 0.5) * (1 - r) : 0) - 0.06)
  }
  for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) {
    const x = (i / n) * 2 - 1, z = (j / n) * 2 - 1
    positions.push(x, hypot(x, z * 1.15) < 1 ? f(x, z) : -0.2, z)
    if (i < n && j < n) {
      const k = j * (n + 1) + i
      index.push(k, k + n + 1, k + 1, k + 1, k + n + 1, k + n + 2)
    }
  }
  const normals = [], colors = [], snow = linear('#eef3fa'), grey = linear('#5e6370'), brown = linear('#4a4644'), e = 0.012
  for (let i = 0; i < positions.length; i += 3) {
    const [x, y, z] = positions.slice(i, i + 3), g = [f(x - e, z) - f(x + e, z), 2 * e, f(x, z - e) - f(x, z + e)], l = hypot(...g)
    normals.push(...g.map((v) => v / l))
    const t = smooth(0.34, 0.6, g[1] / l + (y - 0.3) * 0.7 + (cloud2(x * 9, z * 9, 3) - 0.5) * 0.3), base = grey.map((v, k) => mix(v, brown[k], cloud2(x * 5 + 3, y * 9, 3)))
    colors.push(...base.map((v, k) => mix(v, snow[k], t)), 1)
  }
  return writeGltf([{ positions, normals, colors, index, material: { name: 'far', pbrMetallicRoughness: { baseColorFactor: [1, 1, 1, 1], metallicFactor: 0, roughnessFactor: 0.9 } } }])
}
