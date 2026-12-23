// The two textures of the harbour: names of the lines with the numbers of the boxes, and grain.
import { circle, line, words, area } from '../../arcade/tools/ink.mjs'
import { cloud2, noise2 } from '../../arcade/tools/noise.mjs'
import { base64 } from '../../arcade/tools/bytes.mjs'
import { brands } from '../src/paint.js'

const clamp = (v) => Math.min(1, Math.max(0, v))
export const wide = 512
/** A small sign beside each name. */
const signs = [
  (x, y, r) => [line([[x - r, y + r * 0.7], [x, y - r * 0.8], [x + r, y + r * 0.7]], r * 0.2), line([[x - r * 0.5, y + r * 0.8], [x, y + r * 0.05], [x + r * 0.5, y + r * 0.8]], r * 0.16)],
  (x, y, r) => [-0.55, 0, 0.55].map((k) => line([-1, -0.5, 0, 0.5, 1].map((u) => [x + u * r, y + k * r + Math.sin(u * Math.PI) * r * 0.2]), r * 0.14)),
  (x, y, r) => [0, 60, 120].map((a) => line([[x - Math.cos((a * Math.PI) / 180) * r, y - Math.sin((a * Math.PI) / 180) * r], [x + Math.cos((a * Math.PI) / 180) * r, y + Math.sin((a * Math.PI) / 180) * r]], r * 0.16)),
  (x, y, r) => [area([[x - r, y + r * 0.8], [x + r, y - r * 0.8], [x + r, y + r * 0.8]], r * 0.06)],
  (x, y, r) => [circle(x, y, r * 0.42), line([...Array(13)].map((_, i) => [x + Math.cos((i / 12) * Math.PI) * r * 0.95, y - Math.sin((i / 12) * Math.PI) * r * 0.95]), r * 0.13)],
  (x, y, r) => [area([[x, y - r], [x + r * 0.95, y], [x, y + r], [x - r * 0.95, y]], 0)],
  (x, y, r) => [area([...Array(10)].map((_, i) => { const a = (i / 10) * Math.PI * 2 - Math.PI / 2, l = i % 2 ? r * 0.45 : r; return [x + Math.cos(a) * l, y + Math.sin(a) * l] }), 0)],
  (x, y, r) => [line([[x - r * 0.9, y - r * 0.7], [x + r * 0.9, y - r * 0.7]], r * 0.17), line([[x - r * 0.9, y], [x + r * 0.9, y]], r * 0.17), line([[x - r * 0.9, y + r * 0.7], [x + r * 0.9, y + r * 0.7]], r * 0.17)],
]
const letters = 'ABCDEFGHJKLMNPRSTUWXYZ'
/** Eight names of 4.3 by 1.075 metres in rows of 48, then eight numbers of 1.32 by 0.33 in rows of 16. Each point is the distance to the nearest edge, half at the edge. */
export function names() {
  const rgba = new Uint8Array(wide * wide * 4).fill(255)
  let seed = 11, from = 0
  const dice = (n) => (seed = (seed * 48271) % 2147483647) % n
  for (let r = 0; r < 16; r++) {
    const name = r < 8, long = name ? 4.3 : 1.32, high = long / 4, rows = name ? 48 : 16, reach = name ? 0.14 : 0.045
    let shapes
    if (name) {
      const size = 0.66, text = words(brands[r].name, 0, 0, size, { fat: 0.17 + (r % 3) * 0.02, gap: 1.75, wide: 1.05 }), all = text.wide + size * 1.35, scale = Math.min(1, 4.1 / all), shift = size * 0.68 * scale
      shapes = [(x, y) => text((x - shift) / scale, y / scale) * scale, ...signs[r]((-all / 2 + size * 0.5) * scale, 0, size * 0.48 * scale)]
    } else {
      const text = [0, 1, 2].map(() => letters[dice(letters.length)]).join('') + 'U ' + [...Array(6)].map(() => dice(10)).join('') + ' ' + dice(10)
      const plain = words(text, 0, 0, 0.17, { fat: 0.16, gap: 1.7 }), scale = 1.24 / plain.wide
      shapes = [(x, y) => plain(x / scale, y) * Math.min(1, scale)]
    }
    for (let j = 0; j < rows; j++) for (let i = 0; i < wide; i++) {
      const x = ((i + 0.5) / wide - 0.5) * long, y = ((j + 0.5) / rows - 0.5) * high, d = Math.min(...shapes.map((s) => s(x, y)))
      rgba[((from + j) * wide + i) * 4] = Math.round(clamp(0.5 + d / (reach * 2)) * 255)
    }
    from += rows
  }
  return { width: wide, height: wide, linear: true, rgba: base64(rgba) }
}
/** Bumps in x and y, clouds, and specks. It repeats on all sides. */
export function grain(n = 256) {
  const rgba = new Uint8Array(n * n * 4), high = new Float32Array(n * n)
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) high[j * n + i] = 0.5 * cloud2((i / n) * 8, (j / n) * 8, 5, 8) + 0.5 * cloud2((i / n) * 32 + 0.3, (j / n) * 32 + 0.7, 2, 32)
  const h = (i, j) => high[((j + n) % n) * n + ((i + n) % n)]
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const k = (j * n + i) * 4, cloud = clamp((cloud2((i / n) * 4 + 9, (j / n) * 4 + 5, 6, 4) - 0.5) * 1.7 + 0.5)
    rgba[k] = Math.round(clamp(0.5 + (h(i + 1, j) - h(i - 1, j)) * 5) * 255)
    rgba[k + 1] = Math.round(clamp(0.5 + (h(i, j + 1) - h(i, j - 1)) * 5) * 255)
    rgba[k + 2] = Math.round(cloud * 255)
    rgba[k + 3] = Math.round(clamp((noise2((i / n) * 64, (j / n) * 64, 64) - 0.72) * 3.6) * 255)
  }
  return { width: n, height: n, linear: true, rgba: base64(rgba) }
}
