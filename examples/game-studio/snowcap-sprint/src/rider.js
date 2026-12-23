import * as THREE from 'three'
import { makeFigure, pose } from '../../arcade/src/figure.js'

const clamp = (v, a, b) => Math.min(b, Math.max(a, v))
// Feet stand in the bindings, the front one turned a little to the nose.
const feet = { footL: [-0.01, 0, -0.265], toeL: 96, footR: [-0.01, 0, 0.255], toeR: 74, kneeL: [0.8, 0.1, -0.24], kneeR: [0.8, 0.1, 0.34] }
const stand = (p) => pose({ ...feet, ...p })
/** X is the side of the toes, Y up from the board and Z its nose. */
export const poses = {
  glide: stand({ hips: [-0.03, 0.75, 0.0], sit: [0.12, -0.35, 0], back: [0.32, -0.25, 0], head: [-0.22, -0.7, 0], handL: [0.3, 0.86, -0.5], handR: [0.28, 0.9, 0.5] }),
  wait: stand({ hips: [-0.02, 0.8, -0.02], sit: [0.05, -0.2, 0], back: [0.12, -0.15, 0], head: [-0.05, -0.75, 0], handL: [0.24, 0.78, -0.26], handR: [0.26, 0.8, 0.3] }),
  // On the toes: hips over the edge, the back straight.
  toe: stand({ hips: [0.07, 0.68, 0.02], sit: [0.0, -0.35, 0], back: [0.16, -0.2, 0.05], head: [-0.1, -0.75, 0.1], handL: [0.42, 0.6, -0.58], handR: [0.5, 0.82, 0.42] }),
  // On the heels, as if there were a chair.
  heel: stand({ hips: [-0.25, 0.6, 0.0], sit: [0.35, -0.4, 0], back: [0.62, -0.25, 0], head: [-0.42, -0.7, 0], handL: [0.36, 0.86, -0.52], handR: [0.4, 0.8, 0.48] }),
  tuck: stand({ hips: [-0.14, 0.46, -0.03], sit: [0.45, -0.55, 0], back: [0.98, -0.3, 0], head: [-0.95, -0.65, 0], handL: [0.36, 0.42, -0.05], handR: [0.4, 0.5, 0.36] }),
  crouch: stand({ hips: [-0.12, 0.4, -0.02], sit: [0.4, -0.35, 0], back: [0.72, -0.25, 0], head: [-0.6, -0.65, 0], handL: [0.22, 0.42, -0.72], handR: [0.3, 0.5, 0.62] }),
  air: stand({ hips: [-0.12, 0.52, 0.0], sit: [0.3, -0.3, 0], back: [0.5, -0.2, 0], head: [-0.35, -0.65, 0], handL: [0.2, 1.02, -0.72], handR: [0.32, 0.96, 0.7] }),
  // The rear hand holds the edge between the feet, the other points at the sky.
  grab: stand({ hips: [-0.16, 0.4, 0.0], sit: [0.55, -0.2, 0], back: [0.88, 0.05, 0.1], head: [-0.6, -0.6, 0], handL: [0.15, 0.05, -0.03], handR: [-0.1, 1.05, 0.78] }),
  brake: stand({ hips: [-0.3, 0.55, 0.0], sit: [0.25, -0.15, 0], back: [0.4, -0.1, 0], head: [-0.2, -0.3, 0], handL: [0.4, 0.92, -0.62], handR: [0.4, 0.92, 0.6] }),
  cheer: stand({ hips: [-0.03, 0.78, 0.0], sit: [0, -0.2, 0], back: [-0.08, -0.1, 0], head: [-0.2, -0.3, 0], handL: [0.1, 1.86, -0.42], handR: [0.1, 1.9, 0.36] }),
}
/** Moves the rider of the scene, or a ghost, and their board to where a ride says they are. */
export function makeRider(game, ghost) {
  const body = makeFigure(poses), person = ghost?.person ?? game.objects.get('rider'), board = ghost?.board ?? game.objects.get('board'), shares = {}
  const wear = () => ghost || game.setAnimation('rider', { clip: -1, keys: body.keys, playing: true, loop: true, time: 0, duration: 2 })
  wear()
  const m = new THREE.Matrix4(), x = new THREE.Vector3(), z = new THREE.Vector3(), roll = new THREE.Quaternion(), lean = new THREE.Quaternion(), turn = new THREE.Quaternion(), along = new THREE.Vector3(0, 0, 1), sideways = new THREE.Vector3(1, 0, 0), lift = new THREE.Vector3()
  const off = { time: 0, axis: new THREE.Vector3(1, 0, 0), turn: new THREE.Quaternion() }
  let beat = 0, rolled = 0, bank = 0
  const rider = {
    body, board, person,
    /** The pose has to be given again after the scene was changed. */
    wear,
    show(on) {
      person.visible = board.visible = on
    },
    /** 1 when the race is won. */
    joy: 0,
    /** A fall begins. */
    fall() {
      off.time = 0
      off.axis.set(0.6 + Math.random(), 0.3, Math.random() - 0.5).normalize()
      off.turn.copy(board.quaternion)
    },
    draw(dt, ride) {
      beat += dt
      const { up, yaw, air } = ride, flying = ride.mode === 'air' ? 1 : 0
      z.set(-Math.sin(yaw), 0, -Math.cos(yaw)).addScaledVector(up, -(-Math.sin(yaw) * up.x - Math.cos(yaw) * up.z)).normalize()
      x.crossVectors(up, z)
      board.quaternion.setFromRotationMatrix(m.makeBasis(x, up, z))
      if (ride.mode === 'down') return tumble(dt, ride)
      // The board stands on its edge in a bend, and the body leans into it.
      const way = ride.fakie ? -1 : 1, edge = ride.edge * way, speed = ride.speed
      bank += (clamp(edge * Math.min(1, speed / 11) * 0.62 + (flying ? 0 : ride.brake * -0.42 * Math.min(1, speed / 5)) * 1, -0.75, 0.75) * (1 - flying * 0.8) - bank) * Math.min(1, dt * 12)
      rolled = bank * 0.72
      roll.setFromAxisAngle(along, rolled)
      if (flying && air.flip) roll.premultiply(turn.setFromAxisAngle(sideways, -air.flip * way))
      lift.set(0, Math.abs(Math.sin(rolled)) * 0.12, 0)
      if (flying && air.flip) {
        // A flip turns about the hips.
        lift.set(0, 0.62, 0).sub(x.set(0, 0.62, 0).applyQuaternion(turn))
      }
      lift.applyQuaternion(board.quaternion)
      board.quaternion.multiply(roll)
      board.position.copy(ride.position).add(lift)
      person.quaternion.copy(board.quaternion)
      person.position.copy(board.position).add(x.set(0, 0.047, 0).applyQuaternion(board.quaternion))
      lean.setFromAxisAngle(along, bank * 0.34)
      const hard = Math.min(1, Math.abs(bank) / 0.45) * (1 - flying), grab = flying && air.holding ? 1 : 0
      shares.toe = bank < 0 ? hard * (1 - ride.brake) : 0
      shares.heel = bank > 0 ? hard : 0
      shares.brake = ride.brake * (1 - flying) * (bank < 0 ? 1.4 : 0.6)
      shares.tuck = ride.tuck * (1 - hard) * 1.4
      shares.crouch = ride.crouch * 2.2 * (1 - flying)
      shares.air = flying * (1 - grab) * 1.5
      shares.grab = grab * 2
      shares.cheer = rider.joy * 2 * (1 - flying)
      const still = ride.mode === 'still' ? 1 : 0
      shares.wait = still * (1 - rider.joy) * 2
      shares.glide = Math.max(0.04, 1 - hard - ride.tuck - ride.crouch - flying * 2 - still - rider.joy)
      body.hold(dt, shares, flying ? 11 : 10, 0, (goal) => {
        const w = still ? 0.012 : 0.02 + Math.min(0.03, speed * 0.0014)
        goal.handL[1] += Math.sin(beat * 3.3) * w * 1.3
        goal.handR[1] += Math.sin(beat * 2.9 + 1) * w * 1.3
        goal.hips[1] += Math.sin(beat * (still ? 1.7 : 9.7)) * w * 0.4 - Math.min(0.16, (ride.press ?? 0))
        if (ride.fakie) goal.head[1] += 1.5
        // Shoulders start a turn in the air before the board follows.
        if (flying) goal.back[1] += clamp(air.rate * 0.09, -0.6, 0.6)
      })
      body.solve(lean)
      ghost?.bend(body)
    },
  }
  const spin = new THREE.Quaternion()
  function tumble(dt, ride) {
    off.time += dt
    const slow = Math.exp(-off.time * 1.5), pace = Math.min(1, ride.speed / 7)
    off.turn.premultiply(spin.setFromAxisAngle(off.axis, dt * 9 * slow * pace))
    // In the end somebody sits in the snow.
    const rest = clamp((off.time - 0.9) * 1.6, 0, 1)
    turn.copy(board.quaternion).multiply(roll.setFromAxisAngle(along, 0.42))
    off.turn.slerp(turn, Math.min(1, dt * 7 * rest))
    board.quaternion.copy(off.turn)
    person.quaternion.copy(off.turn)
    board.position.copy(ride.position)
    board.position.y += 0.5 * (1 - rest) * Math.min(1, off.time * 6) + 0.1 * rest
    person.position.copy(board.position).add(x.set(0, 0.047, 0).applyQuaternion(board.quaternion))
    body.hold(dt, { heel: rest * 2, grab: 1 - rest, air: 0.6 * (1 - rest) }, 7, 0, (goal) => {
      goal.hips[1] -= 0.22 * rest
      goal.hips[0] -= 0.22 * rest
    })
    body.solve(undefined, (1 - rest) * 0.35 * Math.min(1, off.time * 5), beat)
    ghost?.bend(body)
  }
  return rider
}
