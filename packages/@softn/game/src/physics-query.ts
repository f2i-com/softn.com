import { Vector3 } from 'three';
import type { LandscapeField } from './terrain-field';
import type { Body } from './physics-body';
import { clamp, type Collider } from './physics-collider';
import { capsuleOffset, capsuleRay } from './physics-capsule';
import type { GameNode, Vec3 } from './project';
import { terrainReach } from './terrain';

export interface PhysicsQuery {
  /** Bit mask of included body layers, default all. */
  mask?: number;
  ignore?: string;
  /** Include trigger volumes. Off by default. */
  sensors?: boolean;
  /** Include the terrain and floor in ray queries. On by default. */
  ground?: boolean;
}

export interface PhysicsRayHit {
  /** A body or terrain node ID, or null for the floor or procedural landscape. */
  id: string | null;
  point: Vec3;
  normal: Vec3;
  distance: number;
  sensor: boolean;
  /** Zero-based part index on custom collider bodies. */
  collider?: number;
}

export function included(body: Body, query: PhysicsQuery) {
  return body.object.visible && body.node.id !== query.ignore &&
    ((query.mask ?? 255) & body.layerBit) !== 0 && (!body.sensor || query.sensors);
}

export function overlaps(body: Collider, center: Vector3, radius: number) {
  const d = center.clone().sub(body.center);
  if (body.capsule) capsuleOffset(body, d);
  if (body.radius) return d.lengthSq() <= (radius + body.radius) ** 2;
  for (let i = 0; i < 3; i++) {
    const axis = body.axes[i];
    d.addScaledVector(axis, -clamp(d.dot(axis), body.half.getComponent(i)));
  }
  return d.lengthSq() <= radius ** 2;
}

/** Whether a ray passes a ball at a distance. Most bodies are out of the way of most rays, and
 * this is all that they cost. The direction has a length of one. */
export function clearOf(center: Vector3, radius: number, origin: Vector3, direction: Vector3, maxDistance: number) {
  const x = center.x - origin.x, y = center.y - origin.y, z = center.z - origin.z;
  const along = Math.min(maxDistance, Math.max(0, x * direction.x + y * direction.y + z * direction.z));
  const dx = x - along * direction.x, dy = y - along * direction.y, dz = z - along * direction.z;
  return dx * dx + dy * dy + dz * dz > (radius * 1.000001 + 1e-6) ** 2;
}

// A ray starting inside a collider hits the outward surface on exit.
export function bodyRay(body: Collider, origin: Vector3, direction: Vector3) {
  const offset = origin.clone().sub(body.center);
  if (body.capsule) return capsuleRay(body, offset, direction);
  if (body.radius) {
    const p = -direction.dot(offset);
    const discriminant = p * p + body.radius ** 2 - offset.lengthSq();
    if (discriminant < 0) return;
    const d = Math.sqrt(discriminant);
    const t = p >= d ? p - d : p + d;
    if (t >= 0) return { distance: t, normal: offset.addScaledVector(direction, t).normalize() };
    return;
  }
  let enter = -Infinity, exit = Infinity;
  let front = 0, back = 0;
  for (let i = 0; i < 3; i++) {
    const n = body.axes[i], x = offset.dot(n), v = direction.dot(n), r = body.half.getComponent(i);
    if (Math.abs(v) < 1e-12) {
      if (Math.abs(x) > r) return;
      continue;
    }
    const mid = -x / v, half = r / Math.abs(v);
    if (mid - half > enter) { enter = mid - half; front = i; }
    if (mid + half < exit) { exit = mid + half; back = i; }
    if (enter > exit || exit < 0) return;
  }
  const inside = enter < 0;
  const normal = body.axes[inside ? back : front].clone();
  if ((normal.dot(direction) > 0) !== inside) normal.negate();
  return { distance: inside ? exit : enter, normal };
}

/** Walk only the terrain cells crossed by the ray. Grid X/Z are measured in
 * cells, Y and the ray parameter stay in world units under nonuniform scale. */
