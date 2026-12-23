import * as THREE from 'three'

const vertex = `
uniform vec3 eye, drift;
uniform float tall;
attribute float size;
varying float vSeen;
void main() {
  // The same flakes fall around the camera wherever it goes.
  const vec3 room=vec3(34.,20.,34.);
  vec3 own=position*room+drift*(.7+.6*size)+vec3(sin(drift.y*.9+position.x*50.),0.,cos(drift.y*.8+position.z*50.))*.4;
  vec3 at=eye+mod(own-eye,room)-room*.5;
  vec4 seen=viewMatrix*vec4(at,1.);
  float far=-seen.z;
  gl_Position=projectionMatrix*seen;
  gl_PointSize=clamp(tall*(.014+.016*size)/max(.3,far),1.,14.);
  vSeen=smoothstep(.5,2.,far)*smoothstep(17.,9.,far);
}`
const fragment = `
uniform vec3 tone;
uniform float thick;
varying float vSeen;
void main() {
  float r=length(gl_PointCoord-.5)*2.;
  gl_FragColor=vec4(tone,smoothstep(1.,.2,r)*vSeen*thick);
  #include <colorspace_fragment>
}`
/** Flakes in the air around the camera. */
export function makeSnowfall(game, count = 1400) {
  let seed = 5
  const random = () => ((seed = (seed * 48271) % 2147483647) - 1) / 2147483646, geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(Array.from({ length: count * 3 }, random), 3))
  geometry.setAttribute('size', new THREE.Float32BufferAttribute(Array.from({ length: count }, random), 1))
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e5)
  const values = { eye: { value: new THREE.Vector3() }, drift: { value: new THREE.Vector3() }, tall: { value: 900 }, tone: { value: new THREE.Color('#fff') }, thick: { value: 0 } }
  const mesh = new THREE.Points(geometry, new THREE.ShaderMaterial({ vertexShader: vertex, fragmentShader: fragment, uniforms: values, transparent: true, depthWrite: false }))
  mesh.frustumCulled = false
  mesh.renderOrder = 7
  game.scene.add(mesh)
  return {
    mesh,
    show(thick, tone) {
      values.thick.value = thick
      values.tone.value.set(tone)
      mesh.visible = thick > 0
    },
    step(dt) {
      if (!mesh.visible) return
      values.eye.value.copy(game.camera.position)
      const { value: d } = values.drift
      d.x += dt * 0.9
      d.y -= dt * 1.35
      d.z += dt * 0.35
      values.tall.value = window.innerHeight / Math.tan((game.camera.fov * Math.PI) / 360)
    },
  }
}
