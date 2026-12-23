import { grain, names } from './art.mjs'
import * as parts from './parts.mjs'
import { soundBank } from './sounds.mjs'

/** Everything of the game that is made by a program. It takes a few seconds. */
export function assets() {
  return {
    names: names(), grain: grain(),
    models: {
      ship: parts.shipModel(), 'name-0': parts.shipName('IDA'), 'name-1': parts.shipName('MARISOL'), 'name-2': parts.shipName('NORDLYS'),
      crane: parts.craneModel(), trolley: parts.trolley(), spreader: parts.spreader(), 'truck-0': parts.truck('#e8e4d8'), 'truck-1': parts.truck('#2f7f86'), wheel: parts.wheel(),
      furniture: parts.furniture(), moorings: parts.moorings(), raft: parts.raftModel(), shed: parts.shed(), shore: parts.shore(), tank: parts.tank(), gull: parts.gull(0), 'wing-0': parts.gull(1), 'wing-1': parts.gull(-1),
    },
    sounds: soundBank(),
  }
}
