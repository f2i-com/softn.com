// A waltz for an accordion. It begins alone, and the others join in when the ship is about to leave.
const minor = [[0, 3, 7], [5, 8, 12], [-2, 2, 5], [3, 7, 10], [-4, 0, 3], [5, 8, 12], [-5, -1, 2], [0, 3, 7]], roots = [0, 5, -2, 3, -4, 5, -5, 0]
const major = [[0, 4, 7], [-3, 0, 4], [5, 9, 12], [-5, -1, 2], [4, 7, 11], [-3, 0, 4], [2, 5, 9], [-5, -1, 2]], floors = [0, -3, 5, -5, 4, -3, 2, -5]
// Where in two bars of six eighths a tune has its notes, and how long they are.
const shapes = [[[0, 2], [2, 1], [3, 1], [4, 2], [6, 4]], [[0, 3], [3, 1], [4, 2], [6, 2], [8, 2], [10, 2]], [[0, 1], [1, 1], [2, 2], [4, 2], [6, 5]], [[2, 2], [4, 2], [6, 2], [8, 1], [9, 1], [10, 2]]]
export function makeSong(sound) {
  let left = 0.5, beat = 0, key = 0, seed = 11, shape = shapes[0], degree = 2, dark = false
  const rnd = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return ((seed ^ (seed >>> 15)) >>> 0) / 4294967296
  }, play = (name, loud, n = 0) => sound.play(name, loud, 2 ** ((n + key) / 12), 0.02)
  return {
    /** `band` is how many play, from 1 to 4. */
    step(dt, { band = 1, loud = 0, tempo = 1, tune = 0, sad = false }) {
      if (loud <= 0 || (left -= dt) > 0) return
      if (beat % 12 === 0) {
        key = tune
        dark = sad
      }
      const eighth = beat % 6, bar = Math.floor(beat / 6) % 8, long = beat % 12, chord = (dark ? minor : major)[bar], root = (dark ? roots : floors)[bar]
      left += 0.196 / tempo
      if (left < -0.3) left = 0
      beat++
      if (long === 0) shape = shapes[bar % 4 === 0 ? 0 : Math.floor(rnd() * shapes.length)]
      if (eighth === 0) play('bass', loud * 0.85, root)
      else if (eighth % 2 === 0) for (const n of chord) play('chord', loud * 0.2, n)
      const note = shape.find(([at]) => at === long)
      if (note) {
        // The tune walks along the chord, and jumps now and then.
        degree = Math.max(0, Math.min(6, degree + (rnd() < 0.2 ? (rnd() < 0.5 ? -2 : 2) : rnd() < 0.5 + (degree - 3) * 0.12 ? -1 : 1)))
        const n = chord[degree % 3] + 12 * Math.floor(degree / 3)
        play('reed', loud * (0.42 + 0.12 * rnd()), n - 12)
        if (band > 2) play('bell', loud * 0.2, n - 12)
      }
      if (band > 1 && eighth % 2 === 1) play('pluck', loud * 0.3, chord[(beat >> 1) % 3] + 12)
      if (band > 2) sound.play('brush', loud * (eighth === 2 || eighth === 4 ? 0.55 : 0.18), 1, 0.02)
      if (band > 3 && eighth === 3) play('bass', loud * 0.6, root + 7)
    },
  }
}
