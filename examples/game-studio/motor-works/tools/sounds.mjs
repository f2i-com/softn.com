import { band, mix, random, rate, seconds, wander, wav, white } from '../../arcade/tools/sounds.mjs'

const wave = (pitch, t) => Math.sin(2 * Math.PI * pitch * t)
export function soundBank() {
  const bank = {}
  // Knocks of wood, steel and magnets.
  const burst = (name, long, seed, loud, fn) => {
    const n = seconds(long), noise = [band(white(n, seed), 35, 220, false), band(white(n, seed + 1), 300, 1700, false), band(white(n, seed + 2), 2000, 9000, false)], end = seconds(0.02)
    bank[name] = wav(mix(n, (i, t) => fn(t, noise[0][i], noise[1][i], noise[2][i]) * Math.min(1, i / 12, (n - i) / end)), loud)
  }
  burst('flip', 0.13, 11, 0.62, (t, low, mid, top) => low * 5 * Math.exp(-t * 42) + mid * 2 * Math.exp(-t * 55) + top * 1.2 * Math.exp(-t * 90) + 0.7 * wave(118 - 200 * t, t) * Math.exp(-t * 40))
  burst('flop', 0.1, 21, 0.3, (t, low, mid, top) => low * 3 * Math.exp(-t * 50) + mid * 1.6 * Math.exp(-t * 60) + top * 0.4 * Math.exp(-t * 80))
  burst('bumper', 0.26, 31, 0.85, (t, low, mid, top) => low * 6 * Math.exp(-t * 26) + mid * 1.8 * Math.exp(-t * 38) + top * 0.8 * Math.exp(-t * 60) + 0.9 * wave(150 - 260 * t, t) * Math.exp(-t * 24) + 0.16 * wave(1320, t) * Math.exp(-t * 16))
  burst('sling', 0.18, 41, 0.75, (t, low, mid, top) => low * 4 * Math.exp(-t * 34) + mid * 2.4 * Math.exp(-t * 42) + top * 1.4 * Math.exp(-t * 70) + 0.5 * wave(196 - 300 * t, t) * Math.exp(-t * 30))
  burst('drop', 0.2, 51, 0.7, (t, low, mid, top) => mid * 3 * Math.exp(-t * 46) + top * 1.4 * Math.exp(-t * 60) + low * 3 * Math.exp(-t * 30) + 0.25 * wave(740, t) * Math.exp(-t * 38))
  burst('raise', 0.34, 61, 0.6, (t, low, mid, top) => [0, 0.05, 0.09, 0.15].reduce((n, at) => (t < at ? n : n + (mid * 2.4 + top + low * 2) * Math.exp(-(t - at) * 60)), 0))
  burst('stand', 0.18, 71, 0.6, (t, low, mid, top) => mid * 2 * Math.exp(-t * 52) + top * Math.exp(-t * 70) + 0.35 * wave(988, t) * Math.exp(-t * 26))
  burst('spin', 0.05, 81, 0.4, (t, low, mid, top) => (mid * 2 + top * 1.6) * Math.exp(-t * 120) + 0.2 * wave(2200, t) * Math.exp(-t * 110))
  burst('wall', 0.12, 91, 0.45, (t, low, mid, top) => top * 1.1 * Math.exp(-t * 85) + mid * 1.4 * Math.exp(-t * 60) + 0.3 * wave(2637, t) * Math.exp(-t * 55) + 0.2 * wave(4120, t) * Math.exp(-t * 70))
  burst('rubber', 0.12, 95, 0.4, (t, low, mid) => low * 4 * Math.exp(-t * 48) + mid * 1.2 * Math.exp(-t * 70))
  burst('clack', 0.09, 101, 0.6, (t, low, mid, top) => top * 1.3 * Math.exp(-t * 110) + 0.7 * wave(3300, t) * Math.exp(-t * 90) + 0.3 * wave(5200, t) * Math.exp(-t * 120))
  burst('land', 0.24, 111, 0.6, (t, low, mid, top) => low * 5 * Math.exp(-t * 28) + mid * 1.8 * Math.exp(-t * 46) + top * 0.5 * Math.exp(-t * 80))
  burst('scoop', 0.4, 121, 0.7, (t, low, mid, top) => [0, 0.09, 0.15].reduce((n, at, i) => (t < at ? n : n + (low * 5 + mid * 2 + top * 0.6) * (1 - i * 0.28) * Math.exp(-(t - at) * 40)), 0))
  burst('eject', 0.26, 131, 0.9, (t, low, mid, top) => low * 7 * Math.exp(-t * 24) + mid * 3 * Math.exp(-t * 34) + top * 1.2 * Math.exp(-t * 50) + wave(92 - 90 * t, t) * Math.exp(-t * 18))
  burst('launch', 0.5, 141, 0.8, (t, low, mid, top) => low * 5 * Math.exp(-t * 22) + mid * 2.2 * Math.exp(-t * 26) + top * 1.6 * Math.exp(-t * 9) * Math.min(1, t * 20) * 0.4 + 0.35 * wave(420 + 60 * Math.sin(t * 160), t) * Math.exp(-t * 13))
  burst('nudge', 0.3, 151, 0.8, (t, low, mid) => low * 7 * Math.exp(-t * 16) + mid * 1.1 * Math.exp(-t * 26))
  burst('ramp', 0.42, 161, 0.42, (t, low, mid, top) => (mid * 1.2 + top * 0.9) * Math.sin(Math.min(1, t / 0.42) * Math.PI) ** 2 + 0.22 * wave(520 + 900 * t, t) * Math.exp(-t * 6))
  // An impact wrench, four times.
  burst('fit', 1.5, 171, 0.8, (t, low, mid, top) => {
    const k = t % 0.36, on = t < 1.44 && k < 0.24 ? 1 : 0, hit = Math.exp(-((t * 24) % 1) * 5)
    return on * (mid * 2.4 * hit + top * 1.5 * hit + low * 3 * hit + 0.35 * wave(180 + 240 * k, t) + 0.16 * wave(1760, t) * hit) * Math.min(1, k * 60, (0.24 - k) * 60)
  })
  // The engine turns over, catches and roars.
  {
    const n = seconds(2.3), noise = band(white(n, 181), 60, 900, false)
    let phase = 0
    bank.drive = wav(mix(n, (i, t) => {
      const turning = t < 0.62, pitch = turning ? 11 + 2 * Math.sin(t * 40) : t < 1.5 ? 34 + 95 * Math.sin(((t - 0.62) / 0.88) * Math.PI) ** 0.8 : 40 + 70 * Math.sin(((t - 1.5) / 0.8) * Math.PI)
      phase += pitch / rate
      const fire = Math.exp(-(phase % 1) * (turning ? 7 : 4)), beat = Math.sin(phase * 2 * Math.PI) + 0.6 * Math.sin(phase * 4 * Math.PI) + 0.4 * Math.sin(phase * 6 * Math.PI + 1)
      return (turning ? 0.5 * fire * (noise[i] * 3 + 0.4 * wave(320, t)) : 0.8 * beat + noise[i] * 3.4 * fire) * Math.min(1, i / 200, (n - i) / 9000)
    }), 0.8)
  }
  // Bells of an old machine.
  const bells = (name, long, loud, notes, dirt = 0.25) => {
    bank[name] = wav(mix(seconds(long), (_, t) => notes.reduce((n, [pitch, from, fall, level = 1]) => {
      const q = t - from
      return q < 0 ? n : n + level * (wave(pitch, q) + 0.45 * wave(pitch * 2.01, q) * Math.exp(-q * 6) + dirt * wave(pitch * 3.02, q) * Math.exp(-q * 12) + dirt * 0.6 * wave(pitch * 5.4, q) * Math.exp(-q * 30)) * Math.min(1, q / 0.002) * Math.exp(-q * fall)
    }, 0) * Math.min(1, (long - t) / 0.03)), loud)
  }
  const E = 329.63, G = 392, A = 440, B = 493.88, D = 587.33, e = 659.26, g = 783.99, a = 880, b = 987.77
  bells('lane', 0.5, 0.4, [[b, 0, 9]])
  bells('skill', 1.0, 0.5, [[e, 0, 8], [g, 0.07, 8], [b, 0.14, 8], [e * 2, 0.21, 5]])
  bells('ready', 0.7, 0.45, [[B, 0, 8], [e, 0.1, 6]])
  bells('combo', 0.6, 0.45, [[g, 0, 9], [b, 0.06, 9], [D * 2, 0.12, 6]])
  bells('loop', 0.5, 0.4, [[A, 0, 10], [D, 0.05, 10], [a, 0.1, 7]])
  bells('box', 0.6, 0.42, [[D, 0, 9], [G, 0.09, 9], [b, 0.18, 7]])
  bells('lock', 0.9, 0.5, [[E / 2, 0, 5], [E, 0.02, 5], [B, 0.12, 5], [e, 0.24, 4]])
  bells('save', 0.7, 0.42, [[e, 0, 9], [e, 0.12, 9], [a, 0.24, 6]])
  bells('kick', 0.5, 0.5, [[E / 2, 0, 12], [E, 0.03, 10], [e, 0.09, 8]])
  bells('jackpot', 1.1, 0.62, [0, 1, 2, 3, 4, 5, 6, 7].map((i) => [[e, g, b, e * 2][i % 4] * (i > 3 ? 1.122 : 1), i * 0.075, 6]))
  bells('super', 1.6, 0.66, Array.from({ length: 16 }, (_, i) => [[E, G, B, D, e, g, b, D * 2][i % 8] * (i > 7 ? 2 : 1), i * 0.07, 5]))
  bells('delivered', 1.8, 0.6, [[E, 0, 3], [B, 0, 3], [e, 0, 3], [G, 0.3, 3], [D, 0.3, 3], [g, 0.3, 3], [A, 0.6, 1.8], [e, 0.6, 1.8], [a, 0.6, 1.8], [D * 2, 0.6, 1.8]])
  bells('extra', 0.9, 0.6, [[a, 0, 30, 2], [a, 0.16, 30, 2], [a, 0.32, 5, 2]], 0.5)
  bells('drain', 1.1, 0.42, [[E, 0, 5], [D / 2, 0.16, 5], [B / 2, 0.32, 4], [E / 2, 0.5, 3]])
  bells('over', 1.3, 0.45, [[e, 0, 5], [B, 0.18, 5], [G, 0.36, 5], [E, 0.54, 2.4], [E / 2, 0.54, 2.4]])
  bells('out', 0.4, 0.3, [[D / 2, 0, 12], [B / 2, 0.08, 10]])
  bells('click', 0.07, 0.3, [[1046, 0, 60]])
  bank.tilt = wav(mix(seconds(0.9), (_, t) => (((t * 98) % 1) - 0.5 + (((t * 101) % 1) - 0.5)) * Math.min(1, t * 80, (0.9 - t) * 12)), 0.45)
  bank.multi = wav(mix(seconds(1.2), (_, t) => {
    const p = 520 + 260 * Math.sin(t * 7.4 - 1.5)
    return (wave(p, t) + 0.35 * wave(p * 2, t) + 0.2 * wave(p * 3, t)) * Math.min(1, t * 30, (1.2 - t) * 6)
  }), 0.4)
  {
    // A steel ball on wood, and on wires.
    const n = seconds(1.3), low = band(white(n, 201), 90, 420), high = band(white(n, 202), 900, 2600), w = wander(n, 60, 203)
    bank.roll = wav(mix(n, (i) => low[i] * (0.8 + 0.4 * w(i)) + high[i] * 0.32 * (0.5 + w(i))), 0.6)
    const m = seconds(0.9), ring = band(white(m, 211), 2300, 5200), hum = band(white(m, 212), 500, 1200), v = wander(m, 50, 213)
    bank.wire = wav(mix(m, (i) => ring[i] * (0.4 + 0.9 * v(i)) + hum[i] * 0.7), 0.5)
  }
  bank.music = groove()
  return bank
}
/** Four bars for a workshop: bass, drums, a guitar that is held short, and an organ. */
function groove() {
  const beat = 60 / 112, step = beat / 4, n = Math.round(beat * 16 * rate), out = new Float32Array(n), r = random(5)
  const lay = (at, long, fn) => {
    const from = Math.round(at * rate)
    for (let i = 0; i < long * rate; i++) out[(from + i) % n] += fn(i / rate) * Math.min(1, i / 30, (long * rate - i) / 60)
  }
  const saw = (p, t) => 2 * ((p * t) % 1) - 1, roots = [82.41, 82.41, 110, 98]
  const line = [[0, 1, 2.4], [3, 1, 1], [4, 2, 0.9], [6, 1.5, 1.6], [8, 1, 1.4], [10, 1.782, 1], [11, 2, 1.2], [14, 1.335, 1.6]]
  for (let bar = 0; bar < 4; bar++) {
    const from = bar * 16 * step, root = roots[bar]
    for (const [at, up, long] of line) lay(from + at * step, step * long, (t) => {
      const p = root * up, soft = Math.exp(-t * 7)
      return 0.62 * (wave(p, t) + 0.5 * wave(p * 2, t) * soft + 0.34 * wave(p * 3, t) * soft + 0.2 * saw(p, t) * Math.exp(-t * 18)) * Math.exp(-t * 2.4)
    })
    for (let i = 0; i < 16; i++) {
      const at = from + i * step
      if ([0, 7, 10].includes(i)) lay(at, 0.22, (t) => 1.25 * Math.sin(2 * Math.PI * (52 * t + 5.4 * (1 - Math.exp(-t * 30)))) * Math.exp(-t * 15))
      if (i === 4 || i === 12) lay(at, 0.2, (t) => 0.55 * (r() * 2 - 1) * Math.exp(-t * 21) + 0.4 * wave(190, t) * Math.exp(-t * 26))
      const open = i === 14
      let last = 0
      lay(at, open ? 0.2 : 0.05, (t) => {
        const x = r() * 2 - 1, y = x - last
        last = x
        return (i % 4 === 2 ? 0.17 : 0.1) * y * Math.exp(-t * (open ? 16 : 70))
      })
      if ([2, 3, 6, 11, 13].includes(i)) lay(at, 0.07, (t) => [2, 2.378, 2.997, 3.564].reduce((m, k) => m + 0.05 * saw(root * k, t), 0) * Math.exp(-t * 34))
    }
    for (const at of [4, 10]) lay(from + at * step, step * 2.2, (t) => [2, 2.378, 2.997, 3.564].reduce((m, k) => m + 0.075 * (wave(root * k, t) + 0.4 * wave(root * k * 2, t)) * (1 + 0.14 * wave(6.2, t)), 0) * Math.exp(-t * 3))
  }
  return wav(Array.from(out), 0.6)
}
