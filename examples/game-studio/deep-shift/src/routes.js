import { PAD } from './scenario.js'

export const NESW = [-32, 1, 32, -1]

// Keep revision caches out of snapshots. Neighbours of any open tile are
// guaranteed to be in bounds, including when the playable interior is clear.
const searches = new WeakMap()
export function route(s, from, to, quiet = false) {
  if (!s.roads[from] || !s.roads[to]) return []
  let cache = searches.get(s)
  if (!cache || cache.revision !== s.revision) {
    cache = { revision: s.revision, paths: new Map() }
    searches.set(s, cache)
  }
  const key = (from * 768 + to) * 2 + Number(quiet)
  let found = cache.paths.get(key)
  if (found) return found

  found = []
  const previous = new Int16Array(768)
  const open = [from]
  previous[from] = from
  if (quiet) for (const tile of s.map.shelf) previous[tile] = -1
  for (let k = 0; k < open.length && previous[from] !== -1; k++) {
    const i = open[k]
    if (i === to) {
      for (let v = i; v !== from; v = previous[v]) found.push(v)
      found.push(from)
      found.reverse()
      break
    }
    for (const d of NESW) {
      const next = i + d
      if (s.roads[next] && previous[next] === 0) {
        previous[next] = i
        open.push(next)
      }
    }
  }
  cache.paths.set(key, found)
  return found
}

export function home(s, from, seam) {
  if (seam?.quiet) {
    const bypass = route(s, from, PAD, true)
    if (bypass.length) return bypass
  }
  return route(s, from, PAD)
}

export function quietReady(s, id) {
  return NESW.some((d) => route(s, s.seams[id].cell + d, PAD, true).length > 0)
}

// All roads form one component. A generator can remove a leaf road but cannot
// split the network, isolate the depot or consume the only pad of a live seam.
export function closesRoad(s, cell) {
  // An intact 3×3 road patch has a bypass around its centre. Every
  // neighbouring road stays connected and no adjacent seam or queued cut
  // depends on this cell. Avoid a full flood for these common build previews.
  if ([-33, -32, -31, -1, 1, 31, 32, 33].every((d) => s.roads[cell + d])) return false
  if (!NESW.some((d) => PAD + d !== cell && s.roads[PAD + d])) return true
  for (const seam of [s.seams.A, s.seams.B]) {
    if (
      seam.ore &&
      NESW.includes(cell - seam.cell) &&
      !NESW.some((d) => seam.cell + d !== cell && s.roads[seam.cell + d])
    )
      return true
  }
  const open = [PAD]
  const seen = new Uint8Array(768)
  seen[cell] = seen[PAD] = 1
  for (let index = 0; index < open.length; ++index)
    for (const d of NESW) {
      const next = open[index] + d
      if (!seen[next] && s.roads[next]) {
        seen[next] = 1
        open.push(next)
      }
    }
  if (NESW.some((d) => s.roads[cell + d] && !seen[cell + d])) return true
  // Cuts already promised to the player must still have a reachable neighbour
  // at the moment the cutter reaches them.
  seen[cell] = 0
  for (const i of s.cuts) {
    if (!NESW.some((d) => seen[i + d])) return true
    seen[i] = 1
  }
  return false
}

// Try all cardinal loading positions. Ties keep seam ID order and NESW pad order.
export function dispatch(s, mode) {
  let best = null
  for (const id of ['A', 'B']) {
    const seam = s.seams[id]
    if ((mode !== 'auto' && mode !== id) || seam.ore <= seam.reserved) continue
    const bypass = seam.quiet && quietReady(s, id)
    for (const d of NESW) {
      const pad = seam.cell + d
      const out = route(s, PAD, pad)
      if (!out.length) continue
      const back = route(s, pad, PAD, bypass)
      if (!back.length) continue
      let eta = (out.length + back.length - 2) * 5 + 50
      for (const truck of s.trucks) {
        if (truck.reserved && truck.pad === pad) eta += 30 - truck.timer
      }
      if (!best || eta < best.eta) best = { id, pad, eta, out, back }
    }
  }
  return best
}
