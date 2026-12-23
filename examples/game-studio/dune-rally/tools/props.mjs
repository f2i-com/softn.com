// What stands in the valley: rocks, desert plants, the gates of a stage, and the mesas on the horizon.
import { linear, writeGltf } from '../../arcade/tools/gltf.mjs'
import { blend, clamp, cloud2, cloud3, mix, noise2, random, ridges2, smooth } from '../../arcade/tools/noise.mjs'
import { skin } from '../../arcade/tools/sculpt.mjs'
import { material, solid } from '../../arcade/tools/solid.mjs'

const dull = material('Plain', { rough: 0.95 }), leafy = { ...material('Leaves', { rough: 0.85 }), doubleSided: true }

/** A boulder of one metre, split along flat faces. */
export function boulder(seed, step = 0.075) {
  const r = random(seed), cuts = Array.from({ length: 11 }, () => {
    const a = r() * 6.283, h = r() * 1.7 - 0.7, l = Math.hypot(1, h)
    return [Math.cos(a) / l, h / l, Math.sin(a) / l, 0.36 + 0.16 * r()]
  })
  const f = (x, y, z) => {
    let d = Math.hypot(x, y * 1.25, z) - 0.56
    for (const [a, b, c, far] of cuts) d = Math.max(d, a * x + b * y + c * z - far)
    return d + 0.075 * (cloud3(x * 3 + seed, y * 3, z * 3, 3) - 0.5) + 0.03 * (cloud3(x * 11, y * 11 + seed, z * 11, 2) - 0.5)
  }
  const made = skin(f, [[-0.7, -0.45, -0.7], [0.7, 0.6, 0.7]], step), red = linear('#ab6a4c'), deep = linear('#7e4633'), dusty = linear('#cfa47c')
  return solid().mesh(dull, ([x, y, z], n) => {
    const v = cloud2(y * 7 + x * 0.6, z * 0.6 + seed, 3)
    return blend(blend(red, deep, smooth(0.35, 0.7, v)), dusty, 0.75 * smooth(0.35, 0.95, n[1]) * smooth(0.2, 0.6, noise2(x * 5, z * 5)) + 0.4 * smooth(-0.1, -0.35, y)).map((k) => k * (0.75 + 0.5 * cloud3(x * 9, y * 9, z * 9, 2)))
  }, made)
}

/** A cactus of the desert with ribs, and arms that turn up. */
export function saguaro(seed) {
  const r = random(seed), s = solid(), tall = 3.6 + r() * 1.6, green = linear('#59683f'), shade = linear('#333f29'), old = linear('#7d7056')
  const limb = (points, thick) => {
    const around = 28, rows = points.length - 1
    const frame = points.map((p, i) => {
      const a = points[Math.max(0, i - 1)], b = points[Math.min(rows, i + 1)], w = b.map((v, k) => v - a[k]), l = Math.hypot(...w)
      return w.map((v) => v / l)
    })
    s.sheet(dull, (p) => blend(blend(green, shade, 0.5 * noise2(p[0] * 30, p[1] * 2 + p[2] * 30)), old, smooth(0.55, 0.05, p[1]) * 0.8), around, rows * 2, (u, v) => {
      const at = v * rows, i = Math.min(rows - 1, Math.floor(at)), t = at - i, p = points[i].map((q, k) => mix(q, points[i + 1][k], t)), way = blend(frame[i], frame[i + 1], t)
      const l = Math.hypot(...way), w = way.map((q) => q / l), side = [w[1], -w[0], 0], sl = Math.hypot(...side) || 1, a1 = side.map((q) => q / sl), a2 = [a1[1] * w[2] - a1[2] * w[1], a1[2] * w[0] - a1[0] * w[2], a1[0] * w[1] - a1[1] * w[0]]
      const end = Math.min(1, (1 - v) * rows * 0.6), round = Math.sqrt(Math.max(0, 1 - (1 - end) ** 2)), a = -u * Math.PI * 2
      const deep = thick * (1 - 0.15 * (0.5 + 0.5 * Math.cos(a * 9))) * round * (0.86 + 0.14 * Math.min(1, at))
      return p.map((q, k) => q + (a1[k] * Math.cos(a) + a2[k] * Math.sin(a)) * deep)
    })
  }
  const stem = (h) => [0.05 * Math.sin(h * 1.3 + seed), h, 0.04 * Math.cos(h * 1.1 + seed)]
  limb(Array.from({ length: 9 }, (_, i) => stem(-0.3 + (i / 8) * (tall + 0.3))), 0.23)
  const arms = 1 + Math.floor(r() * 3)
  for (let i = 0; i < arms; i++) {
    const a = (i / arms) * 6.283 + r() * 1.2, h = 1.3 + r() * 1.1, out = 0.55 + r() * 0.18, up = 0.9 + r() * 1.3, c = Math.cos(a), q = Math.sin(a), base = stem(h)
    limb([[0.02, 0], [0.24, 0.02], [0.42, 0.08], [out, 0.26], [out + 0.05, 0.5], [out + 0.05, 0.5 + up * 0.5], [out + 0.03, 0.5 + up]].map(([o, y]) => [base[0] + c * o, base[1] + y, base[2] + q * o]), 0.145)
  }
  return s
}

