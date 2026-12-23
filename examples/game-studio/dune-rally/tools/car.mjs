// The rally car. Its body is where three outlines meet: from the side, from above and from the front.
import { linear } from '../../arcade/tools/gltf.mjs'
import { laid, material, rounded, solid } from '../../arcade/tools/solid.mjs'
import { melt, outline, skin, within } from '../../arcade/tools/sculpt.mjs'
import { smooth } from '../../arcade/tools/noise.mjs'

const bone = '#e9e4d8', teal = '#0b4a59', coral = '#e2492a', black = '#0b0d0f', trim = '#15181b'
const paint = material('Paint', { rough: 0.42, coat: 1, coatRough: 0.05 }), decal = material('Decal', { rough: 0.4, coat: 1, coatRough: 0.06 }),
  glass = material('Glass', { rough: 0.05, coat: 1, coatRough: 0.02 }), plastic = material('Plastic', { rough: 0.72 }), rubber = material('Rubber', { rough: 0.9 }),
  metal = material('Metal', { rough: 0.32, metal: 0.9 }), lamp = material('Lamp', { rough: 0.12, coat: 1, coatRough: 0.03 }),
  red = material('Tail light', { rough: 0.25, coat: 1, glow: [0.5, 0.02, 0.01] }), mudflap = material('Mud flap', { rough: 0.65 })
/** Where the wheels are, from the ground in the middle of the car. The front is at -Z. */
export const axle = { x: 0.79, y: 0.33, z: 1.27, r: 0.33 }

const both = (points) => [...points, ...points.filter(([x]) => x > 0).reverse().map(([x, y]) => [-x, y])]
const lowSide = outline([[-1.96, 0.25], [-2.05, 0.35], [-2.06, 0.56], [-1.97, 0.69], [-1.5, 0.8], [-0.86, 0.9], [0.2, 0.93], [1.5, 0.98], [1.88, 0.95], [1.97, 0.86], [1.99, 0.46], [1.84, 0.27], [1.2, 0.2], [-1.2, 0.2]]),
  lowTop = outline(both([[0, -2.08], [0.5, -2.03], [0.76, -1.88], [0.86, -1.5], [0.885, -0.6], [0.885, 0.8], [0.865, 1.5], [0.79, 1.86], [0.5, 1.99], [0, 2.01]])),
  lowFront = outline(both([[0, 0.1], [0.78, 0.1], [0.85, 0.3], [0.885, 0.58], [0.868, 0.82], [0.81, 1.0], [0, 1.03]])),
  cabSide = outline([[-0.98, 0.85], [-0.27, 1.315], [-0.02, 1.38], [0.5, 1.405], [1.1, 1.375], [1.37, 1.32], [1.83, 0.95], [1.6, 0.8], [-0.8, 0.8]]),
  cabTop = outline(both([[0, -1.02], [0.52, -0.94], [0.72, -0.72], [0.8, -0.3], [0.8, 1.2], [0.71, 1.7], [0, 1.88]])),
  cabFront = outline(both([[0, 0.7], [0.83, 0.7], [0.79, 0.95], [0.63, 1.32], [0.53, 1.4], [0, 1.425]]))
const scoop = outline([[0.0, 1.38], [0.02, 1.47], [0.12, 1.485], [0.5, 1.41], [0.5, 1.36]])

export function shell(x, y, z) {
  const side = Math.abs(x)
  let low = within(within(lowSide(z, y), lowTop(x, z), 0.13), lowFront(x, y), 0.07)
  // The bonnet is a little hollow on both sides of its middle.
  low += 0.011 * smooth(0.1, 0.3, side) * smooth(0.66, 0.45, side) * smooth(-0.85, -1.05, z) * smooth(-1.95, -1.6, z)
  // A line that is pressed into the doors.
  low += 0.012 * Math.exp(-(((y - 0.69 - 0.02 * z) / 0.045) ** 2)) * smooth(0.6, 0.8, side) * smooth(1.35, 1.1, Math.abs(z))
  const cab = within(within(cabSide(z, y), cabTop(x, z), 0.09), cabFront(x, y), 0.07)
  let d = melt(low, cab, 0.045)
  d = melt(d, within(scoop(z, y), side - 0.2, 0.03), 0.03)
  for (const at of [-axle.z, axle.z]) {
    const r = Math.hypot(z - at, y - axle.y)
    d = melt(d, within(Math.max(r - 0.452, 0.3 - y), Math.max(side - 0.925, 0.6 - side), 0.035), 0.06)
    d = within(d, 0.398 - r - smooth(0.6, 0.5, side) * 0.8, 0.012)
  }
  return d
}

