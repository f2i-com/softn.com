import * as THREE from 'three'
import { turnOf } from './route.js'
import { wide } from './routes.js'

const clamp = (v, a, b) => Math.min(b, Math.max(a, v))
/** The car on its road. `route` is the stage it drives. */
export function makeCar(game, valley) {
  const { physics } = game, object = game.objects.get('car'), up = new THREE.Vector3(), nose = new THREE.Vector3(), right = new THREE.Vector3(), quaternion = new THREE.Quaternion(), tilt = new THREE.Quaternion()
  const car = {
    object, up, nose, right, position: object.position, route: null, at: { i: 0, side: 0 }, speed: 0, pace: 0, slip: 0, air: 0, wheels: [], ground: 'road', stuck: 0, landed: 0, velocity: [0, 0, 0], steer: 0, revs: 0, gear: 1, turned: 0,
    /** Put the car on the road, at a place of its stage. */
    place(i, speed = 0) {
      const { route } = car, x = route.between(route.x, i), z = route.between(route.z, i), angle = route.heading[Math.round(i)]
      valley.normal(x, z, up)
      object.position.set(x, valley.height(x, z) + 0.1, z)
      quaternion.setFromAxisAngle(right.set(0, 1, 0), angle)
      tilt.setFromUnitVectors(right.set(0, 1, 0), up)
      object.quaternion.copy(tilt).multiply(quaternion)
      nose.set(0, 0, -1).applyQuaternion(object.quaternion)
      physics.setVelocity('car', [nose.x * speed, nose.y * speed, nose.z * speed])
      physics.setAngularVelocity('car', [0, 0, 0])
      physics.setVehicleInput('car', 0, 0, 0, 0)
      car.at.i = i
      car.at.side = car.stuck = car.air = car.turned = 0
      car.steer = 0
    },
    /** What the car does, before the driver acts on it. */
    read(dt) {
      const state = physics.vehicleState('car'), v = physics.velocity('car')
      if (!state || !v) return
      car.velocity = v
      up.set(0, 1, 0).applyQuaternion(object.quaternion)
      nose.set(0, 0, -1).applyQuaternion(object.quaternion)
      right.set(1, 0, 0).applyQuaternion(object.quaternion)
      car.speed = state.speed
      car.pace = Math.hypot(v[0], v[1], v[2])
      const across = v[0] * right.x + v[1] * right.y + v[2] * right.z
      car.slip = car.pace > 2.5 ? Math.atan2(across, Math.abs(state.speed)) : 0
      car.wheels = state.wheels
      const down = state.wheels.filter((w) => w.support !== undefined).length
      car.landed = 0
      if (down === 0) car.air += dt
      else {
        if (car.air > 0.28) car.landed = car.air
        car.air = 0
      }
      car.down = down
      car.route.find(object.position.x, object.position.z, car.at.i, car.at)
      const off = Math.abs(car.at.side)
      car.ground = off < wide / 2 ? 'road' : off < wide / 2 + 2 ? 'edge' : 'sand'
      // Sand holds less and drags more.
      physics.setVehicleGrip('car', car.ground === 'road' ? 1 : car.ground === 'edge' ? 0.86 : 0.7)
      car.turned = up.y < 0.35 && car.pace < 4 ? car.turned + dt : 0
      car.gear = Math.min(6, 1 + Math.floor(Math.abs(car.speed) / 6.6))
      const low = (car.gear - 1) * 6.6
      car.revs = clamp(0.32 + (0.62 * (Math.abs(car.speed) - low * 0.72)) / (6.6 + low * 0.28), 0.18, 1)
    },
    /** `drive` and `steer` from -1 to 1, the brakes from 0 to 1. */
    drive(dt, drive, steer, brake, hand) {
      // Full lock belongs to a slow car. A fast one needs a little, and turns into its slide by itself.
      const most = clamp(1.12 - Math.abs(car.speed) * 0.021, 0.3, 1), goal = clamp(steer * most + clamp(car.slip, -0.6, 0.6) * (Math.abs(car.speed) > 5 ? 0.75 : 0), -1, 1)
      car.steer += clamp(goal - car.steer, -dt * 5.5, dt * 5.5)
      let throttle = drive, stop = brake
      // Back is the brake while the car still rolls forward.
      if (drive < 0 && car.speed > 1.5) [throttle, stop] = [0, Math.max(brake, -drive)]
      else if (drive > 0 && car.speed < -1.5) [throttle, stop] = [0, drive]
      const engine = clamp(1.25 - Math.max(0, car.speed) * 0.012, 0.6, 1.2)
      physics.setVehicleInput('car', clamp(throttle * (throttle < 0 ? 0.55 : engine), -1, 1), car.steer, stop, hand)
      car.throttle = throttle
      car.braking = stop
      if (car.ground === 'sand' && car.down) {
        const [x, y, z] = car.velocity, drag = Math.max(0, 1 - dt * 0.24)
        physics.setVelocity('car', [x * drag, y, z * drag])
      }
      if (car.down) {
        // The driver works against a spin.
        const spin = physics.angularVelocity('car')
        if (spin) physics.setAngularVelocity('car', [spin[0], spin[1] * (1 - Math.min(1, dt * (hand ? 0.3 : 1.7 * clamp((Math.abs(car.slip) - 0.35) * 3, 0.15, 1.6)))), spin[2]])
      }
      // It comes down on its wheels, and does not roll over in a bend.
      valley.normal(object.position.x + nose.x * 3, object.position.z + nose.z * 3, right)
      right.crossVectors(up, right)
      const lean = right.length(), spin = lean > (car.down ? 0.22 : 0.03) && up.y > 0.1 && physics.angularVelocity('car')
      if (spin) {
        const push = car.down ? 9 * dt : 0, ease = car.down ? 0 : dt * 3
        physics.setAngularVelocity('car', [spin[0] + right.x * push + (right.x * 2.2 - spin[0]) * ease, spin[1] * (1 - ease / 3), spin[2] + right.z * push + (right.z * 2.2 - spin[2]) * ease])
      }
    },
    /** What a good driver would do here. */
    pilot(out) {
      const { route, at } = car, v = Math.max(0, car.speed), ahead = at.i + (5 + v * 0.42) / route.step
      const tx = route.between(route.x, ahead) - object.position.x, tz = route.between(route.z, ahead) - object.position.z
      const angle = turnOf(Math.atan2(-nose.x, -nose.z), Math.atan2(-tx, -tz)), goal = route.between(route.pace, at.i + (v * 0.25) / route.step) * (out.haste ?? 1)
      out.steer = clamp(-angle * 2.4, -1, 1)
      out.drive = v < goal - 0.6 ? 1 : v < goal + 0.8 ? 0.35 : 0
      out.brake = v > goal + 1.5 ? clamp((v - goal) * 0.22, 0, 1) : 0
      return out
    },
  }
  return car
}
