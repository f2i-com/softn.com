import * as THREE from 'three'
import { makeFigure, pose } from '../../arcade/src/figure.js'
import { bone } from '../../arcade/src/skeleton.js'
import { reach } from './runner.js'

const { PI, abs, exp, max, min, sin } = Math
const clamp = (v, a = 0, b = 1) => min(b, max(a, v)), mix = (a, b, t) => a + (b - a) * t, smooth = (t) => t * t * (3 - 2 * t)
const way = (p) => pose({ footL: [0, 0, -0.1], toeL: 90, footR: [0, 0, 0.1], toeR: 90, kneeL: [1, 0, -0.12], kneeR: [1, 0, 0.12], head: [0, 0, 0], ...p })
/** X is where the courier looks, Y is up from the feet, and Z the right hand. */
export const poses = {
  stand: way({ hips: [0, 0.945, 0], sit: [0, 0, 0], back: [0.02, 0, 0], head: [0.02, 0, 0], handL: [0.05, 0.84, -0.27], handR: [0.06, 0.83, 0.28], footL: [-0.07, 0, -0.1], footR: [0.05, 0, 0.11], toeL: 100, toeR: 78 }),
  run: way({ hips: [0, 0.9, 0], sit: [0.12, 0, 0], back: [0.18, 0, 0], head: [-0.18, 0, 0], handL: [0.1, 1.1, -0.24], handR: [0.1, 1.1, 0.24] }),
  rise: way({ hips: [0, 0.98, 0], sit: [0.05, 0, 0], back: [0.02, 0, 0], head: [-0.25, 0, 0], footR: [0.26, 0.52, 0.11], footL: [-0.3, 0.02, -0.1], handL: [0.36, 1.62, -0.25], handR: [-0.24, 1.0, 0.32] }),
  drop: way({ hips: [-0.03, 0.95, 0], sit: [0.1, 0, 0], back: [0.16, 0, 0], head: [0.12, 0, 0], footR: [0.3, 0.22, 0.13], footL: [-0.26, 0.2, -0.14], handL: [0.12, 1.5, -0.55], handR: [0.02, 1.52, 0.56] }),
  land: way({ hips: [-0.1, 0.58, 0], sit: [0.35, 0, 0], back: [0.55, 0, 0], head: [-0.5, 0, 0], footR: [0.1, 0, 0.15], footL: [-0.12, 0, -0.14], handL: [0.36, 0.55, -0.34], handR: [0.2, 0.5, 0.38] }),
  hang: way({ hips: [-0.1, 0.82, 0], sit: [-0.05, 0, 0], back: [0.08, 0, 0], head: [-0.35, 0, 0], footR: [0.12, 0.1, 0.12], footL: [0.0, -0.06, -0.12], handL: [0.36, 1.8, -0.2], handR: [0.36, 1.8, 0.2] }),
  climb: way({ hips: [-0.02, 0.62, 0], sit: [0.5, 0, 0], back: [0.6, 0, 0], head: [-0.6, 0, 0], footR: [0.24, 0.2, 0.14], footL: [-0.2, 0.0, -0.12], handL: [0.36, 0.42, -0.24], handR: [0.36, 0.42, 0.24] }),
  zip: way({ hips: [-0.22, 0.86, 0], sit: [-0.25, 0, 0], back: [-0.05, 0, 0], head: [-0.1, 0, 0], footR: [0.22, 0.12, 0.12], footL: [-0.06, 0.02, -0.1], handL: [0, reach - 0.06, -0.12], handR: [0, reach - 0.06, 0.14] }),
  float: way({ hips: [-0.04, 0.94, 0], sit: [0, 0, 0], back: [-0.02, 0, 0], head: [-0.05, 0, 0], footR: [0.16, 0.16, 0.12], footL: [-0.16, 0.05, -0.12], handL: [0.18, 1.18, -0.55], handR: [0.14, 1.62, 0.16] }),
  cheer: way({ hips: [0, 0.95, 0], sit: [0, 0, 0], back: [-0.08, 0, 0], head: [-0.2, 0, 0], handL: [0.12, 1.98, -0.32], handR: [0.1, 2.0, 0.34] }),
}
// A step of a run: the foot is down for a part of it, goes back with the ground, and comes forward through the air.
const down = 0.36
const foot = (p, out, half, high) => {
  p -= Math.floor(p)
  if (p < down) {
    const u = p / down
    out.x = mix(half, -half * 1.15, u)
    out.y = 0.13 * smooth(clamp((u - 0.55) / 0.45)) * high
    out.tip = mix(-14, 0, clamp(u * 4)) + 48 * smooth(clamp((u - 0.5) / 0.5)) * high
  } else {
    const u = (p - down) / (1 - down)
    out.x = mix(-half * 1.15, half, smooth(u)) + 0.14 * sin(PI * u) * high
    out.y = (0.13 * (1 - u) + 0.44 * sin(PI * min(1, u * 1.12)) ** 1.2 * (1 - 0.35 * u)) * high
    out.tip = mix(48, -14, smooth(clamp(u * 1.15))) + 34 * sin(PI * clamp(u * 1.5)) * high
  }
  return out
}
/** A cloth that flies behind the neck. */
function makeScarf(game) {
  const n = 12, long = 1.15, at = Array.from({ length: n }, () => new THREE.Vector3()), was = at.map((p) => p.clone()), geometry = new THREE.BufferGeometry(), place = new Float32Array(n * 6), normal = new Float32Array(n * 6), index = []
  for (let i = 0; i < n - 1; i++) index.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2)
  geometry.setAttribute('position', new THREE.BufferAttribute(place, 3).setUsage(THREE.DynamicDrawUsage))
  geometry.setAttribute('normal', new THREE.BufferAttribute(normal, 3).setUsage(THREE.DynamicDrawUsage))
  geometry.setIndex(index)
  const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color: '#c62f1f', roughness: 0.8, side: THREE.DoubleSide }))
  mesh.castShadow = true
  mesh.frustumCulled = false
  game.scene.add(mesh)
  const p = new THREE.Vector3(), d = new THREE.Vector3()
  // Always the same step: its speed is the way since the last one.
  const h = 1 / 90
  let clock = 0, rest = 0
  return {
    mesh,
    step(dt, from, wind, fresh) {
      if (fresh || from.distanceToSquared(at[0]) > 9) at.forEach((a, i) => was[i].copy(a.copy(from).setY(from.y - (i * long) / n)))
      for (rest += dt; rest >= h; rest -= h) {
        clock += h
        for (let i = 1; i < n; i++) {
          // Air takes a cloth along much more than its weight pulls it down.
          const a = at[i], w = was[i], vx = (a.x - w.x) / h, vy = (a.y - w.y) / h, vz = (a.z - w.z) / h, u = i / n, gust = 1.2 + abs(wind.x - vx) * 0.45
          w.copy(a)
          a.x += (vx + ((wind.x - vx) * 4.2 + gust * sin(clock * 6 + u * 5) * 1.2) * h) * h
          a.y += (vy + (-vy * 4.2 - 7.5 + gust * sin(clock * 9.5 - u * 9) * 4.6 * u) * h) * h
          a.z += (vz + ((-0.35 - vz) * 4.2 + gust * sin(clock * 7.7 - u * 8 + 1) * 3.4 * u) * h) * h
        }
        at[0].lerp(from, h / rest)
        for (let r = 0; r < 4; r++) for (let i = 1; i < n; i++) {
          d.subVectors(at[i], at[i - 1])
          const l = d.length() || 1, off = (l - long / n) / l
          if (i === 1) at[i].addScaledVector(d, -off)
          else {
            at[i].addScaledVector(d, -off * 0.5)
            at[i - 1].addScaledVector(d, off * 0.5)
          }
        }
      }
      for (let i = 0; i < n; i++) {
        d.subVectors(at[min(n - 1, i + 1)], at[max(0, i - 1)]).normalize()
        // The width of the cloth stands across its way, turned a little to who looks.
        p.set(-d.y, d.x, 0.75 + 0.5 * sin(clock * 3 + i * 0.6)).addScaledVector(d, -(d.z * (0.75 + 0.5 * sin(clock * 3 + i * 0.6)))).normalize()
        const w = 0.075 + 0.045 * (i / n)
        for (const m of [0, 1]) {
          const o = (i * 2 + m) * 3, s = m ? w : -w
          place[o] = at[i].x + p.x * s
          place[o + 1] = at[i].y + p.y * s
          place[o + 2] = at[i].z + p.z * s
          normal[o] = p.y * d.z - p.z * d.y
          normal[o + 1] = p.z * d.x - p.x * d.z
          normal[o + 2] = p.x * d.y - p.y * d.x
        }
      }
      geometry.attributes.position.needsUpdate = geometry.attributes.normal.needsUpdate = true
    },
  }
}
/** The courier of the scene, moved to where a run says that somebody is. */
export function makeCourier(game, models) {
  const person = game.objects.get('courier'), body = makeFigure(poses), scarf = makeScarf(game), open = models.copy('umbrella'), shut = models.copy('folded')
  const wear = () => game.setAnimation('courier', { clip: -1, keys: body.keys, playing: true, loop: true, time: 0, duration: 2 })
  wear()
  game.scene.add(open, shut)
  // The cloth of both umbrellas has the colour that was chosen.
  const cloth = [open, shut].flatMap((group) => group.children).map((mesh) => mesh.material).filter((material, i, all) => all.indexOf(material) === i && material.color && abs(material.roughness - 0.62) < 0.004)
  const share = { stand: 1, run: 0, rise: 0, drop: 0, land: 0, hang: 0, climb: 0, zip: 0, float: 0, cheer: 0 }, want = { ...share }, L = {}, R = {}
  const q = new THREE.Quaternion(), r = new THREE.Quaternion(), e = new THREE.Euler(), v = new THREE.Vector3(), neck = new THREE.Vector3(), side = new THREE.Vector3(1, 0, 0), up = new THREE.Vector3(0, 1, 0), out = new THREE.Vector3(0, 0, 1)
  let beat = 0, turned = 1, tipL = 0, tipR = 0, bump = 0, lean = 0, spread = 0, fresh = true, idle = 0
  /** Feet turn about the ankle: the sole points down behind when a foot leaves the ground. */
  const tip = (name, much) => {
    const k = body.keys[bone[name]].rotation
    q.setFromEuler(e.set((k[0] * PI) / 180, (k[1] * PI) / 180, (k[2] * PI) / 180, 'XYZ')).multiply(r.setFromAxisAngle(side, (much * PI) / 180))
    e.setFromQuaternion(q, 'XYZ')
    k[0] = (e.x * 180) / PI
    k[1] = (e.y * 180) / PI
    k[2] = (e.z * 180) / PI
  }
  const courier = {
    body, person, scarf, wear, joy: 0,
    /** Where the hands and the neck are, in the world. */
    joint: (name, to) => to.copy(body.joint(name)).applyQuaternion(person.quaternion).add(person.position),
    colour(hex, glow = '#000000') {
      for (const material of cloth) {
        material.color.set(hex)
        material.emissive?.set(glow)
      }
    },
    show(on) {
      person.visible = scarf.mesh.visible = on
      if (!on) open.visible = shut.visible = false
    },
    jumped() {
      fresh = true
    },
    /** `rest` is the time since the last tick, `wind` that of the place. */
    draw(dt, me, { rest = 0, wind = { x: 0 }, umbrella = false, dx = 0, dy = 0 } = {}) {
      beat += dt
      const { state, on } = me, carried = on ? on.vx : 0
      let x = me.x + dx, y = me.y + dy
      if (state === 'run') {
        x += (me.vx + carried) * rest
        y += (on ? on.vy : me.vy) * rest
      } else if (state === 'zip') {
        x += me.vx * rest
        y += me.vy * rest
      }
      for (const k in want) want[k] = 0
      const speed = abs(me.vx), fast = clamp(speed / 7), climbing = state === 'climb' ? clamp(me.t / 0.34) : 0
      bump = max(0, bump - dt * 3.4)
      if (state === 'zip') want.zip = 1
      else if (state === 'hang') want.hang = 1
      else if (state === 'climb') {
        want.hang = 1 - climbing
        want.climb = climbing
        // Up along the wall first, and then onto the edge.
        const { drop, side } = me.ledge
        y += drop * smooth(clamp(climbing * 1.15))
        x += side * 0.54 * smooth(clamp((climbing - 0.4) / 0.6))
      } else if (me.open) want.float = 1
      else if (!on && me.air > 0.06) {
        const k = smooth(clamp((me.vy + 3.5) / 7))
        want.rise = k
        want.drop = 1 - k
      } else {
        const still = clamp(1 - speed / 0.7), joy = courier.joy * still
        want.land = bump
        want.stand = still * (1 - joy)
        want.cheer = joy
        want.run = 1 - still
      }
      idle = want.stand > 0.9 ? idle + dt : 0
      const ease = 1 - exp(-dt * (state === 'climb' ? 24 : want.rise ? 20 : 15))
      let all = 0
      for (const k in share) all += share[k] += (want[k] - share[k]) * ease
      turned += (me.face - turned) * (1 - exp(-dt * 16))
      const { stride } = me, run = share.run / all, half = mix(0.2, 0.42, fast), high = mix(0.35, 1, fast)
      foot(stride, L, half, high)
      foot(stride + 0.5, R, half, high)
      body.hold(dt, share, 46, 0, (goal) => {
        const swing = sin(stride * 2 * PI + 0.6), twice = sin(stride * 4 * PI - 0.9)
        // Legs of a runner go round, arms go against them.
        goal.footL[0] += L.x * run
        goal.footL[1] += L.y * run
        goal.footR[0] += R.x * run
        goal.footR[1] += R.y * run
        goal.hips[1] += (0.035 * twice * high - 0.02 + 0.045 * (1 - fast)) * run
        goal.hips[0] += 0.03 * run * fast
        goal.back[1] += 0.3 * swing * run * high
        goal.sit[1] -= 0.14 * swing * run * high
        goal.head[1] -= 0.14 * swing * run * high
        goal.back[0] -= 0.12 * run * (1 - fast)
        for (const [hand, m] of [['handL', -1], ['handR', 1]]) {
          const k = -swing * m
          goal[hand][0] += (0.36 * k * high + 0.02) * run
          goal[hand][1] += (0.05 * high + 0.2 * max(0, k) * high - 0.17 * max(0, -k) * high - 0.12 * (1 - high)) * run
          goal[hand][2] -= m * 0.1 * max(0, k) * run
        }
        // Whoever waits breathes, looks around, and shifts the weight.
        const wait = share.stand / all
        goal.back[0] += 0.02 * sin(beat * 2.1) * wait
        goal.handL[1] += 0.008 * sin(beat * 2.1) * wait
        goal.handR[1] += 0.008 * sin(beat * 2.1 + 0.4) * wait
        goal.hips[2] += 0.025 * sin(beat * 0.6) * wait
        goal.head[1] += (0.5 * sin(beat * 0.47) * sin(beat * 0.31 + 1) - 0.35 * clamp(idle - 1.5)) * wait
        const joy = share.cheer / all, hop = abs(sin(beat * 6.5))
        goal.hips[1] += 0.03 * (hop - 0.6) * joy
        goal.handR[2] += 0.2 * sin(beat * 9) * joy
        goal.handL[2] += 0.14 * sin(beat * 9 + 0.6) * joy
        if (me.ledge) {
          // Hands stay on the edge, however high it is.
          const h = me.ledge.drop * (1 - smooth(clamp(climbing * 1.15))), k = (share.hang + share.climb) / all, over = 0.54 * smooth(clamp((climbing - 0.4) / 0.6))
          for (const [hand, m] of [['handL', -1], ['handR', 1]]) {
            goal[hand][0] = mix(goal[hand][0], 0.4 - over, k)
            goal[hand][1] = mix(goal[hand][1], h + 0.05, k)
            goal[hand][2] = mix(goal[hand][2], m * 0.21, k)
          }
          goal.hips[1] -= max(0, 1.5 - me.ledge.drop) * 0.55 * share.hang
        }
        const air = share.float / all
        goal.footR[0] += 0.09 * sin(beat * 2.3) * air
        goal.footL[0] += 0.09 * sin(beat * 2.3 + 2.2) * air
        const loose = share.drop / all
        goal.handL[1] += 0.14 * sin(beat * 11) * loose
        goal.handR[1] += 0.14 * sin(beat * 11 + 1.8) * loose
      })
      // On a cable the body swings behind, under an umbrella it hangs against the wind.
      const back = share.zip * clamp((me.vx * me.face - 5) * 0.055, -0.25, 0.42) + share.float * clamp((wind.x - me.vx) * me.face * 0.03, -0.35, 0.35)
      lean += (back - lean) * (1 - exp(-dt * 6))
      body.solve()
      const wantL = L.tip * run + (share.rise * 55 + share.drop * 30 + share.float * 40 + share.zip * 45 + share.hang * 50) / all, wantR = R.tip * run + (share.rise * 25 + share.drop * 18 + share.float * 30 + share.zip * 35 + share.hang * 40) / all
      tipL += (wantL - tipL) * (1 - exp(-dt * 30))
      tipR += (wantR - tipR) * (1 - exp(-dt * 30))
      tip('footL', tipL)
      tip('footR', tipR)
      // A turn goes through the side that one sees.
      person.quaternion.setFromAxisAngle(up, ((turned - 1) / 2) * PI)
      if (abs(lean) > 0.001) {
        // About the hands, which hold on.
        q.setFromAxisAngle(out, -lean * me.face)
        v.set(0, reach, 0).applyQuaternion(q)
        x -= v.x
        y += reach - v.y
        person.quaternion.premultiply(q)
      }
      person.position.set(x, y, 0)
      spread += ((me.open ? 1 : 0) - spread) * (1 - exp(-dt * (me.open ? 17 : 22)))
      open.visible = person.visible && spread > 0.03
      shut.visible = person.visible && umbrella && spread < 0.5
      if (open.visible) {
        courier.joint('handR', open.position)
        open.quaternion.setFromAxisAngle(out, -lean * me.face * 0.6 - clamp((me.vx - wind.x) * 0.035, -0.3, 0.3) + 0.03 * sin(beat * 3.1))
        open.scale.set(0.12 + 0.88 * spread, 1, 0.12 + 0.88 * spread)
        open.position.y += 0.04
      }
      if (shut.visible) {
        v.set(-0.19, 0.0, 0.02).applyQuaternion(person.quaternion)
        courier.joint('chest', shut.position).add(v)
        const bent = body.now.back[0] + body.now.sit[0]
        shut.quaternion.copy(person.quaternion).multiply(r.setFromAxisAngle(out, -bent)).multiply(q.setFromAxisAngle(side, 0.62))
      }
      courier.joint('neck', neck)
      v.set(-0.12, 0.02, -0.03).applyQuaternion(person.quaternion)
      scarf.step(min(dt, 0.05), neck.add(v), { x: wind.x * 0.5 - me.face * 0.9 }, fresh)
      fresh = false
    },
    /** A landing bends the knees. */
    landed(hard) {
      bump = max(bump, clamp((hard - 3) / 11) * 1.15)
    },
  }
  return courier
}