export function terrainRay(node: GameNode, origin: Vector3, direction: Vector3, maxDistance: number, enteringOnly = false) {
  const { resolution: n, heights, size } = node.terrain!;
  const dx = origin.x - node.position[0], dz = origin.z - node.position[2];
  const level = Math.hypot(direction.x, direction.z);
  if (dx * dx + dz * dz > (terrainReach(node, node.terrain!) + (level && level * maxDistance)) ** 2) return;
  const yaw = node.rotation[1] * Math.PI / 180;
  const c = Math.cos(yaw), s = Math.sin(yaw);
  const gx = n / (size * node.scale[0]), gz = n / (size * node.scale[2]);
  const x = (c * dx - s * dz) * gx + n / 2, z = (s * dx + c * dz) * gz + n / 2;
  const vx = (c * direction.x - s * direction.z) * gx;
  const vz = (s * direction.x + c * direction.z) * gz;
  let enter = 0, exit = maxDistance;
  function clip(p: number, v: number) {
    if (Math.abs(v) < 1e-12) return p >= 0 && p <= n;
    const a = -p / v, b = (n - p) / v;
    enter = Math.max(enter, Math.min(a, b));
    exit = Math.min(exit, Math.max(a, b));
    return enter <= exit;
  }
  if (!clip(x, vx) || !clip(z, vz)) return;
  const h=(i:number,j:number)=>node.position[1]+heights[j*(n+1)+i]*node.scale[1];
  return heightRay(origin,direction,x,z,vx,vz,gx,gz,c,s,enter,exit,h,enteringOnly,n);
}

/** Clip to the height interval before entering the infinite grid. A
 * grazing or infinite ray has a bounded budget of 4096 crossed cells. */
export function landscapeRay(field:LandscapeField, origin:Vector3, direction:Vector3,
  maxDistance:number, enteringOnly=false) {
  let enter=0, exit=maxDistance;
  if(Math.abs(direction.y)<1e-12) {
    if(origin.y<field.min || origin.y>field.max) return;
  } else {
    const a=(field.min-origin.y)/direction.y, b=(field.max-origin.y)/direction.y;
    enter=Math.max(0,Math.min(a,b));
    exit=Math.min(maxDistance,Math.max(a,b));
    if(enter>exit) return;
  }
  const k=1/field.step;
  return heightRay(origin,direction,origin.x*k,origin.z*k,direction.x*k,direction.z*k,k,k,
    1,0,enter,exit,(i,j)=>field.vertex(i,j),enteringOnly);
}

function heightRay(origin:Vector3,direction:Vector3,x:number,z:number,vx:number,vz:number,
  gx:number,gz:number,c:number,s:number,enter:number,exit:number,h:(i:number,j:number)=>number,
  enteringOnly:boolean,n?:number) {
  const cell = (p: number) => n ? Math.max(0, Math.min(n - 1, Math.floor(p))) : Math.floor(p);
  let i = cell(x + enter * vx), j = cell(z + enter * vz);
  const boundary = (k: number, p: number, v: number) =>
    Math.abs(v) < 1e-12 ? Infinity : (k + (v > 0 ? 1 : 0) - p) / v;
  let remaining=4096;
  while ((!n || (i >= 0 && j >= 0 && i < n && j < n)) && enter <= exit && remaining-- > 0) {
    const tx = boundary(i, x, vx), tz = boundary(j, z, vz);
    const until = Math.min(tx, tz, exit);
    const h00 = h(i,j), h01 = h(i,j+1), h10 = h(i+1,j), h11 = h(i+1,j+1);
    let nearest;
    // The same diagonal as terrainHeight: x + z <= 1 for the first triangle.
    for (let side = 0; side < 2; side++) {
      const sx = side ? h11 - h01 : h10 - h00, sz = side ? h11 - h10 : h01 - h00;
      const v = direction.y - vx * sx - vz * sz;
      if (Math.abs(v) < 1e-12 || (enteringOnly && v >= 0)) continue;
      const distance = ((side ? h11 : h00) - origin.y + (x - i - side) * sx + (z - j - side) * sz) / v;
      if (distance < 0 || distance < enter - 1e-9 || distance > until + 1e-9) continue;
      const diagonal = x - i + z - j + (vx + vz) * distance;
      if (side ? diagonal < 1 - 1e-9 : diagonal > 1 + 1e-9) continue;
      if (!nearest || distance < nearest.distance) nearest = { distance,
        normal: new Vector3(-c * gx * sx - s * gz * sz, 1, s * gx * sx - c * gz * sz).normalize() };
    }
    if (nearest || until === exit) return nearest;
    if (tx <= tz) i += Math.sign(vx);
    if (tz <= tx) j += Math.sign(vz);
    enter = until;
  }
}
