// Six clouds, looked at from the side. How bright each place is when the light comes from above, from the right
// or from the left is kept apart, so that one picture does for morning, evening and night.
import { base64 } from '../../arcade/tools/bytes.mjs'
import { clamp, cloud3, noise2, random, smooth } from '../../arcade/tools/noise.mjs'

export function clouds() {
  const W = 512, H = 510, out = new Uint8Array(W * H * 4), wide = 256, tall = 170, nx = 84, ny = 56, nz = 48
  for (let k = 0; k < 6; k++) {
    const r = random(k * 31 + 11), balls = [], long = [1, 0.75, 1.1, 0.6, 1.15, 0.9][k], high = [0.5, 0.78, 0.36, 0.95, 0.3, 0.6][k]
    // Heaps on a flat floor: small ones stand on the sides of large ones.
    for (let i = 0; i < 9; i++) {
      const x = (i / 8 - 0.5) * long * 1.25, q = Math.max(0, 1 - (Math.abs(x) / (long * 0.72)) ** 2), size = 0.14 + 0.2 * q * (0.7 + r() * 0.6)
      balls.push([x + (r() - 0.5) * 0.1, 0.1 + size * 0.5, (r() - 0.5) * 0.3, size])
      if (q > 0.2) balls.push([x * 0.8 + (r() - 0.5) * 0.16, 0.16 + high * q * (0.45 + 0.5 * r()), (r() - 0.5) * 0.34, size * (0.62 + 0.3 * r())])
      if (q > 0.5) balls.push([x * 0.6 + (r() - 0.5) * 0.2, 0.1 + high * q * (0.75 + 0.35 * r()), (r() - 0.5) * 0.24, size * (0.45 + 0.3 * r())])
    }
    const d = new Float32Array(nx * ny * nz), id = (i, j, l) => (l * ny + j) * nx + i, unit = 2.02 / nx
    for (let l = 0; l < nz; l++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const x = (i + 0.5 - nx / 2) * unit, y = (j + 0.5) * unit - 0.07, z = (l + 0.5 - nz / 2) * unit
      let s = -1
      for (const [a, b, c, q] of balls) s = Math.max(s, 1 - Math.hypot(x - a, (y - b) * (y < b ? 1.25 : 1), z - c) / q)
      if (s < -0.75) continue
      const puffs = 1 - Math.abs(cloud3(x * 7 + k * 9, y * 7, z * 7, 3) * 2 - 1) * 1.5
      d[id(i, j, l)] = clamp((s + (puffs - 0.45) * 0.62) * 3.4) * smooth(-0.03, 0.05, y)
    }
    // How much light is left after the way through the cloud, from three sides.
    const thick = 0.17, light = [new Float32Array(d.length), new Float32Array(d.length), new Float32Array(d.length)]
    const sweep = (into, A, B, C, at) => {
      for (let a = 0; a < A; a++) for (let b = 0; b < B; b++) for (let c = 0, sum = 0; c < C; c++) {
        const i = at(a, b, c)
        sum += d[i]
        into[i] = 0.78 * Math.exp(-sum * thick) + 0.22 * Math.exp(-sum * thick * 0.2)
      }
    }
    sweep(light[0], nz, nx, ny, (a, b, c) => id(b, ny - 1 - c, a))
    sweep(light[1], nz, ny, nx, (a, b, c) => id(nx - 1 - c, b, a))
    sweep(light[2], nz, ny, nx, (a, b, c) => id(c, b, a))
    const left = (k % 2) * wide, top = Math.floor(k / 2) * tall, get = (f, x, y, l) => {
      const i = Math.floor(x), j = Math.floor(y), u = x - i, v = y - j, p = (a, b) => (a < 0 || b < 0 || a >= nx || b >= ny ? 0 : f[id(a, b, l)])
      return (p(i, j) * (1 - u) + p(i + 1, j) * u) * (1 - v) + (p(i, j + 1) * (1 - u) + p(i + 1, j + 1) * u) * v
    }
    for (let q = 0; q < tall; q++) for (let p = 0; p < wide; p++) {
      // The small folds at the edge are finer than the grid.
      const bend = 0.9 * (noise2(p * 0.16 + k * 40, q * 0.16) - 0.5) + 0.5 * (noise2(p * 0.37, q * 0.37 + k * 9) - 0.5), x = ((p + 0.5) / wide) * nx - 0.5 + bend * 1.7, y = ((q + 0.5) / tall) * ny - 0.5 + 1.5 * (noise2(p * 0.17 + 77, q * 0.17 + k * 3) - 0.5)
      let clear = 1
      const seen = [0, 0, 0]
      for (let l = nz - 1; l >= 0 && clear > 0.01; l--) {
        const here = get(d, x, y, l)
        if (here < 0.004) continue
        const a = 1 - Math.exp(-here * 0.55)
        for (let n = 0; n < 3; n++) seen[n] += (clear * a * get(light[n], x, y, l)) / Math.max(0.05, 1)
        clear *= 1 - a
      }
      const o = ((top + q) * W + left + p) * 4, a = 1 - clear, edge = smooth(0, 10, p) * smooth(wide, wide - 10, p) * smooth(tall, tall - 10, q)
      for (let n = 0; n < 3; n++) out[o + n] = clamp(seen[n] / Math.max(0.02, a)) * 255
      out[o + 3] = clamp(a * edge) * 255
    }
  }
  return { width: W, height: H, rgba: base64(out), linear: true }
}
