import { band, mix, random, rate, seconds, wander, wav, white } from '../../arcade/tools/sounds.mjs'

const wave = (f, t) => Math.sin(2 * Math.PI * f * t)
/** A plucked string: noise that goes round in a loop and gets softer each time. */
function pluck(pitch, long, bright, seed) {
  const r = random(seed), size = rate / pitch, whole = Math.floor(size), part = size - whole, line = Array.from({ length: whole + 2 }, () => r() * 2 - 1), n = seconds(long)
  for (let k = 0; k < 2; k++) for (let i = 1; i < line.length; i++) line[i] = line[i] * bright + line[i - 1] * (1 - bright)
  let at = 0, before = 0
  return mix(n, (i, t) => {
    const len = line.length, a = line[at], b = line[(at + 1) % len], now = a + (b - a) * part * 0.5
    line[at] = (now * 0.52 + before * 0.48) * 0.9985
    before = now
    at = (at + 1) % len
    return now * Math.min(1, i / 20, (n - i) / 3000) * Math.exp(-t * 0.6)
  })
}
/** Everything that is heard, as sound files of 16 bits. */
export function soundBank() {
  const bank = {}, tones = (long, loud, parts, share = 1) => {
    const n = seconds(long)
    return wav(mix(n, (i, t) => parts.reduce((s, [f, a, d, beat = 0]) => s + a * wave(f, t) * Math.exp(-t * d) * (1 + beat * Math.cos(t * 9)), 0) * Math.min(1, i / 30, (n - i) / 900)), loud, share)
  }
  const burst = (name, long, seed, loud, fn, share) => {
    const n = seconds(long), noise = [band(white(n, seed), 40, 300, false), band(white(n, seed + 1), 300, 1800, false), band(white(n, seed + 2), 2000, 9000, false)]
    bank[name] = wav(mix(n, (i, t) => fn(t, noise[0][i], noise[1][i], noise[2][i]) * Math.min(1, i / 10, (n - i) / 400)), loud, share)
  }
  bank.koto = wav(pluck(293.66, 2.1, 0.62, 5), 0.8)
  bank.deep = wav(pluck(146.83, 2.4, 0.4, 9), 0.85, 2)
  bank.bell = tones(1.9, 0.6, [[1174, 1, 2.2, 0.1], [2371, 0.5, 3.4], [3510, 0.34, 5], [4830, 0.16, 8], [1180, 0.4, 2]])
  bank.bowl = tones(3.4, 0.8, [[196, 1, 0.9, 0.16], [531, 0.62, 1.2, 0.2], [1002, 0.34, 1.9], [1585, 0.16, 3], [199, 0.4, 0.9]], 2)
  burst('tick', 0.12, 11, 0.5, (t, low, mid, top) => 0.8 * wave(2640, t) * Math.exp(-t * 62) + 0.5 * wave(4920, t) * Math.exp(-t * 80) + top * 1.1 * Math.exp(-t * 130) + mid * Math.exp(-t * 90))
  burst('knock', 0.18, 21, 0.6, (t, low, mid, top) => 0.7 * wave(760, t) * Math.exp(-t * 46) + 0.4 * wave(1710, t) * Math.exp(-t * 70) + low * 3 * Math.exp(-t * 40) + top * 0.5 * Math.exp(-t * 140))
  // A hollow cane on a stone, and the garden wall that answers.
  burst('tock', 0.7, 31, 0.8, (t, low, mid, top) => [[0, 1], [0.11, 0.16], [0.19, 0.08]].reduce((s, [at, k]) => (t < at ? s : s + k * (0.9 * wave(498, t - at) * Math.exp(-(t - at) * 24) + 0.6 * wave(1236, t - at) * Math.exp(-(t - at) * 38) + mid * 2 * Math.exp(-(t - at) * 90) + top * 0.7 * Math.exp(-(t - at) * 160))), 0))
  burst('drum', 1.2, 41, 0.95, (t, low, mid) => wave(74 - 14 * Math.min(1, t * 5), t) * Math.exp(-t * 4.4) + 0.5 * wave(122, t) * Math.exp(-t * 8) + low * 3 * Math.exp(-t * 22) + mid * 1.1 * Math.exp(-t * 50), 2)
  burst('splash', 0.95, 51, 0.7, (t, low, mid, top) => (mid * 2 + top * 0.8) * Math.min(1, t * 50) * Math.exp(-t * 9) + 0.5 * wave(210 + 520 * t, t) * Math.exp(-((t - 0.16) ** 2) * 200) + 0.4 * wave(320 + 700 * (t - 0.3), t) * Math.exp(-((t - 0.36) ** 2) * 500))
  burst('sink', 0.5, 61, 0.5, (t, low, mid) => 0.6 * wave(260 - 220 * t, t) * Math.exp(-((t - 0.15) ** 2) * 90) + mid * Math.exp(-t * 12) * 0.8)
  burst('crack', 0.34, 71, 0.55, (t, low, mid, top) => [0, 0.05, 0.075, 0.16].reduce((s, at, i) => (t < at ? s : s + (top * 2 + mid + 0.5 * wave(1900 + i * 340, t)) * Math.exp(-(t - at) * 90) * (1 - i * 0.18)), 0))
  burst('break', 0.9, 81, 0.8, (t, low, mid, top) => [0, 0.04, 0.09, 0.13, 0.22, 0.3].reduce((s, at, i) => (t < at ? s : s + (top * 1.6 + mid * 1.6 + 0.5 * wave(1300 + i * 520, t)) * Math.exp(-(t - at) * 34) * (1 - i * 0.12)), 0) + low * 4 * Math.exp(-t * 10))
  burst('click', 0.06, 91, 0.5, (t, low, mid) => 0.8 * wave(1100, t) * Math.exp(-t * 110) + mid * 1.4 * Math.exp(-t * 130))
  burst('glass', 0.3, 95, 0.55, (t, low, mid, top) => wave(3340, t) * Math.exp(-t * 26) + 0.5 * wave(5870, t) * Math.exp(-t * 40) + top * Math.exp(-t * 150))
  const loop = (long, seed, low, high) => band(white(seconds(long), seed), low, high)
  {
    const n = seconds(1.4), high = loop(1.4, 101, 900, 4200), low = loop(1.4, 102, 140, 620), rough = wander(n, 46, 103)
    bank.hard = wav(mix(n, (i) => (high[i] * 1.3 + low[i] * 1.6) * (0.45 + rough[i])), 0.6)
    const deep = loop(1.4, 105, 90, 520), soft = wander(n, 22, 106)
    bank.soft = wav(mix(n, (i) => deep[i] * (0.5 + soft[i])), 0.6, 2)
  }
  {
    // A brook: many small bubbles, each with a pitch that rises.
    const n = seconds(3), out = new Float32Array(n), r = random(111), hiss = loop(3, 112, 500, 3800)
    for (let k = 0; k < 150; k++) {
      const from = Math.floor(r() * n), f = 420 + r() * 1500, long = seconds(0.03 + r() * 0.06), a = 0.25 + r() * 0.75
      for (let i = 0; i < long; i++) out[(from + i) % n] += a * Math.sin(Math.PI * (i / long)) ** 2 * wave(f * (1 + (0.35 * i) / long), i / rate)
    }
    bank.brook = wav(mix(n, (i) => out[i] + hiss[i] * 0.5), 0.5)
  }
  {
    // Two birds that answer each other.
    const n = seconds(6), out = new Float32Array(n), air = loop(6, 121, 300, 1800), r = random(122)
    const call = (at, base, notes, a) => notes.forEach(([d, f, long, slide], k) => {
      const from = seconds(at + d), m = seconds(long)
      let phase = 0
      for (let i = 0; i < m; i++) {
        phase += (base * f * (1 + (slide * i) / m) * (1 + 0.012 * Math.sin(i / 90))) / rate
        out[(from + i) % n] += a * (1 - k * 0.04) * Math.sin(Math.PI * (i / m)) ** 1.4 * Math.sin(2 * Math.PI * phase)
      }
    })
    call(0.5, 2050, [[0, 1, 0.62, 0.01], [0.68, 1.32, 0.09, 0.2], [0.79, 1.62, 0.1, -0.2], [0.92, 1.28, 0.2, -0.25]], 1)
    for (let k = 0; k < 6; k++) call(3 + k * 0.13, 3900, [[0, 1 + r() * 0.12, 0.07, -0.3]], 0.34)
    call(4.5, 2050, [[0, 0.94, 0.5, 0.01], [0.56, 1.3, 0.09, 0.2], [0.67, 1.55, 0.18, -0.3]], 0.5)
    bank.day = wav(mix(n, (i) => out[i] + air[i] * 0.16), 0.5)
  }
  {
    const n = seconds(2), swell = wander(n, 3, 131)
    bank.night = wav(mix(n, (i, t) => {
      const a = (t % 0.5) / 0.5, chirp = a < 0.34 ? Math.sin((a / 0.34) * Math.PI) * (0.5 + 0.5 * wave(42, t)) : 0, b = ((t + 0.27) % 1) / 1, other = b < 0.3 ? Math.sin((b / 0.3) * Math.PI) * (0.5 + 0.5 * wave(30, t)) : 0
      return 0.7 * chirp * wave(4210, t) + 0.4 * other * wave(3380, t) + 0.05 * swell[i] * wave(2500, t)
    }), 0.4)
    const m = seconds(3), gust = loop(3, 141, 120, 900), shift = wander(m, 5, 142)
    bank.wind = wav(mix(m, (i) => gust[i] * (0.35 + shift[i])), 0.7, 2)
  }
  return bank
}
