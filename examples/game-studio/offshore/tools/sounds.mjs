import { base64 } from './bytes.mjs'

// The sea, made of noise. Every loop joins its own beginning.
const rate = 22050
function wav(samples, loud) {
  const peak = samples.reduce((m, v) => Math.max(m, Math.abs(v)), 1e-6),
    out = new DataView(new ArrayBuffer(44 + samples.length * 2)),
    word = (text, at) => [...text].forEach((c, i) => out.setUint8(at + i, c.charCodeAt(0)))
  word('RIFF', 0)
  out.setUint32(4, 36 + samples.length * 2, true)
  word('WAVEfmt ', 8)
  out.setUint32(16, 16, true)
  out.setUint16(20, 1, true)
  out.setUint16(22, 1, true)
  out.setUint32(24, rate, true)
  out.setUint32(28, rate * 2, true)
  out.setUint16(32, 2, true)
  out.setUint16(34, 16, true)
  word('data', 36)
  out.setUint32(40, samples.length * 2, true)
  samples.forEach((v, i) => out.setInt16(44 + i * 2, Math.round((v / peak) * loud * 32000), true))
  return 'data:audio/wav;base64,' + base64(new Uint8Array(out.buffer))
}
function random(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
const white = (n, seed) => {
  const r = random(seed)
  return Float32Array.from({ length: n }, () => r() * 2 - 1)
}
/** What is left of a sound between two pitches. A loop goes round twice, so that it has no seam. */
function band(input, low, high, loop = true) {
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
function wander(n, steps, seed) {
  const r = random(seed), points = Array.from({ length: steps }, r)
  return (i) => {
    const x = (i / n) * steps, k = Math.floor(x), t = x - k, e = t * t * (3 - 2 * t)
    return points[k % steps] + (points[(k + 1) % steps] - points[k % steps]) * e
  }
}
const seconds = (s) => Math.round(s * rate)
const mix = (n, fn) => Array.from({ length: n }, (_, i) => fn(i, i / rate))

export function soundBank() {
  const bank = {}
  {
    const n = seconds(6), deep = band(white(n, 1), 70, 420), wash = band(white(n, 2), 700, 3600), a = wander(n, 5, 3), b = wander(n, 7, 4)
    bank.sea = wav(mix(n, (i) => deep[i] * (0.8 + 0.7 * a(i)) + wash[i] * (0.12 + 0.36 * b(i) ** 2)), 0.6)
  }
  {
    const n = seconds(5), low = band(white(n, 11), 35, 190), mid = band(white(n, 12), 240, 1500), top = band(white(n, 13), 2400, 8500), a = wander(n, 22, 14), b = wander(n, 60, 15), c = wander(n, 9, 16)
    bank.roar = wav(mix(n, (i) => low[i] * (2.6 + 1.6 * a(i)) + mid[i] * (0.6 + 0.6 * c(i)) + top[i] * (0.15 + 0.4 * b(i) ** 2)), 0.85)
  }
  {
    // A hollow space answers in a few pitches only.
    const n = seconds(4), source = band(white(n, 21), 90, 2400), out = new Float32Array(n)
    for (const [pitch, share, ring] of [[118, 1, 0.9965], [214, 0.8, 0.996], [352, 0.55, 0.995], [590, 0.3, 0.993]]) {
      let p = 0, q = 0
      const c = 2 * ring * Math.cos((2 * Math.PI * pitch) / rate)
      for (let k = 0; k < 2 * n; k++) {
        const v = source[k % n] * (1 - ring) * 6 + c * p - ring * ring * q
        q = p
        p = v
        if (k >= n) out[k - n] += v * share
      }
    }
    const hiss = band(white(n, 22), 2600, 7000), a = wander(n, 18, 23)
    bank.tube = wav(mix(n, (i) => out[i] + hiss[i] * 0.1 * a(i)), 0.75)
  }
  {
    const n = seconds(3), hiss = band(white(n, 31), 1300, 7800), low = band(white(n, 32), 160, 700), a = wander(n, 66, 33), b = wander(n, 11, 34)
    bank.board = wav(mix(n, (i) => hiss[i] * (0.45 + 0.55 * a(i)) * (0.7 + 0.3 * b(i)) + low[i] * 0.7 * a(i)), 0.55)
  }
  const burst = (name, long, seed, loud, fn) => {
    const n = seconds(long), noise = [band(white(n, seed), 40, 220, false), band(white(n, seed + 1), 300, 1600, false), band(white(n, seed + 2), 1800, 9000, false)]
    const end = seconds(0.05)
    bank[name] = wav(mix(n, (i, t) => fn(t, noise[0][i], noise[1][i], noise[2][i]) * Math.min(1, i / 90, (n - i) / end)), loud)
  }
  burst('carve', 1, 41, 0.8, (t, low, mid, top) => {
    const e = Math.min(1, t / 0.09) * Math.exp(-t * 3.6)
    return e * (top * 1.1 + mid * 0.9 * Math.exp(-t * 2)) + low * 0.8 * Math.exp(-t * 7)
  })
  burst('splash', 1.1, 51, 0.8, (t, low, mid, top) => low * 3 * Math.exp(-t * 9) + mid * 1.4 * Math.exp(-t * 5) + top * 0.8 * Math.min(1, t / 0.03) * Math.exp(-t * 4.2))
  burst('crash', 2.6, 61, 0.95, (t, low, mid, top) => low * 4.6 * Math.exp(-t * 1.5) + mid * 1.6 * Math.exp(-t * 2.4) + top * 0.9 * Math.exp(-t * 3.4))
  {
    // The horn that ends a heat.
    const n = seconds(1.3)
    let y = 0
    bank.horn = wav(mix(n, (i, t) => {
      let v = 0
      for (const f of [233, 294, 349]) {
        const p = (t * f * (1 - 0.012 * Math.exp(-t * 18))) % 1
        v += p * 2 - 1
      }
      y += (v - y) * 0.24
      return y * Math.min(1, t / 0.02, Math.max(0, (1.3 - t) / 0.16))
    }), 0.5)
  }
  return bank
}
