import * as THREE from 'three'

const vertex = `
attribute vec2 made;
varying vec3 vMark;
varying float vFar;
uniform float time;
void main() {
  vec4 seen=viewMatrix*vec4(position,1.);
  vFar=-seen.z;
  vMark=vec3(uv,made.y*(1.-smoothstep(28.,40.,time-made.x)));
  gl_Position=vMark.z>.01 ? projectionMatrix*seen : vec4(0.,0.,-9.,1.);
}`
const fragment = (look) => `
varying vec3 vMark;
varying float vFar;
uniform vec3 tone;
void main() {
  float x=vMark.x*2.-1.;
  vec4 mark=vec4(tone,1.);
  ${look}
  gl_FragColor=vec4(mark.rgb,mark.a*vMark.z*(1.-smoothstep(60.,150.,vFar)));
  #include <colorspace_fragment>
}`
/** The pattern of a tyre, for makeMarks. */
export const tread = 'mark.a=(.62+.38*smoothstep(-.2,.2,sin(vMark.y*46.+abs(x)*2.2)*(1.-smoothstep(12.,30.,vFar))))*smoothstep(1.,.62,abs(x));'
/**
 * What wheels or boards leave on the ground: `count` short pieces, the oldest goes first.
 * `look` changes `mark`, its colour and how solid it is, from `x`, which is -1 to 1 across it.
 */
export function makeMarks(game, ground, { count = 360, tone = '#4a2f20', look = tread } = {}) {
  const geometry = new THREE.BufferGeometry(), place = new THREE.BufferAttribute(new Float32Array(count * 12), 3), made = new THREE.BufferAttribute(new Float32Array(count * 8).fill(-99), 2)
  const uv = new Float32Array(count * 8), index = new Uint16Array(count * 6), values = { time: { value: 0 }, tone: { value: new THREE.Color(tone) } }
  for (let i = 0; i < count; i++) {
    uv.set([0, 0, 1, 0, 0, 1, 1, 1], i * 8)
    index.set([0, 1, 2, 2, 1, 3].map((k) => i * 4 + k), i * 6)
  }
  geometry.setAttribute('position', place)
  geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2))
  geometry.setAttribute('made', made)
  geometry.setIndex(new THREE.BufferAttribute(index, 1))
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e5)
  const mesh = new THREE.Mesh(geometry, new THREE.ShaderMaterial({ vertexShader: vertex, fragmentShader: fragment(look), uniforms: values, transparent: true, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }))
  mesh.frustumCulled = mesh.castShadow = mesh.receiveShadow = false
  mesh.renderOrder = 2
  game.scene.add(mesh)
  let next = 0
  const last = {}, fresh = []
  return {
    mesh,
    values,
    /** A wheel is at x and z and rolls the way of `fx`, `fz`. */
    roll(wheel, x, z, fx, fz, deep, half = 0.13) {
      const from = last[wheel]
      if (from && Math.hypot(x - from[0], z - from[1]) < 0.75) return
      const row = [[x - fz * half, z + fx * half], [x + fz * half, z - fx * half]].flatMap(([a, b]) => [a, ground.height(a, b) + 0.018, b])
      last[wheel] = [x, z, row, deep]
      if (!from || Math.hypot(x - from[0], z - from[1]) > 2.4) return
      place.array.set(from[2], next * 12)
      place.array.set(row, next * 12 + 6)
      made.array.set([values.time.value, from[3], values.time.value, from[3], values.time.value, deep, values.time.value, deep], next * 8)
      fresh.push(next)
      next = (next + 1) % count
    },
    lift(wheel) {
      last[wheel] = undefined
    },
    step(dt) {
      values.time.value += dt
      if (!fresh.length) return
      for (const [b, size] of [[place, 12], [made, 8]]) {
        b.clearUpdateRanges()
        for (const i of fresh) b.addUpdateRange(i * size, size)
        b.needsUpdate = true
      }
      fresh.length = 0
    },
    clear() {
      made.array.fill(-99)
      for (const k in last) last[k] = undefined
      made.clearUpdateRanges()
      made.needsUpdate = true
    },
  }
}
