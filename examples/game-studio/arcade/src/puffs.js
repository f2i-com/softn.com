import * as THREE from 'three'

const vertex = `
uniform float time;
uniform vec3 wind;
attribute vec4 from, going, look;
varying vec2 vCorner;
varying vec4 vLook;
varying float vDeep;
void main() {
  float t=time-from.w, life=going.w, k=t/life;
  vCorner=position.xy*2.;
  vLook=vec4(0.);
  gl_Position=vec4(0.,0.,-9.,1.);
  if(k>=0. && k<1.) {
    // A stone falls. Dust is stopped by the air, rises and goes with the wind.
    bool hard=look.z>1.;
    float drag=hard ? .25 : 2.3, slowed=(1.-exp(-drag*t))/drag;
    vec3 place=from.xyz+going.xyz*slowed+(hard ? vec3(0.,-4.9*t*t,0.) : wind*(t-slowed)+vec3(0.,.16*t,0.));
    float size=mix(look.x,look.y,hard ? k : sqrt(k)), turn=6.283*look.w+(look.w-.5)*t*1.4;
    vec4 seen=viewMatrix*vec4(place,1.);
    vec2 corner=mat2(cos(turn),sin(turn),-sin(turn),cos(turn))*vCorner;
    seen.xy+=corner*size;
    vDeep=-seen.z;
    // It fades in, thins out as it grows, and is gone before the camera flies through it.
    float solid=hard ? 1. : look.z*smoothstep(0.,.05,k)*(1.-k)*sqrt(1.-k)*smoothstep(.6,3.2,vDeep);
    vLook=vec4(solid,look.w,hard ? 1. : 0.,k);
    gl_Position=projectionMatrix*seen;
    // A cloud is round: where it meets the ground there is no straight cut.
    vec4 nearer=projectionMatrix*(seen+vec4(0.,0.,hard ? 0. : size*.8,0.));
    if(nearer.w>.1)gl_Position.z=nearer.z/nearer.w*gl_Position.w;
    if(solid<.004)gl_Position=vec4(0.,0.,-9.,1.);
  }
}`
const fragment = `
uniform sampler2D grain;
uniform vec3 tone, stones, sunlight, skylight, sunward, haze;
uniform float mist, lit;
varying vec2 vCorner;
varying vec4 vLook;
varying float vDeep;
void main() {
  float r=dot(vCorner,vCorner);
  if(r>1.)discard;
  vec3 toward=normalize((viewMatrix*vec4(sunward,0.)).xyz), n=normalize(vec3(vCorner,sqrt(max(0.,1.-r))+.25));
  float a=1., side=clamp(dot(n,toward)*.5+.5,0.,1.);
  vec3 colour=mix(tone,stones,vLook.z);
  if(vLook.z<.5) {
    vec2 at=vCorner*.17+vLook.y*vec2(7.3,3.1);
    float cloud=texture2D(grain,at+vLook.w*.04).r*.62+texture2D(grain,at*2.9+.4).r*.38;
    a=pow(max(0.,1.-r),1.4)*smoothstep(.26,.80,cloud+(1.-r)*.22-vLook.w*.10)*1.5;
  }
  // Dust glows when the sun stands behind it.
  float through=pow(clamp(.5-.5*toward.z,0.,1.),3.)*(1.-vLook.z);
  vec3 seen=colour*(skylight*(.70+.30*n.y)+sunlight*lit*(.14+.42*side+.30*through));
  gl_FragColor=vec4(mix(seen,haze,1.-exp(-mist*mist*vDeep*vDeep)),a*vLook.x);
  #include <colorspace_fragment>
}`

