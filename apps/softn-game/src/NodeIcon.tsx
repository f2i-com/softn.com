import { Leaf, Landmark, Cat, Lamp, CircleDollarSign, Mountain, Box, Circle, Cone, Cylinder, Waypoints, LayoutGrid, Image as ImageIcon } from 'lucide-react';
import type { NodeKind } from '@softn/game';

const icons = {
  maple: Leaf, gate: Landmark, fox: Cat, lantern: Lamp, coin: CircleDollarSign, island: Mountain,
  box: Box, sphere: Circle, cone: Cone, cylinder: Cylinder, mesh: Waypoints, terrain: Mountain, gltf: Box,
  sprite: ImageIcon, tiles: LayoutGrid,
} satisfies Record<NodeKind, unknown>;

export function NodeIcon({ kind }: { kind: NodeKind }) {
  const Icon = icons[kind];
  return <Icon className={'icon-' + kind} size={16} />;
}
