import { base64 } from './bytes.mjs'

// Sounds made of noise and waves. A loop joins its own beginning.
export const rate = 22050
/** Samples from -1 to 1 as a sound file of 16 bits. With `share` 2 only every second one is kept, which is enough for a deep sound. */
export function wav(all, loud, share = 1) {
  const samples = share === 1 ? all : Array.from({ length: Math.floor(all.length / share) }, (_, i) => all.slice(i * share, (i + 1) * share).reduce((s, v) => s + v, 0) / share)
  const peak = samples.reduce((m, v) => Math.max(m, Math.abs(v)), 1e-6),
    out = new DataView(new ArrayBuffer(44 + samples.length * 2)),
    word = (text, at) => [...text].forEach((c, i) => out.setUint8(at + i, c.charCodeAt(0)))
  word('RIFF', 0)
  out.setUint32(4, 36 + samples.length * 2, true)
  word('WAVEfmt ', 8)
  out.setUint32(16, 16, true)
  out.setUint16(20, 1, true)
  out.setUint16(22, 1, true)
  out.setUint32(24, rate / share, true)
  out.setUint32(28, (rate / share) * 2, true)
  out.setUint16(32, 2, true)
  out.setUint16(34, 16, true)
  word('data', 36)
  out.setUint32(40, samples.length * 2, true)
  samples.forEach((v, i) => out.setInt16(44 + i * 2, Math.round((v / peak) * loud * 32000), true))
  return 'data:audio/wav;base64,' + base64(new Uint8Array(out.buffer))
}
export function random(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
export const white = (n, seed) => {
  const r = random(seed)
  return Float32Array.from({ length: n }, () => r() * 2 - 1)
}
/** What is left of a sound between two pitches. A loop goes round twice, so that it has no seam. */
export function band(input, low, high, loop = true) {
  const n = input.length, out = new Float32Array(n)
  const a = 1 - Math.exp((-2 * Math.PI * high) / rate), b = 1 - Math.exp((-2 * Math.PI * low) / rate)
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0
  for (let k = 0; k < (loop ? 2 * n : n); k++) {
    x1 += (input[k % n] - x1) * a
    x2 += (x1 - x2) * a
    y1 += (x2 - y1) * b
    y2 += (y1 - y2) * b
    out[k % n] = x2 - y1 - (y1 - y2) * 0.5
  }
  return out
}
/** A slow wander from 0 to 1 that ends where it began. */
export function wander(n, steps, seed) {
  const r = random(seed), points = Array.from({ length: steps }, r)
  return (i) => {
    const x = (i / n) * steps, k = Math.floor(x), t = x - k, e = t * t * (3 - 2 * t)
    return points[k % steps] + (points[(k + 1) % steps] - points[k % steps]) * e
  }
}
export const seconds = (s) => Math.round(s * rate)
export const mix = (n, fn) => Array.from({ length: n }, (_, i) => fn(i, i / rate))
