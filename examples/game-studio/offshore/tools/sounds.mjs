import { band, mix, seconds, wander, wav, white, rate } from '../../arcade/tools/sounds.mjs'

// The sea, made of noise. Every loop joins its own beginning.
export function soundBank() {
  const bank = {}
  {
    const n = seconds(6), deep = band(white(n, 1), 70, 420), wash = band(white(n, 2), 700, 3600), a = wander(n, 5, 3), b = wander(n, 7, 4)
    bank.sea = wav(mix(n, (i) => deep[i] * (0.8 + 0.7 * a(i)) + wash[i] * (0.12 + 0.36 * b(i) ** 2)), 0.6)
  }
  {
    const n = seconds(5), low = band(white(n, 11), 35, 190), mid = band(white(n, 12), 240, 1500), top = band(white(n, 13), 2400, 8500), a = wander(n, 22, 14), b = wander(n, 60, 15), c = wander(n, 9, 16)
    bank.roar = wav(mix(n, (i) => low[i] * (2.6 + 1.6 * a(i)) + mid[i] * (0.6 + 0.6 * c(i)) + top[i] * (0.15 + 0.4 * b(i) ** 2)), 0.85)
  }
  {
    // A hollow space answers in a few pitches only.
    const n = seconds(4), source = band(white(n, 21), 90, 2400), out = new Float32Array(n)
    for (const [pitch, share, ring] of [[118, 1, 0.9965], [214, 0.8, 0.996], [352, 0.55, 0.995], [590, 0.3, 0.993]]) {
      let p = 0, q = 0
      const c = 2 * ring * Math.cos((2 * Math.PI * pitch) / rate)
      for (let k = 0; k < 2 * n; k++) {
        const v = source[k % n] * (1 - ring) * 6 + c * p - ring * ring * q
        q = p
        p = v
        if (k >= n) out[k - n] += v * share
      }
    }
    const hiss = band(white(n, 22), 2600, 7000), a = wander(n, 18, 23)
    bank.tube = wav(mix(n, (i) => out[i] + hiss[i] * 0.1 * a(i)), 0.75)
  }
  {
    const n = seconds(3), hiss = band(white(n, 31), 1300, 7800), low = band(white(n, 32), 160, 700), a = wander(n, 66, 33), b = wander(n, 11, 34)
    bank.board = wav(mix(n, (i) => hiss[i] * (0.45 + 0.55 * a(i)) * (0.7 + 0.3 * b(i)) + low[i] * 0.7 * a(i)), 0.55)
  }
  const burst = (name, long, seed, loud, fn) => {
    const n = seconds(long), noise = [band(white(n, seed), 40, 220, false), band(white(n, seed + 1), 300, 1600, false), band(white(n, seed + 2), 1800, 9000, false)]
    const end = seconds(0.05)
    bank[name] = wav(mix(n, (i, t) => fn(t, noise[0][i], noise[1][i], noise[2][i]) * Math.min(1, i / 90, (n - i) / end)), loud)
  }
  burst('carve', 1, 41, 0.8, (t, low, mid, top) => {
    const e = Math.min(1, t / 0.09) * Math.exp(-t * 3.6)
    return e * (top * 1.1 + mid * 0.9 * Math.exp(-t * 2)) + low * 0.8 * Math.exp(-t * 7)
  })
  burst('splash', 1.1, 51, 0.8, (t, low, mid, top) => low * 3 * Math.exp(-t * 9) + mid * 1.4 * Math.exp(-t * 5) + top * 0.8 * Math.min(1, t / 0.03) * Math.exp(-t * 4.2))
  burst('crash', 2.6, 61, 0.95, (t, low, mid, top) => low * 4.6 * Math.exp(-t * 1.5) + mid * 1.6 * Math.exp(-t * 2.4) + top * 0.9 * Math.exp(-t * 3.4))
  {
    // The horn that ends a heat.
    const n = seconds(1.3)
    let y = 0
    bank.horn = wav(mix(n, (i, t) => {
      let v = 0
      for (const f of [233, 294, 349]) {
        const p = (t * f * (1 - 0.012 * Math.exp(-t * 18))) % 1
        v += p * 2 - 1
      }
      y += (v - y) * 0.24
      return y * Math.min(1, t / 0.02, Math.max(0, (1.3 - t) / 0.16))
    }), 0.5)
  }
  return bank
}
