// The models of the hall, all made of plain shapes, in metres. Whatever has a direction points along X.
import { linear } from '../../arcade/tools/gltf.mjs'
import { hash, mix, random } from '../../arcade/tools/noise.mjs'
import { material, solid } from '../../arcade/tools/solid.mjs'
import { rail } from '../src/hall.js'

const mats = {
  paint: material('paint', { rough: 0.42, coat: 0.35, coatRough: 0.2 }), steel: material('steel', { rough: 0.34, metal: 0.9 }), dull: material('dull', { rough: 0.78 }), rubber: material('rubber', { rough: 0.9 }), zinc: material('zinc', { rough: 0.5, metal: 0.7 }),
  card: material('card', { rough: 0.88 }), glow: material('glow', { rough: 0.5, glow: [1.6, 1.7, 1.75] }), amber: material('amber', { rough: 0.4, glow: [2.2, 0.85, 0.12] }), red: material('red', { rough: 0.4, glow: [2.4, 0.1, 0.06] }), glass: material('glass', { rough: 0.08, coat: 1, coatRough: 0.03 }), screen: material('screen', { rough: 0.3, glow: [0.35, 0.75, 1.1] }), window: material('window', { rough: 0.2, glow: [0.5, 0.62, 0.85] }),
}
const { PI, cos, sin } = Math, frameTone = '#c8cdd0', legTone = '#4a545b', dark = '#1b1f23'
const shade = (hex, k) => linear(hex).slice(0, 3).map((v) => v * k)
/** Paint with a little dirt, more of it near the floor. */
const worn = (hex, seed = 0) => (p) => shade(hex, (0.86 + 0.2 * hash(Math.round(p[0] * 7), Math.round(p[1] * 7), seed)) * mix(0.72, 1, Math.min(1, Math.max(0, p[1]) / 0.7)))
const side = rail + 0.04

