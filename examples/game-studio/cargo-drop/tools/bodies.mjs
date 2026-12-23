import { makeNode } from '@softn/game'
import { box, crane, quay, raft, shipBoxes, truckBoxes } from '../src/harbour.js'

/** How many containers one shift may use. */
export const most = 26
const colliders = (list) => list.map(({ at, size }) => ({ shape: 'box', offset: at, size }))
/** Everything that takes part in the physics, without its look. */
export function bodies() {
  const nodes = [], add = (type, id, more) => nodes.push(makeNode(type, id, more)), away = [0, -60, 0]
  add('box', 'quay', { name: 'Quay', group: 'Harbour', position: [0, -3, quay.edge + 40], body: { type: 'static', friction: 0.7, colliders: [{ shape: 'box', size: [260, 6, 80] }] } })
  add('box', 'ship', { name: 'Ship', group: 'Ship', position: [0, 0, 0], body: { type: 'kinematic', friction: 0.6, colliders: colliders(shipBoxes) } })
  for (const i of [0, 1]) add('box', 'truck-' + i, { name: 'Truck ' + (i + 1), group: 'Trucks', position: [40 + i * 12, 0, 4.2], body: { type: 'kinematic', friction: 0.6, colliders: colliders(truckBoxes) } })
  add('box', 'raft', { name: 'Raft', group: 'Ship', position: [0, -90, raft.z], body: { type: 'kinematic', friction: 0.7, colliders: [{ shape: 'box', offset: [0, -0.6, 0], size: [raft.long, 1.2, raft.wide] }] } })
  add('box', 'feeler', { name: 'Spreader body', group: 'Crane', position: [0, 14, 0], scale: [box[0], crane.spreader, box[2]], body: { type: 'dynamic', mass: 2, friction: 0.5, restitution: 0, gravityScale: 0, canSleep: false, angularDamping: 1 } })
  for (let i = 0; i < most; i++) {
    add('box', 'cargo-' + i, { name: 'Loose container ' + (i + 1), group: 'Cargo', position: away, scale: box, body: { type: 'dynamic', mass: 12, friction: 0.55, restitution: 0.05, angularDamping: 0.6 } })
    add('box', 'set-' + i, { name: 'Container ' + (i + 1), group: 'Cargo', position: away, scale: box, body: { type: 'kinematic', friction: 0.55 } })
  }
  return nodes
}
