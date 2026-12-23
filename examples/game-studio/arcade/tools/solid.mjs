// Models from plain shapes: every shape goes into the surface of one material.
import { linear, writeGltf } from './gltf.mjs'
import { clamp } from './noise.mjs'

const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const unit = (v) => {
  const l = Math.hypot(...v) || 1
  return v.map((n) => n / l)
}
const minus = (a, b) => a.map((v, k) => v - b[k])
const plus = (a, b, t = 1) => a.map((v, k) => v + b[k] * t)
/** Turned about X, then Y, then Z, in degrees. */
export function turned([x, y, z], [a, b, c] = [0, 0, 0]) {
  const r = Math.PI / 180
  ;[y, z] = [y * Math.cos(a * r) - z * Math.sin(a * r), y * Math.sin(a * r) + z * Math.cos(a * r)]
  ;[x, z] = [x * Math.cos(b * r) + z * Math.sin(b * r), z * Math.cos(b * r) - x * Math.sin(b * r)]
  ;[x, y] = [x * Math.cos(c * r) - y * Math.sin(c * r), x * Math.sin(c * r) + y * Math.cos(c * r)]
  return [x, y, z]
}
export function material(name, { rough = 0.8, metal = 0, coat, coatRough = 0.08, glow, clear } = {}) {
  return {
    name,
    pbrMetallicRoughness: { baseColorFactor: [1, 1, 1, clear ?? 1], metallicFactor: metal, roughnessFactor: rough },
    ...(glow && { emissiveFactor: glow }),
    ...(clear && { alphaMode: 'BLEND', doubleSided: true }),
    ...(coat && { extensions: { KHR_materials_clearcoat: { clearcoatFactor: coat, clearcoatRoughnessFactor: coatRough } } }),
  }
}

