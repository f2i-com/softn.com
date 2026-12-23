import { gatesOf, gateWide, line, middle, netAt, netsOf, runs, zOf } from './runs.js'

/** The gates of the runs and who has gone through them. */
export function makeCourse(slope) {
  const start = zOf(line.start), finish = zOf(line.finish), all = runs.map((run, k) => {
    const gates = gatesOf(run), jumps = slope.jumps[k], stops = [[start, middle(run, start)], ...gates.map((g) => [g.z, g.x - Math.sign(g.side) * 0.6]), ...jumps.flatMap((j) => [[j.z + 26, middle(run, j.z + 26)], [j.z, j.x], [j.z - 30, middle(run, j.z - 30)]]), [finish, middle(run, finish)]].sort((a, b) => b[0] - a[0])
    /** A soft line through every gate, as x for each z. */
    const path = (z) => {
      let i = 0
      while (i < stops.length - 2 && stops[i + 1][0] > z) i++
      const [a, b] = [stops[i], stops[i + 1]], t = Math.min(1, Math.max(0, (a[0] - z) / (a[0] - b[0])))
      return a[1] + (b[1] - a[1]) * t * t * (3 - 2 * t)
    }
    const nets = new Set(netsOf(k).map((n) => n.side + ',' + netAt(n.z - 4)))
    return { gates, jumps, path, nets }
  })
  return {
    start, finish,
    of: (run) => all[run],
    /** Whether a net stands beside a run at this height, on the right (1) or the left (-1). */
    net: (run, z, side) => all[run].nets.has(side + ',' + netAt(z)),
    /** What lies between two places on a run: for each gate whether it was made. */
    passed(run, from, to, each) {
      for (const [i, g] of all[run].gates.entries()) {
        if (from.z <= g.z || to.z > g.z) continue
        const t = (from.z - g.z) / (from.z - to.z || 1), x = from.x + (to.x - from.x) * t
        each(g, i, Math.abs(x - g.x) < gateWide / 2 + 0.25, x)
      }
    },
  }
}
