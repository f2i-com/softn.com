// The cross-section of a breaking wave, from the open swell to the bore of
// foam. The ocean's shader and the surfer's physics read the same table.
//
// `phase` says how far a slice of the wave has come. Below 0 it is still
// whole, at 0 the lip begins to throw, at 1 it lands and closes the tube, and
// from about 3 the tube is gone and white water runs on.
// Lengths are in units of the wave's height. Z points at the shore.

export const columns = 176
export const rows = 104
export const firstPhase = -4
export const lastPhase = 9
/** The largest distances the table can hold, in wave heights. */
export const reachZ = 12
export const reachY = 2
export const reachArc = 16

const clamp = (v, a, b) => Math.min(b, Math.max(a, v))
const smooth = (a, b, v) => {
  const t = clamp((v - a) / (b - a), 0, 1)
  return t * t * (3 - 2 * t)
}
/** Values between keys, without overshoot. */
function keyed(keys, x) {
  if (x <= keys[0][0]) return keys[0][1]
  const last = keys.length - 1
  if (x >= keys[last][0]) return keys[last][1]
  let i = 0
  while (x > keys[i + 1][0]) i++
  const slope = (k) => (keys[k + 1][1] - keys[k][1]) / (keys[k + 1][0] - keys[k][0])
  const tangent = (k) => {
    if (k === 0 || k === last) return 0
    const a = slope(k - 1),
      b = slope(k)
    return a * b <= 0 ? 0 : (2 * a * b) / (a + b)
  }
  const h = keys[i + 1][0] - keys[i][0],
    t = (x - keys[i][0]) / h
  const t2 = t * t,
    t3 = t2 * t
  return (
    (2 * t3 - 3 * t2 + 1) * keys[i][1] +
    (t3 - 2 * t2 + t) * h * tangent(i) +
    (3 * t2 - 2 * t3) * keys[i + 1][1] +
    (t3 - t2) * h * tangent(i + 1)
  )
}

const shape = {
  // Height of the shoulder where the face ends and the lip begins.
  root: [[-4, 0.5], [-2.4, 0.68], [-1.2, 0.84], [-0.5, 0.94], [0, 0.98], [0.5, 0.95], [1.2, 0.9], [2.2, 0.82], [3, 0.7]],
  // From the root to the foot of the face.
  face: [[-4, 3], [-2.4, 2.2], [-1.2, 1.45], [-0.5, 1.02], [0, 0.82], [0.5, 0.74], [1.5, 0.72], [2.6, 0.62]],
  // Through how many degrees the face curls between its foot and the root.
  curl: [[-4, 36], [-2.4, 46], [-1.2, 63], [-0.5, 82], [0, 101], [0.4, 118], [1, 130], [2.4, 134]],
  // How far the trough lies below the sea.
  trough: [[-4, 0.02], [-2, 0.05], [-0.5, 0.09], [1, 0.1], [3, 0.03]],
  // Length of the slope behind the crest.
  back: [[-4, 2.7], [-2, 2.3], [0, 1.9], [2, 1.8]],
  crown: [[-4, 0.05], [-1.2, 0.05], [-0.3, 0.035], [0.3, 0.05], [1.2, 0.07]],
}
/** Speed of the lip as it leaves, in units of the root of g times the height. */
const throwing = 0.74
const landingTime = 2.12