export function solid() {
  const parts = new Map(), stack = [[[0, 0, 0], [0, 0, 0], [1, 1, 1]]]
  const place = (p) => stack.reduceRight((v, [at, turn, size]) => plus(turned(v.map((n, k) => n * size[k]), turn), at), p)
  const point = (n) => stack.reduceRight((v, [, turn, size]) => unit(turned(v.map((q, k) => q / size[k]), turn)), n)
  const into = (mat) => {
    let part = parts.get(mat.name)
    if (!part) parts.set(mat.name, (part = { positions: [], normals: [], colors: [], index: [], material: mat }))
    return part
  }
  const paint = (c) => (typeof c === 'string' ? linear(c) : c)
  const s = {
    parts,
    /** Everything that `make` adds is moved, turned and sized. */
    at(position, make, turn = [0, 0, 0], size = [1, 1, 1]) {
      stack.push([position, turn, typeof size === 'number' ? [size, size, size] : size])
      make(s)
      stack.pop()
      return s
    },
    /** Points with their normals, and triangles of them. `colour` is one, or is asked for each point. */
    mesh(mat, colour, { positions, normals, index }) {
      const part = into(mat), base = part.positions.length / 3, fixed = typeof colour === 'function' ? null : paint(colour)
      for (let i = 0; i < positions.length; i += 3) {
        const p = positions.slice(i, i + 3), n = normals.slice(i, i + 3)
        part.positions.push(...place(p))
        part.normals.push(...point(n))
        part.colors.push(...(fixed ?? paint(colour(p, n))), 1)
      }
      const mirrored = stack.reduce((sign, [, , size]) => sign * Math.sign(size[0] * size[1] * size[2]), 1) < 0
      for (let i = 0; i < index.length; i += 3) part.index.push(base + index[i], base + index[i + (mirrored ? 2 : 1)], base + index[i + (mirrored ? 1 : 2)])
      return s
    },
    /** A grid of points from `f(u, v)`, both from 0 to 1. Its front is where u crosses v. */
    sheet(mat, colour, across, along, f, normalOf) {
      const positions = [], normals = [], index = [], e = 1e-3
      for (let j = 0; j <= along; j++) for (let i = 0; i <= across; i++) {
        const u = i / across, v = j / along, p = f(u, v)
        positions.push(...p)
        if (normalOf) normals.push(...normalOf(u, v, p))
        else {
          const a = minus(f(Math.min(1, u + e), v), f(Math.max(0, u - e), v)), b = minus(f(u, Math.min(1, v + e)), f(u, Math.max(0, v - e)))
          normals.push(...unit(cross(a, b)))
        }
        if (i < across && j < along) {
          const k = j * (across + 1) + i, m = k + across + 1
          index.push(k, k + 1, m, k + 1, m + 1, m)
        }
      }
      return s.mesh(mat, colour, { positions, normals, index })
    },
    /** A box with rounded edges. */
    box(mat, colour, [w, h, d], r = Math.min(w, h, d) * 0.12) {
      const half = [w / 2, h / 2, d / 2], steps = r > 0 ? [-1, -0.8, 0.8, 1] : [-1, 1]
      const positions = [], normals = [], index = []
      for (let axis = 0; axis < 3; axis++) for (const side of [1, -1]) {
        const a = (axis + 1) % 3, b = (axis + 2) % 3, base = positions.length / 3, n = steps.length
        for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
          const inner = [0, 0, 0], out = [0, 0, 0]
          const su = r > 0 ? [-1, -1, 1, 1][i] : steps[i], sv = r > 0 ? [-1, -1, 1, 1][j] : steps[j]
          const fu = r > 0 && (i === 0 || i === n - 1) ? su : 0, fv = r > 0 && (j === 0 || j === n - 1) ? sv : 0
          inner[axis] = side * (half[axis] - r)
          inner[a] = su * (half[a] - r)
          inner[b] = sv * (half[b] - r)
          out[axis] = side
          out[a] = fu
          out[b] = fv
          const q = unit(out)
          positions.push(...plus(inner, q, r))
          normals.push(...(r > 0 ? q : [0, 1, 2].map((k) => (k === axis ? side : 0))))
          if (i < n - 1 && j < n - 1) {
            const k = base + j * n + i
            if (side > 0) index.push(k, k + 1, k + n, k + 1, k + n + 1, k + n)
            else index.push(k, k + n, k + 1, k + 1, k + n, k + n + 1)
          }
        }
      }
      return s.mesh(mat, colour, { positions, normals, index })
    },
    /** Turned on a lathe about Y: [radius, height] from the bottom up. A sharp edge is a point given twice. */
    lathe(mat, colour, points, around = 24) {
      const positions = [], normals = [], index = [], n = points.length
      const flat = points.map((p, i) => {
        const same = (a, b) => a && b && a[0] === b[0] && a[1] === b[1]
        const before = i > 0 && !same(points[i - 1], p) ? points[i - 1] : null, after = i < n - 1 && !same(points[i + 1], p) ? points[i + 1] : null
        const slope = [0, 0]
        for (const [a, b] of [[before, p], [p, after]]) if (a && b) {
          const l = Math.hypot(b[0] - a[0], b[1] - a[1])
          slope[0] += (b[1] - a[1]) / l
          slope[1] -= (b[0] - a[0]) / l
        }
        return slope
      })
      for (let j = 0; j < n; j++) for (let i = 0; i <= around; i++) {
        const a = (i / around) * Math.PI * 2, c = Math.cos(a), q = Math.sin(a)
        positions.push(points[j][0] * c, points[j][1], points[j][0] * q)
        normals.push(...unit([flat[j][0] * c, flat[j][1], flat[j][0] * q]))
        if (i < around && j < n - 1 && !(points[j][0] === points[j + 1][0] && points[j][1] === points[j + 1][1])) {
          const k = j * (around + 1) + i, m = k + around + 1
          index.push(k, m, k + 1, k + 1, m, m + 1)
        }
      }
      return s.mesh(mat, colour, { positions, normals, index })
    },
    cylinder(mat, colour, r, h, around = 20, top = r, edge = Math.min(r, top, h) * 0.12) {
      return s.lathe(mat, colour, [[0, 0], [Math.max(0, r - edge), 0], [Math.max(0, r - edge), 0], [r, edge], [r, edge], [top, h - edge], [top, h - edge], [Math.max(0, top - edge), h], [Math.max(0, top - edge), h], [0, h]], around)
    },
    ball(mat, colour, r, around = 20) {
      const rows = Math.max(6, around >> 1)
      return s.lathe(mat, colour, Array.from({ length: rows + 1 }, (_, i) => {
        const a = (i / rows - 0.5) * Math.PI
        return [i % rows ? r * Math.cos(a) : 0, r * Math.sin(a)]
      }), around)
    },
    /** A pipe through points, thick as `r`, which may be a number for each point. */
    tube(mat, colour, points, r, around = 8, closed = false) {
      const positions = [], normals = [], index = [], n = points.length
      let side = null
      for (let j = 0; j < n; j++) {
        const before = points[closed ? (j + n - 1) % n : Math.max(0, j - 1)], after = points[closed ? (j + 1) % n : Math.min(n - 1, j + 1)]
        const way = unit(minus(after, before))
        side ??= unit(cross(way, Math.abs(way[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]))
        side = unit(minus(side, way.map((v) => v * side.reduce((q, w, k) => q + w * way[k], 0))))
        const up = cross(side, way), thick = Array.isArray(r) ? r[j] : r
        for (let i = 0; i <= around; i++) {
          const a = (i / around) * Math.PI * 2, d = side.map((v, k) => v * Math.cos(a) + up[k] * Math.sin(a))
          positions.push(...plus(points[j], d, thick))
          normals.push(...d)
        }
      }
      const rows = closed ? n : n - 1
      for (let j = 0; j < rows; j++) for (let i = 0; i < around; i++) {
        const k = j * (around + 1) + i, m = ((j + 1) % n) * (around + 1) + i
        index.push(k, m, k + 1, k + 1, m, m + 1)
      }
      if (!closed) for (const [j, sign] of [[0, -1], [n - 1, 1]]) {
        const way = unit(minus(points[Math.min(n - 1, j + 1)], points[Math.max(0, j - 1)])).map((v) => v * sign), base = positions.length / 3
        positions.push(...points[j])
        normals.push(...way)
        for (let i = 0; i <= around; i++) {
          positions.push(...positions.slice((j * (around + 1) + i) * 3, (j * (around + 1) + i) * 3 + 3))
          normals.push(...way)
          if (i < around) index.push(...(sign < 0 ? [base, base + i + 1, base + i + 2] : [base, base + i + 2, base + i + 1]))
        }
      }
      return s.mesh(mat, colour, { positions, normals, index })
    },
    /** A flat outline of [x, y] corners with a thickness along Z. It must see its middle from every corner. */
    plate(mat, colour, points, thick, middle = [0, 1].map((k) => points.reduce((n, p) => n + p[k], 0) / points.length)) {
      const positions = [], normals = [], index = [], n = points.length
      for (const side of [1, -1]) {
        const base = positions.length / 3
        positions.push(...middle, (side * thick) / 2)
        normals.push(0, 0, side)
        points.forEach((p, i) => {
          positions.push(...p, (side * thick) / 2)
          normals.push(0, 0, side)
          const a = base + 1 + i, b = base + 1 + ((i + 1) % n)
          index.push(base, ...(side > 0 ? [a, b] : [b, a]))
        })
      }
      points.forEach((p, i) => {
        const q = points[(i + 1) % n], out = unit([q[1] - p[1], p[0] - q[0], 0]), base = positions.length / 3
        positions.push(...p, thick / 2, ...p, -thick / 2, ...q, thick / 2, ...q, -thick / 2)
        for (let k = 0; k < 4; k++) normals.push(...out)
        index.push(base, base + 1, base + 2, base + 2, base + 1, base + 3)
      })
      return s.mesh(mat, colour, { positions, normals, index })
    },
    /** Everything of another solid, as it is now. */
    put(other, position = [0, 0, 0], turn = [0, 0, 0], size = 1) {
      return s.at(position, () => {
        for (const { positions, normals, colors, index, material: mat } of other.parts.values()) {
          let i = 0
          s.mesh(mat, () => colors.slice(i, (i += 4) - 1), { positions, normals, index })
        }
      }, turn, size)
    },
    triangles: () => [...parts.values()].reduce((n, p) => n + p.index.length / 3, 0),
    gltf: () => writeGltf([...parts.values()].filter((p) => p.index.length)),
  }
  return s
}

