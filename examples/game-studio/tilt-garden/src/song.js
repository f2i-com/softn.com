// Music that is never the same twice: single notes of a zither, from a scale of five for every season.
const scales = [[0, 1, 5, 7, 10], [0, 2, 5, 7, 9], [0, 2, 3, 7, 8], [0, 1, 5, 7, 8]]
export function makeSong(sound) {
  let left = 1.2, beat = 0, at = 5, run = 0, season = 0, seed = 11
  const rnd = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return ((seed ^ (seed >>> 15)) >>> 0) / 4294967296
  }
  const pitch = (n) => 2 ** ((scales[season][((n % 5) + 5) % 5] + 12 * Math.floor(n / 5)) / 12)
  const song = {
    /** One note of the scale of the season. 5 is the octave of the lowest. */
    note(n, loud = 0.4) {
      sound.play('koto', loud, pitch(n) * 0.75, 0.02)
    },
    step(dt, now, loud) {
      if (now !== season) {
        season = now
        beat = 0
      }
      if (loud <= 0 || (left -= dt) > 0) return
      const bar = beat % 16
      left += run ? 0.13 : 0.58
      if (run) {
        // Now and then a quick run over the strings.
        run--
        at += run % 5 ? -1 : 1
        song.note(at, loud * 0.5)
        return
      }
      beat++
      if (bar === 0 || bar === 9) sound.play('deep', loud * 0.75, pitch(bar ? 3 : 0) * 0.75, 0.02)
      if (bar > 13 || (bar && rnd() < 0.36)) return
      at += Math.floor(rnd() * 5) - 2
      at = Math.max(1, Math.min(11, at + (at > 9 ? -2 : at < 3 ? 2 : 0)))
      song.note(at, loud * (0.65 + rnd() * 0.35))
      if (bar === 7 && rnd() < 0.5) run = 6
      else if (rnd() < 0.18) song.note(at - 2, loud * 0.4)
    },
  }
  return song
}
