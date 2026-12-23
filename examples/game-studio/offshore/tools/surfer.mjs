// Sculpts the surfer from soft shapes: every point in space knows how far it is from the skin.
import { bone, bones } from '../src/skeleton.js'
import { linear, writeGltf } from './gltf.mjs'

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

const melt = (a, b, k) => {
  const h = Math.max(k - Math.abs(a - b), 0) / k
  return Math.min(a, b) - h * h * k * 0.25
}
/** What two shapes share, with a round edge. */
const within = (a, b, k) => -melt(-a, -b, k)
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

/** The surface of a field inside a box, as smooth quads. */
function skin(f, [lo, hi], step) {
  const n = lo.map((v, k) => Math.ceil((hi[k] - v) / step) + 1),
    [nx, ny, nz] = n
  const values = new Float32Array(nx * ny * nz).fill(1),
    coarse = 4
  for (let k = 0; k < nz; k += coarse) for (let j = 0; j < ny; j += coarse) for (let i = 0; i < nx; i += coarse) {
    const c = coarse / 2
    if (Math.abs(f(lo[0] + (i + c) * step, lo[1] + (j + c) * step, lo[2] + (k + c) * step)) > step * coarse * 1.6) {
      const v = f(lo[0] + (i + c) * step, lo[1] + (j + c) * step, lo[2] + (k + c) * step)
      if (v < 0) for (let c3 = k; c3 < Math.min(nz, k + coarse); c3++) for (let b = j; b < Math.min(ny, j + coarse); b++) for (let a = i; a < Math.min(nx, i + coarse); a++) values[(c3 * ny + b) * nx + a] = v
      continue
    }
    for (let c3 = k; c3 < Math.min(nz, k + coarse); c3++) for (let b = j; b < Math.min(ny, j + coarse); b++) for (let a = i; a < Math.min(nx, i + coarse); a++)
      values[(c3 * ny + b) * nx + a] = f(lo[0] + a * step, lo[1] + b * step, lo[2] + c3 * step)
  }
  const ids = new Int32Array(nx * ny * nz).fill(-1),
    positions = [],
    index = []
  const at = (i, j, k) => (k * ny + j) * nx + i
  for (let k = 0; k < nz - 1; k++) for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
    const v = [0, 1, 2, 3, 4, 5, 6, 7].map((c) => values[at(i + (c & 1), j + ((c >> 1) & 1), k + (c >> 2))])
    if (v.every((x) => x > 0) || v.every((x) => x <= 0)) continue
    let sx = 0, sy = 0, sz = 0, count = 0
    for (let a = 0; a < 8; a++) for (const bit of [1, 2, 4]) {
      const b = a | bit
      if (b === a || v[a] > 0 === v[b] > 0) continue
      const t = v[a] / (v[a] - v[b])
      sx += (a & 1) + (bit === 1 ? t : 0)
      sy += ((a >> 1) & 1) + (bit === 2 ? t : 0)
      sz += (a >> 2) + (bit === 4 ? t : 0)
      count++
    }
    ids[at(i, j, k)] = positions.length / 3
    positions.push(lo[0] + (i + sx / count) * step, lo[1] + (j + sy / count) * step, lo[2] + (k + sz / count) * step)
  }
  for (let k = 1; k < nz - 1; k++) for (let j = 1; j < ny - 1; j++) for (let i = 1; i < nx - 1; i++) {
    const here = values[at(i, j, k)] > 0
    const quad = (other, a, b, c, d) => {
      if (here === other > 0) return
      const q = [a, b, c, d].map((p) => ids[at(...p)])
      if (q.some((p) => p < 0)) return
      if (here) q.reverse()
      index.push(q[0], q[1], q[2], q[0], q[2], q[3])
    }
    quad(values[at(i + 1, j, k)], [i, j - 1, k - 1], [i, j, k - 1], [i, j, k], [i, j - 1, k])
    quad(values[at(i, j + 1, k)], [i - 1, j, k - 1], [i - 1, j, k], [i, j, k], [i, j, k - 1])
    quad(values[at(i, j, k + 1)], [i - 1, j - 1, k], [i, j - 1, k], [i, j, k], [i - 1, j, k])
  }
  const normals = [],
    e = step * 0.5
  for (let i = 0; i < positions.length; i += 3) {
    let g
    for (let pass = 0; pass < 3; pass++) {
      const [x, y, z] = positions.slice(i, i + 3)
      g = [f(x + e, y, z) - f(x - e, y, z), f(x, y + e, z) - f(x, y - e, z), f(x, y, z + e) - f(x, y, z - e)]
      const l = Math.hypot(...g) || 1
      g = g.map((v) => v / l)
      if (pass === 2) break
      const d = clamp(f(x, y, z), -step, step)
      for (let k = 0; k < 3; k++) positions[i + k] -= g[k] * d * 0.9
    }
    normals.push(...g)
  }
  return { positions, normals, index }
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

