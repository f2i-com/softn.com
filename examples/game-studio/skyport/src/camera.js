// Looks from the side, ahead of where the courier goes, and from further away on a high screen.
import * as THREE from 'three'

const { abs, exp, max, min } = Math, p = new THREE.Vector3()
export function makeCamera(game) {
  let x = 0, y = 2, far = 18, ahead = 0, way = 0, part = { x: 0, y: 0, small: 1 }
  const wide = () => 2 * Math.tan((game.camera.fov * Math.PI) / 360)
  /** Where the middle of the free part of the screen is, and how small that part is. */
  const parting = ({ left = 0, right = 0, top = 0, foot = 0 } = {}) => ({ x: (left - right) / 2, y: (foot - top) / 2, small: max(0.42, min(1 - (left + right) * 0.75, 1 - (top + foot) * 0.75)) })
  const camera = {
    /** Shaken by a hard landing. */
    shake: 0,
    /** From how far one sees ten metres of height, and enough of the way on a narrow screen. */
    distance: (aspect) => max(9.8 / wide(), 12.6 / (wide() * aspect)),
    /** Where something is on the page. */
    seen(a, b, c = 0) {
      p.set(a, b, c).project(game.camera)
      return { x: ((p.x + 1) / 2) * window.innerWidth, y: ((1 - p.y) / 2) * window.innerHeight }
    },
    snap(me, aspect, free) {
      ahead = 1.5
      x = me.x + ahead
      y = me.y + 1.9
      part = parting(free)
      far = camera.distance(aspect) / part.small ** 0.6
      way = 0
    },
    /** `free` is the part of the screen without words. With `x` and `y`, something else than the courier is looked at. */
    step(dt, me, aspect, { x: ax, y: ay, much = 1, free } = {}) {
      const ease = (from, to, k) => from + (to - from) * (1 - exp(-dt * k)), narrow = min(1, aspect / 1.4), holds = me.state === 'hang' || me.state === 'climb', next = parting(free)
      for (const k in part) part[k] = ease(part[k], next[k], 3)
      ahead = ease(ahead, holds ? me.face * 0.6 : (me.face * 1.3 + max(-3.2, min(3.2, me.vx * 0.38))) * narrow, abs(me.vx) > 1 || holds ? 2.6 : 1.2)
      way = ease(way, ax === undefined ? 0 : 1, 2)
      x = ax === undefined ? me.x + ahead : ease(x, ax, 2.4)
      // A jump does not move the picture, a climb or a fall does.
      const at = me.y + 1.9, drop = max(0, -me.vy - 5), hold = me.on || me.state !== 'run' ? 0 : max(0, 1.5 - drop * 0.25), off = at - y
      if (ay !== undefined) y = ease(y, ay, 2.4)
      else if (abs(off) > hold) y = ease(y, at - Math.sign(off) * hold, 5 + drop * 1.4)
      far = ease(far, (camera.distance(aspect) * much + min(2.2, max(0, abs(me.vx) - 6) * 0.35)) / part.small ** 0.6, 1.8)
      camera.shake = max(0, camera.shake - dt * 2.2)
      const k = camera.shake ** 2 * 0.22, high = wide() * far, mx = x - part.x * high * aspect, my = y - part.y * high, { camera: c } = game
      c.position.set(mx - 1.2 + (Math.random() - 0.5) * k, my + far * 0.083 + (Math.random() - 0.5) * k, far)
      c.lookAt(mx, my + 0.1, 0)
    },
  }
  return camera
}
