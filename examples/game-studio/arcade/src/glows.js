import * as THREE from 'three'
import { quad, show } from './additive.js'

/** The light around lamps, as the air shows it. `list` has x, y, z, size, and colour. */
export function makeGlows(game, count) {
  const g = quad(), at = new THREE.InstancedBufferAttribute(new Float32Array(count * 4), 4), tone = new THREE.InstancedBufferAttribute(new Float32Array(count * 3), 3)
  at.setUsage(THREE.DynamicDrawUsage)
  tone.setUsage(THREE.DynamicDrawUsage)
  g.setAttribute('at', at)
  g.setAttribute('tone', tone)
  g.instanceCount = count
  const mesh = show(game, g, {}, `
attribute vec4 at; attribute vec3 tone;
varying vec2 vAt; varying vec3 vTone;
void main() {
  vec4 seen=viewMatrix*vec4(at.xyz,1.);
  float deep=-seen.z;
  seen.xy+=position.xy*at.w*(1.+deep*.012);
  // Towards the camera, so that the lamp itself does not cut it.
  seen.xyz*=1.-min(.5,.9/max(deep,1.));
  vAt=position.xy*2.; vTone=tone*smoothstep(.6,3.,deep);
  gl_Position=projectionMatrix*seen;
}`, `
varying vec2 vAt; varying vec3 vTone;
void main() {
  float r=length(vAt);
  if(r>1.)discard;
  float a=pow(max(0.,1.-r),3.)*.55+exp(-r*r*90.)*.9;
  gl_FragColor=vec4(vTone*a,a);
}`, 7)
  let next = 0
  return {
    mesh,
    begin() {
      next = 0
    },
    add(x, y, z, size, r, g_, b) {
      if (next >= count) return
      at.array.set([x, y, z, size], next * 4)
      tone.array.set([r, g_, b], next * 3)
      next++
    },
    done() {
      for (let i = next; i < count; i++) at.array[i * 4 + 3] = 0
      at.needsUpdate = tone.needsUpdate = true
      mesh.visible = next > 0
    },
  }
}
