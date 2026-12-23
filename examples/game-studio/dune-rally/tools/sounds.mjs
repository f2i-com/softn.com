import { band, mix, random, rate, seconds, wander, wav, white } from '../../arcade/tools/sounds.mjs'

/** An engine of four cylinders: every firing knocks on a pipe that answers in a few pitches. */
function engine(long, fires, seed, { rough, bright, load }) {
  const n = seconds(long), r = random(seed), count = Math.round(fires * long), source = new Float32Array(n), out = new Float32Array(n)
  for (let k = 0; k < count; k++) {
    // The cylinders are not quite alike, and no two firings are the same.
    const at = ((k + 0.12 * [0, 0.5, -0.3, 0.25][k % 4]) / count) * n, strong = (1 + 0.22 * [0, -0.7, 0.5, -0.2][k % 4]) * (1 + rough * (r() - 0.5))
    for (let i = 0; i < 260; i++) {
      const t = i / rate, x = (Math.floor(at) + i + n) % n
      source[x] += strong * (Math.exp(-t * 900) - 0.55 * Math.exp(-t * 340) + load * (r() - 0.5) * Math.exp(-t * 520))
    }
  }
  for (const [pitch, share, ring] of [[92, 1.2, 0.986], [186, 1, 0.984], [410, 0.6 * bright, 0.975], [905, 0.36 * bright, 0.96], [1900, 0.2 * bright, 0.93]]) {
    const c = 2 * ring * Math.cos((2 * Math.PI * pitch) / rate)
    let p = 0, q = 0
    for (let k = 0; k < 2 * n; k++) {
      const v = source[k % n] * (1 - ring) * 8 + c * p - ring * ring * q
      q = p
      p = v
      if (k >= n) out[k - n] += v * share
    }
  }
  return Array.from(out, (v, i) => Math.tanh((v + source[i] * 0.25 * bright) * 1.5))
}

export function soundBank() {
  const bank = {}
  bank.engine = wav(engine(1.2, 150, 3, { rough: 0.5, bright: 1.25, load: 1.5 }), 0.75)
  bank.coast = wav(engine(1.2, 150, 9, { rough: 1.5, bright: 0.5, load: 0.7 }), 0.55)
  {
    const n = seconds(2.6), low = band(white(n, 11), 60, 420), mid = band(white(n, 12), 600, 3200), a = wander(n, 60, 13), b = wander(n, 150, 14)
    bank.gravel = wav(mix(n, (i) => low[i] * (1.2 + a(i)) + mid[i] * (0.15 + 1.1 * b(i) ** 3)), 0.6)
  }
  {
    const n = seconds(2), low = band(white(n, 21), 110, 700), mid = band(white(n, 22), 900, 4200), a = wander(n, 46, 23), b = wander(n, 90, 24)
    bank.slide = wav(mix(n, (i) => low[i] * (0.9 + 0.8 * a(i)) + mid[i] * (0.5 + 0.7 * b(i))), 0.65)
  }
  {
    const n = seconds(3.4), low = band(white(n, 31), 90, 700), a = wander(n, 7, 32)
    bank.wind = wav(mix(n, (i) => low[i] * (0.7 + 0.5 * a(i))), 0.5)
  }
  const burst = (name, long, seed, loud, fn) => {
    const n = seconds(long), noise = [band(white(n, seed), 35, 200, false), band(white(n, seed + 1), 300, 1700, false), band(white(n, seed + 2), 2000, 9000, false)], end = seconds(0.03)
    bank[name] = wav(mix(n, (i, t) => fn(t, noise[0][i], noise[1][i], noise[2][i]) * Math.min(1, i / 40, (n - i) / end)), loud)
  }
  burst('land', 0.55, 41, 0.95, (t, low, mid, top) => low * 6 * Math.exp(-t * 11) + mid * 1.6 * Math.exp(-t * 16) + top * 0.7 * Math.exp(-t * 14) + 0.9 * Math.sin(2 * Math.PI * 58 * t) * Math.exp(-t * 13))
  burst('stones', 0.5, 51, 0.6, (t, low, mid, top) => (mid * 1.4 + top) * Math.max(0, Math.sin(t * 190) * Math.sin(t * 71)) * Math.exp(-t * 6))
  burst('shift', 0.16, 61, 0.7, (t, low, mid, top) => (low * 3 + mid * 2.4 + top * 0.5) * Math.exp(-t * 34))
  burst('blow', 0.42, 71, 0.45, (t, low, mid, top) => (top * 1.3 + mid * 0.4) * Math.min(1, t / 0.02) * Math.exp(-t * 9))
  burst('crash', 0.8, 81, 0.95, (t, low, mid, top) => low * 5 * Math.exp(-t * 8) + mid * 2.6 * Math.exp(-t * 9) + top * 1.1 * Math.exp(-t * 7) + 0.35 * Math.sin(2 * Math.PI * 413 * t) * Math.exp(-t * 15))
  const tone = (name, long, loud, notes) => {
    bank[name] = wav(mix(seconds(long), (_, t) => notes.reduce((n, [pitch, from, fall]) => (t < from ? n : n + (Math.sin(2 * Math.PI * pitch * (t - from)) + 0.35 * Math.sin(4 * Math.PI * pitch * (t - from)) + 0.12 * Math.sin(6 * Math.PI * pitch * (t - from))) * Math.min(1, (t - from) / 0.004) * Math.exp(-(t - from) * fall)), 0) * Math.min(1, (long - t) / 0.03)), loud)
  }
  tone('beep', 0.22, 0.4, [[784, 0, 9]])
  tone('go', 0.6, 0.5, [[1568, 0, 5]])
  tone('split', 0.5, 0.4, [[1175, 0, 9], [1568, 0.1, 8]])
  tone('late', 0.5, 0.4, [[880, 0, 9], [659, 0.1, 8]])
  tone('finish', 1.6, 0.5, [[784, 0, 4], [988, 0.12, 4], [1175, 0.24, 3.6], [1568, 0.38, 2.6]])
  tone('click', 0.07, 0.3, [[1046, 0, 60]])
  return bank
}
