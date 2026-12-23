import * as THREE from 'three'

const m = new THREE.Matrix4(), q = new THREE.Quaternion(), o = new THREE.Quaternion(), p = new THREE.Vector3(), s = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0), side = new THREE.Vector3(0, 0, 1)
/** Up to `max` copies of a model that are set anew for every board. The object with the model in the scene is hidden. */
export function makeCrowd(game, models, id, max, { cast = true, parent = game.scene } = {}) {
  const meshes = models.parts(id).map(({ geometry, material }) => {
    const mesh = new THREE.InstancedMesh(geometry, material, max)
    mesh.castShadow = cast
    mesh.receiveShadow = true
    mesh.frustumCulled = false
    mesh.count = 0
    mesh.visible = false
    parent.add(mesh)
    return mesh
  })
  const crowd = {
    count: 0,
    /** `turn` is about Y, `lean` about Z before it, and `tilt` a rotation instead of both. `size` is a number or one for each axis. */
    set(i, { x, y, z, turn = 0, lean = 0, tilt, size = 1 }) {
      if (tilt) q.copy(tilt)
      else {
        q.setFromAxisAngle(up, turn)
        if (lean) q.multiply(o.setFromAxisAngle(side, lean))
      }
      m.compose(p.set(x, y, z), q, Array.isArray(size) ? s.set(...size) : s.setScalar(size))
      for (const mesh of meshes) mesh.setMatrixAt(i, m)
    },
    add(place) {
      if (crowd.count < max) crowd.set(crowd.count++, place)
    },
    clear() {
      crowd.count = 0
    },
    done() {
      for (const mesh of meshes) {
        mesh.count = crowd.count
        mesh.visible = crowd.count > 0
        mesh.instanceMatrix.needsUpdate = true
      }
    },
  }
  return crowd
}
