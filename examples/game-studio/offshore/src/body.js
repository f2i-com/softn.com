import * as THREE from 'three'
import { armDrop, bone, bones } from './skeleton.js'

const V = (x, y, z) => new THREE.Vector3(x, y, z)
const clamp = (v, a, b) => Math.min(b, Math.max(a, v))
const length = (name) => Math.hypot(...bones[bone[name]].offset)
const thigh = length('kneeL'), shin = length('footL'), upper = length('elbowL'), fore = length('handL')
const sole = 0.09

/**
 * One way to hold the body, seen from the board: X is the side of the toes, Y up
 * from the deck and Z the nose. The body itself looks along X, with the left foot behind.
 */
const pose = (p) => ({
  hips: [0, 0.6, -0.12], // where the hips are
  sit: [0, 0, 0], // how the hips are turned: forward, around, sideways
  back: [0.3, 0, 0], // the same for the whole back
  head: [0, 0.9, 0],
  footL: [-0.02, 0, -0.62], toeL: 80,
  footR: [-0.02, 0, 0.18], toeR: 58,
  handL: [0.36, 0.95, -0.72], handR: [0.42, 0.9, 0.52],
  kneeL: [0.6, 0, 0.5], kneeR: [0.75, 0, -0.1],
  ...p,
})
const poses = {
  // Loose and low, with the weight over the middle.
  trim: pose({ hips: [-0.09, 0.62, -0.2], back: [0.62, 0.35, 0.05], handL: [0.26, 0.98, -0.8], handR: [0.5, 0.92, 0.5] }),
  low: pose({ hips: [-0.13, 0.44, -0.2], back: [0.95, 0.4, 0.02], handL: [0.3, 0.86, -0.72], handR: [0.58, 0.62, 0.52] }),
  // Leaning into a turn at the bottom, the leading hand near the water.
  bottom: pose({ hips: [0.02, 0.5, -0.24], sit: [0.1, 0.3, 0], back: [0.75, 0.75, -0.1], handL: [0.1, 1.02, -0.62], handR: [0.72, 0.42, 0.44], head: [-0.15, 1.05, 0] }),
  // The tail pushed out at the top.
  snap: pose({ hips: [-0.14, 0.52, -0.34], sit: [0, -0.35, 0], back: [0.6, -0.55, 0.12], handL: [0.1, 1.05, -0.86], handR: [0.62, 1.12, 0.2], head: [0, -0.2, 0] }),
  // Heels in, the arms swinging round.
  cutback: pose({ hips: [-0.22, 0.52, -0.26], sit: [0, -0.5, 0], back: [0.35, -0.8, 0], handL: [-0.35, 1.2, -0.72], handR: [0.1, 1.15, 0.5], head: [0, -0.5, 0] }),
  // Folded up in the tube, the back hand in the wave.
  tuck: pose({ hips: [-0.15, 0.35, -0.24], back: [1.22, 0.5, 0], handL: [0.66, 0.72, -0.62], handR: [0.5, 0.46, 0.6], head: [-0.5, 1.0, 0] }),
  // Pressing down for speed.
  pump: pose({ hips: [-0.05, 0.74, -0.12], back: [0.5, 0.5, 0], handL: [0.2, 0.9, -0.72], handR: [0.44, 1.18, 0.56] }),
  // The board pulled up under the body, one hand on the rail.
  air: pose({ hips: [-0.1, 0.42, -0.2], back: [1.05, 0.15, 0.1], handL: [0.1, 1.2, -0.85], handR: [0.27, 0.05, 0.1], head: [-0.2, 0.7, 0] }),
  // Weight on the back foot.
  stall: pose({ hips: [-0.06, 0.5, -0.42], back: [0.72, 0.3, 0.25], handL: [0.62, 0.8, -0.78], handR: [0.4, 1.12, 0.28] }),
}
/** Lying on the board. The hips are turned by themselves here. */
const lying = {
  ...pose({
    hips: [0, 0.155, -0.32], back: [-0.36, 0, 0], head: [-0.62, 0, 0],
    footL: [0.09, 0.1, -1.24], footR: [-0.09, 0.1, -1.24], toeL: 0, toeR: 0,
    handL: [0.36, 0.02, 0.35], handR: [-0.36, 0.02, 0.35], kneeL: [0, -1, 0], kneeR: [0, -1, 0],
  }),
  flat: 1,
}
export const poseNames = Object.keys(poses)
const parts = ['hips', 'sit', 'back', 'head', 'footL', 'footR', 'handL', 'handR', 'kneeL', 'kneeR']