/** The points a slice is drawn through, from far behind the wave to far in front. */
export function outline(phase) {
  const at = (name) => keyed(shape[name], phase)
  const root = at('root'),
    face = at('face'),
    curl = (at('curl') * Math.PI) / 180,
    trough = at('trough'),
    back = at('back'),
    crown = at('crown')
  // The face is part of an ellipse. Beyond 90 degrees it leans over.
  const tall = (root + trough) / (1 - Math.cos(curl)),
    deep = curl < Math.PI / 2 ? face / Math.sin(curl) : face
  const faceAt = (t) => {
    const a = curl * t
    return [face - deep * Math.sin(a), -trough + tall * (1 - Math.cos(a))]
  }
  const [rootZ, rootY] = faceAt(1)
  let dz = -deep * Math.cos(curl),
    dy = tall * Math.sin(curl)
  const length = Math.hypot(dz, dy)
  dz /= length
  dy /= length

  // The lip is water in free fall. It leaves along the face and drops.
  const flight = clamp(phase, 0, 1) * landingTime
  const lip = (q) => [rootZ + throwing * Math.max(0.24, dz) * q * 0.97, rootY + throwing * dy * q * 0.55 - 0.5 * q * q * 0.62]
  const thick = (t) => (0.012 + crown * 1.5 * (1 - t) ** 1.4) * (0.35 + 0.65 * smooth(0, 0.35, phase))
  const inner = [],
    outer = []
  const start = 0.06 * smooth(-1.4, 0, phase) + 0.012
  for (const t of [0.17, 0.36, 0.56, 0.78, 1]) {
    const q = Math.max(start * t * 1.6, flight * t),
      p = lip(q),
      n = lip(q + 0.02)
    const l = Math.hypot(n[0] - p[0], n[1] - p[1]) || 1,
      side = [-(n[1] - p[1]) / l, (n[0] - p[0]) / l]
    inner.push(p)
    outer.push([p[0] + side[0] * thick(t), p[1] + side[1] * thick(t)])
  }
  const tipIn = inner[4],
    tipOut = outer[4]
  const tip = [(tipIn[0] + tipOut[0]) / 2 + 0.012, (tipIn[1] + tipOut[1]) / 2 - 0.012 * smooth(0, 0.4, phase)]

  // Behind the crest the wave falls away gently.
  const topY = rootY + crown * (0.5 + 0.5 * smooth(-1, 0.4, phase)),
    topZ = rootZ - crown * 0.7
  const behind = (d) => [topZ - d * back, topY * Math.exp(-1.15 * d ** 1.55)]

  const points = [
    [-11.5, 0],
    [-8, 0],
    behind(2.7),
    behind(1.9),
    behind(1.3),
    behind(0.86),
    behind(0.5),
    behind(0.22),
    [topZ, topY],
    ...outer,
    tip,
    ...inner.slice(0, 5).reverse(),
    [rootZ, rootY],
    faceAt(0.9),
    faceAt(0.78),
    faceAt(0.65),
    faceAt(0.52),
    faceAt(0.4),
    faceAt(0.29),
    faceAt(0.19),
    faceAt(0.09),
    [face, -trough],
    [face + 0.35, -trough * 0.93],
    [face + 0.85, -trough * 0.62],
    [face + 1.6, -trough * 0.26],
    [face + 2.9, 0],
    [face + 5.4, 0],
    [11.5, 0],
  ]

  // The tube fills up and a bore of foam runs on.
  const broken = smooth(2.5, 4.3, phase)
  if (broken > 0) {
    const high = keyed([[2.5, 0.8], [4, 0.6], [6, 0.5], [9, 0.36]], phase),
      long = keyed([[2.5, 1.25], [4, 1.75], [9, 2.1]], phase)
    const total = points.length - 1
    // Which part of the bore each point comes to lie on.
    points.forEach((p, i) => {
      const t = i / total
      let z, y
      if (i <= 1) return
      if (i <= 14) {
        const u = (i - 1) / 13
        z = -8 * (1 - u) ** 2.1 + 0.55 * u ** 2 * long
        y = high * smooth(0.12, 0.92, u) * (1 - 0.06 * smooth(0.9, 1, u))
      } else if (i <= 30) {
        const u = (i - 14) / 16
        const a = u * Math.PI * 0.5
        z = 0.55 * long + (long * 0.62) * Math.sin(a) ** 0.92
        y = high * 0.94 * Math.cos(a) ** 0.72
      } else {
        const u = (i - 30) / (total - 30)
        z = long * 1.17 + (11.5 - long * 1.17) * u ** 1.7 + 0.0001 * t
        y = 0
      }
      p[0] += (z - p[0]) * broken
      p[1] += (y - p[1]) * broken
    })
  }
  return points
}

function spline(points, u) {
  const last = points.length - 1,
    x = clamp(u, 0, 1) * last,
    i = Math.min(last - 1, Math.floor(x)),
    t = x - i
  const p = (k) => points[clamp(k, 0, last)]
  // Knots by the root of the distance keep tight bends free of loops.
  const [a, b, c, d] = [p(i - 1), p(i), p(i + 1), p(i + 2)]
  const gap = (m, n) => Math.max(1e-4, Math.sqrt(Math.hypot(m[0] - n[0], m[1] - n[1])))
  const ab = gap(a, b),
    bc = gap(b, c),
    cd = gap(c, d)
  const out = [0, 0]
  for (let k = 0; k < 2; k++) {
    const m1 = i === 0 ? c[k] - b[k] : bc * ((b[k] - a[k]) / ab - (c[k] - a[k]) / (ab + bc) + (c[k] - b[k]) / bc)
    const m2 = i === last - 1 ? c[k] - b[k] : bc * ((c[k] - b[k]) / bc - (d[k] - b[k]) / (bc + cd) + (d[k] - c[k]) / cd)
    out[k] =
      (2 * t ** 3 - 3 * t * t + 1) * b[k] + (t ** 3 - 2 * t * t + t) * m1 + (3 * t * t - 2 * t ** 3) * c[k] + (t ** 3 - t * t) * m2
  }
  return out
}

