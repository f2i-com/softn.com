import * as THREE from 'three'
import { flatEnd, footColumn, lipTop, makeWave } from './wave.js'

export const gravity = 9.81
const clamp = (v, a, b) => Math.min(b, Math.max(a, v))
const smooth = (a, b, v) => {
  const t = clamp((v - a) / (b - a), 0, 1)
  return t * t * (3 - 2 * t)
}
export const wrap = (a) => a - Math.PI * 2 * Math.round(a / (Math.PI * 2))

/**
 * The board on the wave. Everything is seen from the wave, which itself runs at
 * the shore: its water comes in from the front, climbs the face and is thrown.
 * `turn` is the way the nose points on the face: 0 along the wave, positive up.
 */
export function makeRide(u) {
  const wave = makeWave(u)
  const ride = {
    wave,
    mode: 'idle',
    x: 0, s: 0.7, vx: 0, va: 0, turn: 0, turning: 0, bank: 0,
    /** Speed through the water. */
    speed: 0,
    phase: -1, tall: 3, height: 0.5, steepness: 0, lift: 0,
    /** Seconds under the lip, and how deep. */
    tube: 0, depth: 0, covered: false,
    /** Where the tail leaves the water: x and column. */
    tail: [0, 0.6],
    balance: 1, time: 0, side: 0, flow: 0, stall: 0, pump: 0,
    position: new THREE.Vector3(), ahead: new THREE.Vector3(1, 0, 0), up: new THREE.Vector3(0, 1, 0), left: new THREE.Vector3(0, 0, -1),
    along: new THREE.Vector3(1, 0, 0), climb: new THREE.Vector3(0, 1, 0), normal: new THREE.Vector3(0, 0, 1),
    velocity: new THREE.Vector3(), weight: new THREE.Vector3(0, 1, 0), lean: new THREE.Quaternion(), spin: 0, air: null, fall: '', events: [],
  }
  const a = new THREE.Vector3(),
    b = new THREE.Vector3(),
    tip = new THREE.Vector3()
  const side0 = new THREE.Vector3(),
    up0 = new THREE.Vector3(),
    s0 = new THREE.Vector3(),
    local = new THREE.Vector3(),
    before = new THREE.Vector3(),
    upright = new THREE.Vector3(0, 1, 0),
    none = new THREE.Quaternion(),
    flat = new THREE.Vector3(0, 0.1, -1).normalize()
  const say = (kind, more) => ride.events.push({ kind, ...more })

  /** The plane that touches the wave where the board is. */
  function feel() {
    const { x, s } = ride,
      d = 0.012
    wave.point(x + 0.3, s, a)
    wave.point(x - 0.3, s, b)
    ride.along.subVectors(a, b).normalize()
    wave.point(x, s - d, a)
    wave.point(x, s + d, b)
    ride.climb.subVectors(a, b).normalize()
    ride.normal.crossVectors(ride.along, ride.climb).normalize()
    ride.phase = wave.phase(x)
    ride.tall = wave.tall(x)
    wave.point(x, s, a)
    ride.height = a.y / ride.tall
    ride.steepness = ride.climb.y
  }
  /** Rest the board on the wave at three points, as its length bridges the curve of the face. */
  function settle() {
    const c = Math.cos(ride.turn),
      n = Math.sin(ride.turn),
      long = 0.62,
      per = wave.stretch(ride.x, ride.s)
    wave.point(ride.x + c * long, clamp(ride.s - (n * long) / per, 0.5, 0.99), a)
    wave.point(ride.x - c * long, clamp(ride.s + (n * long) / per, 0.5, 0.99), b)
    ride.tail[0] = ride.x - c * 0.7
    ride.tail[1] = clamp(ride.s + (n * 0.7) / per, 0.5, 0.99)
    // The back foot presses the tail and its fins into the water.
    b.addScaledVector(ride.normal, -0.1)
    ride.ahead.subVectors(a, b).normalize()
    // Its rail and tail sink in, so it lies lower than a bridge from nose to tail.
    wave.point(ride.x, ride.s, ride.position)
    ride.position.lerp(a.add(b).multiplyScalar(0.5), 0.35)
    // The rider stands where the weight goes, and the board leans part of the way.
    side0.crossVectors(ride.normal, ride.ahead).normalize()
    up0.crossVectors(ride.ahead, side0).normalize()
    const over = Math.atan2(ride.weight.dot(side0), Math.max(0.05, ride.weight.dot(up0)))
    ride.bank = clamp(over * 0.55, -0.62, 0.62)
    ride.up.copy(up0).multiplyScalar(Math.cos(ride.bank)).addScaledVector(side0, Math.sin(ride.bank)).normalize()
    ride.left.crossVectors(ride.up, ride.ahead).normalize()
    ride.position.addScaledVector(up0, 0.01 - 0.05 * Math.abs(Math.sin(ride.bank)))
    stand(ride.normal, 0.86)
  }
  /** Turns the body from the deck's up to where the weight goes, and keeps the head out of the wall. */
  function stand(normal, most) {
    local.copy(ride.weight).normalize()
    const upward = local.dot(normal),
      least = Math.cos(most)
    if (upward < least) {
      local.addScaledVector(normal, -upward)
      const across = local.length()
      if (across > 1e-4) local.multiplyScalar(Math.sin(most) / across)
      local.addScaledVector(normal, least)
    }
    local.set(local.dot(ride.left), local.dot(ride.up), local.dot(ride.ahead))
    local.y = Math.max(local.y, 0.35 * Math.hypot(local.x, local.z), 0.01)
    ride.lean.setFromUnitVectors(upright, local.normalize())
  }
  /** What the rider feels: gravity and the turns. */
  function weigh(dt) {
    b.copy(ride.velocity).sub(before).divideScalar(Math.max(dt, 1e-3))
    before.copy(ride.velocity)
    b.clampLength(0, 26)
    b.y += gravity
    ride.weight.lerp(b, Math.min(1, dt * 6))
  }
  /** Lay the board on the face, without moving it. */
  ride.rest = () => {
    feel()
    settle()
  }
  ride.begin = (x, s, speed) => {
    Object.assign(ride, { mode: 'ride', x, s, vx: speed, va: -1.5, turn: -0.9, turning: 0, bank: 0, tube: 0, depth: 0, covered: false, balance: 1, time: 0, air: null, fall: '', spin: 0, stall: 0, pump: 0 })
    ride.events.length = 0
    ride.weight.set(0, gravity, 0)
    feel()
    ride.velocity.copy(ride.along).multiplyScalar(speed).addScaledVector(ride.climb, ride.va)
    ride.velocity.z += u.pace.value
    before.copy(ride.velocity)
    settle()
  }
  /** `steer` 1 turns up the wave, -1 down. `lean` 1 pumps for speed, -1 stalls. */
  ride.step = (dt, steer, lean, jump = false) => {
    if (ride.mode === 'air') return fly(dt, steer)
    if (ride.mode !== 'ride') return
    ride.time += dt
    feel()
    const { tall, height } = ride
    // Water climbs the face and slows down as it rises.
    const flow = Math.sqrt(Math.max(5, u.pace.value ** 2 - 1.55 * gravity * Math.max(0, height * tall))) * (0.82 + 0.18 * smooth(0.8, 0.95, ride.s))
    ride.flow = flow
    const c = Math.cos(ride.turn),
      n = Math.sin(ride.turn)
    const rx = ride.vx,
      ra = ride.va - flow,
      ahead = rx * c + ra * n,
      side = -rx * n + ra * c
    ride.speed = Math.hypot(rx, ra)
    ride.side = side
    ride.stall += (clamp(-lean, 0, 1) - ride.stall) * Math.min(1, dt * 7)
    ride.pump += (clamp(lean, 0, 1) - ride.pump) * Math.min(1, dt * 5)
    const wet = smooth(0.4, 1, ride.steepness),
      cutting = Math.abs(ride.turning) * 0.0022
    let push = -(0.0135 + cutting + 0.04 * ride.stall) * ahead * Math.abs(ahead) - 0.09 * ahead
    if (ahead < 0) push -= 2.4 * ahead
    // Pumping turns the steep of the wave into speed.
    push += ride.pump * (0.9 + 2.3 * wet) * smooth(14, 9, ahead)
    const grip = clamp(-side * 9, -34, 34)
    let ax = push * c - grip * n,
      aa = push * n + grip * c
    ax -= gravity * ride.along.y
    aa -= gravity * ride.climb.y
    ride.vx += ax * dt
    ride.va += aa * dt
    ride.lift = grip

    // Left alone the board trims: it holds its height, and comes back from the lip.
    const drop = height > 0.8 ? -2.6 * (height - 0.8) * 8 : height < 0.34 ? 2.2 * (0.34 - height) + 0.25 : 0
    const want = clamp((drop - 0.4 * ride.va - flow) / Math.max(4, ride.speed), -0.96, 0.6)
    const trim = Math.asin(want),
      hold = 1 - Math.min(1, Math.abs(steer) * 1.6)
    const quick = (2.35 + 0.75 * smooth(5, 11, ride.speed)) * (steer < 0 && height > 0.55 ? 1.25 : 1)
    const rate = steer * quick + hold * clamp(wrap(trim - ride.turn) * 3.4, -2.6, 2.6)
    ride.turning += (rate - ride.turning) * Math.min(1, dt * 9)
    ride.turn = wrap(ride.turn + ride.turning * dt)

    ride.x += ride.vx * ride.along.x * dt
    const per = wave.stretch(ride.x, ride.s)
    ride.s += (-ride.va * dt) / per
    if (ride.s > flatEnd) {
      ride.s = flatEnd
      ride.va = Math.max(ride.va, 0)
    }
    if (ride.s < lipTop) atTheTop(steer, jump)
    if (ride.mode !== 'ride') return
    hazards(dt)
    ride.velocity.copy(ride.along).multiplyScalar(ride.vx).addScaledVector(ride.climb, ride.va)
    ride.velocity.z += u.pace.value
    weigh(dt)
    settle()
  }
  function atTheTop(steer, jump) {
    const up = ride.va
    // Fast enough, the board leaves the lip.
    if (!ride.ending && up > 2.6 && (jump || (up > 5.2 && steer > 0.55)) && ride.phase > -2.6 && ride.phase < 0.95) {
      ride.s = lipTop
      settle()
      ride.mode = 'air'
      ride.velocity.copy(ride.along).multiplyScalar(ride.vx).addScaledVector(ride.climb, up)
      ride.air = { up: Math.max(3, ride.velocity.y * 0.82 + 1), time: 0, spin: 0, from: ride.position.y, high: 0, turn: ride.turn, yaw: 0 }
      ride.spin = 0
      say('launch', { speed: up })
      return
    }
    if ((ride.phase < -1.9 && steer > 0.3) || (ride.ending && steer > 0.2 && ride.phase < 0.7)) {
      ride.mode = 'out'
      ride.velocity.copy(ride.along).multiplyScalar(ride.vx).addScaledVector(ride.climb, up)
      say('kickout')
      return
    }
    ride.s = lipTop
    // The board hits the lip, which sends it back down.
    if (up > 2) say('lip', { speed: up })
    ride.va = -Math.max(0.6, up * 0.3)
    if (ride.turn > -0.7 && ride.turn < 2.4) ride.turning = Math.min(ride.turning, -Math.min(5.5, 1.4 + up * 0.75))
  }
  function fly(dt, steer) {
    const air = ride.air
    air.time += dt
    ride.time += dt
    ride.vx *= 1 - 0.05 * dt
    air.up -= gravity * dt
    ride.x += ride.vx * dt
    ride.position.x = ride.x
    ride.position.y += air.up * dt
    ride.phase = wave.phase(ride.x)
    ride.tall = wave.tall(ride.x)
    // The wave comes along under the board, which meets the upper face again.
    const landing = 0.625
    wave.point(ride.x, landing, a)
    const left = Math.max(0.04, (air.up + Math.sqrt(Math.max(0, air.up ** 2 + 2 * gravity * (ride.position.y - a.y)))) / gravity)
    ride.position.z += u.pace.value * dt * 0
    ride.position.z += (a.z - ride.position.z) * Math.min(1, dt / left)
    air.high = Math.max(air.high, ride.position.y - Math.max(0, air.from))
    // Without a hand on it the nose swings down for the landing.
    const goal = -0.75,
      rate = Math.abs(steer) > 0.15 ? steer * 6.6 : clamp(wrap(goal - ride.turn) / Math.max(0.25, left), -5, 5)
    ride.turning += (rate - ride.turning) * Math.min(1, dt * 10)
    ride.turn += ride.turning * dt
    air.spin += ride.turning * dt
    ride.lean.slerp(none, Math.min(1, dt * 5))
    const level = smooth(0, 0.25, air.time) * smooth(0, 0.22, left)
    s0.copy(ride.climb).lerp(flat, level * 0.75).normalize()
    ride.ahead.copy(ride.along).multiplyScalar(Math.cos(ride.turn)).addScaledVector(s0, Math.sin(ride.turn)).normalize()
    up0.crossVectors(ride.along, s0).normalize()
    ride.left.crossVectors(up0, ride.ahead).normalize()
    ride.up.crossVectors(ride.ahead, ride.left).normalize()
    ride.height = ride.position.y / ride.tall
    ride.speed = Math.hypot(ride.vx, air.up)
    ride.covered = false
    if (left > 0.05 || air.time < 0.15) return
    const off = Math.abs(wrap(ride.turn + 0.75))
    ride.turn = wrap(ride.turn)
    ride.s = landing
    ride.va = clamp(air.up * 0.55, -6, 0)
    ride.mode = 'ride'
    const spin = Math.abs(air.spin)
    ride.air = null
    if (off > 1.75 || ride.phase > 2) return wipe('landing')
    ride.balance -= Math.max(0, off - 0.6) * 0.5
    ride.vx *= 1 - 0.12 * off
    say('land', { spin, high: air.high, off, time: air.time })
    feel()
    ride.velocity.copy(ride.along).multiplyScalar(ride.vx).addScaledVector(ride.climb, ride.va)
    ride.velocity.z += u.pace.value
    before.copy(ride.velocity)
    settle()
  }
  function wipe(reason) {
    if (ride.mode === 'down') return
    ride.mode = 'down'
    ride.fall = reason
    say('wipeout', { reason, tube: ride.tube })
  }
  ride.wipe = wipe
  function hazards(dt) {
    const { phase, tall } = ride
    wave.tip(ride.x, tip)
    wave.point(ride.x, ride.s, a)
    const head = a.y + 1.15,
      inside = tip.z - a.z
    const was = ride.covered
    ride.covered = phase > 0.35 && phase < 2.7 && inside > 0.35 && tip.y < a.y + 0.62 * tall && ride.s < 0.86
    if (ride.covered) {
      if (!was) say('tube')
      ride.tube += dt
      ride.depth = phase
    } else if (was) {
      say('exit', { time: ride.tube, depth: ride.depth })
      ride.tube = 0
    }
    // The lip lands on whoever is in its way.
    if (phase > 0.3 && phase < 1.5 && Math.abs(inside) < 0.42 && tip.y < head && tip.y > a.y - 0.3) ride.balance -= dt * (phase > 0.8 ? 4.5 : 1.6)
    // Foam at the back of the tube, and the bore after it.
    if (phase > 1.75) ride.balance -= dt * smooth(1.75, 2.7, phase) * 2.6
    else if (inside < -0.4 && phase > 1) ride.balance -= dt * 1.4
    else ride.balance = Math.min(1, ride.balance + dt * 0.35)
    if (ride.balance <= 0) return wipe(ride.covered ? 'foamball' : phase > 1.2 ? 'whitewater' : 'lip')
    // The wave leaves a board that is too slow or too far ahead.
    if ((phase < -3.2 && ride.height < 0.35) || ride.speed < 3) ride.lost = (ride.lost ?? 0) + dt
    else ride.lost = 0
    // Who runs far ahead of the end comes to the shoulder, where there is nothing left to ride.
    ride.late = ride.ending ? (ride.late ?? 0) + dt : 0
    if (ride.lost > 1.6 || ride.late > 7) {
      ride.mode = 'out'
      say('faded')
    }
  }
  return ride
}
export { footColumn }

/** Somebody who surfs by themselves: behind the title, and in the tests. */
export function autopilot(ride) {
  let climbing = false,
    patience = 0
  return (dt, style = 'carve') => {
    const { height, phase, turn } = ride
    patience -= dt
    if (ride.mode === 'air') return [0, 0]
    if (style === 'tube') {
      const want = 1.05,
        lean = clamp((phase - want) * 2.2, -1, 1),
        hold = clamp((0.27 - height) * 3 - ride.va * 0.35, -1, 1)
      return [hold * 0.5, lean]
    }
    if (climbing && (height > 0.72 || patience < -1.6)) {
      climbing = false
      patience = 0.5
    } else if (!climbing && height < 0.3 && patience < 0) {
      climbing = true
      patience = 0.4
    }
    const goal = climbing ? 0.7 : phase < -1.5 ? -2 : -1.05
    return [clamp(wrap(goal - turn) * 1.7, -1, 1), phase > 0.2 ? 1 : phase < -1.4 ? -0.4 : 0.35]
  }
}
