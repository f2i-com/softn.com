import { grain } from '../../arcade/tools/grain.mjs'
import { models } from './parts.mjs'
import { soundBank } from './sounds.mjs'

/** Everything of the game that is made by a program. */
export function assets() {
  return { grain: grain(), models: models(), sounds: soundBank() }
}
