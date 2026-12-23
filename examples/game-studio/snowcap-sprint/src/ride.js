import * as THREE from 'three'
import { kicker, lean, middle, runs } from './runs.js'

const G = 9.81, clamp = (v, a, b) => Math.min(b, Math.max(a, v)), round = Math.PI * 2
/** The shortest way from one direction to another. */
export const turnTo = (a, b) => {
  const d = (b - a) % round
  return d > Math.PI ? d - round : d < -Math.PI ? d + round : d
}
/** What a landed trick is called, and how many seconds it takes off the clock. */
export function judge({ spin, flip, grab, time, clean }, before = {}) {
  const turns = Math.floor((Math.abs(spin) + 0.95) / Math.PI), flips = Math.floor((Math.abs(flip) + 0.95) / round), words = []
  if (flips) words.push((flips > 1 ? 'Double ' : '') + (flip > 0 ? (words.length ? 'backflip' : 'Backflip') : 'Front flip'))
  if (turns) words.push(String(turns * 180))
  if (grab > 0.22) words.push('grab')
  let seconds = [0, 0.3, 0.8, 1.4, 2, 2.6, 3.2][Math.min(6, turns)] + flips * 1.2 + (grab > 0.22 ? 0.2 + Math.min(0.5, grab * 0.35) : 0)
  if (!words.length) {
    if (time < 1.15) return
    words.push('Big air')
    seconds = 0.2
  }
  if (words.filter((w) => w !== 'grab').length > 1) seconds *= 1.15
  const name = words.join(' ').replace('Big air grab', 'Grab').replace(/^grab$/, 'Grab').replace(/ grab$/, ' with a grab')
  // The same again is worth less, and so is a landing that nearly went wrong.
  const again = before[name] ?? 0
  seconds *= (clean ? 1 : 0.6) * [1, 0.6, 0.35][Math.min(2, again)]
  return { name, seconds: Math.round(seconds * 100) / 100, clean, again }
}

