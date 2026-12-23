// Shapes that every point in space knows its distance to, and the surface of what they make together.
import { clamp } from './noise.mjs'

/** Two shapes as one, with a soft seam. */
export const melt = (a, b, k) => {
  const h = Math.max(k - Math.abs(a - b), 0) / k
  return Math.min(a, b) - h * h * k * 0.25
}
/** What two shapes share, with a round edge. */
export const within = (a, b, k) => -melt(-a, -b, k)
/** Distance to a flat outline of [x, y] corners, negative inside. */
export function outline(points) {
  const n = points.length
  return (x, y) => {
    let d = 1e9, inside = false
    for (let i = 0, j = n - 1; i < n; j = i++) {
      const [ax, ay] = points[i], [bx, by] = points[j], ex = bx - ax, ey = by - ay, wx = x - ax, wy = y - ay
      const t = clamp((wx * ex + wy * ey) / (ex * ex + ey * ey))
      d = Math.min(d, (wx - ex * t) ** 2 + (wy - ey * t) ** 2)
      if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) inside = !inside
    }
    return inside ? -Math.sqrt(d) : Math.sqrt(d)
  }
}
export function box3(c, h, r = 0) {
  return (x, y, z) => {
    const a = Math.abs(x - c[0]) - h[0] + r, b = Math.abs(y - c[1]) - h[1] + r, d = Math.abs(z - c[2]) - h[2] + r
    return Math.hypot(Math.max(a, 0), Math.max(b, 0), Math.max(d, 0)) + Math.min(Math.max(a, b, d), 0) - r
  }
}

/** The surface of a field inside a box, as smooth quads. */
export function skin(f, [lo, hi], step) {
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
