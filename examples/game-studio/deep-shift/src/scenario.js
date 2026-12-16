// Cell numbers are stable save IDs. The left and right edges are sealed, so
// ±1 cannot wrap a valid road onto another row.
export const cell = (x, z) => z * 32 + x
export const PAD = cell(9, 12)
export const ORE = { A: 88, B: 240 }
export const START = [cell(11, 12), cell(12, 12)]
export const MACHINES = {
  lift: cell(5, 12),
  belt: cell(6, 12),
  crusher: cell(7, 12),
  depot: cell(8, 12),
  reactor: cell(4, 14),
}
export function interior(i) {
  return Number.isInteger(i) && i > 32 && i < 736 && i % 32 > 0 && i % 32 < 31
}

function rectangle(left, top, right, bottom) {
  const cells = []
  for (let z = top; z <= bottom; ++z) for (let x = left; x <= right; ++x) cells.push(cell(x, z))
  return cells
}

// Both plans start at the end of the opening cut. The loader parks west of B.
function plan(x, z, via) {
  const cells = []
  for (let y = 11; y >= via; --y) cells.push(cell(12, y))
  for (let i = 13; i < x; ++i) cells.push(cell(i, via))
  for (let y = via + 1; y <= z; ++y) cells.push(cell(x - 1, y))
  return cells
}

function basin(seed, x, z, shelf) {
  const yard = rectangle(3, 9, 10, 15)
  const blocked = Object.values(MACHINES)
  return {
    seed,
    version: 1,
    a: cell(13, 12),
    b: cell(x, z),
    shelf,
    short: plan(x, z, Math.min(11, z)),
    quiet: plan(x, z, 8),
    yard,
    roads: yard.filter((i) => !blocked.includes(i)),
  }
}

function variant(seed, roll) {
  const x = 21 + roll(5),
    z = 10 + roll(3)
  const west = 14 + roll(3),
    east = west + 3 + roll(4)
  const shelf = []
  for (let i = west; i <= east; ++i) {
    const top = 9 + roll(2),
      bottom = 12 + roll(3)
    for (let y = top; y <= bottom; ++y) shelf.push(cell(i, y))
  }
  return basin(seed, x, z, shelf)
}

function viable(map) {
  if (!interior(map.b) || map.a === map.b || map.shelf.includes(map.b)) return false
  // Enough for the lift, reserve, tipper and generator, plus a guaranteed
  // build site off the starter road and reachable from the depot.
  if (
    ORE.A + ORE.B < 2 * (60 + 8 + 4 + 6) ||
    !map.roads.includes(cell(4, 10)) ||
    !map.roads.includes(PAD) ||
    !map.roads.includes(PAD + 1)
  )
    return false
  function trace(plan, requiredCrossings) {
    let from = PAD + 1,
      crossings = 0
    const seen = new Set([map.a, map.b, ...Object.values(MACHINES)])
    for (const i of [...START, ...plan]) {
      if (!interior(i) || seen.has(i) || ![1, 32].includes(Math.abs(i - from))) return false
      if (map.shelf.includes(i) && !map.shelf.includes(from)) ++crossings
      seen.add(i)
      from = i
    }
    return from === map.b - 1 && crossings === requiredCrossings
  }
  return trace(map.short, 1) && trace(map.quiet, 0)
}

// Seed zero is the fixed scenario. This integer stream is consumed only at
// map construction. Decoration has its own stream and cannot change a route.
export function scenario(seed = 0, candidate = variant) {
  if (Number.isInteger(seed) && seed > 0 && seed <= 0xffffffff) {
    let state = seed
    const roll = (n) => {
      state ^= state << 13
      state ^= state >>> 17
      state ^= state << 5
      return (state >>> 0) % n
    }
    for (let attempt = 0; attempt < 16; ++attempt) {
      const map = candidate(seed, roll)
      if (viable(map)) return map
    }
  }
  return basin(0, 23, 11, rectangle(15, 9, 19, 13))
}
