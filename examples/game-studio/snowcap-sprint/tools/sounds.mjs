import { band, mix, random, rate, seconds, wander, wav, white } from '../../arcade/tools/sounds.mjs'

export function soundBank() {
  const bank = {}
  {
    // A board that runs flat: soft, with little grains.
    const n = seconds(2.4), low = band(white(n, 11), 140, 900), high = band(white(n, 12), 1800, 6500), a = wander(n, 70, 13), b = wander(n, 220, 14)
    bank.glide = wav(mix(n, (i) => low[i] * (0.7 + 0.5 * a(i)) + high[i] * (0.12 + 0.5 * b(i) ** 3)), 0.55)
  }
  {
    // An edge that cuts through hard snow.
    const n = seconds(1.9), low = band(white(n, 21), 260, 1300), high = band(white(n, 22), 2600, 9500), a = wander(n, 60, 23), b = wander(n, 170, 24)
    bank.edge = wav(mix(n, (i) => low[i] * (0.8 + 0.7 * a(i)) + high[i] * (0.55 + 0.9 * b(i) ** 2)), 0.6)
  }
  {
    const n = seconds(3.4), low = band(white(n, 31), 110, 850), a = wander(n, 7, 32)
    bank.wind = wav(mix(n, (i) => low[i] * (0.65 + 0.55 * a(i))), 0.5)
  }
  {
    // People who shout, and cowbells.
    const n = seconds(4.2), voice = band(white(n, 41), 380, 1250), top = band(white(n, 42), 1400, 2900), a = wander(n, 22, 43), b = wander(n, 38, 44), out = mix(n, (i) => voice[i] * (0.55 + 0.6 * a(i)) + top[i] * 0.3 * (0.4 + b(i))), r = random(45)
    for (let k = 0; k < 26; k++) {
      const at = Math.floor(r() * n), pitch = [612, 742, 905][k % 3] * (0.99 + r() * 0.02), loud = 0.05 + r() * 0.07
      for (let i = 0; i < seconds(0.32); i++) {
        const t = i / rate, ring = Math.exp(-t * 15)
        out[(at + i) % n] += loud * ring * (Math.sin(2 * Math.PI * pitch * t) + 0.7 * Math.sin(2 * Math.PI * pitch * 1.48 * t) + 0.4 * Math.sin(2 * Math.PI * pitch * 2.53 * t))
      }
    }
    bank.crowd = wav(out, 0.6)
  }
  const burst = (name, long, seed, loud, fn) => {
    const n = seconds(long), noise = [band(white(n, seed), 35, 220, false), band(white(n, seed + 1), 300, 1700, false), band(white(n, seed + 2), 2000, 9000, false)], end = seconds(0.03)
    bank[name] = wav(mix(n, (i, t) => fn(t, noise[0][i], noise[1][i], noise[2][i]) * Math.min(1, i / 40, (n - i) / end)), loud)
  }
  burst('land', 0.5, 51, 0.9, (t, low, mid, top) => low * 5 * Math.exp(-t * 13) + mid * 1.9 * Math.exp(-t * 12) + top * 1.1 * Math.exp(-t * 9))
  burst('pop', 0.22, 61, 0.6, (t, low, mid, top) => low * 3 * Math.exp(-t * 30) + mid * 1.6 * Math.exp(-t * 26) + top * 0.7 * Math.exp(-t * 20))
  burst('crash', 0.95, 71, 0.95, (t, low, mid, top) => low * 5 * Math.exp(-t * 7) + (mid * 2.4 + top * 1.3) * (Math.exp(-t * 7) + 0.4 * Math.exp(-(((t - 0.42) / 0.09) ** 2))))
  burst('flag', 0.26, 81, 0.7, (t, low, mid, top) => (mid * 1.8 + top * 0.6) * Math.exp(-t * 30) + 0.5 * Math.sin(2 * Math.PI * (330 - 300 * t) * t) * Math.exp(-t * 22))
  burst('whoosh', 0.6, 91, 0.4, (t, low, mid) => mid * 1.6 * Math.sin(Math.min(1, t / 0.6) * Math.PI) ** 2)
  const tone = (name, long, loud, notes) => {
    bank[name] = wav(mix(seconds(long), (_, t) => notes.reduce((n, [pitch, from, fall]) => (t < from ? n : n + (Math.sin(2 * Math.PI * pitch * (t - from)) + 0.3 * Math.sin(4 * Math.PI * pitch * (t - from)) + 0.14 * Math.sin(2 * Math.PI * pitch * 2.76 * (t - from))) * Math.min(1, (t - from) / 0.003) * Math.exp(-(t - from) * fall)), 0) * Math.min(1, (long - t) / 0.03)), loud)
  }
  tone('beep', 0.22, 0.4, [[659, 0, 9]])
  tone('go', 0.7, 0.5, [[1319, 0, 5]])
  tone('gate', 0.32, 0.3, [[1760, 0, 14]])
  tone('miss', 0.5, 0.45, [[233, 0, 8], [220, 0.12, 7]])
  tone('trick', 0.8, 0.42, [[1047, 0, 8], [1319, 0.07, 8], [1568, 0.14, 6]])
  tone('split', 0.5, 0.4, [[1175, 0, 9], [1568, 0.1, 8]])
  tone('late', 0.5, 0.4, [[880, 0, 9], [659, 0.1, 8]])
  tone('finish', 1.7, 0.5, [[659, 0, 4], [880, 0.12, 4], [1109, 0.24, 3.6], [1319, 0.38, 2.6]])
  tone('click', 0.07, 0.3, [[1046, 0, 60]])
  return bank
}
