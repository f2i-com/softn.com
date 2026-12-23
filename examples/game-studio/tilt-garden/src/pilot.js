import { most, weight } from './marble.js'

const strength = (5 / 7) * weight * Math.tan(most)
/** Somebody who knows the way: they play on the title page, and the tests let them finish every board. */
export function makePilot(play, { brisk = 1 } = {}) {
  const { board, ground, things } = play, route = board.route ?? [], out = { x: 0, z: 0 }
  let at = 0, stuck = 0
  /** Lean so that the ball gets the speed `vx`, `vz`. */
  function steer(b, vx, vz, gain = 3.4) {
    // On a slope the ground pulls too.
    const e = 0.2, own = b.on ? 0 : 1, gx = own * (ground.heightAt(b.x - e, b.z) - ground.heightAt(b.x + e, b.z)) / (2 * e), gz = own * (ground.heightAt(b.x, b.z - e) - ground.heightAt(b.x, b.z + e)) / (2 * e), pull = (5 / 7) * weight * 0.8
    out.x = ((vx - b.vx) * gain - gx * pull - things.wind.x * 0.71) / strength
    out.z = ((vz - b.vz) * gain - gz * pull - things.wind.z * 0.71) / strength
    const n = Math.hypot(out.x, out.z)
    if (n > 1) {
      out.x /= n
      out.z /= n
    }
    return out
  }
  function towards(b, x, z, v) {
    const dx = x - b.x, dz = z - b.z, far = Math.hypot(dx, dz) || 1, speed = Math.min(v, far * 2.6)
    return steer(b, (dx / far) * speed, (dz / far) * speed)
  }
  /** Three marbles: one after the other, and gently, so that the others stay. */
  function gather() {
    const { bowls } = board, open = bowls.map((p, i) => ({ p, i })).filter(({ p }) => !play.balls.some((m) => Math.hypot(m.x - p[0], m.z - p[1]) < 0.36))
    const free = play.balls.filter((m) => !m.lost && !bowls.some((p) => Math.hypot(m.x - p[0], m.z - p[1]) < 0.36))
    if (!open.length || !free.length) return steer(play.balls[0], 0, 0)
    let best, from = 1e9
    for (const b of free) for (const { p } of open) {
      const d = Math.hypot(b.x - p[0], b.z - p[1])
      if (d < from) [from, best] = [d, [b, p]]
    }
    const [b, p] = best
    towards(b, p[0], p[1], 1.5)
    const n = Math.hypot(out.x, out.z), calm = open.length < bowls.length ? 0.62 : 1
    if (n > calm) {
      out.x *= calm / n
      out.z *= calm / n
    }
    return out
  }
  return {
    get at() {
      return at
    },
    reset() {
      at = 0
    },
    step(dt) {
      const [b] = play.balls
      if (board.bowls) return gather()
      if (b.lost || b.held || play.done) {
        // Begin again from the point that is nearest to where it comes back.
        out.x = out.z = 0
        if (b.lost) {
          let near = 1e9
          route.slice(0, at + 1).forEach((p, i) => {
            const d = Array.isArray(p) ? Math.hypot(p[0] - b.home[0], p[1] - b.home[1]) : 1e9
            if (d < near) [near, at] = [d, i]
          })
        }
        return out
      }
      const p = route[at]
      if (!p) return steer(b, 0, 0)
      if (p.fly) {
        if (b.ground && Math.hypot(b.x - p.x, b.z - p.z) < 1.4) at++
        else if (b.ground && !b.on && stuck++ > 90) {
          at--
          stuck = 0
        }
        return steer(b, 0, 0)
      }
      if (p.ride !== undefined) {
        const raft = things.rafts[p.ride]
        if (raft.k > 0.985) at++
        return towards(b, raft.deck.x, raft.deck.z, 1)
      }
      const [x, z, { v = 2.2, wait } = {}] = p, far = Math.hypot(b.x - x, b.z - z), next = route[at + 1]
      if (wait !== undefined && far < 0.5) {
        let go
        if (wait === 'raft') {
          const raft = things.rafts[0]
          go = raft.k < 0.01 && raft.waits
        } else {
          const { pipe } = things.tippers[wait], share = (((things.clock / things.tippers[wait].period + (things.tippers[wait].shift ?? 0)) % 1) + 1) % 1
          go = pipe.off && share < 0.72
        }
        if (go) at++
        return towards(b, x, z, 1)
      }
      if (far < 0.42) {
        at++
        return this.step(dt)
      }
      // The sharper the bend that follows, the slower.
      let speed = v * brisk
      if (Array.isArray(next)) {
        const ax = x - b.x, az = z - b.z, cx = next[0] - x, cz = next[1] - z, turn = (ax * cx + az * cz) / (Math.hypot(ax, az) * Math.hypot(cx, cz) || 1)
        speed = Math.min(speed, 0.75 + 0.6 * brisk * (1 + turn) + far * 1.5)
      }
      const dx = (x - b.x) / far, dz = (z - b.z) / far
      return steer(b, dx * speed, dz * speed)
    },
  }
}
