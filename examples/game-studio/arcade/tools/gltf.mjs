import { base64, joined } from './bytes.mjs'

/** Directions in a byte each, and one spare. */
function fours(normals) {
  const out = new Int8Array((normals.length / 3) * 4)
  for (let i = 0, o = 0; i < normals.length; i += 3, o += 4) for (let k = 0; k < 3; k++) out[o + k] = Math.round(normals[i + k] * 127)
  return out
}
/** Four shares that add up to 255. */
function shares(weights) {
  const out = new Uint8Array(weights.length)
  for (let i = 0; i < weights.length; i += 4) {
    let left = 255
    for (let k = 3; k > 0; k--) left -= out[i + k] = Math.round(weights[i + k] * 255)
    out[i] = left
  }
  return out
}

/** A small glTF writer: one buffer, coloured surfaces and at most one skin. */
export function writeGltf(parts, bones) {
  const chunks = [],
    views = [],
    accessors = []
  let at = 0
  const add = (array, type, componentType, extra = {}) => {
    const bytes = new Uint8Array(array.buffer, array.byteOffset, array.byteLength),
      pad = (4 - (bytes.length % 4)) % 4
    chunks.push(bytes, new Uint8Array(pad))
    const { normalized, stride, ...rest } = extra
    views.push({ buffer: 0, byteOffset: at, byteLength: bytes.length, ...(stride && { byteStride: stride }) })
    at += bytes.length + pad
    const width = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 }[type]
    accessors.push({ bufferView: views.length - 1, componentType, count: stride ? bytes.length / stride : array.length / width, type, ...(normalized && { normalized }), ...rest })
    return accessors.length - 1
  }
  const materials = [],
    primitives = parts.map(({ positions, normals, colors, index, joints, weights, material }) => {
      const min = [Infinity, Infinity, Infinity],
        max = [-Infinity, -Infinity, -Infinity]
      for (let i = 0; i < positions.length; i++) {
        min[i % 3] = Math.min(min[i % 3], positions[i])
        max[i % 3] = Math.max(max[i % 3], positions[i])
      }
      const attributes = {
        POSITION: add(Float32Array.from(positions), 'VEC3', 5126, { min: min.map(Math.fround), max: max.map(Math.fround) }),
        NORMAL: add(fours(normals), 'VEC3', 5120, { normalized: true, stride: 4 }),
        COLOR_0: add(Uint16Array.from(colors, (c) => Math.round(Math.min(1, Math.max(0, c)) * 65535)), 'VEC4', 5123, { normalized: true }),
      }
      if (joints) {
        attributes.JOINTS_0 = add(Uint8Array.from(joints), 'VEC4', 5121)
        attributes.WEIGHTS_0 = add(shares(weights), 'VEC4', 5121, { normalized: true })
      }
      materials.push(material)
      return { attributes, indices: positions.length < 196605 ? add(Uint16Array.from(index), 'SCALAR', 5123) : add(Uint32Array.from(index), 'SCALAR', 5125), material: materials.length - 1 }
    })
  const json = { asset: { version: '2.0', generator: 'Offshore' }, scene: 0, materials, meshes: [{ primitives }] }
  if (bones) {
    const world = []
    json.nodes = bones.map(({ name, parent, offset }, i) => {
      world[i] = parent < 0 ? offset : offset.map((v, k) => v + world[parent][k])
      const children = bones.flatMap((b, k) => (b.parent === i ? [k] : []))
      return { name, translation: offset, ...(children.length && { children }) }
    })
    json.nodes.push({ mesh: 0, skin: 0, name: 'Body' })
    const inverse = new Float32Array(bones.length * 16)
    world.forEach((p, i) => inverse.set([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -p[0], -p[1], -p[2], 1], i * 16))
    json.skins = [{ joints: bones.map((_, i) => i), inverseBindMatrices: add(inverse, 'MAT4', 5126), skeleton: 0 }]
    json.scenes = [{ nodes: [0, bones.length] }]
  } else {
    json.nodes = [{ mesh: 0 }]
    json.scenes = [{ nodes: [0] }]
  }
  json.extensionsUsed = ['KHR_mesh_quantization']
  json.extensionsRequired = ['KHR_mesh_quantization']
  if (materials.some((m) => m.extensions?.KHR_materials_clearcoat)) json.extensionsUsed.push('KHR_materials_clearcoat')
  const buffer = joined(chunks)
  json.bufferViews = views
  json.accessors = accessors
  json.buffers = [{ byteLength: buffer.length, uri: 'data:application/octet-stream;base64,' + base64(buffer) }]
  const min = [0, 1, 2].map((k) => Math.min(...primitives.map((p) => accessors[p.attributes.POSITION].min[k]))),
    max = [0, 1, 2].map((k) => Math.max(...primitives.map((p) => accessors[p.attributes.POSITION].max[k])))
  return {
    source: JSON.stringify(json),
    clips: [],
    bones: (bones ?? []).map((b) => b.name),
    ...(bones && {
      joints: bones.map(({ parent, offset }, i) => {
        const child = bones.find((b) => b.parent === i)
        return { parent, offset, rotation: [0, 0, 0, 1], scale: [1, 1, 1], tip: child ? child.offset : offset.map((v) => v || 0.001) }
      }),
    }),
    size: max.map((v, k) => v - min[k]),
    center: max.map((v, k) => (v + min[k]) / 2),
  }
}
/** sRGB hex to the linear colours that glTF keeps. */
export const linear = (hex) => [1, 3, 5].map((i) => {
  const c = parseInt(hex.slice(i, i + 2), 16) / 255
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
})
