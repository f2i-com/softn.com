import { base64 } from './bytes.mjs'
import { clamp, cloud2, hash, noise2, smooth } from './noise.mjs'

/** 256 points that repeat: clouds in red, cushions in green, small round grains in blue, single dots in alpha. */
export function grain() {
  const s = 256, out = new Uint8Array(s * s * 4)
  // The way to the nearest of points that are strewn over a grid.
  const cells = (u, v, n, seed) => {
    const x = u * n, y = v * n, i = Math.floor(x), j = Math.floor(y), w = (k) => ((k % n) + n) % n
    let first = 9
    for (let b = j - 1; b <= j + 1; b++) for (let a = i - 1; a <= i + 1; a++) first = Math.min(first, Math.hypot(a + 0.12 + 0.76 * hash(w(a), w(b), seed) - x, b + 0.12 + 0.76 * hash(w(a), w(b), seed + 1) - y))
    return first
  }
  for (let j = 0; j < s; j++) for (let i = 0; i < s; i++) {
    const u = i / s, v = j / s, bend = 0.014 * (noise2(u * 16, v * 16, 16) - 0.5), o = (j * s + i) * 4
    out[o] = clamp((cloud2(u * 8, v * 8, 5, 8) - 0.2) * 1.67) * 255
    out[o + 1] = Math.sqrt(clamp(1 - (cells(u + bend, v + bend, 13, 5) / 0.78) ** 2)) * 200 + Math.sqrt(clamp(1 - (cells(u + bend, v, 34, 9) / 0.8) ** 2)) * 55
    out[o + 2] = Math.sqrt(clamp(1 - (cells(u, v, 40, 3) / 0.72) ** 2)) * 255
    out[o + 3] = smooth(0.2, 1, hash(i, j, 7)) * 255
  }
  return { width: s, height: s, rgba: base64(out), linear: true }
}
