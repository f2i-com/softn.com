import { boards } from '../src/boards.js'
import { grain, maps } from './art.mjs'
import { models } from './parts.mjs'
import { soundBank } from './sounds.mjs'

/** Everything of the game that is made by a program. It takes a few seconds. */
export function assets() {
  return { maps: boards.map(maps), grain: grain(), models: models(), sounds: soundBank() }
}
