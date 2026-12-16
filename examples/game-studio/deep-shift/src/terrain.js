import * as T from 'three'
import { X, Z } from './camera.js'
import { quietReady } from './routes.js'
import { START, interior } from './scenario.js'

// Separate geological stream. Adjacent cells share a strata direction, never RNG state.
function noise(i) {
  const n = Math.sin(i * 7.317 + 71.1) * 43758.545
  return n - Math.floor(n)
}
function formation(kind, compact) {
  // Three shelves of cleaved basalt, bevelled at different angles.
  const p = [],
    rgb = []
  function face(points, tone) {
    for (let k = 2; k < points.length; k++)
      for (const v of [points[0], points[k - 1], points[k]]) {
        p.push(...v)
        rgb.push(tone, tone, tone)
      }
  }
  const cut = (i) => 0.09 + noise(kind * 23 + i) * 0.34
  const edge = [
    [-1, -1 + cut(1)],
    [-1, 1 - cut(2)],
    [-1 + cut(3), 1],
    [1 - cut(4), 1],
    [1, 1 - cut(5)],
    [1, -1 + cut(6)],
    [1 - cut(7), -1],
    [-1 + cut(8), -1],
  ]
  let last
  // Preserve the bevel and the same cap heights for picking. On small
  // screens use one dark, faceted side beneath the illuminated lip.
  const rings = [
    [0.995, -0.2, 1],
    [0.99, 0.28, 0.55],
    [0.954, 0.32, 0.97],
    [0.942, 0.49, 0.56],
    [0.98, 0.56, 1.36],
    [0.965, 0.87, 0.83],
    [0.82, 1, 1.22],
  ]
  for (const [scale, y, tone] of compact ? [rings[0], rings[5], rings[6]] : rings) {
    const ring = edge.map(([x, z], i) => [scale * x, y + noise(i + 8 * kind) * 0.115, scale * z])
    if (last)
      for (let j = 0; j < 8; j++) {
        const k = (j + 1) % 8
        const shade = compact && y < 1 ? 0.62 : tone
        face([last[j], last[k], ring[k], ring[j]], shade * (0.88 + 0.27 * noise(j + kind)))
      }
    last = ring
  }
  for (let i = 0; i < 8; i++)
    face([last[i], last[(i + 1) % 8], [0.18, 1.072, -0.16]], 0.96 + noise(i + kind) * 0.1)
  const geo = new T.BufferGeometry()
  geo.setAttribute('position', new T.Float32BufferAttribute(p, 3))
  geo.setAttribute('color', new T.Float32BufferAttribute(rgb, 3))
  geo.computeVertexNormals()
  return geo
}
export function pool(scene, geometry, material, size) {
  const m = new T.InstancedMesh(geometry, material, size),
    pose = new T.Object3D(),
    color = new T.Color()
  m.count = 0
  m.frustumCulled = false
  m.visible = false
  return {
    mesh: m,
    add(x, y, z, w, h, d, tint, yaw = 0, tilt = 0) {
      if (m.count >= size) return
      pose.position.set(x, y, z)
      pose.scale.set(w, h, d)
      pose.rotation.set(tilt, yaw, 0)
      pose.updateMatrix()
      m.setMatrixAt(m.count, pose.matrix)
      m.setColorAt(m.count++, color.set(tint))
    },
    clear() {
      m.count = 0
    },
    flush() {
      m.visible = !!m.count
      // Hidden nodes still cross the worker bridge. Park empty batches
      // outside the graph, ready to reattach on their next nonempty use.
      if (!m.count) {
        m.removeFromParent()
        return
      }
      if (!m.parent) scene.add(m)
      for (const attr of [m.instanceMatrix, m.instanceColor]) {
        attr.clearUpdateRanges()
        attr.addUpdateRange(0, m.count * attr.itemSize)
        attr.needsUpdate = true
      }
    },
  }
}
export function terrain(g) {
  const scene = g.scene,
    box = new T.BoxGeometry(),
    stone = new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 })
  const rough = new T.MeshStandardMaterial({ flatShading: true }),
    flat = new T.MeshBasicMaterial()
  const quartz = new T.CylinderGeometry(0.54, 1, 1, 5),
    shale = new T.DodecahedronGeometry(1)
  // A road, vein or marker is always seen from above. A compact batch
  // only needs the upward face. Its top coincides with the full box.
  const top = new T.PlaneGeometry(1, 1).rotateX(-Math.PI / 2).translate(0, 0.5, 0)
  const batches = []
  function makeBatches(compact) {
    const strata = compact ? [formation(0, true)] : [0, 1, 2, 3].map((i) => formation(i, false))
    const slab = compact ? top : box
    const marked = pool(scene, slab, flat, 5400)
    const chunks = Array.from({ length: 4 }, () => {
      const rock = strata.map((geo) => pool(scene, geo, stone, compact ? 192 : 48))
      const ground = pool(scene, slab, rough, 192)
      const paint = pool(scene, slab, flat, 1290)
      const salt = compact ? null : pool(scene, quartz, rough, 960)
      const rubble = compact ? null : pool(scene, shale, rough, 576)
      return {
        rock,
        ground,
        paint,
        salt,
        rubble,
        all: [...rock, ground, paint, salt, rubble].filter(Boolean),
      }
    })
    return { chunks, marked }
  }
  let chunks, marked
  const previousRoads = new Uint8Array(768)
  let priorPlan = [],
    priorSel = -1,
    turn = -1,
    detail
  const heights = new Float32Array(768)
  let world,
    rev = -1,
    prior = '',
    outline = ''
  function draw(s, ui) {
    const { map } = s,
      sel = ui.sel
    const compact = !!(s.settings.low || ui.compact)
    const key = ui.plan.join('.') + '|' + compact + '|' + sel + '|' + ui.turn
    if (world !== s || rev !== s.revision || key !== prior) {
      const changed = world !== s || detail !== compact || turn !== ui.turn
      if (detail !== compact) {
        if (chunks) {
          marked.mesh.removeFromParent()
          for (const chunk of chunks) for (const m of chunk.all) m.mesh.removeFromParent()
        }
        const next = (batches[+compact] ??= makeBatches(compact))
        chunks = next.chunks
        marked = next.marked
      }
      const dirty = new Set()
      function invalidate(cell) {
        if (cell < 0) return
        const col = cell % 32
        dirty.add(col >> 3)
        dirty.add((col + (ui.turn < 2 ? 1 : -1)) >> 3)
      }
      for (const c of priorPlan) invalidate(c)
      for (const c of ui.plan) invalidate(c)
      invalidate(sel)
      invalidate(priorSel)
      // A cut or a generator changes local road borders and wall heights
      // at most one cell away. Invalidate both sides of a strip boundary.
      if (world !== s || rev !== s.revision) {
        if (!changed)
          for (let i = 0; i < 768; i++) {
            if (previousRoads[i] === s.roads[i]) continue
            const col = i % 32
            dirty.add(col >> 3)
            dirty.add((col - 1) >> 3)
            dirty.add((col + 1) >> 3)
          }
        previousRoads.set(s.roads)
      }
      turn = ui.turn
      priorSel = sel
      priorPlan = ui.plan.slice()
      detail = compact
      world = s
      rev = s.revision
      prior = key
      outline = ''
      const palette = [0x1b2938, 0x202e40, 0x1c2c3b, 0x223342, 0x24374a, 0x1b2a3d]
      const roads = s.roads,
        shelf = new Set(map.shelf)
      const rx = [1, 1, -1, -1][ui.turn],
        rz = [1, -1, -1, 1][ui.turn]
      const plan = new Set(ui.plan)
      const generators = new Set(s.generators.map((g) => g.cell))
      for (let index = 0; index < chunks.length; index++) {
        if (!changed && !dirty.has(index)) continue
        const { rock, paint, salt, ground, rubble, all } = chunks[index]
        for (const m of all) m.clear()
        for (let local = 0; local < 192; local++) {
          const i = index * 8 + (local >> 3) * 32 + (local % 8)
          heights[i] = 0
          if (map.yard.includes(i) || i === map.a || i === map.b) continue
          const x = X(i),
            z = Z(i),
            id = i + map.seed * 13,
            r = noise(id),
            f = shelf.has(i)
          if (!roads[i] && !generators.has(i)) {
            const cliff = !interior(i)
            const near = roads[i - 1] || roads[i + 1] || roads[i + 32] || roads[i - 32]
            const ridge = Math.cos(x * 0.4 + z * 0.2) + Math.sin(x * 0.28 - z * 0.31)
            const h = cliff
              ? 2.7 + r * 2
              : f
                ? 0.64 + r * 0.28
                : near || START.includes(i)
                  ? 0.42 + r * 0.29
                  : 1.04 + r * 0.76 + ridge * 0.39
            const viewed = [i - rx, i - 32 * rz, i - rx - 32 * rz]
            const low = viewed.some(
              (k) =>
                roads[k] || START.includes(k) || k === map.a || k === map.b || k === sel || plan.has(k),
            )
            const y = low ? 0.23 : h
            heights[i] = y * 1.115
            rock[i % rock.length].add(
              x,
              -0.045,
              z,
              1,
              y,
              1,
              f ? 0x13434a : cliff ? 0x13202f : palette[Math.floor(noise(id + 341) * 6)],
              (Math.floor(r * 4) * Math.PI) / 2,
            )
            // Basalt scree, rust-coloured inclusions and small fans of salt.
            if (!compact && !near && !low && !START.includes(i)) {
              const mineral = noise(id + 1047)
              const size = cliff ? 1.4 : 0.7
              if (!f && mineral > 0.3)
                for (let j = 0; j < 3; j++) {
                  const a = noise(j + id + 61) * 0.77
                  const n = 0.16 + a * size * 0.34
                  rubble.add(
                    x - 0.55 + j * 0.34,
                    heights[i] - 0.12,
                    z - 0.61 + a,
                    n,
                    n * (0.7 + r * 0.6),
                    n * 0.84,
                    mineral > 0.96 ? 0x67422d : 0x27384b,
                    j * 2,
                    r,
                  )
                }
              if (f ? mineral > 0.64 : mineral < 0.094)
                for (let j = 0; j < 5; j++) {
                  const a = noise(id + j + 54)
                  const d = 0.36 + size * 1.02 * a
                  salt.add(
                    x - 0.36 + j * 0.144,
                    heights[i] + d * 0.31 - 0.09,
                    z - 0.52 + 0.38 * a,
                    0.093 + a * 0.066,
                    d,
                    0.13,
                    f ? 0x5fffee : j % 2 ? 0xbfe3e5 : 0x719bb9,
                    j,
                    0.54 - j * 0.26,
                  )
                }
            }
          } else {
            ground.add(x, -0.13, z, 1.954, 0.26, 1.954, f ? 0x286162 : r < 0.38 ? 0x485968 : 0x4e5e70)
            if (!f && i % 3 === 0) paint.add(x - 0.77, 0.012, z - 0.77, 0.11, 0.012, 0.11, 0x8196a1)
            for (const d of [-1, 1]) {
              if (!roads[i + d]) paint.add(x + d * 0.83, 0.015, z, 0.063, 0.01, 1.44, 0xadb7ba)
              if (!roads[i + d * 32]) paint.add(x, 0.015, z + d * 0.83, 1.44, 0.01, 0.063, 0xadb7ba)
            }
          }
          if (f) {
            const y = heights[i] + 0.017
            // Branching per-cell fractures connect at the midpoints of their shared edges.
            function vein(a, b, c, d, w, color) {
              const length = Math.hypot(c - a, d - b)
              paint.add(
                x + (a + c) / 2,
                y,
                z + (b + d) / 2,
                length + 0.025,
                0.025,
                w,
                color,
                Math.atan2(b - d, c - a),
              )
            }
            const a = r * 0.6 - 0.3,
              b = noise(id + 32) * 0.6 - 0.3
            for (const d of [-1, 1]) {
              const j = noise(id + d * 3) * 0.64 - 0.32
              const bright = roads[i] ? 0x3fb9ba : 0x41e5d6
              vein(a, b, 0.49 * d, j, 0.047, bright)
              vein(0.49 * d, j, d, 0, 0.071, bright)
              vein(a, b, -j, 0.55 * d, 0.04, 0x3ec6bc)
              vein(-j, 0.55 * d, 0, d, 0.034, 0x3ec6bc)
              vein(-j, 0.55 * d, 0.36 - j, 0.72 * d, 0.028, 0x32a59f)
            }
          }
        }
        for (const m of all) m.flush()
      }
    }
    const cells = ui.plan.length ? ui.plan : s.cuts.length ? s.cuts : START.filter((i) => !s.roads[i])
    const sig =
      key +
      '|' +
      rev +
      '|' +
      cells.join('.') +
      '|' +
      ui.tool +
      '|' +
      ui.plan.length +
      '|' +
      ui.tab +
      '|' +
      ui.route.join('.') +
      '|' +
      s.resonance +
      '|' +
      s.seams.B.quiet
    if (sig === outline) return
    outline = sig
    marked.clear()
    function frame(i, tint, half) {
      const x = X(i),
        z = Z(i),
        y = heights[i] + 0.065
      for (const d of [-1, 1])
        for (const e of [-1, 1]) {
          marked.add(x + d * 0.88, y, z + e * (0.88 - half / 2), 0.075, 0.034, half, tint)
          marked.add(x + d * (0.88 - half / 2), y, z + e * 0.88, half, 0.034, 0.075, tint)
        }
    }
    function dotted(path, tint, d) {
      for (const i of path) {
        const y = heights[i] + 0.09
        marked.add(X(i), y + 0.22, Z(i) + d, 0.32, 0.05, 0.32, tint, 0.785)
      }
    }
    if (!ui.plan.length && ui.tab === 'routes') {
      dotted(map.short, 0xffad41, 0.12)
      dotted(map.quiet, 0x92fce9, -0.12)
    } else if (!ui.plan.length && (s.resonance || s.seams.B.quiet) && !quietReady(s, 'B')) {
      dotted(
        map.quiet.filter((i) => !s.roads[i]),
        0x92fce9,
        0,
      )
    }
    if (ui.tool === 'build' && !ui.plan.length)
      dotted(
        map.yard.filter((i) => s.roads[i] && i !== 393),
        0x58dccb,
        0,
      )
    if (ui.route.length) dotted(ui.route, 0xfdf4a0, -0.22)
    for (const i of cells) frame(i, ui.plan.length ? 0x59fce2 : 0xffb547, 0.56)
    if (sel >= 0) frame(sel, 0xfff1c9, 0.42)
    marked.flush()
  }
  return { draw, heights }
}
