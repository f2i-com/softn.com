import * as THREE from 'three'
import { ways } from './hall.js'

const p = new THREE.Vector3(), a = new THREE.Vector3(), quarter = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2)
/** The camera over the hall. All belts, chutes and cages are always in the picture; an upright screen sees the hall from its right end. */
export function makeCamera(game) {
  const cam = { side: false, clock: 0, shake: 0, high: 0.94 }
  /** Everything that must be seen, as [x, height, z]. */
  const corners = (hall) => {
    const list = []
    for (const o of hall.cells) list.push([o.x - 1, 1, o.z - 1], [o.x + 1, 1, o.z + 1], [o.x - 1, 1, o.z + 1], [o.x + 1, 1, o.z - 1])
    for (const o of hall.docks) {
      const [x, z] = o.cage
      for (const [i, j] of [[-0.8, -0.8], [0.8, 0.8], [-0.8, 0.8], [0.8, -0.8]]) list.push([x + i, 0, z + j], [x + i, 1.4, z + j])
      for (const k of o.sign ? [-0.75, 0.75] : []) list.push([o.sign[0] + (cam.side ? 0 : k), 2.7, o.sign[1] + (cam.side ? k : 0)])
    }
    for (const { x, z, dir } of hall.feeds) for (const k of [-0.75, 0.75]) list.push([x - ways[dir][0] * 0.5 + (cam.side ? 0 : k), 2.9, z - ways[dir][1] * 0.5 + (cam.side ? k : 0)])
    return list
  }
  /** Where the camera must be so that all corners are inside the part of the screen that the display leaves free. */
  function fit(hall, wide, t, high, { top, foot, left, right }) {
    const f = [0, -sin(high), -cos(high)], u = [0, cos(high), -sin(high)], list = corners(hall).map(([x, y, z]) => (cam.side ? [-z, y, x] : [x, y, z])).map(([x, y, z]) => [x, y * u[1] + z * u[2], y * f[1] + z * f[2]])
    // The four edges of the picture as slopes, and for each the corner that is furthest out.
    const L = -t * wide * (1 - 2 * left), R = t * wide * (1 - 2 * right), T = t * (1 - 2 * top), B = -t * (1 - 2 * foot), far = (axis, slope, way) => list.reduce((m, c) => Math.max(m, way * (c[axis] - slope * c[2])), -1e9)
    const l = far(0, L, -1), r = far(0, R, 1), h = far(1, T, 1), b = far(1, B, -1), back = Math.max((l + r) / (R - L), (h + b) / (T - B))
    // Middle what is left over.
    const x = (r - R * back - (l + L * back)) / 2, y = (h - T * back - (b + B * back)) / 2
    return { x: x, y: y, back }
  }
  cam.step = (dt, { hall, soft, free }) => {
    const c = game.camera, t = Math.tan(((c.fov / 2) * Math.PI) / 180), side = c.aspect < 0.85, ease = dt && side === cam.side && cam.hall === hall ? 1 - Math.exp(-dt * 3) : 1
    cam.side = side
    cam.hall = hall
    cam.clock += dt
    const high = side ? 1.02 : soft ? 0.8 : 0.87, { x, y, back } = fit(hall, c.aspect, t, high, free)
    // From the axes of the camera back to those of the hall.
    a.set(x, 0, 0).addScaledVector(p.set(0, cos(high), -sin(high)), y).addScaledVector(p.set(0, sin(high), cos(high)), back)
    if (side) a.applyQuaternion(quarter)
    cam.at ??= a.clone()
    cam.at.lerp(a, ease)
    cam.shake = Math.max(0, cam.shake - dt * 3)
    c.position.copy(cam.at)
    c.position.y += sin(cam.clock * 55) * cam.shake * 0.04
    cam.high += (high - cam.high) * ease
    c.lookAt(p.set(0, -sin(cam.high), -cos(cam.high)).applyAxisAngle(up, side ? Math.PI / 2 : 0).add(c.position))
    cam.far = c.position.y / sin(high)
    game.setLens?.({ focusDistance: Math.round(cam.far * 20) / 20 })
  }
  /** The place on the belts under a point of the screen, from -1 to 1 both ways. */
  const ray = new THREE.Raycaster(), hit = new THREE.Vector3(), plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -1)
  cam.under = (x, y) => {
    game.camera.updateMatrixWorld()
    ray.setFromCamera(new THREE.Vector2(x, y), game.camera)
    return ray.ray.intersectPlane(plane, hit)
  }
  /** Where something of the hall is on the screen. */
  cam.seen = (x, y, z) => {
    game.camera.updateMatrixWorld()
    hit.set(x, y, z).project(game.camera)
    return { x: Math.round((hit.x + 1) * 0.5 * window.innerWidth), y: Math.round((1 - hit.y) * 0.5 * window.innerHeight) }
  }
  /** How many metres of the hall so many points of the screen are. */
  cam.metres = (points) => (points / window.innerHeight) * 2 * cam.far * Math.tan((game.camera.fov * Math.PI) / 360)
  return cam
}
const { cos, sin } = Math, up = new THREE.Vector3(0, 1, 0)