/** Soft noise that repeats, for the inside of a cloud. */
function noise(size = 64) {
  const data = new Uint8Array(size * size * 4), sum = new Float32Array(size * size)
  let seed = 7
  const next = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646
  for (let cells = 4, share = 0.5; cells <= 32; cells *= 2, share *= 0.55) {
    const at = Array.from({ length: cells * cells }, next), step = size / cells
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const i = Math.floor(x / step), j = Math.floor(y / step), s = x / step - i, t = y / step - j, a = s * s * (3 - 2 * s), b = t * t * (3 - 2 * t)
      const i1 = (i + 1) % cells, j1 = (j + 1) % cells, top = at[j * cells + i] * (1 - a) + at[j * cells + i1] * a, low = at[j1 * cells + i] * (1 - a) + at[j1 * cells + i1] * a
      sum[y * size + x] += (top * (1 - b) + low * b) * share
    }
  }
  sum.forEach((v, i) => data.fill(Math.min(255, v * 235), i * 4, i * 4 + 4))
  const texture = new THREE.DataTexture(data, size, size)
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping
  texture.magFilter = THREE.LinearFilter
  texture.minFilter = THREE.LinearMipmapLinearFilter
  texture.generateMipmaps = true
  texture.needsUpdate = true
  return texture
}

/** Dust, snow or smoke, and stones: `count` of them at most, the oldest goes first. */
export function makePuffs(game, count = 400) {
  const geometry = new THREE.InstancedBufferGeometry(), buffers = {}
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0]), 3))
  geometry.setIndex([0, 1, 2, 0, 2, 3])
  for (const name of ['from', 'going', 'look']) {
    buffers[name] = new THREE.InstancedBufferAttribute(new Float32Array(count * 4).fill(name === 'from' ? -99 : 1), 4)
    buffers[name].setUsage(THREE.DynamicDrawUsage)
    geometry.setAttribute(name, buffers[name])
  }
  geometry.instanceCount = count
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e5)
  const values = {
    time: { value: 0 }, grain: { value: noise() }, wind: { value: new THREE.Vector3(0.7, 0, 0.3) }, tone: { value: new THREE.Color('#d3a87c') }, stones: { value: new THREE.Color('#6d4a35') },
    sunlight: { value: new THREE.Color() }, skylight: { value: new THREE.Color() }, sunward: { value: new THREE.Vector3(0, 1, 0) }, haze: { value: new THREE.Color() }, mist: { value: 0 }, lit: { value: 1 },
  }
  const mesh = new THREE.Mesh(geometry, new THREE.ShaderMaterial({ vertexShader: vertex, fragmentShader: fragment, uniforms: values, transparent: true, depthWrite: false, side: THREE.DoubleSide }))
  mesh.frustumCulled = mesh.castShadow = mesh.receiveShadow = false
  mesh.renderOrder = 6
  game.scene.add(mesh)
  let next = 0, fresh = 0
  return {
    mesh,
    values,
    /** One puff from a place, with a speed. Its size goes from `small` to `big` while it lives. With `solid` over 1 it is a stone. */
    add(x, y, z, vx, vy, vz, life, small, big, solid) {
      const i = next * 4
      next = (next + 1) % count
      fresh++
      buffers.from.array.set([x, y, z, values.time.value], i)
      buffers.going.array.set([vx, vy, vz, life], i)
      buffers.look.array.set([small, big, solid, Math.random()], i)
    },
    step(dt) {
      if (fresh) {
        const from = (next - fresh + count * 2) % count
        for (const b of Object.values(buffers)) {
          b.clearUpdateRanges()
          if (fresh < count) {
            b.addUpdateRange(from * 4, Math.min(fresh, count - from) * 4)
            if (from + fresh > count) b.addUpdateRange(0, (from + fresh - count) * 4)
          }
          b.needsUpdate = true
        }
        fresh = 0
      }
      values.time.value += dt
    },
    clear() {
      buffers.from.array.fill(-99)
      next = 0
      fresh = count
    },
    /** The light of the scene, from its settings. */
    light(project) {
      const { elevation, azimuth } = project.sunDirection, r = Math.PI / 180
      values.sunward.value.set(Math.sin(azimuth * r) * Math.cos(elevation * r), Math.sin(elevation * r), Math.cos(azimuth * r) * Math.cos(elevation * r))
      // A cloud passes the light on inside itself, which makes it paler.
      values.sunlight.value.set(project.sunColor).lerp(new THREE.Color('#fff'), 0.4).multiplyScalar((project.sun / Math.PI) * 0.75)
      values.skylight.value.set(project.environment?.sky?.horizon ?? project.background).multiplyScalar(0.55 * (project.environment?.intensity ?? 1))
      values.haze.value.set(project.fog?.color ?? project.background)
      values.mist.value = project.fog?.density ?? 0
    },
  }
}