// More of the table belongs to the lip and the face than to the flat water.
const density = [0, 0.03, 0.05, 0.075, 0.1, 0.13, 0.165, 0.205, 0.25]
export const crestColumn = 0.25
export const tipColumn = 0.4
export const rootColumn = 0.53
export const footColumn = 0.8
/** Where along the points a column of the table lies. */
function along(s) {
  const total = 34
  if (s <= crestColumn) {
    let i = 0
    while (i < 7 && s > density[i + 1]) i++
    return (i + (s - density[i]) / (density[i + 1] - density[i])) / total
  }
  if (s <= tipColumn) return (8 + ((s - crestColumn) / (tipColumn - crestColumn)) * 6) / total
  if (s <= rootColumn) return (14 + ((s - tipColumn) / (rootColumn - tipColumn)) * 6) / total
  if (s <= footColumn) return (20 + ((s - rootColumn) / (footColumn - rootColumn)) * 9) / total
  return (29 + ((s - footColumn) / (1 - footColumn)) * 5) / total
}

/** Average each point of a row with those within about `radius` along the surface. */
function soften(table, row, radius) {
  const place = new Float32Array(columns)
  for (let c = 1; c < columns; c++) {
    const i = row + c * 3
    place[c] = place[c - 1] + Math.hypot(table[i] - table[i - 3], table[i + 1] - table[i - 2])
  }
  const sum = new Float32Array(columns * 2)
  for (let c = 0; c < columns; c++) {
    // The ends stay where they are.
    const reach = Math.min(radius, place[c] / 3, (place[columns - 1] - place[c]) / 3) + 1e-4
    let z = 0,
      y = 0,
      total = 0
    const add = (k) => {
      const d = (place[k] - place[c]) / reach
      if (d * d > 6) return false
      const share = Math.exp(-d * d) * (place[Math.min(columns - 1, k + 1)] - place[Math.max(0, k - 1)] + 1e-5)
      z += share * table[row + k * 3]
      y += share * table[row + k * 3 + 1]
      total += share
      return true
    }
    for (let k = c; k < columns && add(k); k++);
    for (let k = c - 1; k >= 0 && add(k); k--);
    sum[c * 2] = z / total
    sum[c * 2 + 1] = y / total
  }
  for (let c = 0; c < columns; c++) {
    table[row + c * 3] = sum[c * 2]
    table[row + c * 3 + 1] = sum[c * 2 + 1]
  }
}

/** One row for each phase: z, y and the length of the surface up to there. */
export function waveTable() {
  const table = new Float32Array(columns * rows * 3)
  for (let r = 0; r < rows; r++) {
    const points = outline(firstPhase + ((lastPhase - firstPhase) * r) / (rows - 1))
    const row = r * columns * 3
    for (let c = 0; c < columns; c++) {
      const p = spline(points, along(c / (columns - 1)))
      table[row + c * 3] = p[0]
      table[row + c * 3 + 1] = p[1]
    }
    // Before it breaks the crest is round. Only the lip has an edge.
    const phase = firstPhase + ((lastPhase - firstPhase) * r) / (rows - 1)
    const round = Math.max(0.5 * smooth(-0.1, -2.6, phase) + 0.05 * smooth(0.1, -0.5, phase), 0.3 * smooth(3, 4.4, phase))
    if (round > 0.01) soften(table, row, round)
    // Counted from the foot of the face, up it negative, as if the wave had pulled the flat water in.
    const foot = Math.round(footColumn * (columns - 1))
    let sum = table[row + foot * 3]
    table[row + foot * 3 + 2] = sum
    for (let c = foot + 1; c < columns; c++) {
      const i = row + c * 3
      sum += Math.hypot(table[i] - table[i - 3], table[i + 1] - table[i - 2])
      table[i + 2] = sum
    }
    sum = table[row + foot * 3]
    for (let c = foot - 1; c >= 0; c--) {
      const i = row + c * 3
      sum -= Math.hypot(table[i] - table[i + 3], table[i + 1] - table[i + 4])
      table[i + 2] = sum
    }
  }
  return table
}
