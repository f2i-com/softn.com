import { jobs } from './rules.js'
import { inserts } from './inserts.js'

const amber = [1, 0.62, 0.1], cherry = [1, 0.12, 0.16], mint = [0.12, 0.95, 0.6], blue = [0.2, 0.5, 1], warm = [1, 0.84, 0.6], off = [0.1, 0.09, 0.08]
const hues = [cherry, amber, warm, mint, blue]
const jobOf = Object.fromEntries(jobs.map((j, i) => [j.id, i]))
/**
 * How bright each lamp is, as [red, green, blue] from 0 to 1. `clock` is in seconds, `parade` goes from 1 to 0
 * after something great, when a wave of light runs over the table.
 */
export function lampsOf(s, clock, parade, down, out) {
  const beat = (speed, at = 0) => ((clock * speed + at) % 1 < 0.5 ? 1 : 0.12), want = s.scene === 'play' && !s.tilted ? jobs[s.job].id : ''
  const drive = s.multi === 'drive', shift = s.multi === 'shift'
  const choose = ({ id, x, z }, i) => {
    if (s.scene === 'over') {
      // Nobody plays: bands of light go round.
      const wave = Math.sin(z * 1.3 - clock * 2.6 + Math.sin(clock * 0.31) * x) * 0.5 + 0.5
      return [hues[Math.floor(clock / 2.2 + (i % 3 ? 0 : 1)) % 5], 0.06 + 0.94 * wave ** 3]
    }
    if (parade > 0) {
      const wave = Math.sin(Math.hypot(x, z + 1.6) * 4 - clock * 22) * 0.5 + 0.5
      return [hues[Math.floor(clock * 7 + i) % 5], 0.15 + 0.85 * wave]
    }
    if (s.tilted) return [off, 0.4]
    if (id.startsWith('lane')) return s.skill === +id[4] ? [mint, beat(3)] : s.lanes[id[4]] ? [amber, 1] : [amber, 0.1]
    if (id === 'left' || id === 'right') {
      if (drive || (shift && s.jackpot < 2 && s.last !== id)) return [cherry, beat(3.4, id === 'left' ? 0 : 0.5)]
      return want === 'exhaust' && !s.done ? [amber, beat(2)] : s.chained > 0 ? [blue, beat(5)] : [amber, 0.14]
    }
    if (id === 'loopL' || id === 'loopR') {
      if (drive) return [cherry, beat(3.4, 0.25)]
      return !s.done && (want === 'paint' || (want === 'wheels' && id === 'loopL')) ? [amber, beat(2)] : s.chained > 0 ? [blue, beat(5)] : [amber, 0.14]
    }
    if (id === 'garage') return shift && s.jackpot === 2 ? [cherry, beat(5)] : s.done ? [mint, beat(3.2)] : s.lock ? [blue, beat(2.4)] : [amber, 0.14]
    if (id === 'lock') return s.lock ? [blue, beat(2.4, 0.5)] : s.locked ? [blue, 0.8] : [blue, 0.1]
    if (id in jobOf) return s.fitted.includes(id) ? [mint, 1] : id === want ? (s.done ? [mint, beat(3.2)] : [amber, beat(1.4)]) : [warm, 0.1]
    if (id.startsWith('times')) return s.times >= +id[5] ? [amber, 1] : [amber, 0.1]
    if (id.startsWith('drop')) return down(+id[4]) ? [amber, 0.05] : want === 'gearbox' && !s.done ? [amber, beat(2.4, id[4] * 0.2)] : [amber, 0.45]
    if (id.startsWith('oil')) return s.oil[id[3]] || s.lock ? [mint, 1] : [mint, 0.12]
    if (id === 'kick') return s.kick ? [warm, 0.75 + 0.25 * beat(1)] : [warm, 0.06]
    if (id === 'again') return s.save > 0 ? [amber, s.save < 3 ? beat(4) : beat(1.6)] : s.again ? [mint, 1] : [amber, 0.08]
    return [warm, 0.1]
  }
  inserts.forEach((lamp, i) => {
    const [tone, level] = choose(lamp, i)
    // Lamps with a wire inside come and go softly.
    for (let k = 0; k < 3; k++) out[i * 3 + k] += (tone[k] * level - out[i * 3 + k]) * 0.35
  })
  return out
}
