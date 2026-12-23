// A person from soft shapes: every point in space knows how far it is from the skin.
import { bone, bones } from '../src/skeleton.js'
import { melt, skin } from './sculpt.mjs'

const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v))
const smooth = (a, b, v) => {
  const t = clamp((v - a) / (b - a))
  return t * t * (3 - 2 * t)
}
const world = []
bones.forEach((b, i) => (world[i] = b.parent < 0 ? b.offset : b.offset.map((v, k) => v + world[b.parent][k])))
const joint = (name) => world[bone[name]]
const mixed = (a, b, t) => a.map((v, k) => v + (b[k] - v) * t)
const plus = (a, b) => a.map((v, k) => v + b[k])

/** A cone with round ends. */
function cone(a, b, ra, rb) {
  const d = b.map((v, k) => v - a[k]),
    ll = d[0] ** 2 + d[1] ** 2 + d[2] ** 2
  return (x, y, z) => {
    const px = x - a[0],
      py = y - a[1],
      pz = z - a[2]
    const t = clamp((px * d[0] + py * d[1] + pz * d[2]) / ll)
    return Math.hypot(px - d[0] * t, py - d[1] * t, pz - d[2] * t) - (ra + (rb - ra) * t)
  }
}
/** An egg, which may be turned about X and Z. */
function egg(c, r, tiltX = 0, tiltZ = 0) {
  const cx = Math.cos(tiltX), sx = Math.sin(tiltX), cz = Math.cos(tiltZ), sz = Math.sin(tiltZ)
  return (x, y, z) => {
    let px = x - c[0], py = y - c[1], pz = z - c[2]
    ;[px, py] = [px * cz + py * sz, py * cz - px * sz]
    ;[py, pz] = [py * cx + pz * sx, pz * cx - py * sx]
    const k0 = Math.hypot(px / r[0], py / r[1], pz / r[2]),
      k1 = Math.hypot(px / r[0] ** 2, py / r[1] ** 2, pz / r[2] ** 2)
    return k1 < 1e-9 ? -Math.min(...r) : (k0 * (k0 - 1)) / k1
  }
}
const mirror = (c) => [-c[0], c[1], c[2]]

