// What is in the air: streaks of wind, dust, rain, and lightning.
import * as THREE from 'three'
import { quad, show } from '../../arcade/src/additive.js'

const { abs, cos, floor, max, min, sin } = Math
/** Thin lines of light. Each has a middle, a direction with a length, a width and a colour. */
export function makeStreaks(game, count) {
  const g = quad(), at = new THREE.InstancedBufferAttribute(new Float32Array(count * 4), 4), along = new THREE.InstancedBufferAttribute(new Float32Array(count * 3), 3), tone = new THREE.InstancedBufferAttribute(new Float32Array(count * 3), 3)
  for (const [name, a] of [['at', at], ['along', along], ['tone', tone]]) g.setAttribute(name, a.setUsage(THREE.DynamicDrawUsage))
  g.instanceCount = count
  const mesh = show(game, g, {}, `
attribute vec4 at; attribute vec3 along, tone;
varying vec2 vAt; varying vec3 vTone;
void main() {
  vec4 a=viewMatrix*vec4(at.xyz+along*position.x,1.);
  vec2 way=(viewMatrix*vec4(along,0.)).xy;
  a.xy+=normalize(vec2(-way.y,way.x)+1e-5)*position.y*at.w;
  vAt=position.xy*2.; vTone=tone;
  gl_Position=projectionMatrix*a;
}`, `
varying vec2 vAt; varying vec3 vTone;
void main() {
  float a=(1.-vAt.x*vAt.x)*(1.-vAt.y*vAt.y);
  gl_FragColor=vec4(vTone*a,a);
}`, 6)
  let n = 0
  return {
    begin() {
      n = 0
    },
    add(x, y, z, dx, dy, dz, wide, r, g_, b) {
      if (n >= count) return
      at.array.set([x, y, z, wide], n * 4)
      along.array.set([dx, dy, dz], n * 3)
      tone.array.set([r, g_, b], n++ * 3)
    },
    done() {
      for (let i = n; i < count; i++) at.array[i * 4 + 3] = 0
      at.needsUpdate = along.needsUpdate = tone.needsUpdate = true
      mesh.visible = n > 0
    },
  }
}
/** The wind of a stage as lines: gusts along the ground, and fans upwards. */
export function drawWind(streaks, world, time, bright) {
  streaks.begin()
  const line = (seed, u) => min(1, u * 5, (1 - u) * 5) * (0.5 + 0.5 * abs(sin(seed * 7.1)))
  for (const f of world.fans) for (let i = 0; i < 22; i++) {
    const h = f.y1 - f.y0, a = i * 2.39996, r = Math.sqrt((i + 0.5) / 22) * (f.x1 - f.x0) * 0.5, u = (time * (0.5 + 0.23 * abs(sin(i * 3.7))) + i * 0.137) % 1, k = 0.2 * line(i, u) * bright
    streaks.add((f.x0 + f.x1) / 2 + r * cos(a), f.y0 + u * (h + 1), r * sin(a) * 0.5, 0, 1.1 + 0.7 * abs(sin(i)), 0, 0.04, k, k, k * 1.05)
  }
  for (const g of world.gusts) if (g.now > 0.02) for (let i = 0; i < 26; i++) {
    const wide = g.x1 - g.x0, way = Math.sign(g.power), u = (time * (0.9 + 0.5 * abs(sin(i * 3.1))) * (abs(g.power) / wide) + i * 0.618) % 1, k = 0.26 * line(i, u) * g.now * bright, y = (g.mid ?? 5) + ((i * 0.7548) % 1) * 13 - 5
    streaks.add(way > 0 ? g.x0 + u * wide : g.x1 - u * wide, y + 0.4 * sin(u * 9 + i), ((i * 0.5698) % 1) * 5 - 2.6, way * (1.8 + 1.4 * abs(sin(i * 1.7))), 0.3 * cos(u * 9 + i), 0, 0.045, k, k, k * 1.08)
  }
  streaks.done()
}
/** Dust under boots: small clouds that slow down and are gone. */
export function makeDust(game, count = 60) {
  const g = quad(), at = new THREE.InstancedBufferAttribute(new Float32Array(count * 4), 4), much = new THREE.InstancedBufferAttribute(new Float32Array(count), 1), tone = { value: new THREE.Color() }
  g.setAttribute('at', at.setUsage(THREE.DynamicDrawUsage))
  g.setAttribute('much', much.setUsage(THREE.DynamicDrawUsage))
  g.instanceCount = count
  const mesh = show(game, g, { tone }, `
attribute vec4 at; attribute float much;
varying vec2 vAt; varying float vMuch;
void main() {
  vec4 seen=viewMatrix*vec4(at.xyz,1.);
  seen.xy+=position.xy*at.w;
  vAt=position.xy*2.; vMuch=much;
  gl_Position=projectionMatrix*seen;
}`, `
uniform vec3 tone; varying vec2 vAt; varying float vMuch;
void main() { gl_FragColor=vec4(tone,max(0.,1.-dot(vAt,vAt))*vMuch); }`, 4)
  mesh.material.blending = THREE.NormalBlending
  let list = []
  return {
    tone: tone.value,
    clear() {
      list = []
    },
    /** `n` clouds around a place, over a width. */
    add(x, y, n, wide, high = 0.5) {
      const r = (k) => (Math.random() - 0.5) * k
      for (let i = 0; i < n && list.length < count; i++) list.push([x + r(wide), y + 0.08, r(0.8), r(wide * 2.4), Math.random() * high, 0, 0.45 + Math.random() * 0.4])
    },
    step(dt) {
      list = list.filter((p) => (p[5] += dt) < p[6])
      list.forEach((p, i) => {
        const k = p[5] / p[6]
        p[0] += p[3] * dt
        p[1] += p[4] * dt
        p[3] *= 1 - 2.4 * dt
        at.array.set([p[0], p[1], p[2], 0.2 + 0.5 * Math.sqrt(k)], i * 4)
        much.array[i] = 0.34 * (1 - k)
      })
      mesh.visible = list.length > 0
      g.instanceCount = max(1, list.length)
      at.needsUpdate = much.needsUpdate = true
    },
  }
}
export function makeRain(game, count = 700) {
  const g = quad(), at = new Float32Array(count * 4)
  for (let i = 0; i < count; i++) at.set([(i * 0.7548776662) % 1, (i * 0.5698402909) % 1, (i * 0.4301597) % 1, (i * 0.317) % 1], i * 4)
  g.setAttribute('at', new THREE.InstancedBufferAttribute(at, 4))
  g.instanceCount = count
  const uniforms = { eye: { value: new THREE.Vector3() }, fall: { value: new THREE.Vector3(-5, -21, 0) }, way: { value: new THREE.Vector3() }, much: { value: 0 } }
  const mesh = show(game, g, uniforms, `
attribute vec4 at; uniform vec3 eye, fall, way;
varying vec2 vAt; varying float vMuch;
void main() {
  vec3 room=vec3(38.,26.,26.), p=(fract(at.xyz+(way-eye)/room)-.5)*room+eye+vec3(0.,0.,-13.);
  vec3 line=fall*.032;
  vec4 a=viewMatrix*vec4(p+line*position.x,1.);
  vec2 dir=(viewMatrix*vec4(line,0.)).xy;
  a.xy+=normalize(vec2(-dir.y,dir.x))*position.y*.03;
  vAt=position.xy*2.; vMuch=(.35+.65*at.w)*smoothstep(1.5,5.,-a.z);
  gl_Position=projectionMatrix*a;
}`, `
uniform float much; varying vec2 vAt; varying float vMuch;
void main() {
  float a=(1.-vAt.x*vAt.x)*(1.-abs(vAt.y))*much*vMuch;
  gl_FragColor=vec4(vec3(.55,.66,.85)*a,a);
}`, 8)
  return {
    set(much) {
      uniforms.much.value = 0.62 * much
      mesh.visible = much > 0
    },
    step(dt, wind) {
      const { fall, way, eye } = uniforms
      fall.value.x += (-4 + wind * 0.9 - fall.value.x) * min(1, dt * 3)
      way.value.addScaledVector(fall.value, dt)
      eye.value.copy(game.camera.position)
    },
  }
}
/** Lightning over the clouds. `now` is how bright it is. */
export function makeStorm(game, tell) {
  const n = 46, streaks = makeStreaks(game, n)
  let wait = 3, t = 9, strong = 1, loud = 0
  const storm = {
    now: 0,
    step(dt, on) {
      storm.now = 0
      if (!on) {
        t = 9
        streaks.begin()
        streaks.done()
        return
      }
      wait -= dt
      t += dt
      if (loud > 0 && (loud -= dt) <= 0) tell?.(strong)
      if (wait <= 0) {
        wait = 4 + Math.random() * 7
        t = 0
        strong = 0.5 + Math.random() * 0.5
        loud = 0.5 + (1 - strong) * 2.6
        // A bolt falls in short bends, with a branch or two.
        const eye = game.camera.position, x0 = eye.x + (Math.random() - 0.5) * 260, z = eye.z - 330 - Math.random() * 200
        storm.bolt = []
        const run = (x, y, steps, wide, drift) => {
          for (let i = 0; i < steps && y > -25; i++) {
            const nx = x + drift + (Math.random() - 0.5) * 11, ny = y - 5 - Math.random() * 5
            storm.bolt.push([(x + nx) / 2, (y + ny) / 2, z, (nx - x) * 1.35, (ny - y) * 1.35, 0, wide])
            if (steps > 12 && Math.random() < 0.16) run(nx, ny, 7, wide * 0.5, drift + (Math.random() - 0.5) * 9)
            x = nx
            y = ny
          }
        }
        run(x0, eye.y + 125, 26, 1.5, (Math.random() - 0.5) * 3)
      }
      // It flickers twice and dies away.
      if (t < 0.7) storm.now = strong * max(Math.exp(-t * 16), 0.8 * Math.exp(-abs(t - 0.13) * 24), 0.32 * Math.exp(-t * 4.5) * (floor(t * 30) % 2 ? 0.7 : 1))
      streaks.begin()
      if (t < 0.24) for (const [x, y, z, dx, dy, dz, wide] of storm.bolt.slice(0, n)) streaks.add(x, y, z, dx, dy, dz, wide, 3 * storm.now, 3.3 * storm.now, 4.4 * storm.now)
      streaks.done()
    },
  }
  return storm
}
