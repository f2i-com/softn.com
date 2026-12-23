// Numbers that look like nature and are the same every time.
export const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v))
export const mix = (a, b, t) => a + (b - a) * t
export const smooth = (a, b, v) => {
  const t = clamp((v - a) / (b - a))
  return t * t * (3 - 2 * t)
}
export const blend = (a, b, t) => a.map((v, k) => v + (b[k] - v) * t)
export function random(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
export const hash = (x, y = 0, z = 0) => {
  let n = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(z, 1274126177)
  n = Math.imul(n ^ (n >>> 13), 1274126177)
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296
}
const ease = (t) => t * t * t * (t * (t * 6 - 15) + 10)
/** From 0 to 1. With `wrap` it repeats after that many steps. */
export function noise2(x, y, wrap = 0) {
  const i = Math.floor(x), j = Math.floor(y), u = ease(x - i), v = ease(y - j)
  const w = wrap ? (n) => ((n % wrap) + wrap) % wrap : (n) => n
  const top = mix(hash(w(i), w(j)), hash(w(i + 1), w(j)), u), low = mix(hash(w(i), w(j + 1)), hash(w(i + 1), w(j + 1)), u)
  return mix(top, low, v)
}
export function noise3(x, y, z) {
  const i = Math.floor(x), j = Math.floor(y), k = Math.floor(z), u = ease(x - i), v = ease(y - j), w = ease(z - k)
  const line = (b, c) => mix(hash(i, b, c), hash(i + 1, b, c), u), plane = (c) => mix(line(j, c), line(j + 1, c), v)
  return mix(plane(k), plane(k + 1), w)
}
/** Several sizes of noise together, from 0 to 1. */
export function cloud2(x, y, steps = 5, wrap = 0) {
  let sum = 0, size = 0.5, total = 0
  for (let i = 0; i < steps; i++) {
    sum += noise2(x + i * 17.3 * (wrap ? 0 : 1), y + i * 9.1 * (wrap ? 0 : 1), wrap) * size
    total += size
    size *= 0.5
    x *= 2
    y *= 2
    wrap *= 2
  }
  return sum / total
}
export function cloud3(x, y, z, steps = 4) {
  let sum = 0, size = 0.5, total = 0
  for (let i = 0; i < steps; i++) {
    sum += noise3(x + i * 7.7, y + i * 3.1, z + i * 5.3) * size
    total += size
    size *= 0.5
    x *= 2
    y *= 2
    z *= 2
  }
  return sum / total
}
/** Ridges with smaller ones on their sides, from 0 to about 1. */
export function ridges2(x, y, steps = 5) {
  let sum = 0, size = 0.55, before = 1
  for (let i = 0; i < steps; i++) {
    const n = (1 - Math.abs(noise2(x, y) * 2 - 1)) ** 2
    sum += n * size * before
    before = clamp(n * 1.6)
    size *= 0.5
    ;[x, y] = [x * 1.75 + y * 1.1 + 13.7, y * 1.75 - x * 1.1 + 5.1]
  }
  return sum
}
