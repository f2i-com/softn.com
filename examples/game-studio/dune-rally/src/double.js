import * as THREE from 'three'
import { hubs } from './hubs.js'

const vertex = `
varying vec3 vN;
varying vec3 vV;
varying float vY;
void main() {
  vec4 p=modelViewMatrix*vec4(position,1.);
  vN=normalize(normalMatrix*normal);
  vV=-p.xyz;
  vY=(modelMatrix*vec4(position,1.)).y;
  gl_Position=projectionMatrix*p;
}`
const fragment = `
varying vec3 vN;
varying vec3 vV;
varying float vY;
uniform float solid;
void main() {
  float far=length(vV), rim=pow(1.-min(1.,abs(dot(normalize(vN),vV/far))),1.7);
  gl_FragColor=vec4(vec3(.55,.92,1.)*(.35+1.1*rim),(.10+.75*rim)*solid*smoothstep(3.,9.,far));
  #include <colorspace_fragment>
}`
/** A second car that drives what has been written down before: the ghost, and the car of a replay. */
export function makeDouble(game) {
  const root = new THREE.Group(), wheels = [], parts = [], ghostly = new THREE.ShaderMaterial({ vertexShader: vertex, fragmentShader: fragment, uniforms: { solid: { value: 1 } }, transparent: true, depthWrite: false })
  function fill(made) {
    const copyOf = (id) => {
      const copy = made.copy(id)
      for (const part of copy.children) parts.push([part, part.material])
      return copy
    }
    root.add(copyOf('car'))
    hubs.forEach((at, i) => {
      const wheel = new THREE.Group(), spun = copyOf('wheel-0')
      if (i % 2 === 0) spun.rotation.y = Math.PI
      wheel.add(spun)
      wheel.position.set(...at)
      wheels.push(wheel)
      root.add(wheel)
    })
  }
  root.visible = false
  game.scene.add(root)
  const a = new THREE.Quaternion(), b = new THREE.Quaternion(), double = {
    object: root, wheels, speed: 0, fill,
    /** Show it as a ghost or as a real car, or not at all. */
    wear(kind) {
      root.visible = !!kind
      if (!kind || double.kind === kind) return
      if (parts.length) double.kind = kind
      for (const [part, own] of parts) {
        part.material = kind === 'ghost' ? ghostly : own
        part.castShadow = part.receiveShadow = kind !== 'ghost'
        part.renderOrder = kind === 'ghost' ? 4 : 0
      }
    },
    /** Where the car of `tape` was after so many seconds. */
    follow(tape, seconds) {
      const { rows, every } = tape, at = Math.min(rows.length - 1.001, Math.max(0, seconds / every)), i = Math.floor(at), t = at - i, p = rows[i], q = rows[i + 1]
      if (!q) return false
      root.position.set(p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t, p[2] + (q[2] - p[2]) * t)
      a.set(p[3], p[4], p[5], p[6])
      b.set(q[3], q[4], q[5], q[6])
      root.quaternion.copy(a.slerp(b, t).normalize())
      double.speed = Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]) / every
      for (const w of wheels) w.rotation.x = -(seconds * double.speed) / 0.33 % 6.283
      return seconds < (rows.length - 1) * every
    },
  }
  return double
}

/** Writes down where the car is, some times a second. */
export function makeTape(every = 0.1) {
  let wait = 0
  const tape = {
    rows: [], every,
    note(dt, object) {
      wait -= dt
      if (wait > 0) return
      wait += every
      const { position: p, quaternion: q } = object
      tape.rows.push([p.x, p.y, p.z, q.x, q.y, q.z, q.w])
    },
  }
  return tape
}
/** A tape as whole numbers, five a second, for the storage. */
export const pack = ({ rows }) => rows.filter((_, i) => i % 2 === 0).map((r) => r.map((v, k) => Math.round(v * (k < 3 ? 50 : 1000)))).flat()
export function unpack(list) {
  if (!Array.isArray(list) || list.length < 14 || list.length > 20000 || !list.every(Number.isFinite)) return
  const rows = []
  for (let i = 0; i + 6 < list.length; i += 7) rows.push(list.slice(i, i + 7).map((v, k) => v / (k < 3 ? 50 : 1000)))
  return { rows, every: 0.2 }
}
