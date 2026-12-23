// What is to be done in each shift. A place on the ship is bay, row and tier: bays from the bridge to
// the bow, rows from the sea to the quay, tiers from the hatch up.
const at = (text) => {
  const [bay, row, tier] = [...text].map(Number)
  return { bay, row, tier }
}
const fixed = (list) => list.split(' ').map((s, i) => ({ slot: at(s), brand: (i * 5 + 2) % 8, mass: 10 + ((i * 7) % 9), fixed: true }))
/**
 * The work changes sides, so that the ship leans one way, then the other, and lies level in the end.
 * To the ship: '110' and the mass. From the ship to a truck: '-110'.
 */
const work = (list) => list.map(([where, mass, kind = 'dry'], i) => (where[0] === '-' ? { from: at(where.slice(1)), mass, kind, brand: (i * 3 + 1) % 8 } : { to: at(where), mass, kind, brand: (i * 3 + 4) % 8 }))

export const shifts = [
  {
    id: 'morning', name: 'Morning tide', ship: 'Ida', look: 0, time: 330, wind: 0,
    about: 'Six boxes and no wind. A good day to learn the ropes.',
    aboard: fixed('000 100 200 001 201 140'),
    moves: work([['110', 12], ['010', 9], ['230', 14], ['101', 8], ['030', 16], ['220', 11]]),
  },
  {
    id: 'evening', name: 'Evening wind', ship: 'Marisol', look: 1, time: 460, wind: 1,
    about: 'Three boxes come off before six go on, and the wind has got up.',
    aboard: fixed('000 100 200 010 110 210 001 201 040 240'),
    moves: work([['-120', 11], ['-020', 8], ['-220', 13], ['020', 18], ['220', 16], ['011', 9], ['230', 12], ['120', 14], ['130', 7]]),
  },
  {
    id: 'night', name: 'Night rain', ship: 'Nordlys', look: 2, time: 540, wind: 1.6,
    about: 'Rain, swell, two cold boxes and a tank that must not be knocked.',
    aboard: fixed('000 100 200 010 110 210 001 101 201 040'),
    moves: work([['-140', 10], ['-240', 12], ['120', 22, 'tank'], ['020', 15], ['220', 13], ['011', 9, 'cold'], ['240', 17], ['111', 8, 'cold'], ['140', 20], ['021', 11]]),
  },
]
export const classes = [
  { name: 'Trainee', about: 'Loads swing little, and corners find their place.', calm: 0.5, assist: 0.9, wind: 0.5, time: 1.35, pay: 0.8 },
  { name: 'Driver', about: 'Loads swing as they do.', calm: 0.26, assist: 0.45, wind: 1, time: 1, pay: 1 },
  { name: 'Master', about: 'Long swings, strong gusts, and pay to match.', calm: 0.12, assist: 0.15, wind: 1.4, time: 0.9, pay: 1.3 },
]
export const medals = ['Gold', 'Silver', 'Bronze']
