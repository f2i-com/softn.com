import { bumpers, drain, drops, flap, flippers, gate, lines, plunger, radius, ramps, bent, scoop, slings, stands, walls } from './table.js'

const clamp = (v, a, b) => Math.min(b, Math.max(a, v))
const bounce = { steel: 0.42, wood: 0.35, lane: 0.4, rubber: 0.72, sling: 0.7, ramp: 0.4, drop: 0.3, stand: 0.45, flap: 0.25, gate: 0.5 }
const downhill = 8.2, fastest = 52, tick = 1 / 600, cell = 0.5
/** A path of a ramp with its length, so a ball can be anywhere along it. */
function rail({ path, ...ramp }) {
  const points = bent(path, 8), at = [0]
  for (let i = 1; i < points.length; i++) at[i] = at[i - 1] + Math.hypot(...points[i].map((v, k) => v - points[i - 1][k]))
  return {
    ...ramp, points, at, long: at.at(-1),
    place(s, out) {
      let i = 1
      while (i < at.length - 1 && at[i] < s) i++
      const t = (s - at[i - 1]) / (at[i] - at[i - 1]), a = points[i - 1], b = points[i]
      for (let k = 0; k < 3; k++) out[k] = a[k] + (b[k] - a[k]) * t
      out[3] = (b[1] - a[1]) / (at[i] - at[i - 1])
      out[4] = (b[2] - a[2]) / (at[i] - at[i - 1])
      return out
    },
  }
}
export const rails = ramps.map(rail)

/**
 * The balls, the flippers and everything that they hit. `told(what, data)` hears of each touch.
 * It knows nothing of points or lamps.
 */