/** [bone, shape, softness of the seam] */
const shapes = { trunk: [], legs: [], hands: [], head: [], feet: [] }
const put = (group, name, shape, soft = 0.03) => shapes[group].push({ bone: bone[name], shape, soft })
put('trunk', 'hips', egg([0, 0.965, 0], [0.158, 0.105, 0.108]))
put('trunk', 'spine', egg([0, 1.09, 0.004], [0.137, 0.13, 0.096]), 0.05)
put('trunk', 'chest', egg([0, 1.275, -0.002], [0.163, 0.17, 0.116]), 0.05)
put('trunk', 'chest', egg([0, 1.395, -0.012], [0.172, 0.082, 0.098]), 0.05)
for (const side of [1, -1]) {
  const s = side > 0 ? 'L' : 'R',
    at = (c) => (side > 0 ? c : mirror(c))
  put('trunk', 'chest', egg(at([0.078, 1.338, 0.074]), [0.09, 0.064, 0.044]), 0.03)
  put('trunk', 'chest', egg(at([0.118, 1.29, -0.04]), [0.066, 0.125, 0.07]), 0.04)
  put('trunk', 'collar' + s, cone(at([0.035, 1.5, -0.03]), at([0.155, 1.432, -0.018]), 0.043, 0.042), 0.04)
  put('trunk', 'hips', egg(at([0.074, 0.918, -0.052]), [0.086, 0.09, 0.076]), 0.04)
  const shoulder = joint('arm' + s),
    elbow = joint('elbow' + s),
    wrist = joint('hand' + s)
  put('trunk', 'arm' + s, egg(plus(shoulder, at([0.012, -0.008, 0])), [0.066, 0.07, 0.064]), 0.04)
  put('trunk', 'arm' + s, cone(shoulder, elbow, 0.05, 0.039), 0.03)
  put('trunk', 'arm' + s, cone(plus(mixed(shoulder, elbow, 0.35), [0, 0, 0.016]), plus(mixed(shoulder, elbow, 0.68), [0, 0, 0.014]), 0.036, 0.034), 0.03)
  put('trunk', 'arm' + s, cone(plus(mixed(shoulder, elbow, 0.3), [0, 0, -0.018]), plus(mixed(shoulder, elbow, 0.62), [0, 0, -0.014]), 0.037, 0.033), 0.03)
  put('trunk', 'elbow' + s, cone(elbow, wrist, 0.038, 0.0255), 0.03)
  put('trunk', 'elbow' + s, cone(mixed(elbow, wrist, 0.12), mixed(elbow, wrist, 0.42), 0.042, 0.036), 0.03)
  const hip = joint('leg' + s),
    knee = joint('knee' + s),
    ankle = joint('foot' + s)
  put('trunk', 'leg' + s, cone(plus(hip, [0, -0.02, 0]), mixed(hip, knee, 0.62), 0.09, 0.068), 0.045)
  put('trunk', 'leg' + s, egg(plus(mixed(hip, knee, 0.42), [0, 0, 0.026]), [0.07, 0.17, 0.062]), 0.04)
  put('legs', 'leg' + s, cone(plus(hip, [0, -0.02, 0]), plus(knee, [0, 0.03, 0]), 0.084, 0.053), 0.03)
  put('legs', 'leg' + s, egg(plus(mixed(hip, knee, 0.42), [0, 0, 0.026]), [0.066, 0.17, 0.058]), 0.04)
  put('legs', 'leg' + s, egg(plus(mixed(hip, knee, 0.8), at([-0.03, 0, 0.022])), [0.032, 0.06, 0.034]), 0.03)
  put('legs', 'leg' + s, cone(plus(mixed(hip, knee, 0.5), [0, 0, -0.026]), plus(mixed(hip, knee, 0.9), [0, 0, -0.018]), 0.05, 0.034), 0.03)
  put('legs', 'knee' + s, egg(plus(knee, [0, 0.004, 0.026]), [0.036, 0.042, 0.03]), 0.025)
  put('legs', 'knee' + s, cone(knee, ankle, 0.047, 0.031), 0.03)
  put('legs', 'knee' + s, egg(plus(mixed(knee, ankle, 0.28), at([0.012, 0, -0.03])), [0.045, 0.11, 0.043]), 0.03)
  put('legs', 'knee' + s, egg(plus(mixed(knee, ankle, 0.24), at([-0.018, 0, -0.026])), [0.036, 0.1, 0.04]), 0.03)
  put('legs', 'knee' + s, cone(plus(mixed(knee, ankle, 0.55), [0, 0, -0.024]), plus(ankle, [0, -0.02, -0.032]), 0.026, 0.015), 0.022)
  const a = ankle
  for (const group of ['legs', 'feet']) {
    put(group, 'foot' + s, cone(plus(a, [0, -0.015, 0]), plus(a, [0, -0.058, -0.03]), 0.033, 0.034), 0.025)
    put(group, 'foot' + s, cone(plus(a, [0, -0.028, 0.008]), plus(a, at([0.004, -0.066, 0.105])), 0.034, 0.024), 0.03)
    put(group, 'foot' + s, cone(plus(a, at([0.02, -0.072, 0])), plus(a, at([0.03, -0.074, 0.11])), 0.02, 0.019), 0.03)
    put(group, 'foot' + s, cone(plus(a, at([-0.014, -0.062, 0.02])), plus(a, at([-0.022, -0.071, 0.125])), 0.02, 0.023), 0.028)
    for (let t = 0; t < 5; t++)
      put(group, 'foot' + s, cone(plus(a, at([-0.027 + t * 0.0155, -0.074, 0.125 - t * 0.006])), plus(a, at([-0.031 + t * 0.018, -0.081, 0.168 - t * 0.0095 - (t ? 0 : -0.004)])), 0.0125 - t * 0.0006, t ? 0.0092 - t * 0.0004 : 0.0128), 0.006)
  }
  // The hand lies in the plane of the arm, palm down.
  const along = mixed([0, 0, 0], plus(wrist, mirror(elbow).map((v, k) => (k ? -v : v))), 1 / 0.262),
    along3 = [along[0], along[1], 0],
    across = [0, 0, 1]
  const spot = (u, v, w = 0) => [wrist[0] + along3[0] * u - side * along3[1] * side * 0 + (side * w * Math.sin(0.6)), wrist[1] + along3[1] * u + w * Math.cos(0.6), wrist[2] + across[2] * v]
  put('hands', 'elbow' + s, cone(mixed(elbow, wrist, 0.7), wrist, 0.0295, 0.0235), 0.02)
  put('hands', 'hand' + s, cone(spot(0.005, 0), spot(0.055, 0.004), 0.0225, 0.02), 0.02)
  put('hands', 'hand' + s, cone(spot(0.03, 0.018), spot(0.088, 0.028), 0.0155, 0.0125), 0.016)
  put('hands', 'hand' + s, cone(spot(0.03, 0.002), spot(0.092, 0.008), 0.0165, 0.013), 0.016)
  put('hands', 'hand' + s, cone(spot(0.03, -0.014), spot(0.086, -0.027), 0.0155, 0.012), 0.016)
  const fingers = [[0.092, 0.03, 0.078, 0.16], [0.097, 0.0105, 0.088, 0.05], [0.094, -0.009, 0.082, -0.05], [0.085, -0.028, 0.064, -0.2]]
  for (const [u, v, long, fan] of fingers) {
    const mid = [u + long * 0.52, v + fan * long * 0.5],
      end = [u + long * 0.98, v + fan * long * 0.95]
    put('hands', 'hand' + s, cone(spot(u - 0.012, v), spot(...mid, -0.006), 0.0098, 0.0087), 0.007)
    put('hands', 'hand' + s, cone(spot(...mid, -0.006), spot(...end, -0.018), 0.0087, 0.0072), 0.006)
  }
  put('hands', 'hand' + s, cone(spot(0.02, 0.022, -0.004), spot(0.052, 0.052, -0.01), 0.0145, 0.0112), 0.012)
  put('hands', 'hand' + s, cone(spot(0.052, 0.052, -0.01), spot(0.086, 0.064, -0.016), 0.0108, 0.0085), 0.007)
}
put('head', 'neck', cone([0, 1.43, -0.022], [0, 1.575, -0.004], 0.064, 0.053), 0.03)
for (const m of [1, -1]) put('head', 'neck', cone([m * 0.018, 1.455, 0.03], [m * 0.05, 1.6, -0.018], 0.017, 0.018), 0.022)
put('head', 'neck', egg([0, 1.532, 0.043], [0.013, 0.018, 0.013]), 0.014)
put('head', 'head', egg([0, 1.69, -0.012], [0.0755, 0.089, 0.095]), 0.02)
put('head', 'head', egg([0, 1.715, 0.022], [0.066, 0.056, 0.063]), 0.02)
put('head', 'head', egg([0, 1.637, 0.032], [0.057, 0.066, 0.058]), 0.024)
put('head', 'head', cone([0, 1.584, 0.067], [0, 1.592, 0.071], 0.0215, 0.019), 0.022)
for (const m of [1, -1]) {
  put('head', 'head', cone([m * 0.053, 1.622, 0.005], [m * 0.02, 1.583, 0.062], 0.016, 0.0155), 0.022)
  put('head', 'head', egg([m * 0.041, 1.653, 0.058], [0.02, 0.014, 0.0165]), 0.02)
  put('head', 'head', cone([m * 0.012, 1.692, 0.0865], [m * 0.05, 1.6895, 0.0655], 0.0095, 0.0085), 0.016)
  put('head', 'head', egg([m * 0.0755, 1.655, -0.012], [0.0085, 0.031, 0.0185], 0.15, m * 0.12), 0.006)
  put('head', 'head', egg([m * 0.0105, 1.642, 0.101], [0.0085, 0.0075, 0.01]), 0.007)
}
put('head', 'head', cone([0, 1.686, 0.0875], [0, 1.6475, 0.107], 0.0072, 0.0088), 0.01)
put('head', 'head', egg([0, 1.6205, 0.0855], [0.0195, 0.0048, 0.0072]), 0.009)
put('head', 'head', egg([0, 1.6115, 0.0845], [0.0175, 0.0055, 0.0074]), 0.008)
const eyes = [0.031, -0.031].map((x) => [x, 1.6715, 0.0685])

