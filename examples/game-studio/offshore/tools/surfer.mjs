// The surfer and the board.
import { clamp, smooth, joint, plus, egg, shapes, eyes, noise, blend, part, pbr, join, bone, bones } from '../../arcade/tools/figure.mjs'
import { linear, writeGltf } from '../../arcade/tools/gltf.mjs'
import { within } from '../../arcade/tools/sculpt.mjs'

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
