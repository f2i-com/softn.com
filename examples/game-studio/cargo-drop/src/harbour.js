// The quay, the ship and the crane, in metres. x runs along the quay, y up, and the sea is at -z.
/** A container of twenty feet. */
export const box = [6.06, 2.59, 2.44]
export const quay = { edge: -3, water: -2.6 }
/** Where a truck stops, and how high its bed is. */
export const lane = { z: 4.2, bed: 1.32, wait: 17, from: 46, to: -52 }
/** The bays of the ship that the crane fills. `base` is the top of the hatches. */
export const hold = { bays: [-6.7, 0, 6.7], rows: [-16.3, -13.7, -11.1, -8.5, -5.9], base: 1.9, tiers: 3 }
export const ship = { z: -11.1, wide: 14.4, from: -28, to: 33, deck: 0.7 }
/** The raft of the stacking game: its middle, its deck, and how high it is loaded. */
export const raft = { z: -10.5, deck: -1.35, high: 5, wide: 6.4, long: 9.6 }
export const crane = { boom: 23, x: [-9.5, 9.5], z: [-18, 6.5], legs: 7.4, rails: [-1.3, 11], top: 17.4, spreader: 0.62 }
/** The middle of a place on the ship, seen from the ship at rest. */
export const placeOf = ({ bay, row, tier }) => [hold.bays[bay], hold.base + (tier + 0.5) * box[1], hold.rows[row]]
export const keyOf = ({ bay, row, tier }) => bay + ',' + row + ',' + tier

/** What the ship and the trucks are to a container that hits them: middles and sizes of boxes. */
export const shipBoxes = [
  { at: [0, 0.35, ship.z], size: [20.6, 3.1, 13.4] },
  { at: [3, -1.4, ship.z], size: [58, 4.2, 14.2] },
  { at: [-20.4, 5.2, ship.z], size: [8.6, 9.4, 12.6] },
]
export const truckBoxes = [
  { at: [0, 0.72, 0], size: [8.4, 1.18, 2.4] },
  { at: [-6.35, 1.85, 0], size: [2.3, 3.1, 2.46] },
]