export function surfer() {
  const tone = linear('#b67a55'), deep = linear('#8d5335'), light = linear('#cf9670'), lips = linear('#a3584c'), dark = linear('#1d1410'), shadow = linear('#6f452f')
  const skinTone = (x, y, z, n) => {
    const v = noise(x * 26, y * 26, z * 26) * 0.6 + noise(x * 90, y * 90, z * 90) * 0.4
    return blend(blend(tone, deep, 0.3 + 0.3 * v), light, clamp(n[1] * 0.35))
  }
  // The suit ends above the knee and at the wrists.
  const hem = ['L', 'R'].map((s) => ({ hip: joint('leg' + s), knee: joint('knee' + s), wrist: joint('hand' + s), elbow: joint('elbow' + s) }))
  const suit = (d, x, y, z) => {
    let v = d - 0.0045
    const seat = 0.655 + 0.006 * Math.sin(x * 60 + z * 40)
    v = within(v, seat - y, 0.014)
    const side = hem[x > 0 ? 0 : 1],
      a = side.wrist.map((w, k) => w - side.elbow[k]),
      l = Math.hypot(...a)
    v = within(v, ((x - side.wrist[0]) * a[0] + (y - side.wrist[1]) * a[1]) / l + 0.012, 0.012)
    // A round neck.
    return y < 1.43 ? v : within(v, 0.071 - Math.hypot(x, z + 0.012 - (y - 1.5) * 0.12), 0.016)
  }
  const black = linear('#15181c'), panel = linear('#e0562a'), grey = linear('#30363d')
  const suitTone = (x, y, z) => {
    const side = Math.abs(x)
    let c = black
    const inside = (v, a, b, w = 0.006) => smooth(a - w, a + w, v) * smooth(b + w, b - w, v)
    // A band across the chest and shoulders.
    const band = 1.366 - side * 0.22
    if (y < 1.25) c = blend(c, grey, 0.8 * inside(y, 0.6, 1.2, 0.03) * smooth(0.05, 0.03, Math.abs(z)) * smooth(0.1, 0.115, side))
    c = blend(c, panel, inside(y, band, band + 0.062))
    return blend(c, black, 0.12 * noise(x * 60, y * 60, z * 60))
  }
  const face = (x, y, z, n) => {
    let c = skinTone(x, y, z, n)
    const mouth = Math.exp(-(((x / 0.021) ** 2 + ((y - 1.6165) / 0.0085) ** 2) ** 1.5)) * (z > 0.07 ? 1 : 0)
    c = blend(c, lips, 0.5 * mouth)
    c = blend(c, shadow, 0.7 * Math.exp(-(((y - 1.6165) / 0.0014) ** 2)) * (Math.abs(x) < 0.02 && z > 0.075 ? 1 : 0))
    const brow = Math.exp(-(((y - 1.6975 + (Math.abs(x) - 0.03) ** 2 * 7) / 0.0042) ** 2)) * smooth(0.008, 0.014, Math.abs(x)) * smooth(0.053, 0.045, Math.abs(x))
    if (z > 0.05) c = blend(c, dark, 0.85 * brow)
    const beard = smooth(1.645, 1.6, y) * smooth(1.55, 1.575, y) * smooth(-0.01, 0.03, z) * (1 - mouth)
    c = blend(c, dark, 0.2 * beard)
    const cheek = Math.exp(-(((Math.abs(x) - 0.042) / 0.018) ** 2 + ((y - 1.652) / 0.016) ** 2))
    return blend(c, linear('#b9614a'), 0.15 * cheek)
  }
  const sockets = (d, x, y, z) => {
    for (const e of eyes) d = Math.max(d, 0.0128 - Math.hypot((x - e[0]) * 0.88, (y - e[1] + 0.12 * Math.abs(x)) * 2.35, z - e[2] - 0.006))
    return d
  }
  const scalp = [{ bone: bone.head, soft: 0.02, shape: egg([0, 1.692, -0.016], [0.0835, 0.0975, 0.1035]) },
    { bone: bone.head, soft: 0.03, shape: egg([0, 1.715, 0.02], [0.073, 0.062, 0.069]) },
    { bone: bone.head, soft: 0.04, shape: egg([0, 1.625, -0.066], [0.068, 0.078, 0.042]) }]
  // Wet hair falls in strands that part above the forehead.
  const hair = (d, x, y, z) => {
    const a = Math.atan2(x, -z - 0.01),
      strand = noise(a * 9 + y * 5, y * 13, 3) * 0.6 + noise(a * 22 + y * 9, y * 22, 7) * 0.4
    let v = d - 0.003 - 0.017 * (strand - 0.42)
    const front = smooth(-0.02, 0.05, z),
      line = 1.605 + 0.112 * front - 0.02 * Math.abs(x) * 10 * front + 0.02 * noise(a * 14, 2, 5)
    v = Math.max(v, line - y + (strand - 0.5) * 0.024)
    return v
  }
  const near = (c, r) => [c.map((v, k) => v - r[k]), c.map((v, k) => v + r[k])]
  const flesh = pbr('Skin', 0.52, 0.35, 0.32)
  const parts = [
    part({ list: shapes.trunk, extra: suit, box: [[-0.72, 0.62, -0.2], [0.72, 1.56, 0.2]], step: 0.0102, colour: suitTone, material: pbr('Wetsuit', 0.55, 0.55, 0.3) }),
    part({ list: shapes.head, extra: sockets, box: [[-0.105, 1.42, -0.13], [0.105, 1.8, 0.14]], step: 0.0046, colour: face, material: flesh }),
    part({ list: scalp, extra: hair, box: [[-0.12, 1.52, -0.15], [0.12, 1.83, 0.12]], step: 0.0058, colour: (x, y, z) => blend(linear('#2a1a10'), linear('#6b4526'), clamp(noise(x * 90, y * 24, z * 90) * 0.8 + (y - 1.7) * 2)), material: pbr('Hair', 0.42, 0.5, 0.35) }),
  ]
  for (const s of ['L', 'R']) {
    const own = (group, test) => shapes[group].filter((p) => test.includes(bones[p.bone].name))
    const w = joint('hand' + s), k = joint('knee' + s)
    const legs = own('legs', ['leg' + s, 'knee' + s, 'foot' + s]), hands = own('hands', ['elbow' + s, 'hand' + s])
    const nail = (x, y, z, n) => skinTone(x, y, z, n)
    parts.push(part({ list: hands, box: near(plus(w, [s === 'L' ? 0.06 : -0.06, -0.05, 0.01]), [0.13, 0.13, 0.1]), step: 0.0048, colour: nail, material: flesh }))
    parts.push(part({ list: legs, extra: (d, x, y) => Math.max(d, y - 0.69), box: [[k[0] - 0.11, -0.012, -0.13], [k[0] + 0.11, 0.7, 0.21]], step: 0.0085, colour: skinTone, material: flesh }))
  }
  // Eyeballs, a little less than open.
  for (const e of eyes) {
    const positions = [], normals = [], colors = [], index = [], joints = [], weights = [], rows = 18, r = 0.0118
    for (let j = 0; j <= rows; j++) for (let i = 0; i <= rows; i++) {
      const a = (j / rows) * 1.6, b = (i / rows) * Math.PI * 2, n = [Math.sin(a) * Math.cos(b), Math.sin(a) * Math.sin(b), Math.cos(a)]
      positions.push(...n.map((v, k) => e[k] + v * r))
      normals.push(...n)
      const c = a < 0.17 ? [0.004, 0.004, 0.004] : a < 0.42 ? linear('#5b4327') : linear('#d8d2c8')
      colors.push(...c, 1)
      joints.push(bone.head, 0, 0, 0)
      weights.push(1, 0, 0, 0)
      if (i < rows && j < rows) {
        const p = j * (rows + 1) + i
        index.push(p, p + rows + 1, p + 1, p + 1, p + rows + 1, p + rows + 2)
      }
    }
    parts.push({ positions, normals, colors, index, joints, weights, material: pbr('Eye', 0.12) })
  }
  return writeGltf(join(parts), bones)
}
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

