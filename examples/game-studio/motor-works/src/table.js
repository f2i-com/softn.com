// The table in decimetres: X to the right, Z towards the player, the ball 0.135 in radius.
// Everything that a ball can touch is a line with a thickness.
export const radius = 0.135, centre = -0.2, wide = 5, long = 10.6, top = -5.3
export const arch = { x: 0, z: -2.6, r: 2.5 }
/** Points on a bent line through the given ones. */
export function bent(points, steps = 6) {
  const out = []
  for (let i = 0; i < points.length - 1; i++) {
    const [a, b, c, d] = [points[Math.max(0, i - 1)], points[i], points[i + 1], points[Math.min(points.length - 1, i + 2)]]
    for (let k = 0; k < steps; k++) {
      const t = k / steps
      out.push(b.map((_, n) => 0.5 * (2 * b[n] + (c[n] - a[n]) * t + (2 * a[n] - 5 * b[n] + 4 * c[n] - d[n]) * t * t + (3 * b[n] - a[n] - 3 * c[n] + d[n]) * t * t * t)))
    }
  }
  out.push(points.at(-1))
  return out
}
const round = (x, z, r, from, to, steps) => Array.from({ length: steps + 1 }, (_, i) => {
  const a = ((from + ((to - from) * i) / steps) * Math.PI) / 180
  return [x + Math.cos(a) * r, z - Math.sin(a) * r]
})
const both = (list) => [list, list.map(([u, z]) => [-u, z])]
/** From a place beside the middle of the field to one on the table. */
const at = ([u, z]) => [u + centre, z]