const letters = { S: ['111', '100', '111', '001', '111'], O: ['111', '101', '101', '101', '111'], F: ['111', '100', '110', '100', '100'], T: ['111', '010', '010', '010', '010'], N: ['1001', '1101', '1011', '1001', '1001'], 7: ['111', '001', '010', '010', '010'], 2: ['111', '001', '111', '100', '111'] }
export function car() {
  const s = solid(), body = skin(shell, [[-1, 0.12, -2.14], [1, 1.52, 2.06]], 0.0295), white = linear(bone), deep = linear(teal), under = linear(black)
  // The colours meet under a stripe, which hides that they meet between two corners of the mesh.
  const line = (z) => 0.545 + 0.085 * (z + 2) / 2 + 0.16 * smooth(0.7, 1.75, z)
  s.mesh(paint, (p) => (p[1] < 0.235 || Math.abs(p[0]) < 0.6 && p[1] < 0.3 ? under : p[1] < line(p[2]) ? deep : white), body)

  const views = {
    right: laid(shell, (z, y) => [1.4, y, z], [-1, 0, 0]), left: laid(shell, (z, y) => [-1.4, y, z], [1, 0, 0]),
    front: laid(shell, (x, y) => [x, y, -2.6], [0, 0, 1]), back: laid(shell, (x, y) => [x, y, 2.6], [0, 0, -1]), top: laid(shell, (x, z) => [x, 2, z], [0, -1, 0]),
  }
  const lift = { Decal: 0.0035, Glass: 0.005, Plastic: 0.0045, Lamp: 0.006, 'Tail light': 0.006 }
  /** A sheet on the body, seen from one side. `f` answers a place in that view. */
  const patch = (view, mat, colour, across, along, f, more = 0) => {
    const put = views[view], [a, b, c] = [[0.4, 0.5], [0.6, 0.5], [0.5, 0.7]].map(([u, v]) => put(...f(u, v)))
    const x = b.p.map((q, k) => q - a.p[k]), y = c.p.map((q, k) => q - a.p[k])
    // The front of a sheet is the side that looks away from the body.
    const turn = (x[1] * y[2] - x[2] * y[1]) * a.n[0] + (x[2] * y[0] - x[0] * y[2]) * a.n[1] + (x[0] * y[1] - x[1] * y[0]) * a.n[2] < 0
    s.sheet(mat, colour, across, along, (u, v) => {
      const { p, n } = put(...f(turn ? 1 - u : u, v)), up = lift[mat.name] - 0.003 + more
      return p.map((q, k) => q + n[k] * up)
    }, (u, v) => put(...f(turn ? 1 - u : u, v)).n)
  }
  const sides = (...rest) => {
    patch('right', ...rest)
    patch('left', ...rest)
  }
  // From the right one sees -Z on the right, so u runs from the back to the front.
  const quad = (view, mat, colour, corners, r = 0.12, n = 16, more = 0) => patch(view, mat, colour, n, n, rounded(corners, r), more)
  const pair = (mat, colour, corners, r, n, more) => {
    quad('right', mat, colour, corners, r, n, more)
    quad('left', mat, colour, corners, r, n, more)
  }
  // Glass ----------------------------------------------------------------
  const dark = '#0a1013'
  quad('front', glass, dark, [[0.675, 0.945], [-0.675, 0.945], [-0.555, 1.31], [0.555, 1.31]], 0.1, 26)
  quad('back', glass, dark, [[-0.6, 1.02], [0.6, 1.02], [0.52, 1.305], [-0.52, 1.305]], 0.12, 22)
  pair(glass, dark, [[0.3, 0.985], [-0.62, 0.972], [-0.2, 1.268], [0.3, 1.3]], 0.05, 20)
  pair(glass, dark, [[1.2, 1.0], [0.36, 0.988], [0.36, 1.3], [1.05, 1.285]], 0.08, 20)
  pair(glass, dark, [[1.55, 1.01], [1.27, 1.003], [1.13, 1.275], [1.25, 1.265]], 0.1, 8)
  // Livery ---------------------------------------------------------------
  const band = (from, to, low, tall) => (u, v) => {
    const z = to + (from - to) * u
    return [z, line(z) + low + tall * v]
  }
  sides(decal, coral, 90, 3, band(-1.99, 1.84, -0.022, 0.05))
  sides(decal, bone, 90, 2, band(-1.99, 1.84, -0.05, 0.013))
  patch('back', decal, coral, 60, 3, (u, v) => [(u - 0.5) * 1.62, line(1.9) - 0.022 + 0.05 * v])
  for (const x of [-0.3, 0.3]) {
    patch('top', decal, x < 0 ? coral : teal, 6, 60, (u, v) => [x + (u - 0.5) * 0.15, -0.95 - v * 0.98])
    patch('top', decal, x < 0 ? coral : teal, 6, 40, (u, v) => [x + (u - 0.5) * 0.15, 1.28 - v * 1.42])
  }
  quad('right', decal, '#f4f1ea', [[0.28, 0.35], [-0.34, 0.35], [-0.34, 0.79], [0.28, 0.79]], 0.5, 16, 0.0015)
  quad('left', decal, '#f4f1ea', [[0.28, 0.35], [-0.34, 0.35], [-0.34, 0.79], [0.28, 0.79]], 0.5, 16, 0.0015)
  /** Letters of small squares. Text runs to the right of who looks at it. */
  function write(view, text, x, y, size, colour, more = 0.003) {
    const right = view === 'right' || view === 'front' ? -1 : 1, count = [...text].reduce((n, c) => n + letters[c][0].length + 1, -1)
    let col = -count / 2
    for (const c of text) {
      letters[c].forEach((row, r) => {
        for (const run of row.matchAll(/1+/g)) {
          const a = x + right * (col + run.index) * size, b = a + right * run[0].length * size, top = y + (2.5 - r) * size
          const l = Math.min(a, b), h = Math.max(a, b), flip = view === 'right' || view === 'left' ? [h, l] : [l, h]
          patch(view, decal, colour, Math.max(2, run[0].length * 2), 2, (u, v) => {
            const z = view === 'right' || view === 'left' ? flip[0] + (flip[1] - flip[0]) * u : view === 'front' ? flip[1] + (flip[0] - flip[1]) * u : flip[0] + (flip[1] - flip[0]) * u
            return [z, top - size + size * 1.02 * v]
          }, more)
        }
      })
      col += letters[c][0].length + 1
    }
  }
  for (const view of ['right', 'left']) {
    write(view, '27', -0.03, 0.57, 0.062, black, 0.004)
    write(view, 'SOFTN', 0.92, 0.76, 0.017, teal)
  }
  write('front', 'SOFTN', 0, 1.265, 0.0145, bone, 0.004)
  // Gaps between the panels ----------------------------------------------
  const seam = (view, points, wide = 0.009) => {
    const long = points.slice(1).map((p, i) => Math.hypot(p[0] - points[i][0], p[1] - points[i][1])), total = long.reduce((a, b) => a + b)
    const at = (v) => {
      let left = v * total, i = 0
      while (i < long.length - 1 && left > long[i]) left -= long[i++]
      const t = left / long[i], a = points[i], b = points[i + 1]
      return { p: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], n: [-(b[1] - a[1]) / long[i], (b[0] - a[0]) / long[i]] }
    }
    patch(view, plastic, black, 1, Math.ceil(total / 0.03), (u, v) => {
      const { p, n } = at(v)
      return [p[0] + n[0] * (u - 0.5) * wide, p[1] + n[1] * (u - 0.5) * wide]
    })
  }
  for (const view of ['right', 'left']) {
    seam(view, [[0.33, 1.31], [0.33, 0.62], [0.3, 0.3]])
    seam(view, [[-0.68, 0.95], [-0.72, 0.62], [-0.68, 0.3]])
    seam(view, [[0.3, 0.3], [-0.68, 0.3]])
    seam(view, [[-1.72, 0.735], [-0.86, 0.885]])
  }
  seam('top', [[-0.7, -0.88], [-0.4, -0.99], [0.4, -0.99], [0.7, -0.88]])
  seam('top', [[-0.66, -1.86], [-0.3, -1.945], [0.3, -1.945], [0.66, -1.86]])
  seam('back', [[-0.7, 0.87], [-0.68, 0.55], [0.68, 0.55], [0.7, 0.87]])
  // Nose -------------------------------------------------------------------
  quad('front', plastic, black, [[0.4, 0.545], [-0.4, 0.545], [-0.42, 0.645], [0.42, 0.645]], 0.2, 18)
  quad('front', plastic, black, [[0.56, 0.3], [-0.56, 0.3], [-0.62, 0.455], [0.62, 0.455]], 0.3, 20)
  for (const m of [1, -1]) {
    const f = (list) => (m > 0 ? list : [list[1], list[0], list[3], list[2]].map(([x, y]) => [-x, y]))
    quad('front', plastic, black, f([[0.815, 0.555], [0.47, 0.545], [0.47, 0.69], [0.79, 0.7]]), 0.3, 12)
    quad('front', lamp, '#dfe8ea', f([[0.79, 0.57], [0.5, 0.56], [0.5, 0.672], [0.77, 0.685]]), 0.4, 12, 0.003)
    quad('back', plastic, black, f([[-0.79, 0.7], [-0.5, 0.7], [-0.5, 0.86], [-0.76, 0.87]]).map(([x, y]) => [x, y]), 0.3, 10)
    quad('back', red, '#a51208', f([[-0.77, 0.715], [-0.52, 0.715], [-0.52, 0.845], [-0.745, 0.855]]), 0.35, 10, 0.003)
    patch('top', plastic, black, 6, 8, (u, v) => [m * 0.47 + (u - 0.5) * 0.17, -1.22 - v * 0.24])
  }
  quad('back', plastic, trim, [[-0.6, 0.31], [0.6, 0.31], [0.64, 0.5], [-0.64, 0.5]], 0.2, 14)
  for (let i = 0; i < 5; i++) s.at([0, 0.325 + i * 0.027, -2.075 + Math.abs(i - 2) * 0.002], (q) => q.box(plastic, trim, [1.02, 0.006, 0.02], 0))
  // Four lamps on a bar before the bonnet.
  s.tube(metal, '#2a2e31', [[-0.52, 0.77, -1.9], [-0.44, 0.84, -1.93], [0.44, 0.84, -1.93], [0.52, 0.77, -1.9]], 0.014, 8)
  for (const x of [-0.36, -0.125, 0.125, 0.36]) s.at([x, 0.845, -1.9], (q) => {
    q.lathe(plastic, black, [[0, 0], [0.07, 0.005], [0.098, 0.035], [0.102, 0.085], [0.102, 0.085], [0.09, 0.087], [0.086, 0.075]], 22)
    q.at([0, 0.074, 0], (g) => g.lathe(lamp, '#f0efe4', [[0, 0.012], [0.05, 0.009], [0.088, 0]].reverse(), 22))
  }, [-90, 0, 0])
  // Under and behind -------------------------------------------------------
  s.at([0, 0.235, -1.83], (q) => q.box(metal, '#8d9294', [0.86, 0.012, 0.62], 0.004), [9, 0, 0])
  for (const m of [1, -1]) {
    s.at([m * 0.86, 0.225, 0], (q) => q.box(plastic, trim, [0.07, 0.085, 1.62], 0.02))
    for (const [z, wide] of [[-0.83, 0.2], [1.72, 0.22]]) s.at([m * 0.8, 0.235, z], (q) => q.box(mudflap, coral, [wide, 0.29, 0.008], 0), [-7, 0, 0])
    // Mirrors.
    s.at([m * 0.9, 1.035, -0.5], (q) => q.box(paint, bone, [0.19, 0.115, 0.085], 0.036), [0, m * -8, 0])
    s.at([m * 0.9, 1.035, -0.455], (q) => q.box(glass, '#5b6a70', [0.15, 0.085, 0.006], 0), [0, m * -8, 0])
    s.at([m * 0.82, 0.985, -0.52], (q) => q.box(plastic, black, [0.09, 0.03, 0.05], 0.008), [0, 0, m * 24])
    // The rear wing on its two feet.
    s.at([m * 0.66, 1.44, 1.56], (q) => q.plate(paint, teal, [[-0.24, -0.1], [0.2, -0.13], [0.24, 0.12], [-0.12, 0.15]], 0.014), [0, 90, 0])
    s.at([m * 0.34, 1.37, 1.5], (q) => q.box(plastic, black, [0.02, 0.13, 0.13], 0.004), [-14, 0, 0])
  }
  s.sheet(paint, coral, 24, 14, (u, v) => {
    const a = v * Math.PI * 2, c = Math.cos(a), t = 0.022 * Math.sin(a) * Math.sqrt(Math.max(0, 0.5 + 0.5 * c)) * 1.7
    return [(u - 0.5) * 1.31, 1.475 + t - c * 0.035 + 0.02 * (1 - c * c), 1.55 - c * 0.16]
  })
  quad('top', plastic, black, [[-0.155, 0.012], [0.155, 0.012], [0.16, 0.05], [-0.16, 0.05]], 0, 4)
  s.at([0, 1.43, 0.004], (q) => q.box(plastic, black, [0.3, 0.052, 0.02], 0.004), [-12, 0, 0])
  s.tube(metal, '#5a5f62', [[0.42, 0.29, 1.7], [0.42, 0.285, 2.03]], 0.042, 14)
  s.at([0.42, 0.285, 2.031], (q) => q.cylinder(plastic, black, 0.036, 0.001, 14, 0.036, 0), [90, 0, 0])
  s.tube(plastic, black, [[-0.3, 1.39, 1.1], [-0.3, 1.62, 1.24], [-0.3, 1.86, 1.42]], [0.007, 0.004, 0.002], 6)
  for (const [x, y, z] of [[0.62, 0.42, -2.06], [-0.62, 0.4, 2.0]]) s.at([x, y, z], (q) => q.tube(mudflap, '#c21d12', Array.from({ length: 14 }, (_, i) => [Math.cos((i / 14) * 6.283) * 0.036, Math.sin((i / 14) * 6.283) * 0.036, 0]), 0.009, 6, true))
  // Wipers.
  for (const x of [-0.42, 0.1]) {
    const a = views.front(x, 0.955), b = views.front(x + 0.46, 1.0)
    s.tube(plastic, black, [a.p, b.p].map((p) => [p[0], p[1] + 0.012, p[2] - 0.012]), 0.007, 5)
  }
  return s.gltf()
}

