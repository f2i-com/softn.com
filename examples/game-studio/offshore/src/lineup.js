import { gravity } from './ride.js'

const clamp = (v, a, b) => Math.min(b, Math.max(a, v))

/** Lying on the board and paddling for a wave, until the surfer stands up or the wave is gone. */
export function makeLineup(ride) {
  const { wave } = ride,
    { u } = wave
  const line = {
    z: 0, swim: 0, arms: 0, time: 0, s: 1, state: 'wait', tired: 0,
    /** Seconds until the wave is here. */
    wait: 0,
    begin(x, seconds) {
      Object.assign(line, { z: 0, swim: 0, arms: 0, time: 0, s: 1, state: 'wait', wait: seconds })
      ride.mode = 'lineup'
      ride.x = x
      ride.turn = -Math.PI / 2
      ride.turning = ride.bank = ride.vx = ride.va = ride.tube = ride.stall = ride.pump = 0
      ride.balance = 1
      ride.covered = false
      ride.speed = 0
      ride.weight.set(0, gravity, 0)
      ride.lean.identity()
      ride.events.length = 0
      ride.s = 0.95
      u.front.value = -seconds * u.pace.value - 4
    },
    step(dt, paddle) {
      line.time += dt
      line.arms += (paddle - line.arms) * Math.min(1, dt * 5)
      const { x } = ride,
        tall = wave.tall(x),
        rel = line.z - u.front.value - wave.bend(x)
      const flat = wave.reach(0.93, x)
      line.wait = Math.max(0, (rel - flat * 0.7) / u.pace.value)
      line.swim += (paddle * 2.5 - line.swim) * dt * (line.swim > 2.6 ? 0.12 : 1.3)
      if (rel > flat) {
        // Open water in front of the wave.
        ride.position.set(x, wave.sea(x, line.z) + 0.03, line.z)
        ride.ahead.set(0, 0, 1)
        ride.up.set(0, 1, 0)
        ride.left.set(1, 0, 0)
        ride.velocity.set(0, 0, line.swim)
        ride.tall = tall
        ride.height = 0
        ride.phase = wave.phase(x)
      } else {
        const front = wave.columnAt(x, rel)
        if (front > 0.555) {
          line.s = ride.s = front
          ride.rest()
          // The slope takes the board along.
          const steep = clamp(ride.steepness, 0, 0.95)
          line.swim += gravity * steep * Math.sqrt(1 - steep * steep) * 1.15 * dt
          if (line.swim > u.pace.value - 2.3) line.state = 'caught'
          if (line.state === 'caught') {
            // Now the wave carries the board and only slowly gets away under it.
            line.swim = Math.min(line.swim, u.pace.value + 0.9)
            line.tired += dt
          } else line.state = 'lift'
          ride.velocity.set(0, 0, line.swim)
        } else {
          line.state = ride.phase > -0.85 && line.state === 'caught' ? 'pitched' : 'missed'
          ride.position.y = Math.max(ride.position.y - 2 * dt, wave.over(x, line.z) + 0.03)
          ride.position.z = line.z
          ride.ahead.lerp(level, Math.min(1, dt * 3)).normalize()
          ride.left.set(1, 0, 0)
          ride.up.crossVectors(ride.ahead, ride.left).normalize()
        }
      }
      line.z += line.swim * dt
      return line.state
    },
    /** How good the moment is to stand up, from 0 to 1. The best is high on the face, before it is too late. */
    moment() {
      if (line.state !== 'caught') return 0
      const h = ride.height
      return clamp(1.12 - Math.abs(h - 0.32) / 0.3, 0.05, 1)
    },
    stand() {
      const quality = line.moment()
      ride.begin(ride.x, Math.max(0.585, ride.s), 3.4 + 2.6 * quality + u.pace.value * 0.12)
      return quality
    },
  }
  const level = ride.ahead.clone().set(0, 0, 1)
  return line
}
