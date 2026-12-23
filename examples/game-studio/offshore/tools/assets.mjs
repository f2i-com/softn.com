import { foamImage, rippleImage, waveImage } from './art.mjs'
import { headland, island } from './coast.mjs'
import { soundBank } from './sounds.mjs'
import { board, surfer } from './surfer.mjs'

/** Everything that is modelled, painted and recorded by a program. It takes a few seconds,
 * so Game Studio does it in a worker when somebody opens the example. */
export function assets() {
  return { wave: waveImage(), maps: [rippleImage(), foamImage()], board: board(), surfer: surfer(), headland: headland(), island: island(), sounds: soundBank() }
}