/** A snowboard on snow and in the air. `slope` knows the ground, `woods` the trees. */
export function makeRide(slope, woods, course) {
  const V = () => new THREE.Vector3(), p = V(), v = V(), n = V(), up = new THREE.Vector3(0, 1, 0), nose = V(), side = V(), t = V()
  let popped = 0
  const ride = {
    position: p, velocity: v, up, run: 0, yaw: 0, mode: 'still', fakie: false, edge: 0, skid: 0, slip: 0, speed: 0, crouch: 0, tuck: 0, brake: 0, powder: 0,
    /** Set for one step each: how hard a landing was, the trick that was landed, why there was a fall. */
    landed: 0, trick: null, fell: null, took: false, netted: 0,
    air: { time: 0, spin: 0, flip: 0, rate: 0, want: 0, grab: 0, holding: false, high: 0 }, done: {}, down: 0,
    /** Stand on a run at a height of the map, `aside` metres from its middle. */
    place(run, z, speed = 0, aside = 0) {
      const r = runs[run]
      ride.run = run
      ride.yaw = Math.atan2(-lean(r, z), 1)
      p.set(middle(r, z) + aside, 0, z)
      p.y = slope.height(p.x, z)
      slope.normal(p.x, z, up)
      nose.set(-Math.sin(ride.yaw), 0, -Math.cos(ride.yaw))
      v.copy(nose).addScaledVector(up, -nose.dot(up)).normalize().multiplyScalar(speed)
      Object.assign(ride, { mode: speed ? 'ride' : 'still', fakie: false, edge: 0, skid: 0, slip: 0, speed, crouch: 0, tuck: 0, brake: 0, landed: 0, trick: null, fell: null, took: false, down: 0 })
      Object.assign(ride.air, { time: 0, spin: 0, flip: 0, rate: 0, want: 0, grab: 0, holding: false, high: 0 })
      popped = 0
    },
    go() {
      ride.mode = 'ride'
      v.copy(nose).multiplyScalar(5.5)
    },
    /** `order`: steer to the right, tuck, brake, all from 0 to 1, `jump` while the key is down, `flip` once: 1 is backwards. */
    step(dt, order) {
      ride.landed = 0
      ride.trick = ride.fell = null
      ride.took = false
      ride.netted = 0
      if (ride.mode === 'still') return
      const parts = Math.max(1, Math.ceil(dt * 75))
      for (let i = 0; i < parts; i++) {
        if (ride.mode === 'ride') glide(dt / parts, order)
        else if (ride.mode === 'air') fly(dt / parts, order)
        else slide(dt / parts)
      }
      ride.speed = v.length()
    },
    fall,
  }
  function glide(dt, order) {
    const { run } = ride
    slope.normal(p.x, p.z, n)
    up.lerp(n, Math.min(1, dt * 14)).normalize()
    const speed = v.length(), out = Math.abs(p.x - middle(runs[run], p.z)) / Math.hypot(1, lean(runs[run], p.z)) - runs[run].half
    ride.powder = clamp((out + 0.5) / 3, 0, 1)
    ride.tuck += (order.tuck * (1 - Math.abs(order.steer) * 0.6) - ride.tuck) * Math.min(1, dt * 5)
    ride.brake += (order.brake - ride.brake) * Math.min(1, dt * 8)
    ride.edge += (order.steer - ride.edge) * Math.min(1, dt * 9)
    // A fast board turns in a wide curve. Nobody can press harder than this.
    const hold = 14.5 - 3.5 * ride.powder, quick = Math.min(2.6, hold / Math.max(3.6, speed)) * (1 + 0.4 * ride.brake) * (1 - 0.25 * ride.tuck)
    ride.yaw -= ride.edge * quick * dt
    const way = ride.fakie ? -1 : 1
    if (speed < 3.5) {
      // Slow boards turn down the slope by themselves.
      const fall_ = Math.atan2(-n.x, -n.z) + (ride.fakie ? Math.PI : 0)
      if (n.y < 0.9995) ride.yaw += clamp(turnTo(ride.yaw, fall_), -1, 1) * dt * 1.6 * (1 - Math.abs(order.steer) * 0.5)
    }
    nose.set(-Math.sin(ride.yaw) * way, 0, -Math.cos(ride.yaw) * way)
    nose.addScaledVector(n, -nose.dot(n)).normalize()
    v.addScaledVector(n, -v.dot(n))
    let ahead = v.dot(nose)
    side.copy(v).addScaledVector(nose, -ahead)
    const slip = side.length()
    if (slip > 1e-4) {
      side.divideScalar(slip)
      // The edge turns the speed into the new direction, and little of it is lost.
      const taken = Math.min(slip, hold * (1 - 0.5 * ride.brake) * dt * 1.25)
      ahead += (Math.sqrt(ahead * ahead + slip * slip) - Math.sqrt(ahead * ahead + (slip - taken) ** 2)) * 0.94 * (ahead < 0 ? -1 : 1)
      v.copy(nose).multiplyScalar(ahead).addScaledVector(side, slip - taken)
    }
    ride.slip = slip
    ride.skid += (clamp(ride.brake * 0.9 + slip * 0.09, 0, 1) - ride.skid) * Math.min(1, dt * 10)
    // Down the slope, against snow and wind.
    v.addScaledVector(n, G * n.y * dt).y -= G * dt
    const now = v.length(), rub = G * n.y * (0.034 + 0.15 * ride.powder + 0.58 * ride.brake + 0.05 * Math.abs(ride.edge)) + now * now * (0.0054 - 0.0022 * ride.tuck + 0.006 * ride.powder)
    if (now > 1e-3) v.multiplyScalar(Math.max(0, now - rub * dt) / now)
    // Hands and the rear foot push until the board runs by itself.
    if (now < 9 && ride.brake < 0.3) v.addScaledVector(nose, 4.2 * (1 - now / 9.5) * dt)

    // Crouch, and jump when the key is let go.
    if (order.jump) ride.crouch = Math.min(1, ride.crouch + dt * 3.2)
    else if (ride.crouch > 0.12) popped = 2 + 2.1 * ride.crouch
    if (!order.jump) ride.crouch = Math.max(0, ride.crouch - dt * 6)
    const flat = Math.hypot(v.x, v.z), dx = flat ? v.x / flat : 0, dz = flat ? v.z / flat : 0, reach = 1.2
    const here = slope.height(p.x, p.z), behind = (here - slope.height(p.x - dx * reach, p.z - dz * reach)) / reach, before = (slope.height(p.x + dx * reach, p.z + dz * reach) - here) / reach
    if (popped || ((behind - before) * flat * flat) / reach > G * 2.1) {
      v.y = Math.max(v.y, behind * flat) + popped
      return leave(order)
    }
    p.addScaledVector(v, dt)
    p.y = slope.height(p.x, p.z)
    const tree = woods.hit(p.x, p.z)
    if (tree) hitTree(tree)
    else if (n.y < 0.6 && now > 7) fall('rock')
    else catchNet()
  }
  function leave(order) {
    const { air } = ride
    ride.mode = 'air'
    ride.took = true
    Object.assign(air, { time: 0, spin: 0, flip: 0, rate: -order.steer * (popped ? 2.6 : 1.4), want: 0, grab: 0, holding: false, high: 0 })
    popped = 0
    ride.crouch = 0
  }
  function fly(dt, order) {
    const { air } = ride
    air.time += dt
    v.y -= G * dt
    v.multiplyScalar(1 - 0.004 * v.length() * dt)
    // Arms and shoulders turn the board. Left alone, it swings back to where it is going.
    const way = Math.atan2(-v.x, -v.z), off = turnTo(ride.yaw, way), home = Math.abs(off) < Math.PI / 2 ? off : turnTo(ride.yaw, way + Math.PI)
    const goal = Math.abs(order.steer) > 0.15 ? -order.steer * 6.4 : clamp(home * 4, -2.4, 2.4)
    air.rate += (goal - air.rate) * Math.min(1, dt * (Math.abs(order.steer) > 0.15 ? 5.5 : 7))
    ride.yaw += air.rate * dt
    air.spin += air.rate * dt
    if (order.flip && !air.want && air.time > 0.02) air.want = order.flip * round
    if (air.want) {
      const left = air.want - air.flip
      air.flip += Math.sign(left) * Math.min(Math.abs(left), dt * 6.1)
    }
    air.holding = order.jump && air.time > 0.12
    if (air.holding) air.grab += dt
    ride.edge += (order.steer * 0.3 - ride.edge) * Math.min(1, dt * 5)
    ride.brake += -ride.brake * Math.min(1, dt * 6)
    ride.tuck += -ride.tuck * Math.min(1, dt * 6)
    p.addScaledVector(v, dt)
    const ground = slope.height(p.x, p.z)
    air.high = Math.max(air.high, p.y - ground)
    slope.normal(p.x, p.z, n)
    up.lerp(n, Math.min(1, dt * (p.y - ground < 1.5 ? 6 : 1.2))).normalize()
    const tree = p.y - ground < 6 && woods.hit(p.x, p.z)
    if (tree) return hitTree(tree)
    if (p.y - ground < 1.7) catchNet()
    if (p.y > ground) return
    p.y = ground
    // The tail still slides over the lip.
    if (air.time < 0.1) {
      v.y = Math.max(v.y, -(n.x * v.x + n.z * v.z) / n.y)
      return
    }
    land()
  }
  function land() {
    const { air } = ride, hard = -v.dot(n)
    t.copy(v).addScaledVector(n, hard)
    const off = turnTo(ride.yaw, Math.atan2(-t.x, -t.z)), back = Math.abs(off) > Math.PI / 2, miss = Math.abs(back ? Math.abs(off) - Math.PI : off), over = Math.abs(air.flip) % round, upside = Math.min(over, round - over)
    ride.landed = hard
    if (upside > 0.95 || hard > 16.5 || (miss > 0.95 && t.length() > 5)) return fall(upside > 0.95 ? 'flip' : hard > 16.5 ? 'hard' : 'spin')
    if (n.y < 0.6) return fall('rock')
    ride.mode = 'ride'
    ride.fakie = back
    v.copy(t).multiplyScalar(1 - Math.min(0.3, 0.008 * hard + 0.22 * miss))
    up.copy(n)
    const clean = miss < 0.42 && hard < 12
    ride.skid = Math.max(ride.skid, miss)
    const trick = judge({ ...air, clean }, ride.done)
    if (trick) {
      ride.done[trick.name] = trick.again + 1
      ride.trick = trick
    }
  }
  /** A net gives way a little, and throws whoever is in it back on the run. */
  function catchNet() {
    const run = runs[ride.run], steep = Math.hypot(1, lean(run, p.z)), off = (p.x - middle(run, p.z)) / steep, on = Math.sign(off), deep = Math.abs(off) - run.half - 1.4
    if (deep < 0 || deep > 2.5 || !course?.net(ride.run, p.z, on)) return
    t.set(-on / steep, 0, (-on * lean(run, p.z)) / steep)
    const into = -v.dot(t)
    if (into > 0) {
      ride.netted = into
      v.addScaledVector(t, into * 1.35).multiplyScalar(1 - Math.min(0.35, into * 0.04))
    }
    p.addScaledVector(t, Math.min(deep, 0.3))
  }
  function hitTree(tree) {
    // Away from the trunk, so that the rider does not stay in it.
    t.set(p.x - tree.x, 0, p.z - tree.z).normalize()
    p.addScaledVector(t, 0.5)
    const into = Math.min(0, v.dot(t))
    v.addScaledVector(t, -into * 1.35)
    if (into < -4) fall('tree')
    else v.multiplyScalar(0.7)
  }
  function fall(why) {
    ride.mode = 'down'
    ride.fell = why
    ride.down = 0
    ride.fakie = false
    v.multiplyScalar(why === 'tree' ? 0.35 : 0.72)
  }
  /** Tumbling: `down` counts the seconds until somebody helps. */
  function slide(dt) {
    ride.down += dt
    v.y -= G * dt
    p.addScaledVector(v, dt)
    const ground = slope.height(p.x, p.z)
    if (p.y < ground + 0.02) {
      p.y = ground
      slope.normal(p.x, p.z, n)
      up.lerp(n, Math.min(1, dt * 8)).normalize()
      const into = v.dot(n)
      if (into < 0) v.addScaledVector(n, -into * 1.15)
      const now = v.length()
      if (now > 0.01) v.multiplyScalar(Math.max(0, now - G * 0.75 * dt) / now)
    }
    ride.yaw += dt * Math.min(5, v.length() * 0.5)
    const tree = woods.hit(p.x, p.z)
    if (tree) {
      t.set(p.x - tree.x, 0, p.z - tree.z).normalize()
      p.addScaledVector(t, 0.2)
      v.multiplyScalar(0.4)
    }
  }
  return ride
}

