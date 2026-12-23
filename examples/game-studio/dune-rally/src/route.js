import { routes, wayOf } from './routes.js'

const turnOf = (a, b) => {
  const d = (b - a) % (Math.PI * 2)
  return d > Math.PI ? d - Math.PI * 2 : d < -Math.PI ? d + Math.PI * 2 : d
}
/** A stage: its road, how fast each place can be driven, and what the co-driver reads out. */
export function makeRoute(index) {
  const way = wayOf(routes[index]), { x, z, count, step } = way, heading = [], bend = [], pace = []
  for (let i = 0; i < count; i++) {
    const a = Math.max(0, i - 1), b = Math.min(count - 1, i + 1)
    heading.push(Math.atan2(-(x[b] - x[a]), -(z[b] - z[a])))
  }
  // Left is positive. A bend of 0.05 has a radius of 20 metres.
  for (let i = 0; i < count; i++) bend.push(turnOf(heading[Math.max(0, i - 2)], heading[Math.min(count - 1, i + 2)]) / (step * 4))
  for (let i = 0; i < count; i++) pace.push(Math.min(41, Math.sqrt(8.2 / Math.max(0.0035, Math.abs(bend[i])))))
  const crests = routes[index].crests.map((c) => Math.round(c * (count - 1)))
  // Over a crest a car has to be straight and not too fast.
  for (const c of crests) for (let i = c - 3; i <= c + 6; i++) if (pace[i]) pace[i] = Math.min(pace[i], 25)
  for (let i = count - 2; i >= 0; i--) pace[i] = Math.min(pace[i], Math.sqrt(pace[i + 1] ** 2 + 2 * 7.5 * step))

  const notes = []
  for (let i = 6; i < count - 6; i++) {
    if (Math.abs(bend[i]) < 0.0115) continue
    const from = i, side = Math.sign(bend[i])
    let sum = 0, top = 0, first = 0, late = 0
    while (i < count - 4 && bend[i] * side > 0.0085) {
      sum += bend[i] * step
      top = Math.max(top, Math.abs(bend[i]))
      i++
    }
    const middle = (from + i) >> 1
    for (let k = from; k < i; k++) if (k < middle) first = Math.max(first, Math.abs(bend[k]))
    else late = Math.max(late, Math.abs(bend[k]))
    if (Math.abs(sum) < 0.3) continue
    // As in a real rally: 1 is a hairpin, 6 is nearly straight.
    const grade = top > 0.058 ? 1 : top > 0.043 ? 2 : top > 0.032 ? 3 : top > 0.024 ? 4 : top > 0.017 ? 5 : 6
    notes.push({ at: from * step, side, grade, angle: Math.abs(sum), long: (i - from) * step, more: late > first * 1.35 ? 'tightens' : first > late * 1.35 ? 'opens' : (i - from) * step > 95 ? 'long' : '' })
  }
  for (const c of crests) notes.push({ at: c * step - 6, side: 0, grade: 0, angle: 0, long: 20, more: 'jump' })
  notes.sort((a, b) => a.at - b.at)

  /** The place on the road that is nearest to a point, looked for around the place before. */
  function find(px, pz, near, out, reach = 9) {
    let best = 1e12, at = near
    for (let i = Math.max(0, Math.floor(near) - reach); i <= Math.min(count - 1, near + reach); i++) {
      const d = (x[i] - px) ** 2 + (z[i] - pz) ** 2
      if (d < best) [best, at] = [d, i]
    }
    const i = Math.min(count - 2, Math.max(0, at)), fx = Math.sin(heading[i]), fz = Math.cos(heading[i])
    // Forward is minus the way that the heading's sine and cosine give.
    const along = -((px - x[i]) * fx + (pz - z[i]) * fz), across = (px - x[i]) * fz - (pz - z[i]) * fx
    out.i = Math.min(count - 1, Math.max(0, i + along / step))
    out.side = across
    return out
  }
  const between = (list, i) => {
    const a = Math.min(count - 2, Math.max(0, Math.floor(i))), t = Math.min(1, Math.max(0, i - a))
    return list[a] + (list[a + 1] - list[a]) * t
  }
  return { ...way, ...routes[index], heading, bend, pace, notes, crests, find, between, begin: 4, start: 7, end: count - 14 }
}
export { turnOf }
