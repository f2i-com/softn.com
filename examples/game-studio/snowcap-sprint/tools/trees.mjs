// Spruces and larches under snow. Each branch is a bent leaf of needles with snow on top of it.
import { linear, writeGltf } from '../../arcade/tools/gltf.mjs'
import { blend, clamp, mix, random, smooth } from '../../arcade/tools/noise.mjs'
import { material } from '../../arcade/tools/solid.mjs'

const leafy = { ...material('Needles', { rough: 0.95 }), doubleSided: true }, unit = (v) => {
  const l = Math.hypot(...v) || 1
  return v.map((n) => n / l)
}
/** `rows` of `many` branches. `load` is how much snow lies on them. Far away, `rough` ones with fewer corners do. */
export function spruce(seed, { tall = 11, wide = 2.5, rows = 15, many = 9, load = 0.75, rough = false } = {}) {
  const r = random(seed), positions = [], normals = [], colors = [], index = []
  const green = linear('#2a4030'), deep = linear('#0c1511'), snow = linear('#eef3f8'), bark = linear('#4a3a2f')
  const corner = (p, n, c) => {
    positions.push(...p)
    normals.push(...unit(n))
    colors.push(...c, 1)
    return positions.length / 3 - 1
  }
  // The trunk shows below the lowest branches.
  const around = rough ? 4 : 7
  for (let j = 0; j < 2; j++) for (let i = 0; i <= around; i++) {
    const a = (i / around) * 6.2832, w = j ? 0.05 : 0.17 * (tall / 11)
    corner([Math.cos(a) * w, j ? tall * 0.9 : -0.5, Math.sin(a) * w], [Math.cos(a), 0, Math.sin(a)], blend(bark, deep, j ? 1 : 0.2))
    if (!j && i < around) index.push(i, i + around + 1, i + 1, i + 1, i + around + 1, i + around + 2)
  }
  for (let q = 0; q < rows; q++) {
    const t = q / (rows - 1), y = mix(tall * 0.13, tall * 0.965, t ** 0.92), reach = wide * (1 - t) ** 0.78 * (0.82 + r() * 0.36) + 0.24, n = Math.max(rough ? 3 : 4, Math.round(many * (0.55 + 0.45 * (1 - t))))
    const shift = r() * 6.283
    for (let i = 0; i < n; i++) {
      const a = shift + ((i + (r() - 0.5) * 0.5) / n) * 6.2832, long = reach * (0.78 + r() * 0.42), c = Math.cos(a), s = Math.sin(a), hang = mix(0.5, 0.2, t) + r() * 0.16, broad = Math.min(0.62, (2.9 * long) / n) * (rough ? 1.35 : 1)
      const steps = rough ? 2 : 7, first = positions.length / 3, heavy = load * (0.65 + r() * 0.7)
      for (let k = 0; k <= steps; k++) {
        const u = k / steps, out = long * (0.06 + 0.94 * u), down = -hang * long * u * u * 1.25 + 0.10 * long * u * (1 - u) + (u === 1 ? 0.05 * long : 0)
        // Twigs stand out to both sides, longest in the middle.
        const w = broad * (k === steps ? 0.06 : rough ? [0.42, 1][k] : (k % 2 ? 1.12 : 0.5) * Math.sin(Math.PI * Math.min(1, 0.16 + u * 0.86)) ** 0.7), sag = (rough ? 0.34 : 0.42) * w
        const white = clamp(heavy * (0.35 + 0.8 * u) * smooth(-0.1, 0.4, u + r() * 0.2))
        for (const m of [-1, 0, 1]) {
          // Lit like a cone, a little like a branch.
          const jag = k && k < steps ? 0.75 + r() * 0.5 : 1, x = c * out - s * m * w * jag, z = s * out + c * m * w * jag, up = y + down - (m ? sag : 0)
          const tone = blend(blend(deep, green, 0.25 + 0.75 * u), snow, m ? white * white * 0.22 : white * 0.86)
          corner([x, up, z], [c * 0.8 - s * m * 0.45, 0.75, s * 0.8 + c * m * 0.45], tone)
        }
        if (k < steps) for (const m of [0, 1]) {
          const p = first + k * 3 + m
          index.push(p, p + 1, p + 3, p + 1, p + 4, p + 3)
        }
      }
    }
  }
  // The tip.
  const base = corner([0, tall, 0], [0, 1, 0], snow)
  for (let i = 0; i < 4; i++) corner([Math.cos(i * 1.5708) * 0.12, tall - 0.85, Math.sin(i * 1.5708) * 0.12], [Math.cos(i * 1.5708), 0.6, Math.sin(i * 1.5708)], blend(green, snow, load * 0.8))
  for (let i = 0; i < 4; i++) index.push(base, base + 1 + ((i + 1) % 4), base + 1 + i)
  return writeGltf([{ positions, normals, colors, index, material: leafy }])
}
/** How many triangles a model has, to keep an eye on it. */
export const triangles = (made) => made.index?.length / 3