/** Someone who knows the run: fills `order` so that the board goes through the gates. `haste` is how brave they are. */
export function makePilot(course, slope) {
  let plan = 0, count = 0
  const pilot = {
    haste: 1,
    /** How tricks are chosen: a list of turns and flips for one kicker after another. */
    tricks: [[1, 0], [0, 1], [2, 0], [-1, 0], [1, 1]],
    reset() {
      plan = count = 0
    },
    fly(ride, order) {
      const { position: p, velocity: v, speed, air } = ride, { gates, path, jumps } = course.of(ride.run)
      order.flip = 0
      if (ride.mode === 'air') {
        const [turns, flips] = pilot.tricks[(count + pilot.tricks.length - 1) % pilot.tricks.length], want = turns * round, left = Math.abs(want) - Math.abs(air.spin)
        // Time until the snow is there again.
        const deep = p.y - slope.height(p.x + v.x * 0.6, p.z + v.z * 0.6), rest = (v.y + Math.sqrt(Math.max(0, v.y * v.y + 2 * G * Math.max(0, deep)))) / G
        const can = plan && rest + air.time > 0.95 * Math.abs(turns) + 0.2
        order.steer = can && left > 0.75 ? Math.sign(turns) : 0
        order.flip = plan && flips && !air.want && rest > 1.15 ? flips : 0
        order.jump = plan > 0 && air.time > 0.2 && rest > 0.35
        order.tuck = order.brake = 0
        return order
      }
      const far = 5 + speed * 0.62, z = p.z - far, jump = jumps.find((j) => p.z < j.z + 34 && p.z > j.z - kicker.long * j.c - 1)
      const x = jump && z > jump.z - 20 ? jump.x + (jump.z - z) * -Math.tan(jump.way) : path(z), aim = Math.atan2(p.x - x, far), now = ride.yaw + (ride.fakie ? Math.PI : 0)
      const off = turnTo(now, aim), next = gates.find((g) => g.z < p.z - 1)
      order.steer = clamp(-off * 2.6, -1, 1)
      order.brake = speed > 23.5 * pilot.haste || (Math.abs(off) > 0.42 && speed > 13) ? 0.55 : 0
      order.tuck = !order.brake && Math.abs(off) < 0.12 && speed < 22 * pilot.haste && (!next || !!jump) ? 1 : 0
      // Down before the lip, and up at its edge.
      const lip = jump ? p.z - (jump.z - kicker.long * jump.c) : 99
      order.jump = !!jump && lip < 15 && lip > speed * 0.045
      if (jump && lip < 15 && plan !== jump.z) {
        plan = jump.z
        count++
      }
      if (!jump && plan) plan = 0
      return order
    },
  }
  return pilot
}
