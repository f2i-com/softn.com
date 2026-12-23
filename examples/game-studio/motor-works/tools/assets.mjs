import { flippers, drops } from '../src/table.js'
import { backglass, tiles, tones, whole } from './art.mjs'
import * as parts from './parts.mjs'
import { soundBank } from './sounds.mjs'

/** Everything of the game that is made by a program. It takes a few seconds. */
export function assets() {
  const [f] = flippers
  const models = {
    table: parts.table(), ramps: parts.ramps(), garage: parts.garage(), backbox: parts.backbox(), sign: parts.neon('GARAGE', 0.13, [2.7, 0.3, 0.1], 0.014),
    'bumper-0': parts.bumper(tones.cherry), 'bumper-1': parts.bumper(tones.amber), 'bumper-2': parts.bumper(tones.mint), ring: parts.ring(),
    flipper: parts.flipper(f.long, f.thick), drop: parts.drop(drops[0].half), stand: parts.stand(), spinner: parts.spinner(), rod: parts.rod(), spring: parts.spring(), gate: parts.wire(0.42), flap: parts.wire(0.5),
    frame: parts.frame(), engine: parts.engine(), gearbox: parts.gearbox(), wheels: parts.wheels(), exhaust: parts.exhaust(), body: parts.body(),
  }
  return { tiles: tiles(), whole: whole(), picture: backglass(), cap: parts.cap(), models, sounds: soundBank() }
}
