// Build-time only. Bake the kit's flat-shaded parts into indexed glTF meshes,
// one draw per finish. Keep pivots in authored units so the SDK can animate
// loads, jaws and axles directly, without a second animation clock.
import { Color, Euler, Vector3 } from 'three'
import { makeNode } from '@softn/game'

const pigments = new Map()
const add = (a, b) => a.map((x, i) => x + b[i])
const turn = (angles) => new Euler(...angles.map((x) => (x * Math.PI) / 180))
export class Model {
  batches = new Map()
  face(points, paint) {
    const glow = paint[0] === '+'
    const tint = glow ? paint.slice(1) : paint
    if (!pigments.has(tint)) pigments.set(tint, new Color('#' + tint).toArray())
    const color = pigments.get(tint)
    const key = glow ? tint : 'paint'
    if (!this.batches.has(key)) this.batches.set(key, { p: [], c: [], i: [], seen: new Map() })
    const batch = this.batches.get(key)
    const indices = points.map((p) => {
      const v = p.map((x) => Math.round(x * 10000) / 10000)
      const id = tint + v.join('/')
      if (!batch.seen.has(id)) {
        batch.seen.set(id, batch.p.length / 3)
        batch.p.push(...v)
        batch.c.push(...color)
      }
      return batch.seen.get(id)
    })
    for (let k = 2; k < indices.length; k++) batch.i.push(indices[0], indices[k - 1], indices[k])
    return this
  }
  box(center, dimensions, paint, angles = [0, 0, 0]) {
    const rotation = turn(angles)
    const corners = Array.from({ length: 8 }, (_, i) => {
      const v = new Vector3(...dimensions.map((d, j) => d * (i & (1 << j) ? 0.5 : -0.5)))
      return add(center, v.applyEuler(rotation).toArray())
    })
    for (const face of [
      [0, 2, 3, 1],
      [4, 5, 7, 6],
      [0, 4, 6, 2],
      [1, 3, 7, 5],
      [2, 6, 7, 3],
      [0, 1, 5, 4],
    ])
      this.face(
        face.map((i) => corners[i]),
        paint
      )
    return this
  }
  rod(a, b, r, paint, n = 8, end = r) {
    const axis = new Vector3(...b).sub(new Vector3(...a)).normalize()
    const x = new Vector3(0, 0, 1)
    if (Math.abs(axis.z) > 0.95) x.set(1, 0, 0)
    x.cross(axis).normalize()
    const y = axis.clone().cross(x)
    const ring = (point, radius) =>
      Array.from({ length: n }, (_, j) => {
        const v = (j * Math.PI * 2) / n
        return add(
          point,
          x
            .clone()
            .multiplyScalar(radius * Math.cos(v))
            .addScaledVector(y, radius * Math.sin(v))
            .toArray()
        )
      })
    const low = ring(a, r),
      high = ring(b, end)
    for (let j = 0; j < n; j++) {
      const k = (j + 1) % n
      this.face(end ? [low[j], low[k], high[k], high[j]] : [low[j], low[k], b], paint)
    }
    if (end) this.face(high, paint)
    this.face(low.reverse(), paint)
    return this
  }
  asset() {
    const buffers = [],
      bufferViews = [],
      accessors = [],
      primitives = [],
      materials = []
    let length = 0
    const min = [Infinity, Infinity, Infinity],
      max = [-Infinity, -Infinity, -Infinity]
    function attr(values, index = false, bounds = false) {
      const data = index ? new Uint16Array(values) : new Float32Array(values)
      if (index && values.some((i) => i > 65535))
        throw new Error('Split this mesh into smaller batches.')
      if (!data.every(Number.isFinite)) throw new Error('Invalid vertex')
      const pad = (4 - (length % 4)) % 4
      buffers.push(Buffer.alloc(pad), Buffer.from(data.buffer))
      length += pad
      const bufferView =
        bufferViews.push({ buffer: 0, byteOffset: length, byteLength: data.byteLength }) - 1
      length += data.byteLength
      const info = {
        bufferView,
        componentType: index ? 5123 : 5126,
        type: index ? 'SCALAR' : 'VEC3',
        count: index ? data.length : data.length / 3,
      }
      if (bounds) {
        info.min = [Infinity, Infinity, Infinity]
        info.max = [-Infinity, -Infinity, -Infinity]
        data.forEach((v, j) => {
          const a = j % 3
          min[a] = Math.min(min[a], v)
          max[a] = Math.max(max[a], v)
          info.min[a] = Math.min(info.min[a], v)
          info.max[a] = Math.max(info.max[a], v)
        })
      }
      return accessors.push(info) - 1
    }
    for (const [key, { p, c, i }] of this.batches) {
      const material =
        materials.push({
          pbrMetallicRoughness: { roughnessFactor: 0.76, metallicFactor: 0.08 },
          emissiveFactor: key === 'paint' ? undefined : pigments.get(key),
        }) - 1
      primitives.push({
        attributes: { POSITION: attr(p, false, true), COLOR_0: attr(c) },
        indices: attr(i, true),
        material,
      })
    }
    const gltf = {
      asset: { version: '2.0', generator: 'Deep Shift' },
      scene: 0,
      scenes: [{ nodes: [0] }],
      nodes: [{ mesh: 0 }],
      meshes: [{ primitives }],
      materials,
      bufferViews,
      accessors,
      buffers: [
        {
          byteLength: length,
          uri: 'data:application/octet-stream;base64,' + Buffer.concat(buffers).toString('base64'),
        },
      ],
    }
    return {
      source: JSON.stringify(gltf),
      size: max.map((n, i) => n - min[i]),
      center: max.map((n, i) => (n + min[i]) / 2),
      bones: [],
      clips: [],
    }
  }
  node(id, name, position, opts = {}) {
    return makeNode('gltf', id, { name, position, model: this.asset(), ...opts })
  }
}
