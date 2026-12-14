import { primitiveMesh } from './modeling';
import type { GameNode, PolygonMesh, Vec3 } from './project';

export interface SoftPin {
  /** Mesh vertex index, or centerline sample for a rope. */
  index: number;
  /** Follow this scene object. Defaults to the soft body's own transform. */
  target?: string;
  /** Target-local coordinates. Omit to bind without snapping. */
  offset?: Vec3;
}

export interface SoftBodySettings {
  mode: 'cloth' | 'rope' | 'surface';
  /** Prefer worker WebGPU for decorative, one-way cloth. GPU positions and contacts stay on device. */
  gpu?: boolean;
  pins?: SoftPin[];
  /** Per-pass stretch, bending and volume resistance, from 0 to 1. */
  stiffness?: number;
  bend?: number;
  volume?: number;
  /** Target fraction of the initial volume for a closed surface. */
  pressure?: number;
  /** Collision thickness in world units. */
  radius?: number;
  friction?: number;
  /** Velocity decay per second. */
  damping?: number;
  gravityScale?: number;
  /** World acceleration in units per second squared. */
  wind?: Vec3;
  /** Number of constraint passes per fixed step. */
  iterations?: number;
  /** Layers of rigid colliders to include. */
  mask?: number;
  /** Transfer equal and opposite contact impulses to dynamic rigid bodies. Default false. */
  twoWay?: boolean;
  /** Total mass in kilograms, shared equally across all particles. Default 1. */
  mass?: number;
  /** Collision layer tested against rigid body masks for two-way contact. Default 1. */
  layer?: number;
  /** Separate non-adjacent particles on this body. Default false. */
  selfCollision?: boolean;
  /** Collide with other soft bodies that also opt in. Default false. */
  softCollision?: boolean;
}

export interface SoftBodyReaction {
  /** Dynamic body that received this impulse in the latest fixed tick. */
  body: string;
  /** Sum of contact impulses delivered to the body, including friction. */
  impulse: Vec3;
  /** Angular impulse about the body's center of mass. */
  angularImpulse: Vec3;
  /** Sum of the normal impulse magnitudes across contact points. */
  normalImpulse: number;
}

export interface SoftBodyState {
  center: Vec3;
  velocity: Vec3;
  particles: number;
  pinned: number[];
  /** IDs touching particles in the latest tick. Null denotes the floor, own ID denotes self contact. */
  contacts: (string | null)[];
  reactions: SoftBodyReaction[];
  /** Absolute enclosed world volume for a closed surface. */
  volume?: number;
}

export const ropeSides = 6;
export const maxSoftParticles = 1024;

export function softParticleCount(mesh: PolygonMesh, mode: SoftBodySettings['mode']) {
  return mesh.vertices.length / (mode === 'rope' ? ropeSides : 1);
}

/** Volume constraints require consistently wound, watertight boundaries. */
export function closedSoftMesh(mesh: PolygonMesh) {
  const edges = new Set<number>();
  const n = mesh.vertices.length;
  for (const face of mesh.faces) {
    let prev = face[face.length - 1];
    for (const i of face) {
      const edge = prev * n + i;
      if (edges.has(edge)) return false;
      edges.add(edge);
      prev = i;
    }
  }
  for (const e of edges) if (!edges.has((e % n) * n + Math.floor(e / n))) return false;
  return true;
}

function range(n: number, min: number, max: number, integer = false) {
  return Number.isFinite(n) && n >= min && n <= max && (!integer || Number.isInteger(n));
}
function vector(v: Vec3, max: number) {
  return Array.isArray(v) && v.length === 3 && v.every(x => range(x, -max, max));
}

