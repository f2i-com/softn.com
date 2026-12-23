// What is printed on the wood, in the colours of an old workshop: night blue, cream, amber, cherry and mint.
import { dial, inserts } from '../src/inserts.js'
import { arch, bent, bumpers, centre, flippers, scoop } from '../src/table.js'
import { base64 } from '../../arcade/tools/bytes.mjs'
import { area, both, circle, line, picture, rgb, rim, without, words } from '../../arcade/tools/ink.mjs'

export const tones = { night: '#122044', deep: '#0a1330', blue: '#1d3a72', cream: '#f6e7c4', amber: '#f7a823', cherry: '#e5344a', mint: '#27c5a4', sky: '#5fb6e8', road: '#1a1c26' }
const { night, deep, blue, cream, amber, cherry, mint, road } = tones
export const cols = 2, rows = 4, field = [-2.5, -5.3, 2.5, 5.3]
const lerp = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t), clamp = (v) => Math.min(1, Math.max(0, v))

/** An insert's window as a shape. */
export function window({ shape, x, z, size, turn }) {
  if (shape === 'round') return circle(x, z, size)
  const r = (turn * Math.PI) / 180, c = Math.cos(r), s = Math.sin(r), at = (u, v) => [x + (u * c - v * s) * size, z + (u * s + v * c) * size]
  const points = shape === 'arrow' ? [[0, -1.25], [0.95, 0.05], [0.42, 0.05], [0.42, 1.1], [-0.42, 1.1], [-0.42, 0.05], [-0.95, 0.05]] : [[0, -1], [0.85, 0.75], [-0.85, 0.75]]
  return area(points.map(([u, v]) => at(u, v)), 0.015)
}
const gear = (x, z, r, teeth, deep) => {
  const points = []
  for (let i = 0; i < teeth; i++) for (const [t, out] of [[-0.3, 0], [-0.19, 1], [0.19, 1], [0.3, 0]]) {
    const a = ((i + t) / teeth) * Math.PI * 2
    points.push([x + Math.sin(a) * (r + out * deep), z - Math.cos(a) * (r + out * deep)])
  }
  return area(points)
}
const star = (x, z, r, inner, spikes, turn = 0) => area(Array.from({ length: spikes * 2 }, (_, i) => {
  const a = (i / spikes) * Math.PI + turn, q = i % 2 ? inner : r
  return [x + Math.sin(a) * q, z - Math.cos(a) * q]
}))
// Small drawings for the five jobs, in a box from -1 to 1.
const icons = {
  engine: [[[-0.6, -0.1], [0.25, -0.1], [0.25, 0.5], [-0.6, 0.5], [-0.6, -0.1]], [[-0.4, -0.1], [-0.4, -0.45]], [[0.05, -0.1], [0.05, -0.45]], [[-0.6, -0.45], [0.25, -0.45]], [[0.25, 0.05], [0.62, 0.05], [0.62, 0.42], [0.25, 0.42]]],
  wheels: 'wheel', gearbox: 'gear',
  exhaust: [[[-0.7, 0.2], [-0.3, 0.2], [-0.3, -0.12], [0.3, -0.12], [0.3, 0.42], [-0.3, 0.42], [-0.3, 0.2]], [[0.3, 0.15], [0.7, 0.15]], [[-0.2, -0.4], [0, -0.55], [0.2, -0.4], [0.4, -0.55]]],
  paint: [[[-0.45, -0.5], [0.5, -0.5], [0.5, -0.1], [-0.45, -0.1], [-0.45, -0.5]], [[0.5, -0.3], [0.68, -0.3], [0.68, 0.12], [0.05, 0.12], [0.05, 0.6]]],
}
function print(p) {
  const all = area([[-2.6, -5.4], [2.6, -5.4], [2.6, 5.4], [-2.6, 5.4]]), away = (x, z) => Math.hypot(x - dial.x, z - dial.z)
  // Rays from the dial, as on the lid of an oil can.
  p.fill(all, (x, z) => {
    const a = Math.atan2(x - dial.x, -(z - dial.z)), ray = clamp(Math.sin(a * 18) * away(x, z) * 9 + 0.5), low = lerp(rgb(night), rgb(deep), clamp((Math.abs(z - 0.6) - 1.5) / 4))
    return lerp(low, lerp(low, rgb(blue), 0.55), ray * clamp((away(x, z) - 0.9) * 2))
  })
  // Roads lead from the dial to every shot.
  const out = (points) => line(bent(points, 10), 0)
  const roads = [
    out([[-0.75, 0.42], [-1.35, 0.1], [-1.9, -0.35], [-2.26, -1.0], [-2.26, -2.4]]), out([[-0.6, 0.35], [-0.95, 0.0], [-1.1, -0.6], [-1.25, -1.6]]), out([[-0.19, 0.2], [-0.18, -0.4], [-0.18, -1.7]]),
    out([[0.2, 0.35], [0.6, 0.0], [0.74, -0.6], [0.92, -1.7]]), out([[0.35, 0.42], [1.0, 0.1], [1.6, -0.35], [1.9, -1.0], [1.9, -2.4]]),
  ]
  const wide = (shape, r) => Object.assign((x, z) => shape(x, z) - r, { box: shape.box.map((v, i) => v + (i < 2 ? -r : r)) })
  for (const [r, tone] of [[0.33, cherry], [0.29, amber], [0.25, cream], [0.215, road]]) for (const shape of roads) p.fill(wide(shape, r), tone)
  // The loop: a road around the arch.
  const ring = (r0, r1, from = -2.6) => both(both(Object.assign((x, z) => { const q = z > arch.z ? Math.abs(x) : Math.hypot(x, z - arch.z); return Math.max(r0 - q, q - r1) }, { box: [-2.5, -5.2, 2.5, 5] }), (x, z) => z - from), all)
  p.fill(ring(2.04, 2.5, -2.3), road)
  p.fill(ring(2.04, 2.09, -2.3), cream)
  p.fill(ring(2.41, 2.46, -2.3), amber)
  p.fill(ring(2.46, 2.5, -2.3), cherry)
  for (let i = 0; i < 22; i++) {
    const a = (-86 + i * 8.2) * (Math.PI / 180)
    p.fill(line([[Math.sin(a) * 2.25, arch.z - Math.cos(a) * 2.25], [Math.sin(a + 0.07) * 2.25, arch.z - Math.cos(a + 0.07) * 2.25]], 0.016), cream)
  }
  // Under the lanes and the bumpers the paint is brighter.
  p.fill(circle(-0.1, -2.95, 1.62), blue, 0.9, 0.5)
  bumpers.forEach(({ x, z }, i) => {
    const tone = [cherry, amber, mint][i]
    p.fill(star(x, z, 0.72, 0.5, 16), cream)
    p.fill(star(x, z, 0.66, 0.47, 16), tone)
    p.fill(circle(x, z, 0.43), cream)
  })
  for (const x of [-0.64, 0, 0.64]) p.fill(area([[x - 0.2, -4.2], [x + 0.2, -4.2], [x + 0.2, -3.86], [x, -3.7], [x - 0.2, -3.86]], 0.03), cream)
  // The dial: a gear wheel, and the instrument inside it.
  const { x: dx, z: dz } = dial
  p.fill(gear(dx, dz, 0.99, 20, 0.11), deep, 0.55, 0.06)
  p.fill(gear(dx, dz, 0.93, 20, 0.11), amber)
  p.fill(circle(dx, dz, 0.9), cream)
  p.fill(circle(dx, dz, 0.85), night)
  for (let i = 0; i < 60; i++) {
    const a = (i / 60) * Math.PI * 2, big = i % 5 === 0
    p.fill(line([[dx + Math.sin(a) * 0.82, dz - Math.cos(a) * 0.82], [dx + Math.sin(a) * (big ? 0.755 : 0.785), dz - Math.cos(a) * (big ? 0.755 : 0.785)]], big ? 0.011 : 0.006), cream)
  }
  p.fill(circle(dx, dz, 0.35), cherry)
  p.fill(rim(circle(dx, dz, 0.32), 0.008), cream)
  // The car that is being built, from the side.
  const car = (points) => area(points.map(([u, v]) => [dx + u * 0.27, dz + v * 0.27]), 0.004)
  p.fill(car([[-1, 0.18], [-0.98, -0.02], [-0.6, -0.1], [-0.25, -0.38], [0.22, -0.38], [0.52, -0.1], [0.92, -0.02], [1, 0.2]]), cream)
  p.fill(car([[-0.42, -0.1], [-0.18, -0.3], [-0.02, -0.3], [-0.02, -0.1]]), cherry)
  p.fill(car([[0.06, -0.1], [0.06, -0.3], [0.18, -0.3], [0.38, -0.1]]), cherry)
  for (const u of [-0.58, 0.58]) p.fill(circle(dx + u * 0.27, dz + 0.055, 0.058), cream).fill(circle(dx + u * 0.27, dz + 0.055, 0.044), night).fill(circle(dx + u * 0.27, dz + 0.055, 0.018), cream)
  // The name, on a plate between the slingshots.
  const plate = area([[centre - 0.74, 2.74], [centre + 0.74, 2.74], [centre + 0.88, 3.04], [centre + 0.62, 3.42], [centre - 0.62, 3.42], [centre - 0.88, 3.04]], 0.05)
  p.fill(Object.assign((x, z) => plate(x, z) - 0.035, { box: plate.box.map((v, i) => v + (i < 2 ? -0.05 : 0.05)) }), amber).fill(plate, deep)
  p.fill(words('MOTOR', centre, 2.92, 0.25, { fat: 0.2, wide: 1.12 }), cream).fill(words('WORKS', centre, 3.26, 0.2, { fat: 0.2, wide: 1.12 }), amber)
  // A flag of squares around the flippers.
  const flag = area([[-1.6, 3.98], [centre - 1.0, 4.35], [centre - 0.24, 4.9], [centre + 0.24, 4.9], [centre + 1.0, 4.35], [1.2, 3.98], [1.8, 4.4], [1.9, 5.3], [-2.3, 5.3], [-2.2, 4.4]])
  p.fill(flag, (x, z) => ((Math.floor((x + 20.1) / 0.2) + Math.floor((z + 20) / 0.2)) % 2 ? rgb(cream) : rgb(road)))
  p.fill(circle(centre, 4.62, 0.36), amber).fill(circle(centre, 4.62, 0.32), deep)
  // Lanes at the sides, targets.
  for (const [x, w] of [[-2.32, 0.17], [1.92, 0.17]]) p.fill(area([[x - w, 2.7], [x + w, 2.7], [x + w, 4.3], [x - w, 4.3]]), cherry)
  for (const [x, w] of [[-1.92, 0.2], [1.52, 0.2]]) p.fill(area([[x - w, 2.45], [x, 2.3], [x + w, 2.45], [x + w, 3.4], [x - w, 3.4]]), mint)
  p.fill(area([[-2.36, 0.02], [-1.82, 0.08], [-1.68, 1.42], [-2.2, 1.44]], 0.02), amber).fill(area([[-2.34, 0.05], [-1.85, 0.11], [-1.72, 1.39], [-2.2, 1.41]], 0.0), deep)
  p.fill(area([[1.94, 0.06], [1.42, 0.12], [1.3, 1.24], [1.84, 1.26]], 0.02), mint).fill(area([[1.92, 0.09], [1.45, 0.15], [1.33, 1.21], [1.82, 1.23]], 0.0), deep)
  p.fill(words('GEARS', -1.58, 0.72, 0.13, { fat: 0.17, turn: 83 }), cream).fill(words('OIL', 1.2, 0.74, 0.13, { fat: 0.17, turn: -83 }), cream)
  p.fill(words('SKILL', -0.1 + 0.1, -4.36, 0.1, { fat: 0.18 }), cream)
  // The hole of the garage.
  p.fill(circle(scoop.x, scoop.z, 0.3), amber).fill(circle(scoop.x, scoop.z, 0.265), '#000000')
  for (const { side } of flippers) p.fill(circle(centre + side * 0.97, 4.1, 0.2), cream).fill(circle(centre + side * 0.97, 4.1, 0.17), cherry)
}
/** What is printed on the windows, dark on their light. */
function letter(p) {
  const say = (id, text, size = 0.12, dz = 0) => {
    const { x, z } = inserts.find((l) => l.id === id)
    p.fill(words(text, x, z + dz, size, { fat: 0.19 }), deep)
  }
  for (const n of [2, 3, 4, 5]) say('times' + n, n + 'X', 0.1)
  ;['O', 'I', 'L'].forEach((c, i) => say('oil' + i, c, 0.12))
  say('again', 'SHOOT', 0.052, -0.045)
  say('again', 'AGAIN', 0.052, 0.045)
  say('lock', 'LOCK', 0.062)
  for (const i of [0, 1, 2]) say('lane' + i, String(i + 1), 0.13)
  for (const [id, icon] of Object.entries(icons)) {
    const { x, z, size } = inserts.find((l) => l.id === id), s = size * 0.78
    if (icon === 'wheel') p.fill(rim(circle(x, z, s * 0.66), 0.018), deep).fill(circle(x, z, s * 0.2), deep)
    else if (icon === 'gear') p.fill(without(gear(x, z, s * 0.52, 8, s * 0.24), circle(x, z, s * 0.24)), deep)
    else for (const path of icon) p.fill(line(path.map(([u, v]) => [x + u * s, z + v * s]), 0.0105), deep)
  }
}
const place = (i, j) => {
  const w = 5 / cols, h = 10.6 / rows
  return [field[0] + i * w, field[1] + j * h, field[0] + (i + 1) * w, field[1] + (j + 1) * h]
}
/** One tile of the printed wood, and the map of its lamps. */
export function tile(i, j, size = 512) {
  const box = place(i, j), art = picture(size, size, box), windows = inserts.map(window)
  print(art)
  windows.forEach((shape, k) => {
    art.fill(rim(shape, 0.02), '#0b0d14')
    // Clear plastic, cut like the glass of a lamp.
    const { x, z, size: s } = inserts[k]
    art.fill(shape, (px, pz) => {
      const cut = Math.abs(((Math.atan2(px - x, pz - z) / Math.PI) * 9 + 9) % 1 - 0.5) * 30, r = Math.hypot(px - x, pz - z) / s
      return [104 + cut - r * 20, 100 + cut - r * 20, 98 + cut - r * 20]
    })
  })
  letter(art)
  // For each point: which lamp is nearest, and how far its edge is.
  const near = picture(256, 256, box).paint((x, z) => {
    let best = 9, lamp = 0
    windows.forEach((shape, k) => {
      const d = shape(x, z)
      if (d < best) [best, lamp] = [d, k]
    })
    return [lamp * 4 + 2, 255 * clamp(0.5 + best / 0.8), 0, 255]
  })
  return { x: (box[0] + box[2]) / 2, z: (box[1] + box[3]) / 2, art: { width: size, height: size, rgba: base64(art.rgba) }, lamps: { width: 256, height: 256, rgba: base64(near.rgba), linear: true } }
}
export const tiles = () => Array.from({ length: cols * rows }, (_, n) => tile(n % cols, Math.floor(n / cols)))
/** The whole table in one small picture, for what a ball mirrors. */
export function whole() {
  const art = picture(256, 256, field)
  print(art)
  return { width: 256, height: 256, rgba: base64(art.rgba) }
}
/** All of it as one picture, to look at. */
export function sheet(size) {
  const art = picture(size, Math.round(size * 2.12), field)
  print(art)
  inserts.forEach((l) => art.fill(rim(window(l), 0.02), '#0b0d14').fill(window(l), '#c8ccd2'))
  letter(art)
  return art
}
/** The picture on the box behind the table: the finished car leaves the works at dusk. */
export function backglass(wide = 512, high = 320) {
  const w = 5.36, h = 3.35, p = picture(wide, high, [-w / 2, -h / 2, w / 2, h / 2]), all = area([[-3, -2], [3, -2], [3, 2], [-3, 2]]), glow = [rgb('#ffd35a'), rgb('#f7a823'), rgb('#ee5a3f'), rgb('#c22a55')]
  p.fill(all, (x, y) => lerp(lerp(rgb('#0a1030'), rgb('#7a2457'), clamp((y + 1.6) / 1.9)), rgb('#f0733f'), clamp((y - 0.05) * 1.6) ** 2))
  // The sun, cut by the bands of a poster.
  p.fill(circle(0, 0.02, 0.98), (x, y) => {
    const t = clamp((y + 0.95) / 1.9) * 2.99, i = Math.floor(t)
    return lerp(glow[i], glow[Math.min(3, i + 1)], t - i)
  })
  for (let i = 0; i < 6; i++) p.fill(line([[-1.1, 0.12 + i * 0.13], [1.1, 0.12 + i * 0.13]], 0.008 + i * 0.006), '#7a2457', 0.75)
  // Works with saw-tooth roofs and chimneys.
  const roofs = (x0, x1, y, step, tone, up) => p.fill(area([[x0, 0.62], ...Array.from({ length: Math.round((x1 - x0) / step) * 2 }, (_, i) => [x0 + Math.floor((i + 1) / 2) * step, i % 2 ? y : y - up]), [x1, y], [x1, 0.62]]), tone)
  roofs(-2.8, -0.7, 0.22, 0.35, '#2a1444', 0.2)
  roofs(0.75, 2.85, 0.2, 0.35, '#2a1444', 0.2)
  for (const [x, t] of [[-2.2, -0.75], [-1.75, -0.5], [1.7, -0.62], [2.25, -0.85]]) p.fill(area([[x - 0.07, 0.4], [x - 0.05, t], [x + 0.05, t], [x + 0.07, 0.4]]), '#1d0f38').fill(line([[x - 0.055, t + 0.08], [x + 0.055, t + 0.08]], 0.018), cherry)
  for (let i = 0; i < 12; i++) for (const m of [-1, 1]) p.fill(area([[m * (0.95 + i * 0.16), 0.36], [m * (1.04 + i * 0.16), 0.36], [m * (1.04 + i * 0.16), 0.48], [m * (0.95 + i * 0.16), 0.48]]), i % 5 === 3 ? '#7a4a3a' : '#ffd98a')
  p.fill(area([[-3, 0.56], [3, 0.56], [3, 2], [-3, 2]]), (x, y) => lerp(rgb('#2a1540'), rgb('#0b0d1c'), clamp((y - 0.56) * 1.1)))
  p.fill(area([[-0.42, 0.56], [0.42, 0.56], [2.6, 1.7], [-2.6, 1.7]]), road)
  for (const m of [1, -1]) p.fill(area([[m * 0.42, 0.56], [m * 0.46, 0.56], [m * 2.85, 1.7], [m * 2.6, 1.7]]), cream)
  // The car, seen from the front.
  const both2 = (points) => area([...points, ...points.map(([x, y]) => [-x, y]).reverse()], 0.02), body = [[0, 0.46], [0.62, 0.5], [0.98, 0.62], [1.12, 0.86], [1.12, 1.16], [1.0, 1.22], [0, 1.24]]
  p.fill(both2([[0, 1.18], [1.15, 1.18], [1.3, 1.32], [0, 1.34]]), '#05060c', 0.8, 0.08)
  for (const m of [1, -1]) p.fill(area([[m * 0.72, 1.0], [m * 1.08, 1.0], [m * 1.08, 1.33], [m * 0.76, 1.33]], 0.03), '#0a0b10')
  p.fill(both2([[0, 0.08], [0.5, 0.1], [0.74, 0.5], [0, 0.54]]), cherry).fill(both2([[0, 0.15], [0.44, 0.17], [0.62, 0.46], [0, 0.48]]), (x, y) => lerp(rgb('#ffb066'), rgb('#3a1d52'), clamp((y - 0.12) * 2.6)))
  p.fill(both2(body), (x, y) => lerp(rgb('#ff5a5a'), rgb('#a31637'), clamp((y - 0.46) / 0.7)))
  p.fill(both2([[0, 0.5], [0.1, 0.5], [0.13, 0.78], [0, 0.78]]), cream)
  p.fill(both2([[0, 0.8], [0.52, 0.82], [0.46, 1.04], [0, 1.05]]), '#10121a')
  for (let i = -5; i <= 5; i++) p.fill(line([[i * 0.085, 0.84], [i * 0.08, 1.02]], 0.007), '#aab2bd')
  p.fill(both2([[0, 1.1], [1.06, 1.08], [1.04, 1.17], [0, 1.19]]), '#d7dde4')
  for (const m of [1, -1]) {
    p.fill(circle(m * 0.8, 0.86, 0.5), '#ffe9a8', 0.42, 0.42)
    p.fill(circle(m * 0.8, 0.86, 0.19), '#d7dde4').fill(circle(m * 0.8, 0.86, 0.16), '#fff6d8')
  }
  p.fill(area([[-0.26, 1.1], [0.26, 1.1], [0.26, 1.21], [-0.26, 1.21]]), cream).fill(words('MW 1', 0, 1.155, 0.075, { fat: 0.2 }), night)
  // The name, with a dark edge and a lit one.
  const name = (text, y, size, tone, wide) => {
    const w = (fat) => words(text, 0, y, size, { fat, wide })
    p.fill(w(0.42), '#0a0f28').fill(w(0.3), cream).fill(w(0.2), tone)
  }
  name('MOTOR', -1.22, 0.56, cherry, 1.3)
  name('WORKS', -0.52, 0.5, amber, 1.3)
  return { width: wide, height: high, rgba: base64(p.rgba) }
}
