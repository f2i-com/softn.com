import * as THREE from 'three'
import { across, along, lean, liftAt, middle, runs, shareOf, span } from './runs.js'

const soft = (x, z) => 0.5 + 0.25 * Math.sin(x * 0.043 + 1.3 * Math.sin(z * 0.031)) + 0.25 * Math.sin(z * 0.052 + 1.7 * Math.sin(x * 0.027 + 2))
/**
 * Woods between the runs. Every tree is one of a few models, drawn many times at once: `drawn` by
 * quarters of the mountain, near ones with all their branches and far ones with few.
 */
export function makeWoods(game, slope) {
  let seed = 41
  const random = () => ((seed = (seed * 48271) % 2147483647) - 1) / 2147483646, up = new THREE.Vector3(), halfX = (span * across) / 2, halfZ = (span * along) / 2
  const trees = [], grid = new Map(), cell = 8, key = (x, z) => Math.floor(x / cell) + ',' + Math.floor(z / cell)
  const gap = 6.4
  for (let z = halfZ - 4; z > -halfZ + 4; z -= gap) for (let x = -halfX + 4; x < halfX - 4; x += gap) {
    const px = x + (random() - 0.5) * gap * 1.3, pz = z + (random() - 0.5) * gap * 1.3, chance = random(), size = random(), kind = random()
    let out = 1e9, own = 0
    runs.forEach((run, k) => {
      const d = Math.abs(px - middle(run, pz)) / Math.hypot(1, lean(run, pz)) - run.half
      if (d < out) [out, own] = [d, k]
    })
    const edge = own === 1 ? 15 : 4.6, t = shareOf(pz)
    if (out < edge) continue
    // Few trees stand high up, and more of them in some places than in others.
    const thick = Math.min(1, Math.max(0.04, 0.12 + (t + 0.05) * 2.1)) * Math.min(1, 0.22 + (out - edge) / 22) * Math.min(1, Math.max(0, soft(px, pz) * 2.1 - 0.42))
    if (chance > thick * 0.95 || Math.abs(px - liftAt) < 7.5) continue
    slope.normal(px, pz, up, 1.5)
    if (up.y < 0.74) continue
    const s = (0.5 + 0.62 * size ** 0.7) * (0.72 + 0.4 * Math.min(1, t + 0.2)), tree = { x: px, y: slope.snow(px, pz), z: pz, s, turn: chance * 80, kind: kind < 0.42 ? 0 : kind < 0.8 ? 1 : 2, r: 0.32 * s }
    trees.push(tree)
    grid.set(key(px, pz), [...(grid.get(key(px, pz)) ?? []), tree])
  }
  const tiles = []
  function plant(made) {
    const by = new Map(), m = new THREE.Matrix4(), q = new THREE.Quaternion(), y = new THREE.Vector3(0, 1, 0), p = new THREE.Vector3(), s = new THREE.Vector3()
    for (const tree of trees) {
      const k = Math.floor((tree.x + halfX) / 96) + ',' + Math.floor((tree.z + halfZ) / 96)
      if (!by.has(k)) by.set(k, [])
      by.get(k).push(tree)
    }
    const shape = (id) => made.parts(id)[0]
    const near = [0, 1, 2].map((k) => shape('tree-' + k)), far = [0, 1, 2].map((k) => shape('far-tree-' + k))
    for (const list of by.values()) {
      const tile = { x: 0, z: 0, near: new THREE.Group(), far: new THREE.Group() }
      for (const t of list) {
        tile.x += t.x / list.length
        tile.z += t.z / list.length
      }
      for (let kind = 0; kind < 3; kind++) {
        const own = list.filter((t) => t.kind === kind)
        if (!own.length) continue
        for (const [models, group] of [[near, tile.near], [far, tile.far]]) {
          const mesh = new THREE.InstancedMesh(models[kind].geometry, models[kind].material, own.length)
          own.forEach((t, i) => mesh.setMatrixAt(i, m.compose(p.set(t.x, t.y - 0.1, t.z), q.setFromAxisAngle(y, t.turn), s.set(t.s, t.s * (0.92 + ((t.turn * 7) % 1) * 0.2), t.s))))
          mesh.castShadow = group === tile.near
          mesh.receiveShadow = group === tile.near
          mesh.computeBoundingSphere()
          group.add(mesh)
        }
      }
      game.scene.add(tile.near, tile.far)
      tiles.push(tile)
    }
    for (let k = 0; k < 3; k++) game.objects.get('tree-' + k).visible = game.objects.get('far-tree-' + k).visible = false
  }
  return {
    trees, plant,
    look({ x, z }, reach = 95) {
      for (const t of tiles) {
        const close = Math.hypot(t.x - x, t.z - z) < reach
        t.near.visible = close
        t.far.visible = !close
      }
    },
    /** The tree that somebody at this place has hit. */
    hit(x, z, r = 0.35) {
      for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (const t of grid.get(key(x + a * 2, z + b * 2)) ?? []) if (Math.hypot(t.x - x, t.z - z) < t.r + r) return t
    },
  }
}
