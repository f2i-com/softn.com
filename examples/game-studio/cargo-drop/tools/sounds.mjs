import { band, mix, rate, seconds, wander, wav, white } from '../../arcade/tools/sounds.mjs'

const wave = (pitch, t) => Math.sin(2 * Math.PI * pitch * t)
export function soundBank() {
  const bank = {}
  // Steel, big and hollow. A container rings for a while in tones that do not fit together.
  const burst = (name, long, seed, loud, fn, share) => {
    const n = seconds(long), noise = [band(white(n, seed), 30, 160, false), band(white(n, seed + 1), 180, 900, false), band(white(n, seed + 2), 1200, 6000, false)], end = seconds(0.05)
    bank[name] = wav(mix(n, (i, t) => fn(t, noise[0][i], noise[1][i], noise[2][i]) * Math.min(1, i / 10, (n - i) / end)), loud, share)
  }
  const ring = (t, list, fall) => list.reduce((s, [p, level], i) => s + level * wave(p, t) * Math.exp(-t * fall * (1 + i * 0.35)), 0)
  const hollow = [[61, 1], [97, 0.8], [143, 0.6], [211, 0.42], [318, 0.3], [467, 0.2], [742, 0.1]]
  burst('soft', 0.9, 11, 0.6, (t, low, mid, top) => low * 6 * Math.exp(-t * 11) + mid * 1.8 * Math.exp(-t * 18) + top * 0.3 * Math.exp(-t * 40) + 0.35 * ring(t, hollow, 7), 2)
  burst('hard', 1.6, 21, 0.95, (t, low, mid, top) => low * 9 * Math.exp(-t * 7) + mid * 4 * Math.exp(-t * 11) + top * 1.6 * Math.exp(-t * 20) + 0.75 * ring(t, hollow, 3.4), 2)
  burst('bump', 1.1, 31, 0.8, (t, low, mid, top) => low * 5 * Math.exp(-t * 12) + mid * 3.4 * Math.exp(-t * 14) + top * 1.4 * Math.exp(-t * 26) + 0.6 * ring(t, hollow.map(([p, l]) => [p * 1.19, l]), 4.6), 2)
  // Four locks turn: two knocks and a click.
  burst('lock', 0.42, 41, 0.6, (t, low, mid, top) => [0, 0.075, 0.2].reduce((s, at, i) => (t < at ? s : s + (mid * 2.4 + top * 1.5 + low * 3 + 0.3 * wave(880 + i * 260, t) * 0.4) * Math.exp(-(t - at) * (i === 2 ? 60 : 44)) * (1 - i * 0.2)), 0))
  burst('free', 0.5, 51, 0.6, (t, low, mid, top) => [0, 0.05].reduce((s, at) => (t < at ? s : s + (mid * 2.2 + top * 1.1) * Math.exp(-(t - at) * 40)), 0) + (t > 0.07 ? top * 0.9 * Math.exp(-(t - 0.07) * 9) : 0) + low * 2 * Math.exp(-t * 24))
  burst('splash', 2.6, 61, 0.95, (t, low, mid, top) => (low * 7 * Math.exp(-t * 3) + mid * 3 * Math.exp(-t * 2.6) + top * 2.6 * Math.exp(-t * 1.9) * (0.7 + 0.3 * wave(9, t))) * Math.min(1, t * 26) + 0.7 * wave(70 - 26 * t, t) * Math.exp(-t * 5), 2)
  burst('wreck', 2, 71, 0.95, (t, low, mid, top) => [0, 0.22, 0.5, 0.62].reduce((s, at, i) => (t < at ? s : s + (low * 7 + mid * 4 + top * 2.2) * Math.exp(-(t - at) * (9 + i * 3)) * (1 - i * 0.16)), 0) + 0.6 * ring(t, hollow, 2.6), 2)
  burst('click', 0.06, 81, 0.3, (t, low, mid, top) => (mid * 2 + top) * Math.exp(-t * 130))
  // Whistles and bells of the ship. The horn is two reeds that beat.
  const horn = (name, long, loud, pitch) => {
    const n = seconds(long), air = band(white(n, 91), 200, 1400, false)
    bank[name] = wav(mix(n, (i, t) => {
      const reed = (p) => [1, 0.75, 0.62, 0.42, 0.3, 0.2, 0.12, 0.08].reduce((s, l, k) => s + l * wave(p * (k + 1), t + k * 0.0007), 0)
      return (reed(pitch) + 0.8 * reed(pitch * 1.498) + air[i] * 0.7) * Math.min(1, t * 7) * Math.min(1, (long - t) * 3.4)
    }), loud, 2)
  }
  horn('horn', 2.8, 0.8, 87)
  horn('truck', 0.34, 0.4, 330)
  const bells = (name, long, loud, notes, soft = 1) => {
    bank[name] = wav(mix(seconds(long), (_, t) => notes.reduce((n, [pitch, from, fall, level = 1]) => {
      const u = t - from
      return u < 0 ? n : n + level * (wave(pitch, u) + 0.5 * soft * wave(pitch * 2.76, u) * Math.exp(-u * 7) + 0.26 * soft * wave(pitch * 5.4, u) * Math.exp(-u * 16)) * Math.min(1, u / 0.003) * Math.exp(-u * fall)
    }, 0) * Math.min(1, (long - t) / 0.05)), loud, long > 1.2 ? 2 : 1)
  }
  const D = 293.66, F = 349.23, A = 440, C = 523.25, d = 587.33, f = 698.46, g = 783.99, a = 880
  bells('pay', 0.9, 0.42, [[A, 0, 6], [d, 0.09, 5]])
  bells('clean', 1.3, 0.48, [[A, 0, 6], [d, 0.08, 6], [f, 0.16, 5], [a, 0.24, 3.4]])
  bells('bad', 0.8, 0.45, [[F, 0, 6], [D, 0.14, 5]], 0.5)
  bells('hurry', 1, 0.42, [[g, 0, 10], [g, 0.2, 10], [g, 0.4, 5]])
  bells('begin', 1.6, 0.55, [[d, 0, 3.4, 1], [d, 0.26, 2.2, 1]])
  bells('gold', 2.4, 0.55, [[D, 0, 2.4], [A, 0, 2.4], [F, 0.22, 2.4], [d, 0.22, 2.4], [A, 0.44, 2.2], [f, 0.44, 2.2], [d, 0.7, 1.4], [a, 0.7, 1.4], [D, 0.7, 1.4]])
  bells('late', 2, 0.45, [[C, 0, 3], [A, 0.3, 3], [F, 0.6, 2.4], [D, 0.95, 1.6]], 0.5)
  // Loops: the motors of the crane, a diesel, the harbour, wind and rain.
  const loop = (name, long, loud, make, share = 2) => {
    const n = seconds(long)
    bank[name] = wav(mix(n, make(n)), loud, share)
  }
  /** A pitch that fits a whole number of times into the loop. */
  const fit = (p, n) => (Math.round((p * n) / rate) * rate) / n
  loop('hoist', 1.2, 0.5, (n) => {
    const w = wander(n, 24, 101), hiss = band(white(n, 102), 500, 2400), [p, r, s] = [116, 348, 921].map((v) => fit(v, n))
    return (i, t) => (wave(p, t) + 0.5 * wave(p * 2, t) + 0.5 * wave(r, t) + 0.2 * wave(s, t)) * (0.8 + 0.2 * w(i)) + hiss[i] * 0.8
  })
  loop('travel', 1.6, 0.55, (n) => {
    const low = band(white(n, 111), 40, 190), mid = band(white(n, 112), 260, 900), w = wander(n, 32, 113), p = fit(74, n)
    return (i, t) => low[i] * 5 * (0.6 + 0.6 * w(i)) + mid[i] * 0.7 * w(i) + 0.25 * wave(p, t) + 0.12 * wave(p * 3, t)
  })
  loop('diesel', 1.5, 0.5, (n) => {
    const noise = band(white(n, 121), 70, 700), beats = 33
    return (i, t) => {
      const k = ((i / n) * beats) % 1, fire = Math.exp(-k * 5) * (Math.floor((i / n) * beats) % 3 ? 0.8 : 1)
      return fire * (noise[i] * 4 + 0.8 * Math.sin(k * 9)) + 0.3 * wave(fit(44, n), t)
    }
  })
  loop('sea', 6, 0.4, (n) => {
    const low = band(white(n, 131), 60, 340), top = band(white(n, 132), 500, 2600), w = wander(n, 6, 133), v = wander(n, 16, 134)
    return (i) => low[i] * 2.2 * (0.35 + w(i)) + top[i] * 0.9 * v(i) ** 3
  })
  loop('wind', 6, 0.45, (n) => {
    const x = band(white(n, 141), 150, 520), y = band(white(n, 142), 420, 760), w = wander(n, 9, 143), v = wander(n, 13, 144)
    return (i) => x[i] * 2 * (0.2 + w(i)) + y[i] * 1.8 * v(i) ** 2
  })
  loop('rain', 2.6, 0.4, (n) => {
    const top = band(white(n, 151), 1400, 7000), mid = band(white(n, 152), 300, 1300), drops = new Float32Array(n), r = white(900, 153)
    for (let k = 0; k < 450; k++) {
      const at = Math.floor((r[k] * 0.5 + 0.5) * n), p = 900 + 1500 * Math.abs(r[k + 450])
      for (let i = 0; i < 500; i++) drops[(at + i) % n] += 0.2 * wave(p, i / rate) * Math.exp(-i / 70)
    }
    return (i) => top[i] + mid[i] * 0.7 + drops[i]
  }, 1)
  {
    // Gulls: three cries that fall.
    const long = 2.2
    let phase = 0
    bank.gull = wav(mix(seconds(long), (_, t) => {
      const k = [0, 0.5, 0.92, 1.4].findLastIndex((v) => t >= v), u = t - [0, 0.5, 0.92, 1.4][k], span = [0.42, 0.34, 0.36, 0.6][k]
      if (u > span) return 0
      const x = u / span
      phase += (1250 + 620 * Math.sin(Math.min(1, x * 1.6) * Math.PI * 0.62) - 380 * x) / rate
      return (Math.sin(phase * 6.283) + 0.6 * Math.sin(phase * 12.566) + 0.3 * Math.sin(phase * 18.85)) * Math.sin(x * Math.PI) ** 0.6 * (0.8 + 0.2 * Math.sin(u * 190))
    }), 0.3)
  }
  bank.music = tune()
  return bank
}
/** Eight bars in three: a bass, a concertina that breathes, and a glockenspiel. For slow work with heavy things. */
function tune() {
  const beat = 60 / 108, n = Math.round(beat * 24 * rate), out = new Float32Array(n)
  const lay = (at, long, fn) => {
    const from = Math.round(at * rate), m = Math.round(long * rate)
    for (let i = 0; i < m; i++) out[(from + i) % n] += fn(i / rate) * Math.min(1, i / 200, (m - i) / 700)
  }
  const note = (k) => 146.83 * 2 ** (k / 12)
  // D minor, F, C, G minor and home again.
  const bars = [[0, [12, 15, 19]], [0, [12, 15, 19]], [3, [10, 15, 19]], [3, [10, 15, 19]], [-2, [10, 14, 17]], [-2, [10, 14, 17]], [-7, [10, 14, 17]], [-5, [9, 13, 16]]]
  bars.forEach(([root, chord], bar) => {
    const from = bar * 3 * beat
    lay(from, beat * 1.7, (t) => 0.5 * (wave(note(root - 12), t) + 0.4 * wave(note(root), t) * Math.exp(-t * 4) + 0.16 * wave(note(root) * 1.5, t) * Math.exp(-t * 8)) * Math.exp(-t * 2))
    for (const k of [1, 2]) for (const c of chord) lay(from + k * beat, beat * 0.5, (t) => {
      const p = note(c)
      return 0.05 * [1, 0.7, 0.55, 0.3, 0.24, 0.14].reduce((s, l, h) => s + l * (wave(p * (h + 1), t) + 0.6 * wave(p * (h + 1) * 1.006, t)), 0) * Math.exp(-t * 1.6)
    })
  })
  const line = [[0, 24], [2, 27], [3, 31], [5, 29], [6, 27], [8, 26], [9, 27], [11, 22], [12, 26], [14, 29], [15, 34], [16, 33], [17, 31], [18, 29], [20, 26], [21, 28], [22, 25], [23, 21]]
  line.forEach(([at, k], i) => {
    const long = ((line[i + 1]?.[0] ?? 24) - at) * beat, p = note(k)
    lay(at * beat, long * 0.96, (t) => 0.085 * [1, 0.8, 0.5, 0.42, 0.2, 0.16, 0.08].reduce((s, l, h) => s + l * (wave(p * (h + 1), t) + 0.7 * wave(p * (h + 1) * 1.005, t)), 0) * (0.75 + 0.25 * Math.sin((t / long) * Math.PI)))
    if (at % 3 === 0) lay(at * beat, 0.9, (t) => 0.1 * (wave(p * 2, t) + 0.4 * wave(p * 5.52, t) * Math.exp(-t * 12)) * Math.exp(-t * 5))
  })
  return wav(Array.from(out), 0.5, 2)
}
