import * as THREE from 'three';
import { landscapeHeight, type GameNode, type GameProject, type Vec3 } from '@softn/game';

/** Something an object can stand on or lean against. The ground has no id. */
export interface Surface { point: THREE.Vector3; normal: THREE.Vector3; id?: string; back?: boolean }
/** The ground under everything. `solid` ground is drawn, the other is only the grid. */
export interface Ground { solid: boolean; height(x: number, z: number): number }
export interface Placed { id: string; kind: GameNode['kind']; bounds: THREE.Box3 }

const reach = 400;
const down = new THREE.Vector3(0, -1, 0);
const rounded = (v: number) => Math.round(Math.min(10000, Math.max(-10000, v)) * 1000) / 1000;
const triple = (x: number, y: number, z: number): Vec3 => [rounded(x), rounded(y), rounded(z)];
export const toStep = (v: number, step?: number) => step ? Math.round(v / step) * step : v;

export function groundOf(project: Pick<GameProject, 'landscape'>): Ground {
  const { landscape } = project;
  return landscape ? { solid: true, height: (x, z) => landscapeHeight(landscape, x, z) } : { solid: false, height: () => 0 };
}

function meetGround({ origin, direction }: THREE.Ray, ground: Ground): Surface | undefined {
  const at = (distance: number) => origin.clone().addScaledVector(direction, distance);
  const above = (p: THREE.Vector3) => p.y - ground.height(p.x, p.z);
  let near = 0, far = 1;
  if (!ground.solid) {
    far = (ground.height(0, 0) - origin.y) / direction.y;
    if (!(far >= 0 && far <= reach)) return;
  } else {
    if (above(origin) < 0) return;
    while (far < reach && above(at(far)) > 0) near = far++;
    if (far >= reach) return;
    for (let i = 0; i < 20; i++) {
      const middle = (near + far) / 2;
      if (above(at(middle)) > 0) near = middle;
      else far = middle;
    }
  }
  const point = at(far);
  const slope = (x: number, z: number) => ground.height(point.x + x, point.z + z) - ground.height(point.x - x, point.z - z);
  const normal = ground.solid ? new THREE.Vector3(-slope(.1, 0), .2, -slope(0, .1)).normalize() : new THREE.Vector3(0, 1, 0);
  return { point, normal };
}

/** The first thing a ray meets, or the ground behind it. */
export function meet(ray: THREE.Raycaster, objects: THREE.Object3D[], ground: Ground): Surface | undefined {
  const [hit] = ray.intersectObjects(objects, true);
  const floor = meetGround(ray.ray, ground);
  if (!hit || floor && floor.point.distanceTo(ray.ray.origin) < hit.distance) return floor;
  const normal = hit.face ? hit.face.normal.clone().applyNormalMatrix(new THREE.Matrix3().getNormalMatrix(hit.object.matrixWorld))
    : new THREE.Vector3(0, 1, 0);
  // The back of a sheet counts as its front.
  const back = normal.dot(ray.ray.direction) > 0;
  if (back) normal.negate();
  let root: THREE.Object3D = hit.object;
  while (root.userData.nodeId === undefined && root.parent) root = root.parent;
  return { point: hit.point, normal, id: root.userData.nodeId, back };
}

/**
 * The position for an object that touches this surface. A new object already
 * stands right for flat ground at the origin: a coin hovers and an island has
 * its top at zero. Keep that over any floor, and lean on anything steeper, but
 * not so low that it sinks through the ground there.
 */
export function rest(position: Vec3, bounds: THREE.Box3, { point, normal }: Surface, ground: Ground, step?: number): Vec3 {
  if (normal.y > .5) return triple(toStep(point.x + position[0], step), point.y + position[1], toStep(point.z + position[2], step));
  const size = bounds.getSize(new THREE.Vector3()), center = bounds.getCenter(new THREE.Vector3());
  const out = (Math.abs(normal.x) * size.x + Math.abs(normal.y) * size.y + Math.abs(normal.z) * size.z) / 2;
  const at = point.clone().addScaledVector(normal, out).sub(center);
  const x = at.x + position[0], z = at.z + position[2];
  return triple(x, Math.max(at.y + position[1], ground.height(x, z) + position[1] - bounds.min.y), z);
}

