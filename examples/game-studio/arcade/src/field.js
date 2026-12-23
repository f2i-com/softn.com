/**
 * Who else takes part. `pars` are the seconds of a good drive on each course, `classes` say how much
 * longer the fastest and the slowest of the others need, `medals` how close to a par one has to be.
 */
export function makeField({ pars, names, classes, medals }) {
  const field = {
    medalOf: (course, time) => medals.findIndex(([, share]) => time <= pars[course] * share),
    /** The times of the others. Everybody has a course that suits them. */
    rivalTimes(level, course) {
      const { from, to } = classes[level]
      return names.map((name, i) => {
        const luck = Math.abs(Math.sin((i + 1) * 12.9898 + (course + 1) * 78.233 + level * 37.7) * 43758.5453) % 1, share = from + (to - from) * Math.min(1, Math.max(0, i / 6.5 + (luck - 0.5) * 0.3))
        return { name, time: Math.round(pars[course] * share * 100) / 100 }
      })
    },
    /** Everybody in order, over one course or several. `mine` are the times of the player. */
    standing(level, courses, mine) {
      const rows = courses.map((s) => field.rivalTimes(level, s))[0].map(({ name }, i) => ({ name, time: courses.reduce((n, s) => n + field.rivalTimes(level, s)[i].time, 0) }))
      rows.push({ name: 'You', you: true, time: mine.reduce((n, t) => n + t, 0) })
      rows.sort((a, b) => a.time - b.time)
      return rows.map((r, i) => ({ ...r, place: i + 1, gap: r.time - rows[0].time }))
    },
  }
  return field
}
