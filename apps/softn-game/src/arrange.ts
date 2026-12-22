import type { Box3 } from 'three';
import type { GameNode, Vec3 } from '@softn/game';

export type Edge = 'start' | 'middle' | 'end';
type Moves = Map<string, { position: Vec3 }>;
const rounded = (v: number) => Math.round(v * 1000) / 1000;

function shift(node: GameNode, axis: number, by: number) {
  const position: Vec3 = [...node.position];
  position[axis] = rounded(position[axis] + by);
  return { position };
}

/** Bring one side or the middle of each object to that of them all together. */
export function align(nodes: GameNode[], boxes: ReadonlyMap<string, Box3>, axis: 0 | 1 | 2, edge: Edge): Moves {
  const parts = nodes.flatMap(node => {
    const box = boxes.get(node.id);
    return box ? [{ node, min: box.min.getComponent(axis), max: box.max.getComponent(axis) }] : [];
  });
  const min = Math.min(...parts.map(p => p.min)), max = Math.max(...parts.map(p => p.max));
  return new Map(parts.map(p => [p.node.id, shift(p.node, axis,
    edge === 'start' ? min - p.min : edge === 'end' ? max - p.max : (min + max - p.min - p.max) / 2)]));
}

/** Leave the same gap between neighbours. The outer two objects stay. */
export function distribute(nodes: GameNode[], boxes: ReadonlyMap<string, Box3>, axis: 0 | 1 | 2): Moves {
  const parts = nodes.flatMap(node => {
    const box = boxes.get(node.id);
    return box ? [{ node, min: box.min.getComponent(axis), size: box.max.getComponent(axis) - box.min.getComponent(axis) }] : [];
  }).sort((a, b) => a.min + a.size / 2 - b.min - b.size / 2);
  const moves: Moves = new Map();
  if (parts.length < 3) return moves;
  const last = parts[parts.length - 1];
  const gap = (last.min + last.size - parts[0].min - parts.reduce((sum, p) => sum + p.size, 0)) / (parts.length - 1);
  let at = parts[0].min;
  for (const part of parts) {
    if (part !== parts[0] && part !== last) moves.set(part.node.id, shift(part.node, axis, at - part.min));
    at += part.size + gap;
  }
  return moves;
}
