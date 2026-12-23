import { band, mix, rate, seconds, wander, wav, white } from '../../arcade/tools/sounds.mjs'

const wave = (pitch, t) => Math.sin(2 * Math.PI * pitch * t), { exp, max, min, PI, sin } = Math
/** The harbour, its ships, and a small band with an accordion. */
export function soundBank() {
  const bank = {}
  const burst = (name, long, seed, loud, fn, share = 1) => {
    const n = seconds(long), low = band(white(n, seed), 40, 240, false), mid = band(white(n, seed + 1), 300, 1400, false), top = band(white(n, seed + 2), 2200, 8000, false), end = seconds(0.03)
    bank[name] = wav(mix(n, (i, t) => fn(t, low[i], mid[i], top[i]) * min(1, i / 8, (n - i) / end)), loud, share)
  }
  const hits = (t, list, one) => list.reduce((s, [at, level]) => (t < at ? s : s + level * one(t - at)), 0)
  // Boots on boards and on grass.
  burst('step', 0.13, 11, 0.42, (t, low, mid) => low * 6 * exp(-t * 46) + mid * 1.4 * exp(-t * 70) + 0.5 * wave(172 - 260 * t, t) * exp(-t * 44), 2)
  burst('grass', 0.12, 21, 0.3, (t, low, mid, top) => (low * 3 + mid * 0.9 + top * 0.5) * exp(-t * 40) * min(1, t * 200))
  burst('land', 0.34, 31, 0.6, (t, low, mid) => low * 8 * exp(-t * 22) + mid * 1.6 * exp(-t * 40) + 0.6 * wave(96 - 60 * t, t) * exp(-t * 20), 2)
  burst('jump', 0.22, 41, 0.3, (t, low, mid, top) => (mid * 1.6 + top * 0.6) * min(1, t * 50) * exp(-t * 17))
  burst('grab', 0.2, 51, 0.45, (t, low, mid, top) => (mid * 2.6 + low * 3) * exp(-t * 42) + top * 0.4 * exp(-t * 26), 2)
  burst('hook', 0.5, 61, 0.45, (t, low, mid, top) => (mid * 2 + top) * exp(-t * 60) + 0.3 * wave(1130, t) * exp(-t * 11) + 0.2 * wave(1873, t) * exp(-t * 15))
  burst('open', 0.3, 71, 0.5, (t, low, mid, top) => (low * 5 + mid * 1.5) * exp(-max(0, t - 0.05) * 26) * min(1, t * 25) + top * 0.7 * min(1, t * 30) * exp(-t * 18))
  burst('shut', 0.18, 81, 0.3, (t, low, mid, top) => (mid * 1.3 + top * 0.8) * min(1, t * 60) * exp(-t * 28))
  burst('crack', 0.3, 91, 0.45, (t, low, mid, top) => hits(t, [[0, 0.6], [0.06, 0.4], [0.1, 0.9], [0.19, 0.5]], (u) => (mid * 3 + top) * exp(-u * 90)))
  burst('break', 0.7, 101, 0.6, (t, low, mid, top) => hits(t, [[0, 1], [0.04, 0.7], [0.12, 0.5], [0.2, 0.3], [0.33, 0.24]], (u) => (mid * 3 + top * 0.8 + low * 5 + 0.3 * wave(300, u)) * exp(-u * 36)))
  burst('ferry', 0.6, 111, 0.4, (t, low, mid) => hits(t, [[0, 1], [0.13, 0.6]], (u) => (mid * 2.4 + low * 5) * exp(-u * 32)) + 0.3 * wave(74 + 40 * t, t) * min(1, t * 6) * exp(-t * 5), 2)
  burst('fall', 0.8, 121, 0.4, (t, low, mid, top) => (mid * 1.4 + top * 0.4) * min(1, t * 6) * min(1, (0.8 - t) * 3))
  // A flap of the board, and a press on it.
  burst('flap', 0.05, 131, 0.22, (t, low, mid, top) => (mid * 2 + top * 1.2) * exp(-t * 170))
  burst('click', 0.09, 141, 0.36, (t, low, mid, top) => hits(t, [[0, 1], [0.03, 0.6]], (u) => (mid * 2.2 + top) * exp(-u * 130)))
  burst('stamp', 0.4, 151, 0.8, (t, low, mid, top) => (low * 9 + mid * 3) * exp(-t * 26) + top * 0.8 * exp(-t * 60) + 0.8 * wave(70, t) * exp(-t * 16), 2)
  burst('thunder', 3.6, 161, 0.95, (t, low, mid, top) => (low * 7 * (0.55 + 0.45 * sin(t * 9 + 2 * sin(t * 3.1))) * exp(-t * 1.25) + (mid * 1.8 + top * 0.5) * exp(-t * 7)) * min(1, t * 40), 3)
  const tones = (name, long, loud, list, fall, colour = [[1, 1]], share = 1, soft = 0.003) => {
    bank[name] = wav(mix(seconds(long), (_, t) => list.reduce((s, [pitch, from, level = 1]) => {
      const u = t - from
      return u < 0 ? s : s + level * colour.reduce((c, [k, l, f = 1]) => c + l * wave(pitch * k, u) * exp(-u * fall * f), 0) * min(1, u / soft)
    }, 0) * min(1, (long - t) / 0.04)), loud, share)
  }
  tones('coin', 0.9, 0.34, [[1318.5, 0], [1975.5, 0.075]], 5, [[1, 1], [2.76, 0.28, 3], [5.4, 0.1, 6]])
  tones('lamp', 1.2, 0.36, [[523.3, 0], [784, 0.1], [1046.5, 0.2]], 3.6, [[1, 1], [2, 0.3, 2], [3.9, 0.16, 4]], 2)
  tones('tick', 0.09, 0.3, [[880, 0]], 46, [[1, 1], [2.4, 0.5, 2]])
  // The horn of an airship: three brass tubes.
  tones('horn', 2, 0.6, [[146.8, 0], [185, 0], [220, 0]], 0.5, [[1, 1], [2, 0.7], [3, 0.5], [4, 0.28], [5, 0.16], [6, 0.08]], 2, 0.09)
  // The band. All of it is tuned to C.
  const reed = (pitch, long, loud) => {
    const n = seconds(long)
    // Two reeds a little apart beat against each other.
    return wav(mix(n, (_, t) => [[1, 1], [1.0065, 0.8]].reduce((s, [d, l]) => s + l * [1, 0.62, 0.5, 0.26, 0.2, 0.12, 0.07].reduce((c, a, k) => c + a * wave(pitch * d * (k + 1), t + 0.0003 * k), 0), 0) * min(1, t / 0.028) * min(1, (long - t) / 0.12) * (0.82 + 0.18 * exp(-t * 5))), loud, 2)
  }
  bank.reed = reed(523.25, 0.78, 0.4)
  bank.chord = wav(mix(seconds(0.2), (_, t) => [1, 0.5, 0.4, 0.2, 0.12].reduce((c, a, k) => c + a * (wave(261.63 * (k + 1), t) + 0.7 * wave(263.46 * (k + 1), t)), 0) * min(1, t / 0.012) * exp(-t * 9) * min(1, (0.2 - t) / 0.03)), 0.4, 2)
  tones('bass', 0.6, 0.7, [[65.41, 0]], 5.4, [[1, 1], [2, 0.6, 1.6], [3, 0.25, 2.6], [4, 0.1, 4]], 2)
  tones('bell', 1.3, 0.4, [[1046.5, 0]], 4, [[1, 1], [2.76, 0.34, 2], [5.4, 0.14, 4]])
  tones('pluck', 0.7, 0.45, [[261.63, 0]], 7, [[1, 1], [2, 0.55, 1.5], [3, 0.35, 2.2], [4, 0.2, 3], [5, 0.1, 4]], 2)
  burst('brush', 0.12, 171, 0.26, (t, low, mid, top) => (top + mid * 0.3) * exp(-t * 36) * min(1, t * 160))
  const loop = (name, long, loud, make, share = 2) => {
    const n = seconds(long)
    bank[name] = wav(mix(n, make(n)), loud, share)
  }
  const fit = (p, n) => (Math.round((p * n) / rate) * rate) / n
  // Air high over the clouds, with a gull far away now and then.
  loop('air', 5.6, 0.4, (n) => {
    const low = band(white(n, 181), 90, 420), high = band(white(n, 182), 500, 1500), w = wander(n, 9, 183), v = wander(n, 13, 184)
    return (i, t) => {
      const u = t - 3.1, k = u - Math.floor(u / 0.34) * 0.34, gull = u > 0 && u < 1.02 ? sin(2 * PI * (1500 * k - 1500 * k * k)) * min(1, k * 40) * max(0, 1 - k / 0.26) * 0.16 : 0
      return low[i] * (0.4 + 1.6 * w(i)) + high[i] * 0.35 * v(i) + gull * 0.5
    }
  })
  loop('wind', 3.2, 0.6, (n) => {
    const a = band(white(n, 191), 180, 700), b = band(white(n, 192), 700, 2200), w = wander(n, 8, 193), v = wander(n, 11, 194)
    return (i) => a[i] * (0.6 + 1.2 * w(i)) + b[i] * 0.6 * (0.3 + v(i))
  })
  loop('rain', 2.8, 0.5, (n) => {
    const a = band(white(n, 201), 900, 4200), b = band(white(n, 202), 200, 700), w = wander(n, 7, 203)
    return (i) => a[i] * (0.8 + 0.4 * w(i)) + b[i] * 0.5
  }, 1)
  // A wheel on a cable sings.
  loop('cable', 0.9, 0.42, (n) => {
    const a = band(white(n, 211), 1200, 3600), p = fit(620, n), q = fit(931, n), k = fit(31, n)
    return (i, t) => (a[i] * 1.2 + 0.3 * wave(p, t) + 0.2 * wave(q, t)) * (0.75 + 0.25 * wave(k, t))
  })
  loop('motor', 1.2, 0.5, (n) => {
    const a = band(white(n, 221), 60, 300), p = fit(55, n), k = fit(27.5, n)
    return (i, t) => 0.6 * wave(p, t) + 0.35 * wave(p * 2, t) * (0.6 + 0.4 * wave(k, t)) + 0.2 * wave(p * 5, t) + a[i] * 1.6
  })
  return bank
}
