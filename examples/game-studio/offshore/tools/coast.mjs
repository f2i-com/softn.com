// Land on the horizon: ridges, gullies, green slopes and cliffs where the sea has cut them.
import { linear, writeGltf } from '../../arcade/tools/gltf.mjs'

const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v))
const smooth = (a, b, v) => {
  const t = clamp((v - a) / (b - a))
  return t * t * (3 - 2 * t)
}
const hash = (x, y) => {
  let n = Math.imul(x, 374761393) + Math.imul(y, 668265263)
  n = Math.imul(n ^ (n >>> 13), 1274126177)
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296
}
function noise(x, y) {
  const i = Math.floor(x), j = Math.floor(y), a = x - i, b = y - j, u = a * a * (3 - 2 * a), v = b * b * (3 - 2 * b)
  const top = hash(i, j) + (hash(i + 1, j) - hash(i, j)) * u,
    low = hash(i, j + 1) + (hash(i + 1, j + 1) - hash(i, j + 1)) * u
  return top + (low - top) * v
}
/** Sharp ridges with fine ones on their sides. */
function ridges(x, y) {
  let sum = 0, size = 0.5, before = 1
  for (let i = 0; i < 6; i++) {
    const n = (1 - Math.abs(noise(x, y) * 2 - 1)) ** 2
    sum += n * size * before
    before = clamp(n * 1.6)
    size *= 0.52
    ;[x, y] = [x * 1.75 + y * 1.1 + 13.7, y * 1.75 - x * 1.1 + 5.1]
  }
  return sum
}
function land({ wide, deep, across, along, height, seed }) {
  const positions = [], normals = [], colors = [], index = []
  const at = (u, v) => {
    const x = (u - 0.5) * wide, z = (v - 0.5) * deep
    const y = height(u, v, ridges(x / 210 + seed, z / 210 + seed * 0.7), noise(x / 37, z / 37))
    return [x, y, z]
  }
  const grass = linear('#41592c'), bush = linear('#233a1f'), rock = linear('#5f5143'), pale = linear('#86745d'), sand = linear('#ab956f')
  for (let j = 0; j <= along; j++) for (let i = 0; i <= across; i++) {
    const u = i / across, v = j / along, p = at(u, v), e = 0.5 / across, f = 0.5 / along
    const a = at(u + e, v), b = at(u - e, v), c = at(u, v + f), d = at(u, v - f)
    const n = [(b[1] - a[1]) / (a[0] - b[0]), 1, (d[1] - c[1]) / (c[2] - d[2])], l = Math.hypot(...n)
    positions.push(...p)
    normals.push(...n.map((k) => k / l))
    const steep = 1 - 1 / l, patch = noise(p[0] / 23 + 9, p[2] / 23)
    let colour = grass.map((k, q) => k + (bush[q] - k) * smooth(0.35, 0.7, patch))
    const stone = rock.map((k, q) => k + (pale[q] - k) * noise(p[0] / 60, p[1] / 5))
    colour = colour.map((k, q) => k + (stone[q] - k) * clamp(smooth(0.3, 0.5, steep) + smooth(16, 7, p[1])))
    colour = colour.map((k, q) => k + (sand[q] - k) * smooth(7, 3.5, p[1]) * smooth(0.3, 0.1, steep))
    colors.push(...colour, 1)
  }
  // What is deep under the sea is left out.
  for (let j = 0; j < along; j++) for (let i = 0; i < across; i++) {
    const k = j * (across + 1) + i, m = k + across + 1
    if ([k, k + 1, m, m + 1].some((n) => positions[n * 3 + 1] > -6)) index.push(k, m, k + 1, k + 1, m, m + 1)
  }
  return writeGltf([{ positions, normals, colors, index, material: { name: 'Land', pbrMetallicRoughness: { baseColorFactor: [1, 1, 1, 1], metallicFactor: 0, roughnessFactor: 0.95 } } }])
}
/** A long cape that runs out into the sea and ends in a cliff and two stacks of rock. */
export const headland = () => land({
  wide: 620, deep: 1150, across: 92, along: 170, seed: 3.1,
  height: (u, v, ridge, small) => {
    const out = smooth(0.02, 0.42, v), side = 1 - Math.abs(u - 0.52 - 0.1 * Math.sin(v * 7)) / (0.2 + 0.28 * out)
    // The land goes under the sea before the model ends.
    const shore = smooth(0, 0.07, Math.min(u, 1 - u)) * smooth(0, 0.02, v) * smooth(1, 0.93, v)
    const body = shore * smooth(0, 0.34, side) * (24 + 150 * out ** 1.4) * (0.42 + 0.95 * ridge)
    const rock = (cu, cv, ru, rv) => Math.exp(-((((u - cu) / ru) ** 2 + ((v - cv) / rv) ** 2) ** 2)),
      stacks = 34 * rock(0.46, 0.028, 0.02, 0.012) + 22 * rock(0.55, 0.052, 0.014, 0.008)
    return -9 + (body + stacks) * (side > 0 || stacks > 1 ? 1 : 0) + small * 5 * shore * smooth(0, 0.3, side)
  },
})
export const island = () => land({
  wide: 700, deep: 420, across: 110, along: 66, seed: 8.6,
  height: (u, v, ridge, small) => {
    const r = Math.hypot((u - 0.5) * 2, (v - 0.5) * 2 + 0.12 * Math.sin(u * 9)), side = smooth(1, 0.62, r)
    return -9 + side * (18 + 118 * Math.exp(-((r / 0.62) ** 2))) * (0.45 + 0.9 * ridge) + small * 4 * side
  },
})