export function validateSoftBodies(nodes: GameNode[]) {
  let total = 0, corners = 0;
  for (const node of nodes) {
    const s = node.softBody;
    if (s === undefined) continue;
    if (!s || !['rope','cloth','surface'].includes(s.mode) || node.kind !== 'mesh' || node.role !== 'scenery' ||
        node.body || !node.mesh) throw new Error('Soft bodies require an editable scenery mesh without a rigid body.');
    const count = softParticleCount(node.mesh, s.mode);
    if (!range(count, 2, maxSoftParticles, true)) {
      throw new Error('Use 2 to 1,024 soft particles. Rope points need six vertices per ring.');
    }
    total += count;
    for (const face of node.mesh.faces) corners += face.length;
    if (total > 2048 || corners > 24576) throw new Error('Use at most 2,048 soft particles and 24,576 soft mesh corners per scene.');
    if ([s.stiffness,s.bend,s.volume,s.friction].some(v => v !== undefined && !range(v,0,1)) ||
        (s.pressure !== undefined && !range(s.pressure,.1,3)) ||
        (s.iterations !== undefined && !range(s.iterations,1,12,true)) ||
        (s.radius !== undefined && !range(s.radius,.001,10)) ||
        (s.damping !== undefined && !range(s.damping,0,100)) ||
        (s.gravityScale !== undefined && !range(s.gravityScale,-100,100)) ||
        (s.mask !== undefined && !range(s.mask,0,255,true)) ||
        (s.layer !== undefined && !range(s.layer,1,8,true)) ||
        (s.mass !== undefined && !range(s.mass,.01,10000)) ||
        (s.gpu !== undefined && typeof s.gpu !== 'boolean') ||
        (s.twoWay !== undefined && typeof s.twoWay !== 'boolean') ||
        (s.selfCollision !== undefined && typeof s.selfCollision !== 'boolean') ||
        (s.softCollision !== undefined && typeof s.softCollision !== 'boolean') ||
        (s.wind !== undefined && !vector(s.wind,100)) ||
        (s.pins !== undefined && !Array.isArray(s.pins))) throw new Error('Invalid soft body settings.');
    const pins = new Set<number>();
    for (const pin of s.pins ?? []) {
      if (!pin || !range(pin.index,0,count-1,true) || pins.has(pin.index) ||
          (pin.offset !== undefined && !vector(pin.offset,10000)) ||
          (pin.target !== undefined && (pin.target === node.id || !nodes.some(n => n.id === pin.target)))) {
        throw new Error('Check soft body pin indices, offsets and target objects. Each particle can be pinned once.');
      }
      pins.add(pin.index);
    }
  }
}

function base(id: string, name: string, mesh: PolygonMesh, softBody: SoftBodySettings, color: string): GameNode {
  return { id, name, mesh, kind: 'mesh', role: 'scenery', position: [0,3,0], scale:[1,1,1], rotation:[0,0,0],
    color, metalness: .05, roughness: .56, softBody };
}

/** An editable XY grid. Index from the top left, in row-major order. */
export function createCloth(id: string, columns = 10, rows = 7, width = 3, height = 2) {
  if (![columns,rows].every(n => range(n,2,maxSoftParticles,true)) || columns * rows > maxSoftParticles ||
      ![width,height].every(n => range(n,.01,1000))) throw new Error('Invalid cloth dimensions.');
  const vertices: Vec3[] = [], faces: number[][] = [];
  for (let y = 0; y < rows; y++) for (let x = 0; x < columns; x++) {
    const i = vertices.push([width*(x/(columns-1)-.5),height*(.5-y/(rows-1)),0]) - 1;
    if (x && y) faces.push([i-columns-1,i-1,i,i-columns]);
  }
  return base(id,'Cloth',{vertices,faces},{
    mode:'cloth', pins:[{index:0},{index:columns-1}], wind:[0,0,3], bend:.035,
  },'#ef596c');
}

/** A hexagonal tube with one simulated center per ring. Points run along local X. */
export function createRope(id: string, segments = 16, length = 3, radius = .04) {
  if (!range(segments,1,maxSoftParticles-1,true) || !range(length,.01,1000) || !range(radius,.001,10)) {
    throw new Error('Invalid rope dimensions.');
  }
  const vertices: Vec3[] = [], faces: number[][] = [];
  for (let i = 0; i <= segments; i++) {
    for (let j = 0; j < ropeSides; j++) {
      const a = j * Math.PI * 2 / ropeSides;
      vertices.push([length * (i/segments-.5), radius*Math.cos(a), radius*Math.sin(a)]);
      if (!i) continue;
      const p = i*ropeSides+j, q = i*ropeSides+(j+1)%ropeSides;
      faces.push([p-ropeSides,q-ropeSides,q,p]);
    }
  }
  const cap = Array.from({length:ropeSides},(_,i)=>i);
  faces.push([...cap].reverse(),cap.map(i=>segments*ropeSides+i));
  return base(id,'Rope',{vertices,faces},{
    mode:'rope', pins:[{index:0},{index:segments}], radius, bend:.04, stiffness:.88,
  },'#e9a334');
}

/** Use a custom editable mesh or a pressurized unit sphere. Open meshes skip volume preservation. */
export function createSoftSurface(id: string, mesh = primitiveMesh('sphere')) {
  if (mesh.vertices.length > maxSoftParticles) throw new Error('Use up to 1,024 soft particles per mesh.');
  return base(id,'Soft surface',mesh,{
    mode:'surface', stiffness:.55, bend:.2, volume:.7, damping:.45,
  },'#17b3ad');
}
