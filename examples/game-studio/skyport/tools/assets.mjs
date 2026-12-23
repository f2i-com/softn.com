import { grain } from '../../arcade/tools/grain.mjs'
import { clouds } from './clouds.mjs'
import { courier } from './courier.mjs'
import * as parts from './parts.mjs'
import { peak, rock } from './rocks.mjs'
import { soundBank } from './sounds.mjs'

/** Everything of the game that is made by a program. */
export function assets() {
  const { props: _, ...makers } = parts, models = {}
  const one = (name, ...more) => (models[[name, ...more].join('-')] = makers[name](...more))
  for (const seed of [0, 1]) one('dock', seed)
  models['dock-old'] = makers.dock(2, true)
  for (const name of ['railing', 'mast', 'crate', 'plates', 'ferry', 'lift', 'track', 'load', 'jib', 'wheel', 'seat', 'float', 'plank', 'bracket', 'post', 'handle', 'fan', 'blades', 'lamp', 'flame', 'coin', 'sock', 'umbrella', 'folded', 'pine', 'dart', 'ship']) one(name)
  ;['#a83c2a', '#2f6670', '#c08a2c'].forEach((tone, i) => (models['container-' + i] = makers.container(tone)))
  for (const n of [0, 1, 2]) one('house', n)
  for (const n of [0, 1]) one('cargo', n)
  models['wing-l'] = makers.wing(-1)
  models['wing-r'] = makers.wing(1)
  models.screw = makers.blades(3)
  ;[7, 12, 22].forEach((w, i) => (models['rock-' + w] = rock(w, i * 3 + 1)))
  models.peak = peak(1)
  models.courier = courier()
  return { grain: grain(), clouds: clouds(), models, sounds: soundBank() }
}
