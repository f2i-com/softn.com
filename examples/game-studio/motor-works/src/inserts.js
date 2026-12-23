import { centre, drops, stands } from './table.js'

/** The lamps under the table: where they are and what shape their windows have. `turn` is in degrees, 0 points up the table. */
const lamp = (id, shape, x, z, size, more) => ({ id, shape, x, z, size, turn: 0, ...more })
export const dial = { x: centre, z: 1.0, r: 0.98 }
export const inserts = [
  ...[-0.64, 0, 0.64].map((x, i) => lamp('lane' + i, 'round', x, -3.96, 0.13)),
  lamp('loopL', 'arrow', -2.25, -0.68, 0.17), lamp('left', 'arrow', -1.09, -0.52, 0.2, { turn: -8 }), lamp('garage', 'arrow', -0.18, -0.46, 0.2),
  lamp('right', 'arrow', 0.74, -0.6, 0.2, { turn: 8 }), lamp('loopR', 'arrow', 1.86, -0.72, 0.17), lamp('lock', 'round', -0.18, -0.98, 0.13),
  ...['engine', 'wheels', 'gearbox', 'exhaust', 'paint'].map((id, i) => {
    const a = (i / 5) * Math.PI * 2
    return lamp(id, 'round', dial.x + Math.sin(a) * 0.56, dial.z - Math.cos(a) * 0.56, 0.17)
  }),
  ...[2, 3, 4, 5].map((n, i) => lamp('times' + n, 'round', centre + (i - 1.5) * 0.36, 2.42 - Math.abs(i - 1.5) * 0.07, 0.125)),
  ...drops.map((t, i) => lamp('drop' + i, 'wedge', t.x + 0.3, t.z, 0.1, { turn: -90 })),
  ...stands.map((t, i) => lamp('oil' + i, 'round', t.x - 0.3, t.z, 0.115)),
  lamp('kick', 'arrow', -2.31, 3.32, 0.1), lamp('again', 'round', centre, 4.62, 0.15),
]
export const lampAt = Object.fromEntries(inserts.map(({ id }, i) => [id, i]))
