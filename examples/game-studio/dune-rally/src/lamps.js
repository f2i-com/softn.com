import * as THREE from 'three'

// Where the lamps are on the car. The first six look ahead, the last two back.
const places = [[-0.63, 0.72, -1.99, 0.42], [0.63, 0.72, -1.99, 0.42], [-0.34, 0.98, -1.74, 0.5], [-0.115, 0.98, -1.76, 0.5], [0.115, 0.98, -1.76, 0.5], [0.34, 0.98, -1.74, 0.5], [-0.6, 0.84, 2.07, 0.34], [0.6, 0.84, 2.07, 0.34]]
const vertex = `
attribute vec4 spot;
uniform vec2 power;
varying vec2 vCorner;
varying vec4 vGlow;
void main() {
  bool back=spot.z>0.;
  vec3 place=(modelMatrix*vec4(spot.xyz,1.)).xyz, way=normalize(mat3(modelMatrix)*vec3(0.,0.,back ? 1. : -1.));
  float seen=dot(normalize(cameraPosition-place),way), on=back ? power.y : power.x;
  vec4 at=viewMatrix*vec4(place,1.);
  vCorner=position.xy*2.;
  vGlow=vec4(back ? vec3(1.,.07,.03) : vec3(1.,.90,.72),on*smoothstep(-.05,.65,seen));
  at.xy+=vCorner*spot.w*(.7+.8*smoothstep(4.,40.,-at.z));
  at.z+=.12;
  gl_Position=vGlow.a>.01 ? projectionMatrix*at : vec4(0.,0.,-9.,1.);
}`
const fragment = `
varying vec2 vCorner;
varying vec4 vGlow;
void main() {
  float r=length(vCorner), a=max(0.,1.-r);
  float ray=pow(max(0.,1.-abs(vCorner.y)*7.),2.)*a*.25;
  gl_FragColor=vec4(vGlow.rgb*vGlow.a*(a*a*a*1.1+smoothstep(.22,.06,r)*2.4+ray),1.);
}`
/** The lamps glow for who looks into them, and light the ground ahead. */
export function makeLamps(game, object, grounds) {
  const geometry = new THREE.InstancedBufferGeometry(), power = { value: new THREE.Vector2(0, 0) }
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0]), 3))
  geometry.setIndex([0, 1, 2, 0, 2, 3])
  geometry.setAttribute('spot', new THREE.InstancedBufferAttribute(new Float32Array(places.flat()), 4))
  geometry.instanceCount = places.length
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e5)
  const mesh = new THREE.Mesh(geometry, new THREE.ShaderMaterial({ vertexShader: vertex, fragmentShader: fragment, uniforms: { power }, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }))
  mesh.frustumCulled = mesh.castShadow = mesh.receiveShadow = false
  mesh.renderOrder = 7
  game.scene.add(mesh)
  const at = { value: new THREE.Vector4() }, way = { value: new THREE.Vector3(0, 0, -1) }
  for (const material of grounds) Object.assign(material.uniforms, { lampAt: at, lampWay: way })
  return {
    /** `from` is the car that is seen. */
    draw(from, bright, braking) {
      mesh.position.copy(from.position)
      mesh.quaternion.copy(from.quaternion)
      mesh.updateMatrixWorld()
      power.value.set(bright * 0.85, bright * 0.22 + braking * 0.75)
      way.value.set(0, -0.1, -1).normalize().applyQuaternion(from.quaternion)
      const p = at.value.copy(from.position).addScaledVector(way.value, 1.4)
      at.value.set(p.x, p.y + 0.95, p.z, bright * 5)
    },
  }
}
