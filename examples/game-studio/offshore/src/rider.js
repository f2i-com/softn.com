import * as THREE from 'three'
import { makeBody } from './body.js'

const clamp = (v, a, b) => Math.min(b, Math.max(a, v))
const smooth = (a, b, v) => {
  const t = clamp((v - a) / (b - a), 0, 1)
  return t * t * (3 - 2 * t)
}
/** Moves the board and the surfer of the scene to where the ride says they are. */
export function makeRider(game, ride) {
  const body = makeBody(),
    board = game.objects.get('board'),
    surfer = game.objects.get('surfer')
  game.setAnimation('surfer', { clip: -1, keys: body.keys, playing: true, loop: true, time: 0, duration: 2 })
  // The wave throws its shadow in its own shader, so what stands under the lip is dimmed here.
  const skins = []
  for (const object of [board, surfer])
    object.traverse((part) => {
      if (part.isMesh) skins.push({ material: part.material, gloss: part.material.clearcoat ?? 0, shine: part.material.envMapIntensity ?? 1 })
    })
  let shaded = 0
  function shade(dt) {
    const goal = ride.mode === 'ride' && ride.covered ? 1 : 0,
      next = shaded + (goal - shaded) * Math.min(1, dt * 4)
    if (Math.abs(next - shaded) < 1e-3) return
    shaded = next
    for (const { material, gloss, shine } of skins) {
      material.color.setScalar(1 - 0.5 * shaded)
      material.clearcoat = gloss * (1 - 0.9 * shaded)
      material.envMapIntensity = shine * (1 - 0.35 * shaded)
    }
  }
  const m = new THREE.Matrix4(),
    shares = {}
  let lie = 0,
    tuck = 0,
    beat = 0
  const off = {
    time: 0, at: new THREE.Vector3(), going: new THREE.Vector3(), turn: new THREE.Quaternion(), axis: new THREE.Vector3(1, 0, 0),
    board: new THREE.Vector3(), boardTurn: new THREE.Quaternion(),
  }
  const spin = new THREE.Quaternion()
  function tumble(dt) {
    off.time += dt
    beat += dt
    const { wave } = ride, pace = wave.u.pace.value, t = off.time
    // Water has the body: it goes over with the lip, sinks, and comes up behind the foam.
    off.going.y -= (off.at.y > 0.2 ? 9.8 : -3) * dt
    if (off.at.y < 0.2) off.going.multiplyScalar(1 - Math.min(1, dt * 2.6))
    off.at.addScaledVector(off.going, dt)
    if (off.at.y < -0.7) {
      off.at.y = -0.7
      off.going.y = Math.max(0, off.going.y)
    }
    off.turn.premultiply(spin.setFromAxisAngle(off.axis, dt * 6.5 * Math.exp(-t * 0.7)))
    surfer.position.copy(off.at)
    surfer.quaternion.copy(off.turn)
    // The board is dragged along in the white water for a while.
    off.board.z += pace * Math.exp(-t * 0.6) * dt
    off.board.y += (0.35 + 0.35 * Math.sin(t * 5.1) - off.board.y) * Math.min(1, dt * 3)
    off.boardTurn.premultiply(spin.setFromAxisAngle(sideways, dt * 4 * Math.exp(-t * 0.8)))
    board.position.copy(off.board)
    board.quaternion.copy(off.boardTurn)
    body.hold(dt, { air: 1 }, 6, 0)
    body.solve(undefined, Math.min(1, t * 3), beat)
  }
  const sideways = new THREE.Vector3(0.3, 0.4, 1).normalize()
  const rider = {
    body,
    board,
    surfer,
    /** 1 lies on the board, 0 stands on it. */
    lying: 0,
    paddling: 0,
    look: 0,
    /** Thrown off: the body goes its own way from here. */
    fall() {
      off.time = 0
      off.at.copy(ride.position)
      off.at.y += 0.5
      off.going.copy(ride.velocity).multiplyScalar(0.8)
      off.going.y = 2.4
      off.turn.copy(surfer.quaternion)
      off.axis.set(game.random() - 0.5, game.random() - 0.5, game.random() - 0.5).normalize()
      off.board.copy(ride.position)
      off.boardTurn.copy(board.quaternion)
    },
    off,
    draw(dt) {
      shade(dt)
      if (ride.mode === 'down') return tumble(dt)
      m.makeBasis(ride.left, ride.up, ride.ahead)
      board.position.copy(ride.position)
      board.quaternion.setFromRotationMatrix(m)
      surfer.position.copy(board.position)
      surfer.quaternion.copy(board.quaternion)
      const { turning, height, turn } = ride
      beat += dt
      lie += (rider.lying - lie) * Math.min(1, dt * 7)
      const inTube = ride.mode === 'ride' && ride.phase > 0.1 && ride.phase < 2.6 && ride.height < 0.75
      tuck += ((inTube ? 1 : 0) - tuck) * Math.min(1, dt * 4)
      const air = ride.mode === 'air' ? 1 : 0,
        hard = smooth(0.7, 2.6, Math.abs(turning)) * (1 - air)
      shares.air = air * 1.5
      shares.tuck = tuck * (1 - 0.6 * hard)
      shares.bottom = turning > 0 ? hard * (1 - 0.7 * tuck) : 0
      const back = turning < 0 ? hard * smooth(1.3, 2, Math.abs(turn)) : 0
      shares.cutback = back
      shares.snap = turning < 0 ? hard * smooth(0.35, 0.6, height) * (1 - back) : 0
      shares.stall = ride.stall * 0.9
      const pumping = ride.pump * (0.5 + 0.5 * Math.sin(beat * 8.5)) * (1 - hard)
      shares.pump = pumping
      shares.low = 0.25 + ride.pump * (1 - pumping) * 0.7 + 0.4 * smooth(7, 13, ride.speed)
      shares.trim = Math.max(0.05, 0.9 - hard - tuck - ride.stall)
      body.hold(dt, shares, air ? 13 : 9, lie, lie > 0.3 ? paddle : balance)
      body.solve(lie > 0.5 ? undefined : ride.lean)
    },
  }
  /** The arms take turns to pull the water past. */
  function paddle(goal) {
    const p = rider.paddling
    for (const [hand, way, side] of [['handL', 0, 1], ['handR', Math.PI, -1]]) {
      const a = beat * 5.4 + way
      goal[hand][0] = side * (0.4 + 0.07 * Math.sin(a)) * p + goal[hand][0] * (1 - p)
      goal[hand][1] = (0.06 + 0.34 * Math.sin(a)) * p + goal[hand][1] * (1 - p)
      goal[hand][2] = (0.18 + 0.62 * Math.cos(a)) * p + goal[hand][2] * (1 - p)
    }
    goal.head[1] += 0.3 * rider.look
  }
  /** Nobody stands still on moving water. */
  function balance(goal) {
    const w = 0.03 + 0.09 * (1 - ride.balance)
    goal.handL[1] += Math.sin(beat * 3.1) * w
    goal.handR[1] += Math.sin(beat * 2.7 + 1) * w
    goal.hips[0] += Math.sin(beat * 1.9) * w * 0.35
    goal.hips[1] += Math.sin(beat * 2.3 + 2) * w * 0.4
    goal.back[2] += Math.sin(beat * 2.1) * w * 1.6
    goal.head[1] += rider.look
  }
  return rider
}