function leg(s, x, z, top = 0.86) {
  s.at([x, 0, z], () => {
    s.at([0, top / 2, 0], () => s.box(mats.paint, worn(legTone), [0.07, top, 0.07], 0.012))
    s.cylinder(mats.dull, dark, 0.075, 0.03, 12)
  })
}
/** Two metres of a straight belt without its rubber and its rails. */
export function bed() {
  const s = solid()
  for (const k of [-1, 1]) {
    s.at([0, 0.9, k * side], () => s.box(mats.paint, worn(frameTone, 1), [2, 0.17, 0.07], 0.012))
    s.at([0, 0.8, k * (side + 0.03)], () => s.box(mats.zinc, '#9aa1a5', [2, 0.045, 0.03], 0.005))
    leg(s, 0, k * (side - 0.03))
  }
  s.at([0, 0.93, 0], () => s.box(mats.zinc, '#5a6064', [2, 0.03, rail * 2], 0))
  s.at([0, 0.32, 0], () => s.box(mats.paint, worn(legTone), [0.05, 0.05, side * 2], 0.01))
  s.at([0.1, 0.76, 0], () => s.box(mats.dull, '#2a3035', [0.42, 0.18, 0.5], 0.03))
  return s.gltf()
}
/** A quarter of a round belt about its corner at [-1, -1], for what comes along +Z and leaves along -X. */
export function bend() {
  const s = solid(), arc = (r, y, w, h, mat, tone) => {
    const n = 12, at = (k) => (k / n) * (PI / 2)
    for (const [p, q, normal] of [[[r - w / 2, y + h / 2], [r + w / 2, y + h / 2], () => [0, 1, 0]], [[r + w / 2, y + h / 2], [r + w / 2, y - h / 2], (a) => [cos(a), 0, sin(a)]], [[r - w / 2, y - h / 2], [r - w / 2, y + h / 2], (a) => [-cos(a), 0, -sin(a)]]]) s.sheet(mat, tone, 1, n, (u, v) => {
      const a = at(v * n), rr = mix(p[0], q[0], u)
      return [-1 + rr * cos(a), mix(p[1], q[1], u), -1 + rr * sin(a)]
    }, (u, v) => normal(at(v * n)))
  }
  arc(1 - side, 0.9, 0.07, 0.17, mats.paint, worn(frameTone, 1))
  arc(1 + side, 0.9, 0.07, 0.17, mats.paint, worn(frameTone, 1))
  arc(1, 0.93, rail * 2, 0.03, mats.zinc, '#5a6064')
  for (const a of [0.35, 1.22]) for (const r of [1 - side + 0.03, 1 + side - 0.03]) leg(s, -1 + r * cos(a), -1 + r * sin(a))
  return s.gltf()
}
/** The frame of a sorter. Its top is drawn by a shader, its wheels are models of their own. */
export function table() {
  const s = solid()
  for (const x of [-1, 1]) for (const z of [-1, 1]) {
    leg(s, x * 0.86, z * 0.86, 0.8)
    s.at([x * 0.86, 0.9, z * 0.86], () => s.box(mats.paint, worn('#39444b', 2), [0.29, 0.22, 0.29], 0.03))
    s.at([x * 0.86, 1.012, z * 0.86], () => s.cylinder(mats.steel, '#d5dadd', 0.035, 0.012, 6))
  }
  for (const k of [-1, 1]) {
    s.at([0, 0.86, k * 0.97], () => s.box(mats.paint, worn('#39444b', 3), [1.5, 0.16, 0.06], 0.01))
    s.at([k * 0.97, 0.86, 0], () => s.box(mats.paint, worn('#39444b', 4), [0.06, 0.16, 1.5], 0.01))
  }
  s.at([0, 0.72, 0], () => s.box(mats.dull, '#22282d', [1.3, 0.34, 1.3], 0.05))
  return s.gltf()
}
/** One wheel of a sorter. It rolls along X and turns about Y. */
export function wheel() {
  const s = solid()
  s.cylinder(mats.dull, '#30373c', 0.095, 0.016, 12)
  for (const z of [-1, 1]) s.at([0, 0.02, z * 0.034], () => s.box(mats.steel, '#aeb4b8', [0.09, 0.05, 0.008], 0))
  s.at([0, 0.028, -0.024], () => s.cylinder(mats.rubber, '#e2701c', 0.052, 0.048, 14, 0.052, 0.012), [90, 0, 0])
  return s.gltf()
}
/** One metre of rail, stretched to where it stands: its middle is at 0. */
export function guard() {
  const s = solid()
  s.tube(mats.steel, '#c9ced2', [[-0.5, 1.17, 0], [0.5, 1.17, 0]], 0.028, 8)
  s.at([0, 1.05, 0], () => s.box(mats.steel, '#b5bbbf', [1, 0.075, 0.014], 0))
  return s.gltf()
}
export function post() {
  const s = solid()
  s.at([0, 0.96, 0], () => s.cylinder(mats.steel, '#9ea5a9', 0.024, 0.2, 8))
  s.at([0, 1.17, 0], () => s.ball(mats.steel, '#c9ced2', 0.034, 10))
  return s.gltf()
}
/** The slide from a belt down to a cage. */
export function chute() {
  const s = solid(), y = (x) => 1 - 0.13 * Math.max(0, x + 0.9)
  s.sheet(mats.steel, (p) => shade('#b9c1c5', 0.82 + 0.2 * hash(Math.round(p[2] * 60), 3)), 24, 10, (u, v) => [mix(-1, 1.12, v), y(mix(-1, 1.12, v)) - 0.004, mix(-rail, rail, u)])
  for (const k of [-1, 1]) s.sheet(mats.paint, worn(frameTone, 5), 1, 10, (u, v) => {
    const x = mix(-1, 1.12, k > 0 ? 1 - v : v)
    return [x, mix(y(x) - 0.1, y(x) + 0.24, u), k * (rail + 0.05)]
  }, () => [0, 0, k])
  for (const k of [-1, 1]) {
    s.sheet(mats.paint, worn(frameTone, 5), 1, 10, (u, v) => {
      const x = mix(-1, 1.12, k > 0 ? v : 1 - v)
      return [x, mix(y(x) - 0.02, y(x) + 0.24, u), k * (rail + 0.015)]
    }, () => [0, 0, -k])
    s.tube(mats.steel, '#c9ced2', Array.from({ length: 6 }, (_, i) => {
      const x = mix(-1, 1.12, i / 5)
      return [x, y(x) + 0.24, k * (rail + 0.032)]
    }), 0.03, 8)
    leg(s, -0.45, k * (rail - 0.02), 0.84)
    leg(s, 0.72, k * (rail - 0.02), 0.7)
  }
  return s.gltf()
}
/** The bar that closes a chute, and its lamp. */
export function gate() {
  const s = solid()
  s.box(mats.paint, (p) => shade(Math.floor(p[2] * 5.2 + 50) % 2 ? '#d5321f' : '#f1f0ea', 1), [0.05, 0.16, rail * 2 - 0.06], 0.015)
  s.at([0, 0.1, 0], () => s.box(mats.red, '#ff5040', [0.055, 0.02, rail * 1.6], 0))
  return s.gltf()
}
/** The house that parcels come out of. */
export function tunnel() {
  const s = solid(), tone = worn('#2f3b44', 6)
  s.at([-2.3, 1.02, 0], () => {
    for (const k of [-1, 1]) s.at([0, 0.1, k * 0.92], () => s.box(mats.paint, tone, [6, 1.5, 0.12], 0.04))
    s.at([0, 0.88, 0], () => s.box(mats.paint, tone, [6, 0.12, 1.96], 0.04))
    s.at([0, 0.95, 0], () => s.box(mats.paint, worn('#e6e9ea', 7), [5.6, 0.03, 0.5], 0.01))
  })
  s.at([0.71, 1.42, 0], () => {
    s.at([0, 0.35, 0], () => s.box(mats.dull, '#f0b51c', [0.05, 0.12, 1.84], 0.01))
    for (let k = 0; k < 12; k++) s.at([0.01, 0.06 + 0.012 * (k % 2), -0.63 + k * 0.115], () => s.box(mats.rubber, k % 2 ? '#191c1f' : '#202427', [0.014, 0.52, 0.112], 0), [0, 0, 4 + (k % 3) * 3])
  })
  s.at([0.72, 1.87, 0], () => s.box(mats.glow, '#ffffff', [0.03, 0.05, 1.5], 0))
  return s.gltf()
}
/** Wire is thin: a cage is mostly air. Its front, where parcels fall in, is low. */
export function cage() {
  const s = solid(), w = 1.46, l = 1.24, base = 0.31, top = 1.36, wire = (a, b, r = 0.008) => s.tube(mats.zinc, '#c3c9cc', [a, b], r, 5)
  s.at([0, base, 0], () => s.box(mats.zinc, '#a9b0b4', [l, 0.035, w], 0.01))
  for (const x of [-1, 1]) for (const z of [-1, 1]) {
    const high = x < 0 ? 0.78 : top
    s.tube(mats.paint, '#e9ecee', [[(x * l) / 2, base, (z * w) / 2], [(x * l) / 2, high, (z * w) / 2]], 0.02, 8)
    s.at([x * 0.5, 0.2, z * 0.58], () => {
      s.at([0, 0, -0.02], () => s.cylinder(mats.rubber, '#2a2d30', 0.06, 0.04, 12), [90, 0, 0])
      s.at([0, 0.08, 0], () => s.box(mats.steel, '#9aa1a5', [0.05, 0.07, 0.07], 0.01))
    })
  }
  // Two sides that go up from the front, and a back.
  for (const z of [-1, 1]) {
    s.tube(mats.paint, '#e9ecee', [[-l / 2, 0.78, (z * w) / 2], [-0.1, top, (z * w) / 2], [l / 2, top, (z * w) / 2]], 0.018, 8)
    for (let k = 1; k < 9; k++) {
      const x = -l / 2 + (k * l) / 9, high = Math.min(top, 0.78 + ((x + l / 2) / (l / 2 - 0.1)) * (top - 0.78))
      wire([x, base, (z * w) / 2], [x, high, (z * w) / 2])
    }
    for (let k = 1; k < 7; k++) {
      const y = base + (k * (top - base)) / 7, from = y < 0.78 ? -l / 2 : -l / 2 + ((y - 0.78) / (top - 0.78)) * (l / 2 - 0.1)
      wire([from, y, (z * w) / 2], [l / 2, y, (z * w) / 2])
    }
  }
  s.tube(mats.paint, '#e9ecee', [[l / 2, top, -w / 2], [l / 2, top, w / 2]], 0.018, 8)
  s.tube(mats.paint, '#e9ecee', [[-l / 2, 0.78, -w / 2], [-l / 2, 0.78, w / 2]], 0.018, 8)
  for (let k = 1; k < 11; k++) {
    const z = -w / 2 + (k * w) / 11
    wire([l / 2, base, z], [l / 2, top, z])
    wire([-l / 2, base, z], [-l / 2, 0.78, z])
  }
  for (let k = 1; k < 7; k++) wire([l / 2, base + (k * (top - base)) / 7, -w / 2], [l / 2, base + (k * (top - base)) / 7, w / 2])
  for (let k = 1; k < 4; k++) wire([-l / 2, base + (k * 0.47) / 4, -w / 2], [-l / 2, base + (k * 0.47) / 4, w / 2])
  return s.gltf()
}
/** The flat robot that lives under a cage. */
export function robot() {
  const s = solid()
  s.at([0, 0.15, 0], () => s.box(mats.paint, '#f2f3f1', [1.06, 0.15, 0.82], 0.06))
  s.at([0, 0.09, 0], () => s.box(mats.dull, '#23292d', [1.12, 0.1, 0.88], 0.05))
  s.at([0, 0.235, 0], () => s.cylinder(mats.dull, '#343c42', 0.3, 0.045, 28))
  for (const x of [-1, 1]) {
    s.at([x * 0.548, 0.125, 0], () => s.box(mats.screen, '#8fd8ff', [0.03, 0.022, 0.62], 0))
    for (const z of [-1, 1]) s.at([x * 0.55, 0.125, z * 0.37], () => s.box(mats.amber, '#ffb060', [0.03, 0.03, 0.05], 0))
  }
  return s.gltf()
}
/** The post that carries the sign of a chute. */
export function mast() {
  const s = solid()
  s.cylinder(mats.dull, '#30383d', 0.13, 0.03, 16)
  s.cylinder(mats.steel, '#aab1b5', 0.035, 2.05, 12)
  return s.gltf()
}
/** The bridge with the camera that reads addresses. */
export function reader() {
  const s = solid()
  for (const k of [-1, 1]) {
    s.at([0, 0.95, k * 0.98], () => s.box(mats.paint, worn('#e8ebec', 8), [0.3, 1.9, 0.14], 0.04))
    s.at([0.152, 1.3, k * 0.98], () => s.box(mats.screen, '#9adcff', [0.01, 0.5, 0.05], 0))
  }
  s.at([0, 1.93, 0], () => s.box(mats.paint, worn('#e8ebec', 9), [0.5, 0.26, 2.12], 0.07))
  s.at([0, 1.79, 0], () => s.box(mats.red, '#ff6050', [0.05, 0.03, 1.2], 0))
  s.at([0.1, 2.08, 0.6], () => s.cylinder(mats.amber, '#ffb060', 0.05, 0.1, 12))
  return s.gltf()
}
/** Two metres of wall, seen from its +X side: panels, a kick plate and a band of windows. */
export function panel() {
  const s = solid(), tone = (p) => shade('#c3c8c6', 0.9 + 0.12 * hash(Math.floor(p[1] * 1.02), Math.floor(p[2]), 4))
  for (let k = 0; k < 5; k++) if (k !== 3) s.at([-0.1, 0.48 + k * 1, 0], () => s.box(mats.paint, tone, [0.2, 0.985, 1.99], 0.012))
  s.at([-0.12, 3.48, 0], () => s.box(mats.window, '#cfe0ff', [0.1, 0.98, 1.99], 0))
  for (const z of [-0.98, 0, 0.98]) s.at([-0.04, 3.48, z], () => s.box(mats.paint, '#4a545b', [0.1, 1, 0.05], 0))
  s.at([0.012, 0.32, 0], () => s.box(mats.dull, worn('#5b666d', 3), [0.03, 0.64, 2], 0))
  s.at([0.018, 0.68, 0], () => s.box(mats.dull, '#d9a51d', [0.03, 0.09, 2], 0))
  s.at([0.05, 4.6, 0], () => s.box(mats.zinc, '#8c959a', [0.16, 0.12, 2], 0.01))
  return s.gltf()
}
/** Two metres of wall with an open gate, and a lorry that waits behind it. */
export function door() {
  const s = solid(), tone = '#c3c8c6'
  for (const k of [-1, 1]) s.at([0.03, 1.2, k * 0.95], () => s.box(mats.rubber, '#1d2023', [0.24, 2.4, 0.13], 0.04))
  s.at([0.03, 2.5, 0], () => s.box(mats.rubber, '#1d2023', [0.24, 0.24, 2.02], 0.04))
  
  s.at([0.06, 2.78, -0.95], () => s.at([0, 0, 0], () => s.cylinder(mats.zinc, '#a7afb3', 0.17, 1.9, 18), [90, 0, 0]))
  for (const k of [3, 4]) if (k !== 3) s.at([-0.1, 0.48 + k, 0], () => s.box(mats.paint, tone, [0.2, 0.985, 1.99], 0.012))
  s.at([-0.12, 3.48, 0], () => s.box(mats.window, '#cfe0ff', [0.1, 0.98, 1.99], 0))
  for (const z of [-0.98, 0, 0.98]) s.at([-0.04, 3.48, z], () => s.box(mats.paint, '#4a545b', [0.1, 1, 0.05], 0))
  s.at([0.05, 4.6, 0], () => s.box(mats.zinc, '#8c959a', [0.16, 0.12, 2], 0.01))
  // Inside the lorry: planks, white walls and a strip of light.
  const inner = [[[-0.2, 0.01, -0.9], [-6, 0.01, -0.9], [-6, 0.01, 0.9], [-0.2, 0.01, 0.9], [0, 1, 0], '#8d6a44'], [[-0.2, 0, -0.9], [-0.2, 2.4, -0.9], [-6, 2.4, -0.9], [-6, 0, -0.9], [0, 0, 1], '#d9dedd'], [[-6, 0, 0.9], [-6, 2.4, 0.9], [-0.2, 2.4, 0.9], [-0.2, 0, 0.9], [0, 0, -1], '#d9dedd'], [[-6, 0, -0.9], [-6, 2.4, -0.9], [-6, 2.4, 0.9], [-6, 0, 0.9], [1, 0, 0], '#bcc3c3'], [[-0.2, 2.4, -0.9], [-0.2, 2.4, 0.9], [-6, 2.4, 0.9], [-6, 2.4, -0.9], [0, -1, 0], '#e8ecec']]
  for (const [a, b, c, d, n, colour] of inner) s.mesh(mats.dull, colour, { positions: [a, b, c, d].flat(), normals: [n, n, n, n].flat(), index: [0, 1, 2, 0, 2, 3] })
  for (const k of [-0.88, 0.88]) s.at([-3, 2.2, k], () => s.box(mats.glow, '#ffffff', [5.4, 0.05, 0.03], 0))
  s.at([0.16, 3.02, 0.72], () => s.ball(mats.amber, '#ffb060', 0.07, 12))
  return s.gltf()
}
const cards = ['#b98d5c', '#a97c4b', '#c79f6e', '#d8d3c6', '#8f6a42']
function box(s, r, w, h, d) {
  const tone = cards[Math.floor(r() * cards.length)]
  s.at([0, h / 2, 0], () => s.box(mats.card, (p, n) => shade(tone, 0.88 + 0.14 * hash(Math.round(p[0] * 30), Math.round(p[1] * 30), Math.round(p[2] * 30)) * (n[1] > 0.5 ? 1.05 : 0.9)), [w, h, d], 0.012))
  s.at([0, h + 0.001, 0], () => s.box(mats.dull, shade('#d9c39a', 1), [w * 0.99, 0.004, 0.06], 0))
}
/** A rack along Z, two metres wide, with what waits in it. Its front looks to +X. */
export function rack(seed) {
  const s = solid(), r = random(seed * 31 + 3)
  for (const z of [-1, 1]) for (const x of [-0.38, 0.38]) s.at([x, 1.35, z * 0.97], () => s.box(mats.paint, '#24507f', [0.07, 2.7, 0.06], 0.01))
  for (const y of [0.16, 0.98, 1.8]) {
    for (const x of [-0.38, 0.38]) s.at([x, y, 0], () => s.box(mats.paint, '#d96d1f', [0.05, 0.1, 1.9], 0.01))
    s.at([0, y + 0.03, 0], () => s.box(mats.zinc, '#8f989d', [0.8, 0.02, 1.9], 0))
    for (let z = -0.88; z < 0.62;) {
      const w = 0.24 + r() * 0.34, h = 0.16 + r() * 0.42
      if (r() < 0.86) s.at([0.04 + r() * 0.06, y + 0.045, z + w / 2], () => box(s, r, 0.4 + r() * 0.26, h, w))
      z += w + 0.03
    }
  }
  return s.gltf()
}
/** A pallet with boxes on it. */
export function pallet(seed) {
  const s = solid(), r = random(seed * 17 + 5), wood = (p) => shade('#b08a5c', 0.8 + 0.3 * hash(Math.round(p[2] * 8), seed))
  for (let k = 0; k < 7; k++) s.at([0, 0.13, -0.36 + k * 0.12], () => s.box(mats.card, wood, [1.2, 0.022, 0.09], 0))
  for (const z of [-0.36, 0, 0.36]) s.at([0, 0.06, z], () => s.box(mats.card, wood, [1.2, 0.1, 0.09], 0))
  const rows = 1 + Math.floor(r() * 3)
  for (let y = 0; y < rows; y++) for (const x of [-0.39, 0, 0.39]) for (const z of [-0.2, 0.2]) if (y < rows - 1 || r() < 0.7) s.at([x, 0.145 + y * 0.33, z], () => box(s, r, 0.37, 0.32, 0.38), [0, (r() - 0.5) * 6, 0])
  return s.gltf()
}
/** The desk of whoever plays: two screens, a lamp, a cup. */
export function desk() {
  const s = solid()
  s.at([0, 0.76, 0], () => s.box(mats.paint, '#d9dcda', [0.8, 0.05, 1.9], 0.02))
  for (const x of [-0.32, 0.32]) for (const z of [-0.85, 0.85]) s.at([x, 0.37, z], () => s.box(mats.steel, '#7f888d', [0.05, 0.74, 0.05], 0))
  for (const k of [-1, 1]) s.at([-0.1, 1.12, k * 0.44], () => {
    s.box(mats.dull, '#1a1e21', [0.05, 0.5, 0.82], 0.02)
    s.at([0.027, 0, 0], () => s.box(mats.screen, '#7fd0ff', [0.006, 0.43, 0.75], 0))
    s.at([-0.05, -0.28, 0], () => s.box(mats.dull, '#1a1e21', [0.05, 0.2, 0.1], 0))
  }, [0, k * -9, 0])
  s.at([0.22, 0.795, 0], () => s.box(mats.dull, '#2a2f33', [0.18, 0.02, 0.5], 0.005))
  s.at([0.24, 0.785, 0.62], () => s.cylinder(mats.paint, '#d93a2b', 0.045, 0.11, 16))
  s.at([0.9, 0, 0.1], () => {
    s.cylinder(mats.dull, '#23282c', 0.28, 0.05, 20)
    s.cylinder(mats.steel, '#9aa1a5', 0.035, 0.45, 10)
    s.at([0, 0.48, 0], () => s.box(mats.rubber, '#2c4a63', [0.46, 0.09, 0.46], 0.04))
    s.at([0.23, 0.8, 0], () => s.box(mats.rubber, '#2c4a63', [0.07, 0.5, 0.42], 0.03))
  })
  return s.gltf()
}
/** A pillar of the hall. */
export function pillar() {
  const s = solid()
  for (const k of [-1, 1]) s.at([k * 0.14, 3, 0], () => s.box(mats.paint, worn('#8f999e', 2), [0.03, 6, 0.28], 0))
  s.at([0, 3, 0], () => s.box(mats.paint, worn('#8f999e', 2), [0.28, 6, 0.03], 0))
  s.at([0, 0.6, 0], () => s.box(mats.dull, (p) => shade(Math.floor((p[1] + p[0] + p[2]) * 5 + 50) % 2 ? '#e0a818' : '#1e2124', 1), [0.42, 1.2, 0.42], 0.03))
  return s.gltf()
}
/** Somebody has put up a small tree. */
export function tree() {
  const s = solid(), r = random(77)
  s.cylinder(mats.card, '#5a3d26', 0.05, 0.5, 8)
  for (let k = 0; k < 7; k++) {
    const y = 0.35 + k * 0.24, w = 0.72 * (1 - k / 8)
    for (let i = 0; i < 26; i++) {
      const a = (i / 26) * PI * 2 + k * 0.4, l = w * (0.82 + r() * 0.3)
      s.tube(mats.card, shade('#235c33', 0.7 + r() * 0.7), [[cos(a) * 0.04, y + 0.2, sin(a) * 0.04], [cos(a) * l * 0.6, y + 0.07, sin(a) * l * 0.6], [cos(a) * l, y - 0.03, sin(a) * l]], [0.05, 0.045, 0.004], 4)
      if (r() < 0.3) s.at([cos(a) * l * 0.92, y - 0.03, sin(a) * l * 0.92], () => s.ball(r() < 0.5 ? mats.amber : mats.paint, r() < 0.5 ? '#ffcf80' : '#c9242a', 0.03, 8))
    }
  }
  s.at([0, 2.12, 0], () => s.ball(mats.amber, '#ffd890', 0.07, 10))
  return s.gltf()
}
export const models = () => ({
  bed: bed(), bend: bend(), table: table(), wheel: wheel(), guard: guard(), post: post(), chute: chute(), gate: gate(), tunnel: tunnel(), cage: cage(), robot: robot(), mast: mast(), reader: reader(),
  panel: panel(), door: door(), 'rack-0': rack(1), 'rack-1': rack(2), 'pallet-0': pallet(1), 'pallet-1': pallet(3), desk: desk(), pillar: pillar(), tree: tree(),
})