/** A bush of thin stems with small leaves, dry at the ends. */
export function bush(seed, tones, size = 1) {
  const r = random(seed), positions = [], normals = [], colors = [], index = [], [low, high, dry] = tones.map((t) => linear(t))
  for (let i = 0; i < 90; i++) {
    const a = r() * 6.283, lean = 0.15 + r() ** 0.7 * 1.15, long = (0.42 + r() * 0.42) * size, c = Math.cos(a), q = Math.sin(a), wide = 0.013 + r() * 0.012
    const base = positions.length / 3, tone = blend(blend(low, high, r()), dry, r() ** 2 * 0.8), twist = r() * 6.283
    const steps = 4
    for (let k = 0; k <= steps; k++) {
      const t = k / steps, out = Math.sin(lean) * long * t * (0.7 + 0.45 * t), y = Math.cos(lean) * long * t * (1.12 - 0.22 * t), w = wide * (0.5 + 2.2 * Math.sin(Math.PI * Math.min(1, t * 0.9 + 0.08))) * (t === 1 ? 0.15 : 1)
      const cx = c * out + 0.05 * Math.sin(twist + t * 3), cz = q * out + 0.05 * Math.cos(twist + t * 3)
      for (const m of [-1, 1]) {
        positions.push(cx + Math.cos(twist) * w * m, y, cz + Math.sin(twist) * w * m)
        // A bush is lit like a ball, not like its leaves.
        const n = [cx, y * 0.8 + 0.18, cz], l = Math.hypot(...n) || 1
        normals.push(...n.map((v) => v / l))
        colors.push(...tone.map((v) => v * (0.32 + 0.75 * t)), 1)
      }
      if (k < steps) index.push(base + k * 2, base + k * 2 + 1, base + k * 2 + 2, base + k * 2 + 2, base + k * 2 + 1, base + k * 2 + 3)
    }
  }
  return writeGltf([{ positions, normals, colors, index, material: leafy }])
}

