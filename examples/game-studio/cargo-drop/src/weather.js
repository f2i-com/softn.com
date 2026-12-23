import * as THREE from 'three'
import { quad, show } from '../../arcade/src/additive.js'

/** Rain in a box around the camera. A drop that leaves the box comes in again on the other side. */
export function makeRain(game, count = 900) {
  const g = quad(), seeds = new Float32Array(count * 4), uniforms = { time: { value: 0 }, eye: { value: new THREE.Vector3() }, wind: { value: new THREE.Vector2(1.5, 0.6) } }
  for (let i = 0; i < seeds.length; i++) seeds[i] = Math.random()
  g.setAttribute('seed', new THREE.InstancedBufferAttribute(seeds, 4))
  g.instanceCount = count
  const mesh = show(game, g, uniforms, `
uniform float time; uniform vec3 eye; uniform vec2 wind;
attribute vec4 seed;
varying vec2 vAt; varying float vLit;
void main() {
  vec3 room=vec3(26.,18.,26.), fall=vec3(wind.x,-13.-3.*seed.w,wind.y), place=seed.xyz*room+fall*time;
  place=mod(place-eye+room*.5,room)-room*.5+eye;
  vec4 a=viewMatrix*vec4(place,1.), b=viewMatrix*vec4(place-fall*.034,1.);
  vec2 along=normalize(b.xy-a.xy+1e-5), side=vec2(-along.y,along.x);
  float deep=-a.z;
  vec4 seen=mix(a,b,position.y+.5);
  seen.xy+=side*position.x*(.008+.0011*deep);
  vAt=position.xy*2.;
  // Under the lamps it shines, near the lens and far away it does not.
  vLit=smoothstep(.8,3.,deep)*(1.-smoothstep(9.,14.,deep))*smoothstep(-2.6,-1.,place.y);
  gl_Position=projectionMatrix*seen;
}`, `
varying vec2 vAt; varying float vLit;
void main() {
  float a=(1.-vAt.x*vAt.x)*(1.-vAt.y*vAt.y)*vLit*.34;
  if(a<.004)discard;
  gl_FragColor=vec4(vec3(.78,.84,.95)*a,a);
}`, 8)
  return {
    mesh,
    step(dt, on, gust) {
      mesh.visible = on
      if (!on) return
      uniforms.time.value += dt
      uniforms.eye.value.copy(game.camera.position)
      uniforms.wind.value.x = 1.2 + gust * 2.2
    },
  }
}
/** Marks that help the driver: the place where the load belongs, and a frame below it where it would land. */
export function makeGuides(game) {
  const vertexShader = 'varying vec3 vAt, vN; void main(){ vAt=position; vN=normal; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }'
  const make = (geometry, uniforms, fragmentShader, more) => {
    const mesh = new THREE.Mesh(geometry, new THREE.ShaderMaterial({ uniforms, vertexShader, fragmentShader, transparent: true, depthWrite: false, side: THREE.DoubleSide, ...more }))
    mesh.castShadow = mesh.receiveShadow = false
    mesh.renderOrder = 5
    mesh.visible = false
    game.scene.add(mesh)
    return mesh
  }
  const place = { size: { value: new THREE.Vector3(6.06, 2.59, 2.44) }, time: { value: 0 }, tone: { value: new THREE.Color('#ffce1f') } }, frame = { size: place.size, tone: { value: new THREE.Color('#ffffff') }, strong: { value: 1 } }
  const target = make(new THREE.BoxGeometry(1, 1, 1), place, `
uniform vec3 size, tone; uniform float time;
varying vec3 vAt, vN;
void main() {
  vec3 far=(.5-abs(vAt))*size, n=abs(vN);
  float a=n.x>.5 ? min(far.y,far.z) : n.y>.5 ? min(far.x,far.z) : min(far.x,far.y);
  float px=fwidth(a)+1e-4, line=1.-smoothstep(.05-px,.05+px,a), wave=fract((vAt.y+.5)*.9-time*.55), band=smoothstep(.75,1.,wave)*.22;
  gl_FragColor=vec4(tone,(line*.85+.07+band*(1.-n.y))*(.8+.2*sin(time*5.)));
  #include <colorspace_fragment>
}`, { depthTest: false })
  const land = make(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), frame, `
uniform vec3 size, tone; uniform float strong;
varying vec3 vAt, vN;
void main() {
  vec2 far=(.5-abs(vAt.xz))*size.xz; float a=min(far.x,far.y), px=fwidth(a)+1e-4;
  float line=1.-smoothstep(.07-px,.07+px,a);
  // Only the corners and the middle of each side are drawn.
  vec2 at=abs(vAt.xz)*size.xz; float part=max(step(size.x*.5-.8,at.x)*step(size.z*.5-.8,at.y),max(step(at.x,.4),step(at.y,.3)));
  gl_FragColor=vec4(tone,line*part*strong*.95+.05*strong);
  #include <colorspace_fragment>
}`, { polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8 })
  return { target, land, frame, step: (dt) => (place.time.value += dt) }
}
