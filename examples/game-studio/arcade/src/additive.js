import * as THREE from 'three'

/** A square for each instance. */
export const quad = () => {
  const g = new THREE.InstancedBufferGeometry()
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0]), 3))
  g.setIndex([0, 1, 2, 0, 2, 3])
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e5)
  return g
}
/** A mesh of light that is added to the picture. */
export const show = (game, geometry, uniforms, vertexShader, fragmentShader, order) => {
  const mesh = new THREE.Mesh(geometry, new THREE.ShaderMaterial({ uniforms, vertexShader, fragmentShader, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide }))
  mesh.frustumCulled = mesh.castShadow = mesh.receiveShadow = false
  mesh.renderOrder = order
  mesh.visible = false
  game.scene.add(mesh)
  return mesh
}
