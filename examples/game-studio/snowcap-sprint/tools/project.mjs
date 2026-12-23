import { createProject, createShader, makeNode } from '@softn/game'
import { groundFragment, groundUniforms, groundVertex } from '../src/ground.js'
import { looks } from '../src/looks.js'
import { cells, span, top } from '../src/runs.js'

/** The scene as it opens in Game Studio, from what `assets()` has made and the script. */
export function author(made, code = '') {
  const project = createProject('Snowcap Sprint'), { lens, sun, sunColor, sunDirection, background, fog, environment } = looks[0]
  Object.assign(project, {
    renderer: 'webgl2',
    description: 'A snowboard race down three runs of one mountain.',
    controls: { stick: true },
    sun, sunColor, sunDirection, background, fog, environment,
    fill: 0.3,
    shadows: { distance: 90 },
    bloom: 0.2,
    occlusion: 0.7,
    lens: { edges: 'temporal', toneMapping: 'aces', contrast: 1.03, sharpen: 0.2, vignette: 0.18, grain: 0.03, motionBlur: 0.4, contactShadows: 0.5, contactDistance: 0.4, occlusionRadius: 0.7, ...lens },
    camera: { position: [-166, 8, top + 8], target: [-170, -4, top - 30], fov: 50 },
    radius: 500,
    sounds: made.sounds,
    speed: 0,
  })
  const program = (map) => ({ ...createShader('Program'), speed: 1, strength: 1, program: { vertex: groundVertex, fragment: groundFragment, uniforms: { ...groundUniforms, mapped: map ? 1 : 0 }, sceneLights: true, ...(map && { texture: map }), maps: [made.grain, made.lines] } })
  made.tiles.forEach((tile, i) => project.nodes.push(makeNode('terrain', 'ground-' + i, {
    name: 'Snow ' + (i + 1), group: 'Mountain', color: '#eef3f8', position: [tile.x, tile.y, tile.z], terrain: { size: span, resolution: cells, heights: tile.heights }, shader: program(tile.map),
  })))
  made.range.forEach((tile, i) => project.nodes.push(makeNode('terrain', 'range-' + i, {
    name: 'Range ' + (i + 1), group: 'Mountain', color: '#e8eef5', position: [tile.x, tile.y, tile.z], scale: tile.scale, terrain: tile.terrain, shader: program(),
  })))
  // The script draws many of each of these. They wait at the start until then.
  const waiting = [-170, 6, top - 20]
  for (const [id, name, group] of [
    ['rider', 'Rider', 'Rider'], ['board', 'Snowboard', 'Rider'], ['ghost', 'Rider of the best time', 'Rider'], ['gate-red', 'Red gate', 'Course'], ['gate-blue', 'Blue gate', 'Course'], ['net', 'Safety net', 'Course'], ['banner', 'Banner', 'Course'], ['start', 'Start', 'Course'], ['finish', 'Finish', 'Course'],
    ['lamp', 'Lamp', 'Mountain'], ['tower', 'Lift tower', 'Mountain'], ['chair', 'Lift chair', 'Mountain'], ['hut', 'Hut', 'Mountain'], ...[0, 1, 2, 3].map((k) => ['fan-' + k, 'Spectator ' + (k + 1), 'People']),
  ]) project.nodes.push(makeNode('gltf', id, { name, group, model: made.models[id], color: '#ffffff', position: waiting }))
  for (const k of [0, 1, 2]) for (const id of ['tree-' + k, 'far-tree-' + k]) project.nodes.push(makeNode('gltf', id, { name: id.startsWith('far') ? 'Spruce far away ' + (k + 1) : 'Spruce ' + (k + 1), group: 'Woods', model: made.models[id], color: '#ffffff', position: [-150 + k * 8, 0, top - 10] }))
  if (code) Object.assign(project, { code, language: 'js' })
  return project
}
