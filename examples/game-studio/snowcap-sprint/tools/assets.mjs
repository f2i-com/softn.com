import { arch } from '../../arcade/tools/arch.mjs'
import { grain, lines, mountain, range } from './mountain.mjs'
import { banner, chair, fan, gate, hut, lamp, net, tower } from './props.mjs'
import { board, rider } from './rider.mjs'
import { soundBank } from './sounds.mjs'
import { spruce } from './trees.mjs'

/** Everything of the game that is made by a program. It takes a few seconds. */
export function assets() {
  const ground = mountain(), red = '#d8292f', blue = '#1f5fc4'
  const models = {
    rider: rider(), ghost: rider(2.1), board: board(), 'gate-red': gate(red), 'gate-blue': gate(blue), net: net(), banner: banner('#14284a', red), lamp: lamp(), tower: tower(), chair: chair(), hut: hut(),
    start: arch('START', '#14284a'), finish: arch('FINISH', red),
  }
  for (const k of [0, 1, 2, 3]) models['fan-' + k] = fan(k)
  ;[{ tall: 11, wide: 2.5 }, { tall: 13.5, wide: 2.2, load: 0.6, rows: 17 }, { tall: 7.5, wide: 2.1, load: 0.95, rows: 12 }].forEach((shape, k) => {
    models['tree-' + k] = spruce(k * 11 + 3, shape)
    models['far-tree-' + k] = spruce(k * 11 + 3, { ...shape, rows: 8, many: 6, rough: true })
  })
  return { tiles: ground.tiles, range: range(), grain: grain(), lines: lines(), models, sounds: soundBank() }
}