/** A squash tail shortboard, 1.86 m long. The nose points to +Z. */
export function board() {
  const long = 1.86, rows = 260, around = 72
  const positions = [], colors = [], index = []
  const outline = (u) => {
    // From the tail at 0 to the nose at 1.
    const tail = 0.155 * smooth(-0.004, 0.012, u),
      nose = Math.sqrt(Math.max(0, 1 - ((u - 0.44) / 0.56) ** 2.35))
    const back = 0.158 + (0.24 - 0.158) * Math.sin(clamp(u / 0.44) * Math.PI * 0.5) ** 0.95
    return u < 0.44 ? Math.min(back, tail + 0.24 * smooth(0, 0.05, u)) : 0.24 * nose
  }
  const rocker = (u) => 0.135 * clamp((u - 0.42) / 0.58) ** 2.5 + 0.052 * clamp((0.4 - u) / 0.4) ** 2.1
  const thick = (u) => 0.03 * Math.max(0.05, Math.sin(clamp(0.05 + u * 0.92) * Math.PI) ** 0.55)
  const white = linear('#f1efe8'), red = linear('#dd4f24'), navy = linear('#12304a'), pad = linear('#1c1f23'), line = linear('#8b7a5c')
  // A row of points on each side of every line of paint keeps its edge sharp.
  const lines = [0.085, 0.345, 0.48, 0.56, ...[0, 0.11, 0.135, 0.165, 0.5].map((v) => 0.62 * long + v)].flatMap((v) => [(v - 0.0006) / long, (v + 0.0006) / long])
  const cuts = [...Array.from({ length: rows + 1 - lines.length }, (_, i) => 0.5 - 0.5 * Math.cos((i / (rows - lines.length)) * Math.PI)), ...lines].sort((a, b) => a - b)
  for (let r = 0; r <= rows; r++) {
    const u = cuts[r], w = Math.max(0.002, outline(u)), h = thick(u)
    for (let a = 0; a <= around; a++) {
      const b = (a / around) * Math.PI * 2, c = Math.cos(b), s = Math.sin(b)
      const x = w * Math.sign(c) * Math.abs(c) ** 0.72
      // The deck is domed, the bottom nearly flat, and the rails are full.
      const y = s > 0 ? h * s ** 0.8 : -h * 0.8 * Math.abs(s) ** 0.45 + 0.006 * smooth(0.7, 0, Math.abs(c)) * smooth(0.1, 0.4, u) * smooth(1, 0.8, u)
      const z = (u - 0.5) * long
      const deck = s > 0.02, padded = deck && u > 0.045 && u < 0.185 && Math.abs(x) < 0.125
      const ridge = padded ? 0.0045 + 0.0015 * Math.sin(z * 260) : 0
      positions.push(x, y + rocker(u) + ridge, z)
      const between = (v, a, b, e = 0.0005) => smooth(a - e, a + e, v) * smooth(b + e, b - e, v)
      const stripe = (u - 0.62) * long
      let paint = blend(white, line, 0.8 * smooth(0.008, 0.002, Math.abs(x)))
      paint = blend(paint, red, between(stripe, 0, 0.11))
      paint = blend(paint, navy, between(stripe, 0.135, 0.165))
      paint = blend(paint, navy, smooth(0.4995, 0.5005, stripe))
      if (deck) paint = blend(paint, pad, between(u * long, 0.085, 0.345) * smooth(0.128, 0.12, Math.abs(x)))
      else paint = blend(paint, red, between(u * long, 0.48, 0.56))
      colors.push(...paint, 1)
    }
  }
  for (let r = 0; r < rows; r++) for (let a = 0; a < around; a++) {
    const p = r * (around + 1) + a, q = p + around + 1
    index.push(p, p + 1, q, p + 1, q + 1, q)
  }
  const fins = { positions: [], colors: [], index: [] }
  const fin = (x, z, tall, deep, cant, toe) => {
    const n = 14
    for (const side of [1, -1]) {
      const base = fins.positions.length / 3
      for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) {
        const v = j / n, u = i / n, chord = deep * (1 - v) ** 0.62 * (1 - 0.12 * v) + 0.004, sweep = -deep * 0.95 * v ** 1.6
        const along = sweep + (0.5 - u) * chord, wide = side * 0.0048 * (1 - 0.7 * v) * Math.sqrt(Math.max(0, u * (1 - u))) * 2.4
        const y = rocker(clamp((z / long) + 0.5)) - 0.012 - v * tall
        fins.positions.push(x + wide + (x ? Math.sign(x) * v * tall * cant : 0) + along * toe * Math.sign(x || 0), y, z + along)
        fins.colors.push(...(v > 0.55 ? red : navy), 1)
        if (i < n && j < n) {
          const p = base + j * (n + 1) + i, q = p + n + 1
          fins.index.push(...(side > 0 ? [p, p + 1, q, p + 1, q + 1, q] : [p, q, p + 1, p + 1, q, q + 1]))
        }
      }
    }
  }
  fin(0.125, -0.62, 0.112, 0.112, 0.12, 0.05)
  fin(-0.125, -0.62, 0.112, 0.112, 0.12, -0.05)
  fin(0, -0.8, 0.108, 0.106, 0, 0)
  const withNormals = (m) => {
    const normals = new Array(m.positions.length).fill(0)
    for (let i = 0; i < m.index.length; i += 3) {
      const [a, b, c] = [0, 1, 2].map((k) => m.positions.slice(m.index[i + k] * 3, m.index[i + k] * 3 + 3)),
        p = b.map((v, k) => v - a[k]), q = c.map((v, k) => v - a[k])
      const n = [p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]]
      for (let k = 0; k < 3; k++) for (let j = 0; j < 3; j++) normals[m.index[i + k] * 3 + j] += n[j]
    }
    for (let i = 0; i < normals.length; i += 3) {
      const l = Math.hypot(normals[i], normals[i + 1], normals[i + 2]) || 1
      for (let j = 0; j < 3; j++) normals[i + j] /= l
    }
    return { ...m, normals }
  }
  const hull = withNormals({ positions, colors, index })
  // The seam runs along one rail and has to be round like the other.
  for (let r = 0; r <= rows; r++) {
    const a = r * (around + 1) * 3, b = (r * (around + 1) + around) * 3, n = [0, 1, 2].map((k) => hull.normals[a + k] + hull.normals[b + k]), l = Math.hypot(...n) || 1
    for (let k = 0; k < 3; k++) hull.normals[a + k] = hull.normals[b + k] = n[k] / l
  }
  return writeGltf([{ ...hull, material: pbr('Board', 0.4, 1, 0.05) }, { ...withNormals(fins), material: pbr('Fins', 0.35, 0.8, 0.12) }])
}
