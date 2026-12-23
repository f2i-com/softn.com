// A small band that plays all night. The longer nothing goes wrong, the more of them join in.
const chords = [[0, 4, 7, 11], [9, 12, 16, 19], [2, 5, 9, 12], [7, 11, 14, 17]], roots = [0, -3, 2, -5], lines = [[0, 3, 6, 10, 12], [0, 4, 7, 11, 14], [2, 6, 8, 11, 14], [0, 3, 8, 10, 13]]
export function makeSong(sound) {
  let left = 0.6, beat = 0, key = 0, seed = 5, line = 0, at = 2
  const rnd = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return ((seed ^ (seed >>> 15)) >>> 0) / 4294967296
  }, tone = (n) => 2 ** ((n + key) / 12), play = (name, loud, n = 0) => sound.play(name, loud, tone(n), 0.02)
  return {
    /** The scale goes up with the streak: one bar of wood for each parcel that was right. */
    note(streak, loud) {
      const n = [0, 2, 4, 7, 9][streak % 5] + 12 * Math.min(2, Math.floor(streak / 5) * 0.5 | 0)
      play('marimba', loud, n + 12)
    },
    /** `band` is how many play, from 1 to 5. `tempo` is 1 for a quiet night. */
    step(dt, { band = 1, loud = 0, tempo = 1, tune = 0 }) {
      if (loud <= 0 || (left -= dt) > 0) return
      key = tune
      const step = beat % 16, bar = Math.floor(beat / 16), chord = chords[bar % 4], swing = step % 2 ? 0.86 : 1.14
      left += (0.15 / tempo) * swing
      if (left < -0.3) left = 0
      beat++
      if (step === 0 && bar % 2 === 0) line = Math.floor(rnd() * lines.length)
      if (step === 0 || (step === 10 && rnd() < 0.6)) play('bass', loud * 0.8, roots[bar % 4] + (step ? 7 : 0))
      if (step === 0 || step === 7) for (const n of chord.slice(0, step ? 2 : 4)) play('keys', loud * (step ? 0.2 : 0.3), n)
      if (band > 1 && lines[line].includes(step)) {
        at = Math.max(0, Math.min(7, at + Math.floor(rnd() * 3) - 1 + (at > 5 ? -1 : 0)))
        play('marimba', loud * (0.35 + rnd() * 0.25), chord[at % 4] + 12 * Math.floor(at / 4))
      }
      if (band > 2 && (step % 4 === 2 || (step % 2 === 1 && rnd() < 0.3))) sound.play('brush', loud * (step % 4 === 2 ? 0.5 : 0.25), 1, 0.02)
      if (band > 3 && (step === 0 || step === 6 || step === 8)) sound.play('kick', loud * 0.7, 1, 0.02)
      if (band > 4 && step % 8 === 4) sound.play('snap', loud * 0.5, 1, 0.02)
    },
  }
}
