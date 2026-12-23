// Pictures for the shaders: the shape of every board, and grain that repeats.
import { base64 } from '../../arcade/tools/bytes.mjs'
import { clamp } from '../../arcade/tools/noise.mjs'
import { curve, makeGround } from '../src/ground.js'

/** How the pictures of a board lie on it. The shaders know the same numbers. */
export const sheet = { x: 9, z: 6, dots: 16 }
const wide = sheet.x * 2 * sheet.dots, high = sheet.z * 2 * sheet.dots
/** Distance from the nearest line or stone that sand is raked around. */
function around(board) {
  const rounds = [...(board.rocks ?? []), ...(board.bowls ?? []).map(([x, z]) => [x, z, 0.5])], lines = (board.walls ?? []).map(({ at, bend }) => (bend ? curve(at, 6) : at))
  return (x, z) => {
    let d = 9
    for (const [a, b, r] of rounds) d = Math.min(d, Math.hypot(x - a, z - b) - r)
    for (const line of lines) for (let i = 1; i < line.length; i++) {
      const [a, b] = line[i - 1], ex = line[i][0] - a, ez = line[i][1] - b, t = clamp(((x - a) * ex + (z - b) * ez) / (ex * ex + ez * ez))
      d = Math.min(d, Math.hypot(x - a - ex * t, z - b - ez * t) - 0.14)
    }
    return d
  }
}
/** Two pictures of a board. The first has the height in red and green, the distance to a path in blue and the open sky in alpha. The second has the slope, and the distance to stones and walls. */
export function maps(board) {
  const ground = makeGround(board), near = around(board), tall = new Float32Array(wide * high), a = new Uint8Array(wide * high * 4), b = new Uint8Array(wide * high * 4)
  const x = (i) => (i + 0.5) / sheet.dots - sheet.x, z = (j) => (j + 0.5) / sheet.dots - sheet.z, at = (i, j) => tall[clamp(j, 0, high - 1) * wide + clamp(i, 0, wide - 1)]
  for (let j = 0; j < high; j++) for (let i = 0; i < wide; i++) tall[j * wide + i] = ground.plan(x(i), z(j))
  for (let j = 0; j < high; j++) for (let i = 0; i < wide; i++) {
    const o = (j * wide + i) * 4, h = tall[j * wide + i], v = Math.round(clamp((h + 1.2) / 4) * 65535), dx = (at(i - 1, j) - at(i + 1, j)) * 8, dz = (at(i, j - 1) - at(i, j + 1)) * 8, l = Math.hypot(dx, 1, dz)
    // What stands higher near by takes light away.
    let shut = 0
    for (let k = 0; k < 8; k++) for (const r of [3, 7]) {
      const c = Math.cos(k * 0.785), s = Math.sin(k * 0.785)
      shut += clamp(((at(i + Math.round(c * r), j + Math.round(s * r)) - h) * sheet.dots) / r) / 16
    }
    a.set([v >> 8, v & 255, clamp(0.5 + ground.path(x(i), z(j))[0] / 2) * 255, clamp(1 - shut * 0.85) * 255], o)
    b.set([(dx / l) * 127 + 128, (dz / l) * 127 + 128, clamp(near(x(i), z(j)) / 2) * 255, clamp(0.5 + (h - (at(i - 9, j) + at(i + 9, j) + at(i, j - 9) + at(i, j + 9)) / 4) * 1.6) * 255], o)
  }
  return [a, b].map((rgba) => ({ width: wide, height: high, rgba: base64(rgba), linear: true }))
}
export { grain } from '../../arcade/tools/grain.mjs'
