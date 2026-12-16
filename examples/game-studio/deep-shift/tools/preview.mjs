import { Model } from './model.mjs'
import { scenario, START, interior } from '../src/scenario.js'
import { X, Z } from '../src/camera.js'

// Studio's authoring viewport has no scripts. Four editable strips keep
// the map readable there. Play replaces the strips with cuttable instances.
export function previewNodes() {
  const map = scenario(),
    nodes = []
  const shelves = new Model(),
    face = new Model()
  for (let chunk = 0; chunk < 4; chunk++) {
    const m = new Model()
    for (let i = 0; i < 768; i++) {
      if (Math.floor((i % 32) / 8) !== chunk || map.yard.includes(i) || i === map.a || i === map.b)
        continue
      const x = X(i),
        z = Z(i),
        s = map.shelf.includes(i),
        r = Math.sin(i * 73.2) * 0.5 + 0.5
      const near =
        START.includes(i) ||
        [-1, 1, 32, -32].some((d) => map.roads.includes(i + d) || i + d === map.a || i + d === map.b)
      const y = near ? 0.38 : !interior(i) ? 2.5 + 1.8 * r : s ? 0.74 : 0.84 + 0.83 * r
      m.box(
        [x, y / 2 - 0.08, z],
        [1.953, y + 0.16, 1.953],
        s ? '10474b' : r > 0.62 ? '213041' : '192739'
      )
      if (s) shelves.box([x, y + 0.02, z], [1.73, 0.045, 0.061], '+42dfcf', [0, 25 + r * 20, 0])
      if (START.includes(i))
        for (const side of [-1, 1])
          face.box([x, y + 0.02, z + side * 0.78], [1.75, 0.04, 0.06], '+ffb547')
    }
    nodes.push(m.node('geology' + chunk, 'Terrain / Echo Basin ' + (chunk + 1), [0, 0, 0]))
  }
  nodes.push(
    shelves.node('shelfGlow', 'Effects / Living shelf', [0, 0, 0]),
    face.node('cutGlow', 'Effects / First cut', [0, 0, 0])
  )
  return nodes
}