/** Bends and stretches the surfer. `keys` belong to the model and are changed in place. */
export function makeBody() {
  const keys = bones.map((_, i) => ({ bone: i, time: 0, rotation: [0, 0, 0], ...(i ? {} : { translation: [0, 0, 0] }) }))
  const now = {}, fast = {}
  for (const k of parts) {
    now[k] = [...poses.trim[k]]
    fast[k] = [0, 0, 0]
  }
  now.toeL = poses.trim.toeL
  now.toeR = poses.trim.toeR
  now.flat = 0
  const goal = {}
  for (const k of parts) goal[k] = [0, 0, 0]
  const world = bones.map(() => new THREE.Quaternion()),
    place = bones.map(() => V(0, 0, 0))
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), euler = new THREE.Euler()
  const x = V(0, 0, 0), y = V(0, 0, 0), z = V(0, 0, 0), t = V(0, 0, 0), pole = V(0, 0, 0), mid = V(0, 0, 0)
  const across = new THREE.Quaternion().setFromAxisAngle(V(0, 1, 0), Math.PI / 2),
    prone = new THREE.Quaternion().setFromAxisAngle(V(1, 0, 0), Math.PI / 2)
  const chain = (name) => {
    const i = bone[name], { parent, offset } = bones[i]
    place[i].set(...offset).applyQuaternion(world[parent]).add(place[parent])
    return i
  }
  // A frame that has Y along a limb and Z where its joint points.
  const frame = (dir, joint, out) => {
    y.copy(dir).normalize()
    x.crossVectors(y, joint).normalize()
    z.crossVectors(x, y)
    return out.setFromRotationMatrix(m.makeBasis(x, y, z))
  }
  const restLeg = frame(V(0, -1, 0), V(0, 0, 1), new THREE.Quaternion()).invert(),
    restArm = { 1: frame(V(Math.cos(armDrop), -Math.sin(armDrop), 0), V(0, 0, -1), new THREE.Quaternion()).invert(), [-1]: frame(V(-Math.cos(armDrop), -Math.sin(armDrop), 0), V(0, 0, -1), new THREE.Quaternion()).invert() }
  /** Two bones that reach for a point, with the joint between them on the side of `toward`. */
  function limb(a, b, end, target, toward, la, lb, rest) {
    const from = place[a]
    t.subVectors(target, from)
    const far = clamp(t.length(), 0.12, (la + lb) * 0.999)
    t.normalize()
    pole.copy(toward).addScaledVector(t, -toward.dot(t))
    if (pole.lengthSq() < 1e-5) pole.set(0, 0, 1).addScaledVector(t, -t.z)
    pole.normalize()
    const c = clamp((la * la + far * far - lb * lb) / (2 * la * far), -1, 1),
      s = Math.sqrt(1 - c * c)
    mid.copy(t).multiplyScalar(c * la).addScaledVector(pole, s * la)
    const px = pole.x, py = pole.y, pz = pole.z
    frame(mid, pole, world[a]).multiply(rest)
    place[b].copy(from).add(mid)
    t.multiplyScalar(far).add(from)
    place[end].copy(t)
    t.sub(place[b])
    pole.set(px, py, pz)
    frame(t, pole, world[b]).multiply(rest)
  }
  const turned = (parent, child, bend, share) => {
    q.setFromEuler(euler.set(bend[0] * share, bend[1] * share, bend[2] * share, 'YXZ'))
    world[child].copy(world[parent]).multiply(q)
  }
  const target = V(0, 0, 0), toward = V(0, 0, 0), wild = V(0, 0, 0)
  const body = {
    keys,
    now,
    /** Mix poses: `shares` holds a weight for each name. `quick` is how fast the body follows. */
    hold(dt, shares, quick = 9, lie = 0, add) {
      let total = 0
      for (const k of parts) goal[k][0] = goal[k][1] = goal[k][2] = 0
      let toeL = 0, toeR = 0
      for (const name in shares) {
        const w = shares[name], p = poses[name]
        if (!(w > 0.001)) continue
        total += w
        for (const k of parts) for (let i = 0; i < 3; i++) goal[k][i] += p[k][i] * w
        toeL += p.toeL * w
        toeR += p.toeR * w
      }
      total ||= 1
      toeL = (toeL / total) * (1 - lie)
      toeR = (toeR / total) * (1 - lie)
      for (const k of parts) for (let i = 0; i < 3; i++) goal[k][i] = (goal[k][i] / total) * (1 - lie) + lying[k][i] * lie
      add?.(goal)
      // Springs give the arms their swing.
      const step = Math.min(dt, 1 / 30)
      for (const k of parts) {
        const loose = k === 'handL' || k === 'handR' ? 0.62 : 1, w = quick * loose
        for (let i = 0; i < 3; i++) {
          fast[k][i] += ((goal[k][i] - now[k][i]) * w * w - fast[k][i] * 1.75 * w) * step
          now[k][i] += fast[k][i] * step
        }
      }
      const ease = Math.min(1, dt * quick)
      now.toeL += (toeL - now.toeL) * ease
      now.toeR += (toeR - now.toeR) * ease
      now.flat += (lie - now.flat) * ease
    },
    /** Jump to the goal without a movement in between. */
    snap() {
      for (const k of parts) {
        for (let i = 0; i < 3; i++) now[k][i] = goal[k][i]
        fast[k].fill(0)
      }
    },
    /** Work out every bone. Everything is in the space of the board. */
    solve(lean, flail = 0, time = 0) {
      const p = now, flat = clamp(p.flat, 0, 1)
      world[0].copy(across)
      if (flat > 0.001) world[0].slerp(prone, flat)
      q.setFromEuler(euler.set(p.sit[0], p.sit[1], p.sit[2], 'YXZ'))
      world[0].multiply(q)
      place[0].set(...p.hips)
      if (lean) {
        place[0].applyQuaternion(lean)
        world[0].premultiply(lean)
      }
      chain('spine')
      turned(0, bone.spine, p.back, 0.4)
      chain('chest')
      turned(bone.spine, bone.chest, p.back, 0.6)
      chain('neck')
      turned(bone.chest, bone.neck, p.head, 0.4)
      chain('head')
      turned(bone.neck, bone.head, p.head, 0.6)
      for (const [s, side, hand, foot, knee, toe] of limbs) {
        const collar = chain('collar' + s)
        world[collar].copy(world[bone.chest])
        const arm = chain('arm' + s), elbow = bone['elbow' + s], wrist = bone['hand' + s]
        target.set(...p[hand])
        if (lean) target.applyQuaternion(lean)
        if (flail) target.add(wild.set(Math.sin(time * 9 + side) * 0.4, Math.cos(time * 7.3 + side * 2) * 0.5, Math.sin(time * 8.1 - side) * 0.4).multiplyScalar(flail))
        // Elbows point down and away from the chest.
        toward.set(0.0, -0.85, -0.55).applyQuaternion(world[bone.chest])
        toward.y -= 0.35 * (1 - flat)
        limb(arm, elbow, wrist, target, toward, upper, fore, restArm[side])
        world[wrist].copy(world[elbow])
        const leg = chain('leg' + s), shinBone = bone['knee' + s], end = bone['foot' + s]
        target.set(p[foot][0], p[foot][1] + sole * (1 - flat), p[foot][2])
        if (flail) target.add(wild.set(Math.cos(time * 6 + side * 2) * 0.35, 0.25 + Math.sin(time * 8 + side) * 0.3, Math.cos(time * 7 - side) * 0.35).multiplyScalar(flail))
        toward.set(...p[knee])
        limb(leg, shinBone, end, target, toward, thigh, shin, restLeg)
        // Soles stay flat on the deck.
        q.setFromEuler(euler.set(0, (p[toe] * Math.PI) / 180, 0, 'YXZ'))
        world[end].copy(q)
        if (flat > 0.001) world[end].slerp(q.copy(world[shinBone]).multiply(point), flat)
        if (flail) world[end].slerp(world[shinBone], Math.min(1, flail))
      }
      for (let i = 0; i < bones.length; i++) {
        const { parent, offset } = bones[i], r = keys[i].rotation
        if (parent < 0) {
          for (let k = 0; k < 3; k++) keys[0].translation[k] = place[0].getComponent(k) - offset[k]
          q.copy(world[0])
        } else q.copy(world[parent]).invert().multiply(world[i])
        euler.setFromQuaternion(q, 'XYZ')
        r[0] = euler.x * 57.29578
        r[1] = euler.y * 57.29578
        r[2] = euler.z * 57.29578
      }
    },
    /** Where a joint is, in the space of the board. */
    joint: (name) => place[bone[name]],
  }
  const point = new THREE.Quaternion().setFromAxisAngle(V(1, 0, 0), 1.1)
  return body
}
const limbs = [['L', 1, 'handL', 'footL', 'kneeL', 'toeL'], ['R', -1, 'handR', 'footR', 'kneeR', 'toeR']]
