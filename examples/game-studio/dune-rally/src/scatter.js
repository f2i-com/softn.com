import * as THREE from 'three'
import { side } from './routes.js'

/** Bushes, stones and stakes beside the roads: one drawing for all of a kind in each part of the valley. */
export function scatter(game, made, valley, routes) {
  let seed = 41
  const random = () => ((seed = (seed * 48271) % 2147483647) - 1) / 2147483646, kinds = { bush1: [], bush2: [], pebble: [], stake: [] }, near = new Map(), cell = 8
  for (const r of routes) for (let i = 0; i < r.count; i++) {
    const key = Math.round(r.x[i] / cell) + ',' + Math.round(r.z[i] / cell)
    near.set(key, [...(near.get(key) ?? []), [r.x[i], r.z[i]]])
  }
  const toRoad = (x, z) => {
    let best = 99
    for (let a = -2; a <= 2; a++) for (let b = -2; b <= 2; b++) for (const [p, q] of near.get(Math.round(x / cell + a) + ',' + Math.round(z / cell + b)) ?? []) best = Math.min(best, Math.hypot(x - p, z - q))
    return best
  }
  const up = new THREE.Vector3(), turn = new THREE.Quaternion(), lean = new THREE.Quaternion(), upright = new THREE.Vector3(0, 1, 0), half = side / 2 - 6
  function put(kind, x, z, size, sink = 0, straight = 0) {
    if (Math.abs(x) > half || Math.abs(z) > half) return
    valley.normal(x, z, up)
    if (up.y < 0.82) return
    lean.setFromUnitVectors(upright, up.lerp(upright, straight).normalize())
    kinds[kind].push(new THREE.Matrix4().compose(new THREE.Vector3(x, valley.height(x, z) - sink, z), turn.setFromAxisAngle(upright, random() * 6.283).premultiply(lean), new THREE.Vector3(size, size * (0.8 + random() * 0.4), size)))
  }
  routes.forEach((r, k) => {
    for (let i = 0; i < r.count; i += 1) {
      const fx = Math.cos(r.heading[i]), fz = -Math.sin(r.heading[i]), dry = k === 2 ? 0.35 : 1
      for (let n = 0; n < 2; n++) {
        if (random() > 0.75 * dry) continue
        // They grow in groups, where a little water runs.
        const wet = Math.sin(r.x[i] * 0.05 + k) + Math.sin(r.z[i] * 0.061 + 2), m = random() < 0.5 ? -1 : 1, far = 6 + random() ** 1.7 * 34, x = r.x[i] + fx * m * far + (random() - 0.5) * 3, z = r.z[i] + fz * m * far + (random() - 0.5) * 3
        if (random() < 0.35 + wet * 0.35 && toRoad(x, z) > 5.6) put(random() < 0.55 ? 'bush1' : 'bush2', x, z, 0.7 + random() ** 2 * 1.3, 0.03, 0.6)
      }
      for (let n = 0; n < 2; n++) {
        if (random() > dry) continue
        const m = random() < 0.5 ? -1 : 1, far = 4.5 + random() ** 2 * 22, x = r.x[i] + fx * m * far, z = r.z[i] + fz * m * far, size = 0.12 + random() ** 4 * 0.55
        if (toRoad(x, z) > 4.4 + size) put('pebble', x, z, size, size * 0.12)
      }
      // Stakes stand closer where the road bends.
      if (i % (Math.abs(r.bend[i]) > 0.012 ? 4 : 9) === 0 && i > r.start + 2 && i < r.end - 2) for (const m of [-1, 1]) {
        const x = r.x[i] + fx * m * 5.1, z = r.z[i] + fz * m * 5.1
        if (toRoad(x, z) > 4.2) put('stake', x, z, 0.8, 0.05, 0.7)
      }
    }
  })
  const meshes = [], parts = 4, span = side / parts
  for (const [kind, all] of Object.entries(kinds)) {
    game.objects.get(kind).visible = false
    const tiles = new Map()
    for (const m of all) {
      const key = Math.floor((m.elements[12] + side / 2) / span) + parts * Math.floor((m.elements[14] + side / 2) / span)
      tiles.set(key, [...(tiles.get(key) ?? []), m])
    }
    for (const { geometry, material } of made.parts(kind)) for (const list of tiles.values()) {
      const mesh = new THREE.InstancedMesh(geometry, material, list.length)
      list.forEach((m, i) => mesh.setMatrixAt(i, m))
      mesh.castShadow = kind !== 'pebble'
      mesh.receiveShadow = true
      mesh.computeBoundingSphere()
      game.scene.add(mesh)
      meshes.push(mesh)
    }
  }
  return meshes
}
