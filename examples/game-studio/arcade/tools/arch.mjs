// A blown-up arch of cloth, as it stands over a start or a finish.
import { linear } from './gltf.mjs'
import { material, solid } from './solid.mjs'

const dull = material('Plain', { rough: 0.95 })
const letters = { S: ['111', '100', '111', '001', '111'], T: ['111', '010', '010', '010', '010'], A: ['010', '101', '111', '101', '101'], R: ['110', '101', '110', '101', '101'], F: ['111', '100', '110', '100', '100'], I: ['1', '1', '1', '1', '1'], N: ['1001', '1101', '1011', '1001', '1001'], H: ['101', '101', '111', '101', '101'] }
/** An arch of cloth that is blown up with air, with a word on both sides. */
export function arch(word, tone) {
  const s = solid(), cloth = material('Cloth', { rough: 0.55, coat: 0.25, coatRough: 0.35 }), dark = '#17191c', wide = 6.1, tall = 5.1, thick = 0.62
  const line = (t) => {
    // Up one side, across, and down the other, with round corners.
    const r = 1.5, up = tall - r, over = wide * 2 - r * 2, arc = (Math.PI / 2) * r, total = up * 2 + over + arc * 2
    let d = t * total
    if (d < up) return [-wide, d, 0]
    if ((d -= up) < arc) return [-wide + r - r * Math.cos(d / r), up + r * Math.sin(d / r), 0]
    if ((d -= arc) < over) return [-wide + r + d, tall, 0]
    if ((d -= over) < arc) return [wide - r + r * Math.sin(d / r), up + r * Math.cos(d / r), 0]
    return [wide, up - (d - arc), 0]
  }
  const rows = 64, around = 16, white = linear('#eeeae0'), main = linear(tone)
  s.sheet(cloth, (p) => (p[1] < 0.75 ? linear(dark) : Math.abs(p[0]) > wide - 0.9 && p[1] < 3.3 && Math.floor((p[1] + 0.2) / 0.62) % 2 === 0 ? white : main), around, rows, (u, v) => {
    const a = line(Math.max(0, v - 0.004)), b = line(Math.min(1, v + 0.004)), p = line(v), l = Math.hypot(b[0] - a[0], b[1] - a[1]), n = [-(b[1] - a[1]) / l, (b[0] - a[0]) / l], q = u * Math.PI * 2
    // Seams pull it in every half metre.
    const r = thick * (1 - 0.05 * Math.abs(Math.sin(v * rows * 0.5 * Math.PI)) ** 0.4 * 0 - 0.055 * (Math.abs(Math.sin(v * 34 * Math.PI)) < 0.25 ? 1 : 0))
    return [p[0] + n[0] * Math.cos(q) * r, p[1] + n[1] * Math.cos(q) * r, Math.sin(q) * r]
  })
  for (const side of [1, -1]) {
    s.at([0, tall, side * (thick + 0.02)], (q) => q.box(cloth, dark, [7.2, 0.92, 0.03], 0), [0, side > 0 ? 0 : 180, 0])
    const size = 0.135, count = [...word].reduce((n, c) => n + letters[c][0].length + 1, -1)
    s.at([0, tall, side * (thick + 0.045)], (q) => {
      let col = -count / 2
      for (const c of word) {
        letters[c].forEach((row, j) => [...row.matchAll(/1+/g)].forEach((run) => q.at([(col + run.index + run[0].length / 2) * size, (2 - j) * size, 0], (g) => g.box(cloth, '#f4f1ea', [run[0].length * size, size * 1.01, 0.012], 0))))
        col += letters[c][0].length + 1
      }
    }, [0, side > 0 ? 0 : 180, 0])
    for (let i = 0; i < 24; i++) for (const y of [0.52, -0.52]) s.at([(i - 11.5) * 0.3, tall + y * 0.98, side * (thick + 0.045)], (q) => q.box(cloth, i % 2 ? '#f4f1ea' : dark, [0.3, 0.09, 0.012], 0))
  }
  for (const m of [1, -1]) {
    s.at([m * wide, 0, 0], (q) => q.cylinder(dull, '#23262a', 0.82, 0.12, 24))
    for (const z of [1, -1]) {
      s.tube(dull, '#d8d2c2', [[m * (wide + 0.3), 3.1, z * 0.3], [m * (wide + 2.1), 0.0, z * 2.3]], 0.012, 5)
      s.at([m * (wide + 2.1), 0, z * 2.3], (q) => q.box(dull, '#8d8a80', [0.5, 0.42, 0.42], 0.08))
    }
  }
  return s.gltf()
}