// Ready-made scenery to walk around. A new object stands beside it, not on top.
const standing = new Set(['maple', 'gate', 'fox', 'lantern', 'coin']);
const surrounds = new Set(['island', 'terrain']);

/** The nearest place to `aim` where a new object fits, on whatever is below it there. */
export function freeSpot(node: Pick<GameNode, 'position' | 'kind'>, bounds: THREE.Box3, aim: THREE.Vector3, placed: Placed[],
  objects: THREE.Object3D[], ground: Ground, step?: number): Vec3 {
  const size = bounds.getSize(new THREE.Vector3());
  const apart = Math.max(size.x, size.z, .4) * 1.15;
  // Land goes on the ground, and only makes room for other land.
  const land = surrounds.has(node.kind);
  const others = placed.filter(p => surrounds.has(p.kind) === land);
  const blocked = new Set(placed.filter(p => standing.has(p.kind)).map(p => p.id));
  const floors = land ? [] : objects.filter(o => !blocked.has(o.userData.nodeId));
  const ray = new THREE.Raycaster();
  let first: Vec3 | undefined;
  for (let ring = 0; ring < 12; ring++) for (let i = 0; i < Math.max(1, ring * 8); i++) {
    const angle = i / (ring * 8 || 1) * 2 * Math.PI;
    const x = aim.x + Math.cos(angle) * ring * apart, z = aim.z + Math.sin(angle) * ring * apart;
    const from = new THREE.Vector3(x, aim.y + .6, z);
    ray.set(from, down);
    const surface = meet(ray, floors, ground) ?? { point: new THREE.Vector3(x, ground.height(x, z), z), normal: new THREE.Vector3(0, 1, 0) };
    // Do not lean new objects on walls or step off the top of a tower.
    if (surface.normal.y <= .5) continue;
    // Looking down from inside an object shows its bottom, which is no floor.
    if (surface.back && placed.some(p => p.id === surface.id && p.bounds.containsPoint(from))) continue;
    const position = rest(node.position, bounds, surface, ground, step);
    first ??= position;
    const box = bounds.clone().translate(new THREE.Vector3(...position).sub(new THREE.Vector3(...node.position)));
    // Touching sides and the floor itself do not count.
    box.expandByVector(size.clone().multiplyScalar(-.05));
    if (!others.some(p => p.id !== surface.id && p.bounds.intersectsBox(box))) return position;
  }
  return first ?? node.position;
}

/** How far to move something down, or out of the floor, until it stands. */
export function dropBy(bounds: THREE.Box3, objects: THREE.Object3D[], ground: Ground): number {
  if (bounds.isEmpty()) return 0;
  const ray = new THREE.Raycaster();
  const { min, max } = bounds;
  const at = (a: number, b: number, k: number) => a + (b - a) * k;
  let floor = -Infinity;
  // The middle and four points near the corners, so a box can rest on an edge.
  for (const [u, v] of [[.5, .5], [.1, .1], [.1, .9], [.9, .1], [.9, .9]]) {
    const x = at(min.x, max.x, u), z = at(min.z, max.z, v);
    ray.set(new THREE.Vector3(x, max.y + .001, z), down);
    const [hit] = ray.intersectObjects(objects, true);
    if (hit) floor = Math.max(floor, hit.point.y);
    if (ground.solid) floor = Math.max(floor, ground.height(x, z));
  }
  if (floor === -Infinity) floor = ground.height((min.x + max.x) / 2, (min.z + max.z) / 2);
  return floor - min.y;
}

/** Without a 3D view there is nothing to aim at. Only keep objects off each other. */
export function besideOthers(position: Vec3, nodes: Pick<GameNode, 'position'>[]): Vec3 {
  let next = position;
  while (nodes.some(n => Math.hypot(...n.position.map((v, i) => v - next[i])) < .05)) next = triple(next[0] + 1.2, next[1], next[2]);
  return next;
}
