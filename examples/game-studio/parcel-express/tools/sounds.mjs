import { band, mix, rate, seconds, wander, wav, white } from '../../arcade/tools/sounds.mjs'

const wave = (pitch, t) => Math.sin(2 * Math.PI * pitch * t)
/** The hall and its small band. */
export function soundBank() {
  const bank = {}
  const burst = (name, long, seed, loud, fn, share = 1) => {
    const n = seconds(long), low = band(white(n, seed), 40, 240, false), mid = band(white(n, seed + 1), 300, 1400, false), top = band(white(n, seed + 2), 2200, 8000, false), end = seconds(0.03)
    bank[name] = wav(mix(n, (i, t) => fn(t, low[i], mid[i], top[i]) * Math.min(1, i / 8, (n - i) / end)), loud, share)
  }
  const hits = (t, list, one) => list.reduce((s, [at, level]) => (t < at ? s : s + level * one(t - at)), 0)
  // Cardboard on wire and on cardboard.
  burst('thud', 0.42, 11, 0.7, (t, low, mid, top) => low * 7 * Math.exp(-t * 20) + mid * 2 * Math.exp(-t * 34) + top * 0.25 * Math.exp(-t * 26) + 0.5 * wave(86 - 40 * t, t) * Math.exp(-t * 18), 2)
  burst('bump', 0.16, 21, 0.4, (t, low, mid) => low * 5 * Math.exp(-t * 40) + mid * 2 * Math.exp(-t * 60), 2)
  // A sorter: a small motor, then all wheels stand.
  burst('turn', 0.24, 31, 0.5, (t, low, mid, top) => (0.35 * wave(410 + 900 * t, t) + 0.2 * wave(822 + 1800 * t, t) + top * 0.25) * Math.min(1, t * 60) * Math.exp(-Math.max(0, t - 0.09) * 60) + hits(t, [[0.11, 1]], (u) => (mid * 2.6 + low * 3) * Math.exp(-u * 70)))
  burst('click', 0.06, 41, 0.3, (t, low, mid, top) => (mid * 2 + top) * Math.exp(-t * 130))
  burst('gate', 0.34, 51, 0.5, (t, low, mid, top) => hits(t, [[0, 0.7], [0.09, 1]], (u) => (mid * 2.4 + low * 5 + 0.4 * wave(610, u)) * Math.exp(-u * 34)) + top * 0.4 * Math.exp(-t * 14), 2)
  // The tunnels stop: a relay, and the belt runs down.
  burst('hold', 0.7, 61, 0.5, (t, low, mid) => (mid * 3 + low * 3) * Math.exp(-t * 60) + (0.4 * wave(150 * (1 - 0.6 * t), t) + low * 1.5) * Math.exp(-t * 6), 2)
  burst('stamp', 0.4, 71, 0.85, (t, low, mid, top) => (low * 9 + mid * 3) * Math.exp(-t * 26) + top * 0.8 * Math.exp(-t * 60) + 0.8 * wave(70, t) * Math.exp(-t * 16), 2)
  burst('robot', 1.7, 81, 0.4, (t, low, mid) => (0.4 * wave(210 * t + 60, t) + 0.18 * wave(420 * t + 121, t) + mid * 0.5 + low) * Math.min(1, t * 4) * Math.min(1, (1.7 - t) * 1.6), 2)
  const tones = (name, long, loud, list, fall, colour = [[1, 1]], share = 1) => {
    bank[name] = wav(mix(seconds(long), (_, t) => list.reduce((s, [pitch, from, level = 1]) => {
      const u = t - from
      return u < 0 ? s : s + level * colour.reduce((c, [k, l, f = 1]) => c + l * wave(pitch * k, u) * Math.exp(-u * fall * f), 0) * Math.min(1, u / 0.003)
    }, 0) * Math.min(1, (long - t) / 0.04)), loud, share)
  }
  tones('scan', 0.16, 0.26, [[1960, 0], [2637, 0.05]], 14)
  tones('wrong', 0.5, 0.42, [[174.6, 0], [164.8, 0], [146.8, 0.16], [138.6, 0.16]], 7, [[1, 1], [2, 0.5], [3, 0.4], [5, 0.2]])
  tones('hurry', 0.5, 0.3, [[1174.7, 0], [1568, 0.08]], 9, [[1, 1], [2.76, 0.3, 3]])
  tones('clean', 1.3, 0.42, [[523.3, 0], [659.3, 0.07], [784, 0.14], [1046.5, 0.21]], 3.6, [[1, 1], [3.9, 0.22, 4]], 2)
  tones('done', 2.6, 0.5, [[261.6, 0], [329.6, 0.13], [392, 0.26], [493.9, 0.39], [587.3, 0.52], [784, 0.65], [130.8, 0.65]], 1.9, [[1, 1], [3.9, 0.2, 4], [2, 0.15]], 2)
  // The band. All of it is tuned to C.
  tones('marimba', 0.9, 0.55, [[261.63, 0]], 6.5, [[1, 1], [3.93, 0.32, 4], [9.2, 0.1, 9]], 2)
  tones('bass', 0.8, 0.7, [[65.41, 0]], 4.2, [[1, 1], [2, 0.45, 1.8], [3, 0.16, 3]], 2)
  tones('keys', 1.9, 0.36, [[261.63, 0]], 1.9, [[1, 1], [2, 0.12, 2], [7, 0.09, 6]], 2)
  burst('brush', 0.13, 91, 0.3, (t, low, mid, top) => (top + mid * 0.3) * Math.exp(-t * 34) * Math.min(1, t * 160))
  burst('kick', 0.3, 101, 0.6, (t, low) => wave(52 + 60 * Math.exp(-t * 34), t) * Math.exp(-t * 15) + low * 0.6 * Math.exp(-t * 50), 2)
  burst('snap', 0.18, 111, 0.35, (t, low, mid, top) => hits(t, [[0, 0.6], [0.011, 1]], (u) => (mid * 2.6 + top * 0.8) * Math.exp(-u * 46)))
  const loop = (name, long, loud, make, share = 2) => {
    const n = seconds(long)
    bank[name] = wav(mix(n, make(n)), loud, share)
  }
  const fit = (p, n) => (Math.round((p * n) / rate) * rate) / n
  // All belts together: rollers that knock softly, motors, and air.
  loop('hum', 2.4, 0.45, (n) => {
    const low = band(white(n, 121), 50, 210), mid = band(white(n, 122), 300, 1100), w = wander(n, 20, 123), beats = 29, [p, q] = [fit(98, n), fit(147.5, n)]
    return (i, t) => {
      const k = ((i / n) * beats) % 1
      return low[i] * 2.4 + mid[i] * 0.55 * (0.5 + w(i)) + 0.3 * wave(p, t) + 0.16 * wave(q, t) + mid[i] * 1.5 * Math.exp(-k * 9) * (0.4 + w(i))
    }
  })
  // The hall itself, large and far away.
  loop('hall', 5, 0.35, (n) => {
    const low = band(white(n, 131), 60, 260), air = band(white(n, 132), 500, 1800), w = wander(n, 8, 133), v = wander(n, 11, 134), p = fit(60, n)
    return (i, t) => low[i] * 1.8 * (0.5 + w(i)) + air[i] * 0.3 * v(i) + 0.12 * wave(p, t) + 0.05 * wave(p * 5, t)
  })
  return bank
}