/** The point of a square corner for u and v from 0 to 1, with its corners rounded by `r`. */
export function rounded(corners, r = 0.25) {
  return (u, v) => {
    let a = u * 2 - 1, b = v * 2 - 1
    ;[a, b] = [a * Math.sqrt(1 - (r * b * b) / 2), b * Math.sqrt(1 - (r * a * a) / 2)]
    u = clamp(a * 0.5 + 0.5)
    v = clamp(b * 0.5 + 0.5)
    return [0, 1].map((k) => (corners[0][k] * (1 - u) + corners[1][k] * u) * (1 - v) + (corners[3][k] * (1 - u) + corners[2][k] * u) * v)
  }
}
/** Lay a sheet of [a, b] on a shape: from `out` along `way` until the shape begins, and `lift` above it. */
export function laid(shape, toSpace, way, lift = 0.003) {
  const slope = (p) => {
    const e = 0.004
    return unit([0, 1, 2].map((k) => {
      const a = [...p], b = [...p]
      a[k] += e
      b[k] -= e
      return shape(...a) - shape(...b)
    }))
  }
  const found = new Map()
  const put = (a, b) => {
    const key = a.toFixed(5) + ',' + b.toFixed(5), old = found.get(key)
    if (old) return old
    let p = toSpace(a, b), near = 1e9, best = p, gone = 0
    for (let i = 0; i < 90 && gone < 6; i++) {
      const d = shape(...p)
      if (d < near) [near, best] = [d, p]
      if (d < 0.0004) break
      p = plus(p, way, d * 0.8)
      gone += d * 0.8
    }
    // A line that goes past the shape ends where it came nearest.
    p = best
    for (let i = 0; i < 3 && near > 0.0004; i++) p = plus(p, slope(p), -shape(...p))
    const n = slope(p), got = { p: plus(p, n, lift), n }
    found.set(key, got)
    return got
  }
  return put
}
