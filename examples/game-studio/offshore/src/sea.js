import * as THREE from 'three'

/** A square of two by two with many more points than an editable object may have. */
export function denseGrid(across, along) {
  const nx = across + 1,
    ny = along + 1,
    points = new Float32Array(nx * ny * 3)
  let i = 0
  for (let y = 0; y < ny; y++) {
    const z = (2 * y) / along - 1
    for (let x = 0; x < nx; x++) {
      points[i] = (2 * x) / across - 1
      points[i + 2] = z
      i += 3
    }
  }
  const index = new Uint32Array(across * along * 6)
  i = 0
  for (let y = 0; y < along; y++) {
    let a = y * nx
    for (let x = 0; x < across; x++, a++) {
      index[i++] = a
      index[i++] = a + nx
      index[i++] = a + 1
      index[i++] = a + 1
      index[i++] = a + nx
      index[i++] = a + nx + 1
    }
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.BufferAttribute(points, 3))
  geometry.setIndex(new THREE.BufferAttribute(index, 1))
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e5)
  geometry.boundingBox = new THREE.Box3(new THREE.Vector3(-1e5, -1e5, -1e5), new THREE.Vector3(1e5, 1e5, 1e5))
  return geometry
}

const meshOf = (object) => {
  let found
  object.traverse((part) => {
    if (!found && part.isMesh) found = part
  })
  return found
}

/** Takes over the ocean of the scene: a finer grid, smooth textures and the values that move the wave. */
export function takeSea(game, fine = true) {
  const mesh = meshOf(game.objects.get('ocean')),
    { uniforms } = mesh.material
  if (mesh.userData.fine !== fine) {
    mesh.geometry.dispose()
    mesh.geometry = fine ? denseGrid(420, 270) : denseGrid(280, 190)
    mesh.userData.fine = fine
    mesh.frustumCulled = false
    mesh.castShadow = false
    mesh.receiveShadow = true
    for (const name of ['imageMap1', 'imageMap2']) {
      const texture = uniforms[name].value
      texture.generateMipmaps = true
      texture.minFilter = THREE.LinearMipmapLinearFilter
      // Sharp at a distance, and most of what the sea costs on a small graphics chip.
      texture.anisotropy = fine ? 4 : 1
      texture.needsUpdate = true
    }
  }
  return uniforms
}