/** One wheel. Its axle is the X axis and its outer side looks to +X. */
export function wheel() {
  const s = solid(), rim = material('Rim', { rough: 0.35, coat: 0.8, coatRough: 0.12 })
  s.at([0, 0, 0], (q) => {
    // Along the lathe: from the inner side of the wheel to the outer one.
    q.lathe(rubber, '#1a1a1b', [[0.2, -0.085], [0.235, -0.1], [0.29, -0.106], [0.316, -0.098], [0.322, -0.088], [0.322, 0.088], [0.316, 0.098], [0.29, 0.106], [0.235, 0.1], [0.2, 0.085]], 44)
    q.lathe(rubber, '#8e8a80', [[0.262, 0.1062], [0.274, 0.1066]], 44)
    q.lathe(rim, '#e4e2da', [[0.17, -0.09], [0.205, -0.088], [0.212, -0.08], [0.2, -0.05], [0.19, 0.0], [0.196, 0.06], [0.212, 0.082], [0.205, 0.096], [0.195, 0.09], [0.186, 0.06], [0.176, 0.02]], 44)
    q.lathe(metal, '#777a7c', [[0.05, 0.0], [0.05, 0.0], [0.145, 0.0], [0.145, 0.0], [0.145, -0.022], [0.145, -0.022], [0.05, -0.022]].reverse(), 32)
    q.cylinder(rim, '#e4e2da', 0.052, 0.062, 20)
    for (let i = 0; i < 8; i++) for (const m of [-1, 1]) q.at([0, 0, 0], (g) => g.at([0.12, 0.042, m * 0.0165], (h) => h.box(rim, '#e4e2da', [0.165, 0.026, 0.017], 0.005), [0, m * -5, 12]), [0, i * 45, 0])
    for (let i = 0; i < 5; i++) q.at([0.033 * Math.cos(i * 1.2566), 0.06, 0.033 * Math.sin(i * 1.2566)], (g) => g.cylinder(metal, '#b9bcbd', 0.008, 0.012, 6))
    for (let i = 0; i < 44; i++) for (const m of [-1, 0, 1]) {
      const a = (i + (m ? 0.5 : 0)) * (360 / 44)
      q.at([0, 0, 0], (g) => g.at([0.3265, m * 0.06, 0], (h) => h.box(rubber, '#141415', [0.017, m ? 0.052 : 0.046, 0.031], 0), [m * 14, 0, 0]), [0, a, 0])
    }
  }, [0, 0, -90])
  return s.gltf()
}