/** Walls: { points, r, kind }. `kind` says how the ball leaves them, and how they look. */
export const walls = []
const wall = (kind, points, r = 0.03, more) => walls.push({ kind, points, r, ...more })
// The cabinet, with the arch at the top. The lane of the plunger runs along its right side.
wall('steel', [[-2.5, 4.55], [-2.5, -2.6], ...round(arch.x, arch.z, arch.r, 180, 0, 40).slice(1), [2.5, 5.1]], 0.02)
wall('steel', [[2.13, 5.1], [2.13, -2.16]], 0.035)
// The bottom, where a ball rolls to the drain.
wall('wood', [[-2.5, 4.55], at([-0.62, 5.12])], 0.03)
wall('wood', [[2.1, 4.55], at([0.62, 5.12])], 0.03)
// Two ways lead around the arch. Between them a slow ball falls into the lanes.
export const guides = {
  left: [[-2.02, -1.0], [-2.02, -2.6], ...round(arch.x, arch.z, 2.02, 174, 118, 9)],
  right: [[1.68, -1.1], [1.68, -2.55], ...bent([[1.68, -2.55], [1.6, -3.25], [1.34, -3.85], [0.95, -4.36]], 4).slice(1)],
}
wall('steel', guides.left)
wall('steel', guides.right)
for (const x of [-0.32, 0.32]) wall('lane', [[x, -4.22], [x, -3.76]], 0.045)
// Slingshots, the lanes beside them, and what guides a ball to the flippers.
export const slings = both([[1.47, 2.4], [1.47, 3.18], [1.0, 3.5]]).map((points, i) => ({ id: i, side: i ? -1 : 1, points: points.map(at) }))
for (const { id, points: [a, b, c] } of slings) {
  wall('rubber', [a, b, c], 0.05)
  wall('sling', [c, a], 0.05, { sling: id })
}
for (const points of both([[1.95, 2.62], [1.95, 3.5], [1.12, 4.0]])) wall('steel', points.map(at), 0.03)
for (const [post] of both([[1.95, 2.56]])) wall('rubber', [at(post), at(post)], 0.05)
// The mouths of the two ramps, and the scoop between them.
export const ramps = [
  { id: 'left', mouth: { x: -1.16, z: -0.95, way: [-0.13, -0.99], half: 0.27 }, path: [[-1.16, 0, -0.95], [-1.25, 0.42, -1.65], [-1.36, 0.88, -2.35], [-1.6, 1.08, -3.05], [-1.98, 1.1, -3.3], [-2.27, 1.06, -2.95], [-2.32, 0.98, -2.2], [-2.3, 0.8, -0.6], [-2.28, 0.62, 1.0], [-2.12, 0.5, 1.95], [-1.89, 0.36, 2.55]], open: 14, leave: [0, 6] },
  { id: 'right', mouth: { x: 0.8, z: -1.05, way: [0.12, -0.99], half: 0.27 }, path: [[0.8, 0, -1.05], [0.88, 0.42, -1.75], [0.98, 0.88, -2.45], [1.18, 1.08, -3.1], [1.52, 1.1, -3.35], [1.86, 1.06, -3.02], [1.92, 0.98, -2.3], [1.9, 0.8, -0.7], [1.88, 0.62, 0.95], [1.72, 0.5, 1.95], [1.49, 0.36, 2.55]], open: 14, leave: [0, 6] },
]
for (const { mouth: { x, z, way: [wx, wz], half }, id } of ramps) {
  const side = [-wz, wx], end = (s, far) => [x + side[0] * half * s + wx * far, z + side[1] * half * s + wz * far]
  // Pointed at the back, so that no ball stays there.
  wall('ramp', [end(-1, 0), end(-1, 1.12), end(0, 1.55), end(1, 1.12), end(1, 0)], 0.03, { ramp: id })
}
export const scoop = { x: -0.18, z: -1.62, r: 0.25, out: [0.12, 1] }
wall('steel', [[-0.5, -1.24], [-0.48, -1.74], [-0.18, -2.0], [0.12, -1.74], [0.14, -1.24]], 0.035)
export const bumpers = [{ x: -0.72, z: -3.22 }, { x: 0.55, z: -3.16 }, { x: -0.1, z: -2.52 }].map((b, id) => ({ id, r: 0.34, ...b }))
/** Four drop targets on the left, three that stand on the right. */
const row = (a, b, count, kind) => Array.from({ length: count }, (_, i) => {
  const t = (i + 0.5) / count, dx = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dx, dz), half = (l / count) * 0.45
  return { id: i, kind, x: a[0] + dx * t, z: a[1] + dz * t, along: [dx / l, dz / l], half }
})
export const drops = row([-2.33, 0.05], [-2.2, 1.37], 4, 'drop'), stands = row([1.95, 0.1], [1.83, 1.2], 3, 'stand')
wall('rubber', [[-2.5, -0.1], [-2.36, -0.05]], 0.05)
wall('rubber', [[-2.44, 1.5], [-2.24, 1.47], [-2.26, 2.0], [-2.5, 2.28]], 0.05)
wall('steel', [[-2.46, 0], [-2.36, 1.45]], 0.02)
wall('rubber', [[2.1, -0.05], [1.98, 0]], 0.05)
wall('rubber', [[2.04, 1.33], [1.84, 1.3], [1.85, 2.0], [2.1, 2.28]], 0.05)
wall('steel', [[2.06, 0], [1.96, 1.3]], 0.02)
/** Lines that notice a ball: two ends, and an id. */
export const lines = [
  { id: 'spinner', a: [-2.48, -1.3], b: [-2.04, -1.3] },
  { id: 'loop', a: [1.7, -1.5], b: [2.1, -1.5] },
  ...[-0.64, 0, 0.64].map((x, i) => ({ id: 'lane' + i, a: [x - 0.3, -3.95], b: [x + 0.3, -3.95] })),
  { id: 'outL', a: at([-2.28, 3.0]), b: at([-1.97, 3.0]) }, { id: 'inL', a: at([-1.92, 2.95]), b: at([-1.52, 2.95]) },
  { id: 'inR', a: at([1.52, 2.95]), b: at([1.92, 2.95]) }, { id: 'outR', a: at([1.97, 3.0]), b: at([2.28, 3.0]) },
]
/** A flap that a ball passes only on its way up. */
export const flap = { a: [2.14, -2.22], b: [2.5, -2.62] }
/** A gate across the arch that turns a plunged ball into the lanes. It is open for a ball that goes around. */
export const gate = { a: [-0.99, -4.96], b: [-0.95, -4.4] }
export const plunger = { x: 2.325, z: 4.62, reach: 0.42 }
export const drain = 5.02
export const flippers = [-1, 1].map((side) => ({ side, x: centre + side * 0.97, z: 4.1, long: 0.8, thick: [0.125, 0.07], rest: 0.5, up: -0.5 }))
