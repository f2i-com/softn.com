// The courier: how somebody runs, jumps, holds on and floats, without a picture. Metres and seconds, feet at (x, y).
export const wide = 0.27, tall = 1.72, reach = 1.92
export const tick = 1 / 120
export const pace = 7
const rise = 9.3, kept = 19, cut = 44, fall = 30, most = 17, float = 2.5
const { abs, max, min, sign, hypot } = Math
const toward = (v, to, by) => (v < to ? min(to, v + by) : max(to, v - by))

/** `tell` hears of steps, jumps and everything else that makes a sound. */
export function makeRunner(world, tell = () => {}) {
  const me = {
    x: 0, y: 0, vx: 0, vy: 0, face: 1, on: undefined, air: 0, open: false, state: 'run', t: 0, stride: 0, hard: 0, zip: undefined, ledge: undefined,
    /** Put down somewhere, standing. */
    place(x, y) {
      Object.assign(me, { x, y, vx: 0, vy: 0, on: undefined, air: 0, open: false, state: 'run', t: 0, zip: undefined, ledge: undefined, late: 9, soon: 9, held: false, free: 0 })
    },
  }
  me.place(0, 0)
  function jump(power = rise) {
    me.vy = power + (me.on ? max(0, me.on.vy) : 0)
    me.on = undefined
    me.late = me.soon = 9
    me.hop = true
    me.air = 0.001
    tell('jump', me)
  }
  /** Which floor is under the feet when they go from `was` down to `y`. */
  function floor(was, y) {
    let best
    for (const d of world.near(me.x)) {
      if (me.x + wide <= d.x0 || me.x - wide >= d.x1 || d.gone) continue
      if (was >= d.was - 0.02 && y <= d.y && (!best || d.y > best.y)) best = d
    }
    return best
  }
  /** Something solid beside the body. */
  function wall(x, y, more = 0.34) {
    for (const d of world.near(x)) if (d.solid && !d.gone && x + wide > d.x0 && x - wide < d.x1 && y + tall > d.y - d.h && y < d.y - more) return d
  }
  function land(d, hard) {
    me.y = d.y
    // On a deck, speed is measured from the deck.
    me.vx += (me.on ? me.on.vx : 0) - d.vx
    me.hard = hard
    me.vy = 0
    me.on = me.last = d
    me.hop = false
    me.open = false
    if (me.air > 0.12) tell('land', { hard, deck: d })
    me.air = 0
  }
  /** One tick. `x` is from -1 to 1, `up` is the jump key, `down` lets go and drops through planks. */
  me.step = ({ x = 0, up = false, down = false }) => {
    const dt = tick, press = up && !me.held, drop = down && !me.low
    me.held = up
    me.low = down
    me.t += dt
    me.soon = press ? 0 : me.soon + dt
    me.free = max(0, me.free - dt)
    if (me.state === 'climb') {
      // Onto the edge that the hands hold.
      const { deck, side } = me.ledge
      if (me.t > 0.34) {
        me.x = (side > 0 ? deck.x0 : deck.x1) + side * (wide + 0.02)
        me.state = 'run'
        me.vx = side * 2.5
        me.vy = 0
        me.ledge = undefined
        land(deck, 0)
      } else hang()
      return
    }
    if (me.state === 'hang') {
      const { side } = me.ledge
      hang()
      if (me.ledge.deck.gone || drop || x * side < -0.4) {
        me.state = 'run'
        me.ledge = undefined
        me.free = 0.25
        me.vx = -side * 1.2
        me.vy = 0
      } else if (press || (x * side > 0.4 && me.t > 0.1)) {
        me.state = 'climb'
        me.t = 0
        tell('climb', me)
      }
      return
    }
    if (me.state === 'zip') {
      const z = me.zip, along = z.dx * me.vx + z.dy * me.vy
      let v = along + (-z.dy * 15 - along * 0.25) * dt
      v = max(v, 3)
      me.vx = z.dx * v
      me.vy = z.dy * v
      me.x += me.vx * dt
      me.y += me.vy * dt
      me.face = sign(z.dx)
      if (press || drop || (me.x - z.x1) * sign(z.dx) > -0.3) {
        me.state = 'run'
        me.zip = undefined
        me.free = 0.35
        me.vx = max(-9.5, min(9.5, me.vx))
        me.air = 0.2
        me.hop = false
        if (press) jump(rise * 0.86)
        else me.vy = max(-1, me.vy)
        tell('off', me)
      }
      return
    }
    const was = me.y, on = me.on
    // What stands on something goes with it.
    if (on) {
      if (on.gone) me.on = undefined
      else {
        me.x += on.vx * dt
        me.y = on.y
      }
    }
    const wind = world.wind(me.x, me.y), top = me.open ? 6.4 : pace, want = x * top
    if (x) me.face = sign(x)
    if (me.on) {
      const slick = me.on.slick ?? 1, turn = x && sign(x) !== sign(me.vx) ? 62 : 44
      me.vx = toward(me.vx, want + wind.x * 0.12, (x ? turn : 50) * slick * dt)
      me.late = 0
    } else {
      // In the air a jump keeps its speed, so that the ferry one leaves gives its own.
      if (x || abs(me.vx) > 0.1) {
        const slow = !x || abs(me.vx) < top || sign(me.vx) !== sign(x)
        me.vx = toward(me.vx, slow ? want : sign(want) * abs(me.vx) * 0.999, (x ? 27 : 9) * dt)
      }
      me.vx += wind.x * (me.open ? 1 : 0.35) * dt
      me.late += dt
      me.air += dt
    }
    if (me.soon < 0.13 && (me.on || me.late < 0.1)) {
      if (me.on) me.vx += me.on.vx
      jump()
    }
    if (!me.on) {
      const lift = world.lift(me.x, me.y), opens = up && world.umbrella && (me.open || (me.air > 0.18 && me.vy < (lift ? 3 : 0.5)))
      if (opens !== me.open) {
        me.open = opens
        tell(opens ? 'open' : 'shut', me)
      }
      if (me.open) me.vy = toward(me.vy, lift ? lift : -float, (lift ? 34 : 60) * dt)
      else me.vy = max(-most, me.vy - (me.vy > 0 ? (up && me.hop ? kept : cut) : fall) * dt + (lift ? 6 * dt : 0))
    }
    // Sideways, against walls. A low edge is a step.
    const to = me.x + me.vx * dt, hit = wall(to, me.y)
    if (hit) {
      const side = to < (hit.x0 + hit.x1) / 2 ? 1 : -1
      if (side * (me.vx - hit.vx) > 0 || !me.on) {
        // Hands that come past an edge hold on to it.
        const edge = hit.y - me.y
        if (!me.on && !me.free && edge > 0.7 && edge < reach && me.vy < 5 && x * side > 0.2 && !world.over(side > 0 ? hit.x0 + wide : hit.x1 - wide, hit)) {
          me.state = 'hang'
          me.ledge = { deck: hit, side, drop: min(edge, reach - 0.12) }
          me.t = me.vx = me.vy = 0
          me.open = me.hop = false
          me.face = side
          hang()
          tell('grab', me)
          return
        }
      }
      me.x = side > 0 ? hit.x0 - wide : hit.x1 + wide
      if (side * me.vx > side * hit.vx) me.vx = hit.vx
    } else me.x = to
    // Down onto a floor, or up against a ceiling.
    if (me.on) {
      const d = me.on
      if (drop && !d.solid) {
        me.on = undefined
        me.y -= 0.06
        me.late = 9
      } else if (me.x + wide <= d.x0 || me.x - wide >= d.x1) {
        const next = floor(me.y + 0.36, me.y - 0.12)
        if (next) land(next, 0)
        else {
          me.on = undefined
          // Whoever walks off a ferry keeps its speed.
          me.vx += d.vx
          me.vy = min(0, d.vy)
          me.air = 0.001
        }
      } else {
        // A step up or a joint between two decks.
        const next = floor(me.y + 0.36, me.y)
        if (next && next !== d && next.y > me.y - 0.01) land(next, 0)
      }
    } else {
      me.y += me.vy * dt
      if (me.vy <= 0 || was > me.y) {
        const d = floor(was, me.y)
        if (d && me.vy <= d.vy + 0.01) land(d, -me.vy)
      } else {
        const d = wall(me.x, me.y, 0)
        if (d && was + tall <= d.y - d.h + 0.05) {
          me.y = d.y - d.h - tall
          me.vy = min(0, d.vy)
        }
      }
    }
    if (me.on && abs(me.vx) > 0.4) {
      const step = me.stride
      me.stride += (abs(me.vx) * dt) / (1.35 + 1.15 * min(1, abs(me.vx) / pace))
      if (Math.floor(step * 2) !== Math.floor(me.stride * 2)) tell('step', me)
    }
    // Hands above the head find a cable.
    if (!me.on && !me.free && me.vy < 3) for (const z of world.zips) {
      const u = (me.x - z.x0) / (z.x1 - z.x0)
      if (u < 0 || u > 0.94) continue
      const line = z.y0 + (z.y1 - z.y0) * u, hands = me.y + reach
      if (abs(line - hands) < 0.16 + abs(me.vy) * dt) {
        const v = me.vx * z.dx + me.vy * z.dy
        me.state = 'zip'
        me.zip = z
        me.t = 0
        me.open = false
        me.y = line - reach
        me.vx = z.dx * max(3, v)
        me.vy = z.dy * max(3, v)
        tell('zip', me)
        break
      }
    }
  }
  function hang() {
    const { deck, side, drop } = me.ledge
    me.x = (side > 0 ? deck.x0 - wide : deck.x1 + wide) - 0.02 * side
    me.y = deck.y - drop
  }
  me.speed = () => hypot(me.vx, me.vy)
  return me
}
