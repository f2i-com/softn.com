import * as T from 'three'
import { pool } from './terrain.js'
import { X, Z } from './camera.js'

// All effect clocks are cosmetic. No cut, transfer or load is driven by these.
export function effects(g) {
  const scene = g.scene
  const spark = pool(scene, new T.OctahedronGeometry(1), new T.MeshBasicMaterial(), 112)
  const light = new T.PointLight(0x51fff0, 0, 13)
  scene.add(light)
  const mesh = (shape, color, opacity) => {
    const m = new T.Mesh(
      shape,
      new T.MeshBasicMaterial({
        color,
        transparent: true,
        opacity,
        side: T.DoubleSide,
        depthWrite: false,
        blending: T.AdditiveBlending,
      }),
    )
    scene.add(m)
    return m
  }
  const ring = new T.RingGeometry(0.977, 1, 48)
  const pulse = [0, 1, 2].map(() => mesh(ring, 0x4afcee, 0.5))
  const shafts = [0, 1, 2, 3].map((i) =>
    mesh(new T.CylinderGeometry(2 + 0.51 * i, 0.47 + 0.33 * i, 22, 12, 1, true), 0xffd883, 0.13),
  )
  const beam = new T.CylinderGeometry(0.045, 0.44, 1.8, 7, 1, true)
  const lamps = Array.from({ length: 6 }, () => mesh(beam, 0xffedb2, 0.082))
  const sun = g.sun
  const contact = scene.userData.softnOcclusion
  let world,
    shock = 0,
    where = 0,
    last = -1,
    compact
  function event(e, u) {
    if (e.type === 'cross' || e.type === 'reveal') {
      shock = u.time + 2.25
      where = e.cell || u.s.map.shelf[Math.floor(u.s.map.shelf.length / 2)]
    }
  }
  function draw(u) {
    const { s, dawn } = u,
      { reduced } = s.settings
    const low = !!(s.settings.low || u.compact)
    if (world !== s) {
      world = s
      shock = 0
      last = -1
    }
    if (compact !== low) {
      // Pick the key light's shadow budget once. Changing its attachment
      // during a live resize can invalidate an active Three WebGPU binding.
      // A phone starts without a shadow map. Geometry, SSAO and headlight
      // effects remain switchable while the camera or viewport moves.
      if (sun && compact === undefined) sun.castShadow = !low
      compact = low
      scene.userData.softnOcclusion = low ? 0 : contact
      for (const m of [...lamps, pulse[2], shafts[1], shafts[3]]) {
        if (low) m.removeFromParent()
        else if (!m.parent) scene.add(m)
      }
    }
    const t = reduced ? 0 : u.time
    const q = (shock - u.time) / 2.25
    light.intensity = dawn
      ? dawn * 120
      : q > 0
        ? 60 * q
        : s.resonance
          ? 14 + Math.sin(t * 3) * 7
          : 0
    if (dawn) {
      light.color.set(0xffdfa4)
      light.position.set(-6, 4, 0)
    } else {
      light.color.set(0x51fff0)
      light.position.set(X(where), 2.6, Z(where))
    }
    pulse.forEach((m, i) => {
      const r = 1 - q - 0.13 * i
      m.visible = r >= 0 && r < 1 && !reduced && (!low || i < 2)
      if (!m.visible) return
      m.position.set(X(where), 0.13 + r * 2, Z(where))
      m.rotation.x = -Math.PI / 2
      m.scale.setScalar(0.46 + r * 12)
      m.material.opacity = 0.93 * (1 - r)
    })
    shafts.forEach((m, i) => {
      m.visible = dawn > 0 && (!low || i % 2 === 0)
      if (!m.visible) return
      m.position.set(-6, 11, 0)
      m.scale.set(dawn, 1, dawn)
      m.rotation.y = t * (i % 2 ? 1 : -1) * 0.26
      m.material.opacity = (0.15 - 0.025 * i) * dawn * (low ? 1.6 : 1)
    })
    if (low) {
      if (spark.mesh.visible) {
        spark.clear()
        spark.flush()
      }
      return
    }
    let k = 0
    for (const truck of s.trucks) {
      const obj = g.objects.get(truck.id),
        a = obj.rotation.y
      for (const side of [-0.31, 0.31]) {
        const m = lamps[k++]
        m.visible = truck.powered || u.menu === 'title'
        if (!m.visible) continue
        m.position.set(
          obj.position.x + Math.cos(a) * 1.7 + Math.sin(a) * side,
          0.315,
          obj.position.z - Math.sin(a) * 1.7 + Math.cos(a) * side,
        )
        m.rotation.set(0, a, 1.285, 'YXZ')
      }
    }
    while (k < lamps.length) lamps[k++].visible = false
    // Batch the low-speed dust independently of the truck transforms.
    const sample = Math.floor(t * (q > 0 || dawn || s.power.cutter ? 30 : 15))
    if (last === sample && spark.mesh.visible === !reduced) return
    last = sample
    spark.clear()
    if (!reduced) {
      for (let i = 0; i < 42; i++) {
        const f = (t * 0.13 + i * 0.359) % 1
        const a = i * 23.1 + t * 0.4
        const size = 0.026 * Math.sin(Math.PI * f)
        spark.add(
          4 + Math.sin(i * 214.1) * 17 + 0.58 * Math.cos(a),
          0.14 + f * 4,
          Math.cos(i * 354) * 8 + 0.45 * Math.sin(a),
          size,
          size,
          size,
          i % 4 ? 0x607b91 : 0xffd791,
        )
      }
      if (s.cuts.length && s.power.cutter && !u.paused) {
        const c = g.objects.get('cutter'),
          a = c.rotation.y
        for (let i = 0; i < 13; i++) {
          const f = (t * 2.3 + i * 0.517) % 1,
            d = 0.8 + Math.sin(i * 26) * f * 0.79
          spark.add(
            c.position.x + Math.cos(a) * d + Math.sin(i) * f,
            0.25 + 3.4 * f * (1 - f),
            c.position.z - Math.sin(a) * d + Math.cos(i) * f,
            0.036,
            0.077,
            0.039,
            i % 3 ? 0xffbb45 : 0xfff9cc,
            i,
            f * 3,
          )
        }
      }
      if (q > 0 || s.resonance || dawn)
        for (let i = 0; i < 40; i++) {
          const f = (t * 0.49 + i * 0.147) % 1
          const c = s.map.shelf[i % s.map.shelf.length]
          spark.add(
            (dawn ? -6 : X(c)) + Math.cos(i),
            0.51 + f * (dawn ? 8 : 2),
            (dawn ? 0 : Z(c)) + Math.sin(i),
            0.047,
            0.15,
            0.047,
            dawn ? 0xffda9c : 0x65fff1,
          )
        }
    }
    spark.flush()
  }
  return { draw, event }
}