function field(list, extra) {
  return (x, y, z) => {
    let d = 9
    for (const s of list) d = melt(d, s.shape(x, y, z), s.soft)
    return extra ? extra(d, x, y, z) : d
  }
}
/** Which bones a point of the skin follows. */
function weigh(list, x, y, z, k = 0.022) {
  const sum = new Map()
  let near = 9
  const d = list.map((s) => {
    const v = s.shape(x, y, z)
    near = Math.min(near, v)
    return v
  })
  list.forEach((s, i) => sum.set(s.bone, Math.max(sum.get(s.bone) ?? 0, Math.exp(-(d[i] - near) / k))))
  const best = [...sum].sort((a, b) => b[1] - a[1]).slice(0, 4),
    total = best.reduce((n, b) => n + b[1], 0)
  while (best.length < 4) best.push([0, 0])
  return best.map(([b, w]) => [b, w / total])
}

const hash = (i, j, k) => {
  let n = Math.imul(i, 374761393) + Math.imul(j, 668265263) + Math.imul(k, 1274126177)
  n = Math.imul(n ^ (n >>> 13), 1274126177)
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296
}
function noise(x, y, z) {
  const i = Math.floor(x), j = Math.floor(y), k = Math.floor(z), s = [x - i, y - j, z - k].map((t) => t * t * (3 - 2 * t))
  const line = (b, c) => hash(i, b, c) + (hash(i + 1, b, c) - hash(i, b, c)) * s[0]
  const plane = (c) => line(j, c) + (line(j + 1, c) - line(j, c)) * s[1]
  return plane(k) + (plane(k + 1) - plane(k)) * s[2]
}
const blend = (a, b, t) => a.map((v, k) => v + (b[k] - v) * t)

