import * as THREE from 'three'

const kinds = { 5120: Int8Array, 5121: Uint8Array, 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array }, widths = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 }
const names = { POSITION: 'position', NORMAL: 'normal', COLOR_0: 'color', TEXCOORD_0: 'uv', JOINTS_0: 'skinIndex', WEIGHTS_0: 'skinWeight' }

function materialOf({ pbrMetallicRoughness: { baseColorFactor: [r, g, b, a] = [1, 1, 1, 1], metallicFactor = 1, roughnessFactor = 1 } = {}, emissiveFactor, doubleSided, alphaMode, extensions = {} }, coloured) {
  const coat = extensions.KHR_materials_clearcoat, material = coat
    ? new THREE.MeshPhysicalMaterial({ clearcoat: coat.clearcoatFactor ?? 0, clearcoatRoughness: coat.clearcoatRoughnessFactor ?? 0 })
    : new THREE.MeshStandardMaterial()
  material.color.setRGB(r, g, b)
  material.metalness = metallicFactor
  material.roughness = roughnessFactor
  material.vertexColors = coloured
  if (emissiveFactor) material.emissive.setRGB(...emissiveFactor)
  if (doubleSided) material.side = THREE.DoubleSide
  if (alphaMode === 'BLEND') Object.assign(material, { transparent: true, opacity: a, depthWrite: false })
  return material
}
/** The surfaces of a glTF file as `tools/gltf.mjs` writes it: one mesh with one buffer inside. */
export function readGltf(source) {
  const json = JSON.parse(source), uri = json.buffers[0].uri, text = uri.slice(uri.indexOf(',') + 1)
  const bytes = Uint8Array.fromBase64?.(text) ?? Uint8Array.from(atob(text), (c) => c.charCodeAt(0)), materials = []
  const attribute = (i) => {
    const { bufferView, componentType, count, type, normalized } = json.accessors[i], { byteOffset = 0, byteStride } = json.bufferViews[bufferView], Kind = kinds[componentType]
    // Short rows are padded. The padding comes along as one more number.
    const width = byteStride ? byteStride / Kind.BYTES_PER_ELEMENT : widths[type]
    return new THREE.BufferAttribute(new Kind(bytes.buffer, bytes.byteOffset + byteOffset, count * width), width, !!normalized)
  }
  return json.meshes[0].primitives.map(({ attributes, indices, material }) => {
    const geometry = new THREE.BufferGeometry(), { min, max } = json.accessors[attributes.POSITION]
    for (const name in attributes) if (names[name]) geometry.setAttribute(names[name], attribute(attributes[name]))
    if (indices !== undefined) geometry.setIndex(attribute(indices))
    // The file knows how large it is, so nobody has to look at every corner.
    geometry.boundingBox = new THREE.Box3(new THREE.Vector3(...min), new THREE.Vector3(...max))
    geometry.boundingSphere = geometry.boundingBox.getBoundingSphere(new THREE.Sphere())
    return { geometry, material: (materials[material] ??= materialOf(json.materials[material], 'COLOR_0' in attributes)) }
  })
}
/**
 * Models of the scene for a script that draws them itself, such as a hundred of one tree. The player
 * draws the scene's own models, and the script finds only an empty object there. So this reads the
 * file: from the project while it is there, and from the archive of a packed game.
 */
export function makeModels(game, ids) {
  const parts = new Map()
  for (const id of ids) {
    const { source, archiveId } = game.project.nodes.find((node) => node.id === id).model
    if (source) parts.set(id, readGltf(source))
    else fetch('./models/' + (archiveId ?? id) + '.gltf').then((answer) => {
      if (!answer.ok) throw new Error('it is not in the archive')
      return answer.text()
    }).then((text) => parts.set(id, readGltf(text))).catch((e) => {
      console.error('Could not read the model ' + id + ': ' + e.message)
      parts.set(id, [])
    })
  }
  return {
    /** Whether all of them are there. */
    get ready() {
      return parts.size === ids.length
    },
    /** The surfaces of one model: { geometry, material }. */
    parts: (id) => parts.get(id),
    /** One model as an object of its own. */
    copy(id) {
      const group = new THREE.Group()
      for (const { geometry, material } of parts.get(id)) {
        const mesh = new THREE.Mesh(geometry, material)
        mesh.castShadow = mesh.receiveShadow = true
        group.add(mesh)
      }
      return group
    },
  }
}
