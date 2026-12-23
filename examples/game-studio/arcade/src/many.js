import * as THREE from 'three'

const m = new THREE.Matrix4(), q = new THREE.Quaternion(), p = new THREE.Vector3(), s = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0)
/**
 * A model from `makeModels`, drawn once for each of `places`: { x, y, z, turn, tilt, size }.
 * `tilt` is a rotation before the turn. The scene object with the model is hidden.
 */
export function many(game, models, id, places, { cast = true, receive = true } = {}) {
  const group = new THREE.Group(), meshes = models.parts(id).map(({ geometry, material }) => {
    const mesh = new THREE.InstancedMesh(geometry, material, places.length)
    mesh.castShadow = cast
    mesh.receiveShadow = receive
    group.add(mesh)
    return mesh
  })
  game.objects.get(id).visible = false
  const all = {
    group, places,
    set(i, { x, y, z, turn = 0, tilt, size = 1 }) {
      q.setFromAxisAngle(up, turn)
      if (tilt) q.multiply(tilt)
      m.compose(p.set(x, y, z), q, s.setScalar(size))
      for (const mesh of meshes) mesh.setMatrixAt(i, m)
    },
    /** After `set`: the picture gets the new places. */
    done() {
      for (const mesh of meshes) mesh.instanceMatrix.needsUpdate = true
    },
  }
  places.forEach((place, i) => all.set(i, place))
  for (const mesh of meshes) mesh.computeBoundingSphere()
  game.scene.add(group)
  return all
}