export function makePlay(told = () => {}) {
  const grid = new Map(), parts = [], key = (i, j) => i * 64 + j
  const add = (a, b, r, kind, more) => {
    const part = { ax: a[0], az: a[1], dx: b[0] - a[0], dz: b[1] - a[1], r, kind, bounce: bounce[kind], on: true, ...more }
    part.long = part.dx * part.dx + part.dz * part.dz
    const reach = r + radius + 0.12, i0 = Math.floor((Math.min(a[0], b[0]) - reach) / cell), i1 = Math.floor((Math.max(a[0], b[0]) + reach) / cell), j0 = Math.floor((Math.min(a[1], b[1]) - reach) / cell), j1 = Math.floor((Math.max(a[1], b[1]) + reach) / cell)
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
      const k = key(i + 20, j + 20)
      if (!grid.has(k)) grid.set(k, [])
      grid.get(k).push(part)
    }
    parts.push(part)
    return part
  }
  for (const { points, r, kind, ...more } of walls) for (let i = 0; i + 1 < points.length; i++) add(points[i], points[i + 1], r, kind, more)
  for (const b of bumpers) add([b.x, b.z], [b.x, b.z], b.r, 'bumper', { bumper: b.id, bounce: 0.5 })
  const target = ({ id, kind, x, z, along: [dx, dz], half }) => add([x - dx * half, z - dz * half], [x + dx * half, z + dz * half], 0.035, kind, { target: id })
  const dropped = drops.map(target)
  stands.map(target)
  add(flap.a, flap.b, 0.02, 'flap', { oneWay: [0, -1] })
  const closed = add(gate.a, gate.b, 0.02, 'gate')
  const bats = flippers.map((f) => ({ ...f, angle: f.rest, speed: 0, held: false })), out = [0, 0, 0, 0, 0]
  let left = 0
  const play = {
    balls: [], bats, spin: { angle: 0, speed: 0 }, plunger: 0,
    /** Hits of the last step, for what moves on the table. */
    kicked: { bumpers: bumpers.map(() => 0), slings: slings.map(() => 0), stands: stands.map(() => 0) },
    /** One more ball on the plunger. */
    serve() {
      const ball = { x: plunger.x, z: plunger.z - radius - 0.02, y: 0, vx: 0, vz: 0, on: null, s: 0, v: 0, held: 0, still: 0, turn: 0 }
      play.balls.push(ball)
      return ball
    },
    /** Shoots every ball that lies on the plunger. `much` is from 0 to 1. */
    shoot(much) {
      for (const b of play.balls) if (b.x > 2.15 && b.z > plunger.z - 0.5 && Math.abs(b.vz) < 1.5) {
        b.vz = -(8 + 22 * much)
        closed.on = true
        told('shoot', { ball: b, much })
      }
    },
    waiting: () => play.balls.some((b) => b.x > 2.15 && b.z > plunger.z - 0.5 && Math.abs(b.vz) < 0.6),
    /** Pushes the whole table. */
    nudge(x, z) {
      for (const b of play.balls) if (!b.on && !b.held) {
        b.vx += x
        b.vz += z
      }
    },
    flip(side, held) {
      bats[side].held = held
    },
    drop(i, down) {
      dropped[i].on = !down
    },
    down: (i) => !dropped[i].on,
    /** A ball stays in the scoop until it is thrown out. One at a time. */
    eject() {
      for (const b of play.balls.filter((b) => b.held).slice(0, 1)) {
        b.held = 0
        b.free = 0.35
        b.vx = scoop.out[0] * (13 + Math.random() * 2) + (Math.random() - 0.5) * 1.6
        b.vz = scoop.out[1] * (13 + Math.random() * 2)
        told('eject', { ball: b })
      }
    },
    step(dt) {
      left = Math.min(left + dt, 0.05)
      while (left >= tick) {
        left -= tick
        small(tick)
      }
      const { spin, kicked } = play
      const turns = Math.floor(spin.angle / Math.PI)
      spin.angle += spin.speed * dt
      for (let i = Math.abs(Math.floor(spin.angle / Math.PI) - turns); i > 0; i--) told('spin')
      spin.speed *= Math.exp(-dt * 1.1)
      if (Math.abs(spin.speed) < 1.5) {
        spin.speed = 0
        spin.angle -= Math.sin(spin.angle * 2) * Math.min(0.5, dt * 6)
      }
      for (const list of Object.values(kicked)) for (let i = 0; i < list.length; i++) list[i] = Math.max(0, list[i] - dt)
    },
  }
  /** One touch: `n` points from the thing to the ball, (wx, wz) is how the thing moves there. */
  function hit(b, nx, nz, deep, e, wx = 0, wz = 0, grip = 0.06) {
    b.x += nx * deep
    b.z += nz * deep
    const rx = b.vx - wx, rz = b.vz - wz, into = rx * nx + rz * nz
    if (into >= 0) return 0
    // A slow ball does not jump.
    const back = -into * (1 + e * Math.min(1, -into / 2.5)), tx = -nz, tz = nx, slide = rx * tx + rz * tz, rub = clamp(-slide * 0.28, -grip * back, grip * back)
    b.vx += nx * back + tx * rub
    b.vz += nz * back + tz * rub
    return -into
  }
  function kick(b, nx, nz, speed) {
    const into = b.vx * nx + b.vz * nz
    if (into < speed) {
      b.vx += nx * (speed - into)
      b.vz += nz * (speed - into)
    }
  }
  function solid(b, part) {
    if (!part.on) return
    const px = b.x - part.ax, pz = b.z - part.az, t = part.long ? clamp((px * part.dx + pz * part.dz) / part.long, 0, 1) : 0, dx = px - part.dx * t, dz = pz - part.dz * t, far = Math.hypot(dx, dz), deep = part.r + radius - far
    if (deep <= 0 || far < 1e-6) return
    const nx = dx / far, nz = dz / far
    if (part.oneWay && (b.vx * part.oneWay[0] + b.vz * part.oneWay[1] > 0 || nz > 0)) return
    const hard = hit(b, nx, nz, deep, part.bounce)
    if (!hard) return
    const { kind } = part
    if (kind === 'bumper') {
      if (hard > 0.8) {
        kick(b, nx, nz, 15 + Math.random() * 4)
        play.kicked.bumpers[part.bumper] = 0.14
        told('bumper', { id: part.bumper, ball: b })
      }
    } else if (kind === 'sling') {
      if (hard > 1.6 && t > 0.12 && t < 0.88) {
        kick(b, nx, nz, 12 + Math.random() * 5)
        play.kicked.slings[part.sling] = 0.12
        told('sling', { id: part.sling, ball: b })
      } else if (hard > 1) told('wall', { hard, kind: 'rubber', ball: b })
    } else if (kind === 'drop') {
      if (hard > 1.2) {
        part.on = false
        told('drop', { id: part.target, ball: b })
      }
    } else if (kind === 'stand') {
      if (hard > 1.2) {
        play.kicked.stands[part.target] = 0.12
        told('stand', { id: part.target, ball: b })
      }
    } else if (hard > 1) told('wall', { hard, kind, ball: b })
  }
  function bat(b, f) {
    // The arm points to the middle of the table. A larger angle hangs lower.
    const c = Math.cos(f.angle), s = Math.sin(f.angle), dx = -f.side * c, dz = s, px = b.x - f.x, pz = b.z - f.z, along = clamp((px * dx + pz * dz) / f.long, 0, 1), r = f.thick[0] + (f.thick[1] - f.thick[0]) * along, qx = px - dx * f.long * along, qz = pz - dz * f.long * along, far = Math.hypot(qx, qz), deep = r + radius - far
    if (deep <= 0 || far < 1e-6) return
    const nx = qx / far, nz = qz / far, arm = f.long * along, wx = f.side * s * f.speed * arm, wz = c * f.speed * arm
    const hard = hit(b, nx, nz, deep, f.speed < -4 ? 0.42 : 0.38, wx, wz, 0.22)
    if (hard > 2.5) told('bat', { hard, side: f.side, ball: b })
  }
  function small(dt) {
    for (const f of bats) {
      const was = f.angle, goal = f.held ? f.up : f.rest
      if (f.held) f.speed = Math.max(-34, f.speed - 2600 * dt)
      else f.speed = Math.min(22, f.speed + 900 * dt)
      f.angle += f.speed * dt
      if ((f.speed < 0 && f.angle <= goal) || (f.speed > 0 && f.angle >= goal)) {
        f.angle = goal
        if (Math.abs(was - goal) > 1e-6) told('stop', { side: f.side, up: f.held })
        f.speed = 0
      }
    }
    const { balls } = play
    for (let i = balls.length - 1; i >= 0; i--) {
      const b = balls[i]
      if (b.held) {
        b.held += dt
        continue
      }
      b.free = Math.max(0, (b.free ?? 0) - dt)
      if (b.on) {
        if (ride(b, dt)) continue
      } else roll(b, dt)
      if (b.z > drain) {
        balls.splice(i, 1)
        told('drain', { ball: b })
      }
    }
    for (let i = 1; i < balls.length; i++) for (let j = 0; j < i; j++) {
      const a = balls[i], b = balls[j]
      if (a.on || b.on || a.held || b.held) continue
      const dx = b.x - a.x, dz = b.z - a.z, far = Math.hypot(dx, dz), deep = radius * 2 - far
      if (deep <= 0 || far < 1e-6) continue
      const nx = dx / far, nz = dz / far, into = (a.vx - b.vx) * nx + (a.vz - b.vz) * nz
      a.x -= (nx * deep) / 2
      a.z -= (nz * deep) / 2
      b.x += (nx * deep) / 2
      b.z += (nz * deep) / 2
      if (into > 0) {
        const push = into * 0.95
        a.vx -= nx * push
        a.vz -= nz * push
        b.vx += nx * push
        b.vz += nz * push
        if (into > 1) told('clack', { hard: into, ball: a })
      }
    }
  }
  const across = (l, x0, z0, x1, z1) => {
    const ex = l.b[0] - l.a[0], ez = l.b[1] - l.a[1], s0 = (x0 - l.a[0]) * ez - (z0 - l.a[1]) * ex, s1 = (x1 - l.a[0]) * ez - (z1 - l.a[1]) * ex
    if (s0 * s1 > 0 || s0 === s1) return 0
    const t = s0 / (s0 - s1), x = x0 + (x1 - x0) * t, z = z0 + (z1 - z0) * t, u = ((x - l.a[0]) * ex + (z - l.a[1]) * ez) / (ex * ex + ez * ez)
    return u >= 0 && u <= 1 ? Math.sign(s1 - s0) : 0
  }
  function roll(b, dt) {
    const x = b.x, z = b.z, slow = Math.exp(-dt * 0.12)
    b.vz = (b.vz + downhill * dt) * slow
    b.vx *= slow
    const speed = Math.hypot(b.vx, b.vz)
    if (speed > fastest) {
      b.vx *= fastest / speed
      b.vz *= fastest / speed
    }
    b.x += b.vx * dt
    b.z += b.vz * dt
    if (b.y > 0) {
      b.fall = (b.fall ?? 0) + 98 * dt
      b.y = Math.max(0, b.y - b.fall * dt)
      if (!b.y) {
        told('land', { hard: b.fall, ball: b })
        b.fall = 0
      }
    }
    // The plunger is the floor of its lane.
    if (b.x > 2.15 && b.z > plunger.z - radius) {
      b.z = plunger.z - radius
      if (b.vz > 0) b.vz *= b.vz > 1.5 ? -0.25 : 0
    }
    for (const part of grid.get(key(Math.floor(b.x / cell) + 20, Math.floor(b.z / cell) + 20)) ?? []) solid(b, part)
    if (b.z > 2.9) for (const f of bats) bat(b, f)
    for (const l of lines) {
      const way = across(l, x, z, b.x, b.z)
      if (!way) continue
      if (l.id.startsWith('lane')) closed.on = false
      if (l.id === 'spinner') play.spin.speed = clamp(b.vz * 2.6, -90, 90)
      told('line', { id: l.id, up: b.vz < 0, speed: Math.abs(b.vz), ball: b })
    }
    if (!b.free) {
      const dx = scoop.x - b.x, dz = scoop.z - b.z
      if (Math.hypot(dx, dz) < scoop.r && Math.hypot(b.vx, b.vz) < 40) {
        Object.assign(b, { held: 1e-3, x: scoop.x, z: scoop.z, vx: 0, vz: 0 })
        told('scoop', { ball: b })
        return
      }
      for (const r of rails) {
        const { x: mx, z: mz, way: [wx, wz], half } = r.mouth, far = (b.x - mx) * wx + (b.z - mz) * wz, aside = (b.x - mx) * -wz + (b.z - mz) * wx, go = b.vx * wx + b.vz * wz
        if (far > 0 && far < 0.3 && Math.abs(aside) < half && go > 0) {
          Object.assign(b, { on: r, s: far, v: go, aside, top: false })
          told('enter', { id: r.id, speed: go, ball: b })
          return
        }
      }
    }
    // Nothing is stuck for ever.
    b.still = Math.hypot(b.vx, b.vz) < 0.25 && b.x < 2.15 && !bats.some((f) => f.held) ? b.still + dt : 0
    if (b.still > 2.5) {
      b.still = 0
      b.vx += (Math.random() - 0.5) * 6
      b.vz -= 3 + Math.random() * 3
      told('free', { ball: b })
    }
  }
  /** Along a ramp. Returns false when the ball is on the table again. */
  function ride(b, dt) {
    const r = b.on
    r.place(b.s, out)
    // Up a ramp the whole weight counts, down the wires a little of it.
    b.v += (-out[3] * 70 + out[4] * downhill * 0.8 - Math.sign(b.v) * 0.5 - b.v * 0.16) * dt
    b.s += b.v * dt
    if (!b.top && b.s > r.long * 0.3) {
      b.top = true
      told('ramp', { id: r.id, ball: b })
    }
    if (b.s < 0) {
      const { x, z, way } = r.mouth
      Object.assign(b, { on: null, x: x + way[1] * -b.aside * 0.6, z: z + way[0] * b.aside, y: 0, vx: way[0] * b.v, vz: way[1] * b.v, free: 0.25 })
      told('back', { id: r.id, ball: b })
      return false
    }
    if (b.s >= r.long) {
      r.place(r.long, out)
      Object.assign(b, { on: null, x: out[0], z: out[2], y: out[1], fall: 0, vx: r.leave[0], vz: Math.min(r.leave[1], b.v * 0.6) })
      told('leave', { id: r.id, ball: b })
      return false
    }
    r.place(b.s, out)
    b.x = out[0]
    b.y = out[1]
    b.z = out[2]
    return true
  }
  return play
}
/** How far along the flipper a ball lies when it goes to a shot: from the left flipper, and from the right one. */
const shots = { left: [0.28, 0.7], right: [0.7, 0.28], garage: [0.5, 0.5], loopL: [0.2, 0.89], loopR: [0.89, 0.2], drops: [0.58, 0.9], stands: [0.9, 0.6], bumpers: [0.4, 0.4] }
/** Somebody who plays for the title. `want()` names the shot to make, `skill` is from 0 to 1. */
export function makeHand(play, want = () => 'garage', skill = 0.8) {
  const wait = [0, 0], miss = [0, 0]
  let pulled = 0, strong = 0.8
  return {
    step(dt) {
      if (play.waiting()) {
        pulled += dt
        play.plunger = Math.min(strong, pulled / 0.8)
        if (pulled > 1.3) {
          play.shoot(strong)
          pulled = 0
          strong = 0.55 + Math.random() * 0.45
        }
      } else pulled = play.plunger = 0
      play.bats.forEach((f, i) => {
        wait[i] -= dt
        if (wait[i] > 0) return
        play.flip(i, false)
        const aim = shots[want()][i] + miss[i]
        for (const b of play.balls) {
          if (b.on || b.held || b.vz < -1 || b.z < f.z - 0.6) continue
          // Where the ball is when the flipper gets there.
          const u = (b.x + b.vx * 0.02 - f.x) * -f.side, over = f.z + Math.max(0, u) * 0.5 - b.z - b.vz * 0.02, last = u > 0.93 || over < 0.02
          if (u < 0.12 || u > 1.05 || over > 0.34 || (u < aim - 0.03 && !last)) continue
          play.flip(i, true)
          wait[i] = 0.16
          miss[i] = (Math.random() + Math.random() - 1) * 0.3 * (1 - skill)
          break
        }
      })
    },
  }
}