/** Posts of a stage: arrows for sharp bends, and stakes that hold a tape. */
export function arrow(way) {
  const s = solid(), sign = material('Sign', { rough: 0.5 }), post = material('Wood', { rough: 0.9 })
  for (const x of [-0.42, 0.42]) s.at([x, -0.3, 0.05], (q) => q.box(post, '#8a7050', [0.07, 1.75, 0.07], 0.01))
  s.at([0, 0, 0], (q) => {
    for (const x of [-0.42, 0.42]) q.at([x, 0.55, 0.05], (g) => g.box(post, '#8a7050', [0.07, 1.7, 0.07], 0.01))
    q.at([0, 1.05, 0], (g) => g.box(sign, '#e8c21c', [1.3, 0.72, 0.03], 0.004))
    for (const x of [-0.36, 0, 0.36]) q.at([x * way, 1.05, 0.017], (g) => {
      g.at([0.0, 0, 0], (h) => {
        for (const m of [1, -1]) h.at([0, m * 0.13, 0], (k) => k.box(sign, '#121212', [0.11, 0.36, 0.006], 0), [0, 0, m * way * 38])
      })
    })
  })
  return s.gltf()
}
export function stake() {
  const s = solid(), post = material('Wood', { rough: 0.9 }), tape = material('Tape', { rough: 0.5 })
  s.at([0, 0.45, 0], (q) => q.box(post, '#a88a62', [0.05, 1.3, 0.05], 0.006))
  s.at([0, 0.98, 0], (q) => q.box(tape, '#e2341f', [0.056, 0.12, 0.056], 0))
  s.at([0, 0.86, 0], (q) => q.box(tape, '#f3efe6', [0.056, 0.12, 0.056], 0))
  return s.gltf()
}

/** Mesas far away, all around. Their layers are painted at their real height. */
export function mesas() {
  const positions = [], normals = [], colors = [], index = [], r = random(77)
  const stone = linear('#b57253'), dark = linear('#8a4a36'), pale = linear('#dcb591'), sand = linear('#cd9b6c')
  for (let m = 0; m < 26; m++) {
    const a = (m / 26) * 6.283 + (r() - 0.5) * 0.16, far = 1150 + r() * 1500, wide = (0.10 + r() * 0.17) * far, deep = wide * (0.5 + r() * 0.4), tall = (0.055 + r() * 0.06) * far, seed = r() * 90
    const cx = Math.cos(a) * far, cz = Math.sin(a) * far, across = 50, along = 32, base = positions.length / 3
    const height = (u, v) => {
      const d = Math.max(Math.abs(u) ** 1.6, Math.abs(v) ** 1.6) * 0.55 + Math.hypot(u, v) * 0.52 + 0.42 * (cloud2(u * 4.4 + seed, v * 4.4 + seed, 4) - 0.5) + 0.10 * (ridges2(u * 7 + seed, v * 7, 3) - 0.4)
      return -14 + tall * (0.60 * smooth(0.60, 0.535, d) + 0.12 * smooth(0.50, 0.46, d) + 0.32 * smooth(1.0, 0.58, d) ** 1.7)
    }
    for (let j = 0; j <= along; j++) for (let i = 0; i <= across; i++) {
      // More points where the walls are.
      const u = (i / across) * 2 - 1, v = (j / along) * 2 - 1, e = 0.02, y = height(u, v)
      const nx = (height(u - e, v) - height(u + e, v)) / (2 * e * wide), nz = (height(u, v - e) - height(u, v + e)) / (2 * e * deep), c = Math.cos(-a), q = Math.sin(-a)
      const x = u * wide, z = v * deep, n = [nx * c + nz * q, 1, nz * c - nx * q], l = Math.hypot(...n)
      positions.push(cx + x * c + z * q, y, cz + z * c - x * q)
      normals.push(...n.map((k) => k / l))
      const b = noise2(y * 0.055 + seed, 3.3), b2 = noise2(y * 0.19 + seed, 8.1), steep = smooth(0.15, 0.5, 1 - 1 / l)
      const tone = blend(blend(stone, dark, smooth(0.35, 0.7, b)), pale, 0.6 * smooth(0.62, 0.8, b2)).map((k) => k * (0.8 + 0.4 * cloud2(x / 40, y / 9 + z / 40, 3)))
      colors.push(...blend(sand, tone, clamp(steep + smooth(tall * 0.25, tall * 0.6, y) * 0.6)), 1)
      if (i < across && j < along) {
        const k = base + j * (across + 1) + i, o = k + across + 1
        index.push(k, o, k + 1, k + 1, o, o + 1)
      }
    }
  }
  return writeGltf([{ positions, normals, colors, index, material: material('Mesa', { rough: 1 }) }])
}
