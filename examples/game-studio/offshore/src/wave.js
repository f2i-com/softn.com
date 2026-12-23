import { columns, crestColumn, firstPhase, footColumn, lastPhase, rows, tipColumn, waveTable } from './profile.js'

const clamp = (v, a, b) => Math.min(b, Math.max(a, v))
const smooth = (a, b, v) => {
  const t = clamp((v - a) / (b - a), 0, 1)
  return t * t * (3 - 2 * t)
}
/** The columns between which a board can ride. */
export const lipTop = 0.548
export const flatEnd = 0.93

/** The same wave that the ocean's shader draws, for the script. `u` are the shader's own values. */
export function makeWave(u) {
  const table = waveTable(),
    perPhase = (rows - 1) / (lastPhase - firstPhase)
  const wave = {
    u,
    tall(x) {
      const ahead = Math.max(0, x - u.peel.value),
        behind = Math.max(0, u.peel.value - x)
      return u.high.value * (1 - 0.5 * smooth(8, 150, ahead)) * (1 - 0.8 * smooth(70, 260, behind)) * (1 + 0.055 * Math.sin(x * 0.052) + 0.035 * Math.sin(x * 0.131 + 1.7))
    },
    phase(x) {
      const d = (u.peel.value - x) / u.run.value
      return clamp(d + 0.13 * Math.sin(x * 0.31) + 0.05 * Math.sin(x * 0.83 + 2) + 0.022 * Math.sin(x * 2.3 + 1) + 0.012 * Math.sin(x * 5.1) + u.steep.value, firstPhase, lastPhase)
    },
    bend(x) {
      const d = Math.max(0, x - u.peel.value - 6) / 70
      return -20 * (1 - Math.exp(-d * d))
    },
    /** z, y and the length of the surface, in wave heights. */
    slice(s, phase, out) {
      const c = clamp(s, 0, 1) * (columns - 1),
        r = (clamp(phase, firstPhase, lastPhase) - firstPhase) * perPhase
      const c0 = Math.min(columns - 2, Math.floor(c)),
        r0 = Math.min(rows - 2, Math.floor(r)),
        tc = c - c0,
        tr = r - r0
      const a = (r0 * columns + c0) * 3,
        b = a + columns * 3
      const wa = (1 - tc) * (1 - tr),
        wb = tc * (1 - tr),
        wc = (1 - tc) * tr,
        wd = tc * tr
      out[0] = table[a] * wa + table[a + 3] * wb + table[b] * wc + table[b + 3] * wd
      out[1] = table[a + 1] * wa + table[a + 4] * wb + table[b + 1] * wc + table[b + 4] * wd
      out[2] = table[a + 2] * wa + table[a + 5] * wb + table[b + 2] * wc + table[b + 5] * wd
      return out
    },
    /** A point of the surface in the world. */
    point(x, s, out) {
      const tall = wave.tall(x)
      wave.slice(s, wave.phase(x), held)
      return out.set(x, held[1] * tall, u.front.value + held[0] * tall + wave.bend(x))
    },
    /** How far in front of the crest a column lies, in metres. */
    reach(s, x) {
      wave.slice(s, wave.phase(x), held)
      return held[0] * wave.tall(x)
    },
    /** The column on the front of the wave that is `z` metres in front of the crest. */
    columnAt(x, z) {
      const phase = wave.phase(x),
        at = z / wave.tall(x)
      let lo = 0.548,
        hi = 0.99
      for (let i = 0; i < 12; i++) {
        const mid = (lo + hi) / 2
        wave.slice(mid, phase, held)
        if (held[0] < at) lo = mid
        else hi = mid
      }
      return (lo + hi) / 2
    },
    /** The height of the water above a spot, for what must not be under it. */
    over(x, z) {
      const rel = z - u.front.value - wave.bend(x),
        tall = wave.tall(x)
      if (rel > wave.reach(0.93, x)) return wave.sea(x, z)
      wave.slice(0.27, wave.phase(x), held)
      const crest = held[0] * tall
      if (rel < crest) {
        // Down the back of the wave to the open sea.
        let low = 0,
          high = 0.27
        for (let i = 0; i < 9; i++) {
          const s = (low + high) / 2
          wave.slice(s, wave.phase(x), held)
          if (held[0] * tall < rel) low = s
          else high = s
        }
        return held[1] * tall + wave.sea(x, z)
      }
      wave.slice(wave.columnAt(x, rel), wave.phase(x), held)
      return held[1] * tall
    },
    /** The swell of the open sea, away from the wave. */
    sea(x, z) {
      const t = u.time.value,
        calm = smooth(1.5 * u.high.value, 6 * u.high.value, Math.abs(z - u.front.value))
      return calm * u.high.value * 0.28 * (0.3 * Math.sin((z - 9 * t) * 0.066 + x * 0.004) + 0.17 * Math.sin(z * 0.041 + x * 0.021 - t * 0.62) + 0.12 * Math.sin(z * 0.093 - x * 0.034 - t * 0.9))
    },
    /** Metres of surface for a step of one column number. */
    stretch(x, s) {
      const phase = wave.phase(x)
      wave.slice(s + 0.006, phase, held)
      const far = held[2]
      wave.slice(s - 0.006, phase, held)
      return Math.max(0.6, ((far - held[2]) * wave.tall(x)) / 0.012)
    },
    /** The edge of the lip. */
    tip(x, out) {
      return wave.point(x, tipColumn, out)
    },
    crest(x, out) {
      return wave.point(x, crestColumn, out)
    },
  }
  const held = [0, 0, 0]
  return wave
}
export { footColumn, tipColumn }