function part({ list, extra, box, step, colour, material, follow = list }) {
  const f = field(list, extra),
    made = skin(f, box, step),
    colors = [],
    joints = [],
    weights = []
  for (let i = 0; i < made.positions.length; i += 3) {
    const p = made.positions.slice(i, i + 3)
    colors.push(...colour(...p, made.normals.slice(i, i + 3)), 1)
    for (const [b, w] of weigh(follow, ...p)) {
      joints.push(b)
      weights.push(w)
    }
  }
  return { ...made, colors, joints, weights, material }
}
const pbr = (name, roughness, coat, coatRoughness = 0.2) => ({
  name,
  pbrMetallicRoughness: { baseColorFactor: [1, 1, 1, 1], metallicFactor: 0, roughnessFactor: roughness },
  ...(coat && { extensions: { KHR_materials_clearcoat: { clearcoatFactor: coat, clearcoatRoughnessFactor: coatRoughness } } }),
})
/** Parts that share a material become one. */
function join(parts) {
  const by = new Map()
  for (const p of parts) {
    const into = by.get(p.material.name)
    if (!into) {
      by.set(p.material.name, { ...p })
      continue
    }
    const base = into.positions.length / 3
    for (const key of ['positions', 'normals', 'colors', 'joints', 'weights']) into[key] = into[key].concat(p[key])
    into.index = into.index.concat(p.index.map((i) => i + base))
  }
  return [...by.values()]
}
export { clamp, smooth, joint, mixed, plus, cone, egg, mirror, shapes, eyes, noise, blend, part, pbr, join, bone, bones }
