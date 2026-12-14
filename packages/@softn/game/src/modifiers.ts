import { Box3, Euler, Matrix4, Quaternion, Vector3 } from 'three';
import { triangulate, validateMesh } from './modeling';
import { cast, deform, displace } from './modifier-deform';
import { createGeometryGraph, evaluateGeometryGraph, validateGeometryGraph, type GeometryGraph } from './geometryNodes';
export * from './geometryNodes';
import { screw, weld } from './modifier-topology';
import type { GameNode, PolygonMesh, Vec3 } from './project';
import type { RigBone, Weights } from './rig';

/** Modifier frame in mesh space, column-major. A linked node's
 * world pose refreshes this matrix when editing. Detached frames are local. */
export interface ModifierReference {
  target?: string;
  matrix: number[];
}

/** Dimensions are in mesh-local units, angles in degrees. Single axes use
 * X=0, Y=1, Z=2. Axis masks use X=1, Y=2, Z=4. */
export type MeshModifier = { enabled: boolean } & (
  | { kind:'geometryNodes'; graph:GeometryGraph }
  | { kind: 'array'; count: number; offset: Vec3; relative: Vec3; fitLength?: number;
      reference?: ModifierReference; startCap?: string; endCap?: string }
  | { kind: 'mirror'; axes: number; merge: boolean; tolerance: number; reference?: ModifierReference }
  | { kind: 'deform'; method: 'twist' | 'bend' | 'taper' | 'stretch'; axis: number;
      angle: number; factor: number; limits: [number,number]; lock: number; reference?: ModifierReference }
  | { kind: 'cast'; shape: 'sphere' | 'cylinder' | 'cuboid'; factor: number; radius: number;
      size: number; useRadius: boolean; axes: number; transform: boolean; reference?: ModifierReference }
  | { kind: 'displace'; direction: 'x' | 'y' | 'z' | 'normal'; strength: number; midLevel: number }
  | { kind: 'screw'; axis: number; steps: number; iterations: number; angle: number; offset: number;
      flip: boolean; merge: boolean; tolerance: number; useObjectOffset: boolean; reference?: ModifierReference }
  | { kind: 'weld'; distance: number; connected: boolean }
  | { kind: 'bevel'; width: number; angle: number }
  | { kind: 'subdivision'; levels: number; simple: boolean; limit: boolean }
  | { kind: 'smooth'; axes: number; factor: number; repeat: number }
  | { kind: 'solidify'; thickness: number; offset: number; flip: boolean; rim: boolean; rimOnly: boolean }
  | { kind: 'triangulate'; minimum: number }
);

export type ModifierKind = MeshModifier['kind'];
type Settings<K extends ModifierKind> = Extract<MeshModifier, {kind: K}>;

export interface ModifierStack {
  /** Original polygon cage, separate from the evaluated mesh used in play. */
  control: PolygonMesh;
  items: MeshModifier[];
}

export function createModifier<K extends ModifierKind>(kind: K): Settings<K>;
export function createModifier(kind: ModifierKind): MeshModifier {
  const enabled = true;
  switch (kind) {
    case 'geometryNodes': return {kind,enabled,graph:createGeometryGraph()};
    case 'array': return { kind, enabled, count: 2, offset: [0,0,0], relative: [1.1,0,0] };
    case 'mirror': return { kind, enabled, axes: 1, merge: true, tolerance: .001 };
    case 'deform': return { kind, enabled, method: 'twist', axis: 1, angle: 45, factor: .5, limits: [0,1], lock: 0 };
    case 'cast': return { kind, enabled, shape: 'sphere', factor: .5, axes: 7, radius: 0, size: .6, useRadius: false, transform: false };
    case 'displace': return { kind, enabled, direction: 'normal', strength: .15, midLevel: .5 };
    case 'screw': return { kind, enabled, axis: 1, steps: 12, iterations: 1, angle: 360, offset: 0,
      flip: false, merge: false, tolerance: .001, useObjectOffset: false };
    case 'weld': return { kind, enabled, distance: .001, connected: false };
    case 'bevel': return { kind, enabled, width: .05, angle: 30 };
    case 'subdivision': return { kind, enabled, levels: 1, simple: false, limit: true };
    case 'smooth': return { kind, enabled, axes: 7, factor: .5, repeat: 1 };
    case 'solidify': return { kind, enabled, thickness: .05, offset: -1, flip: false, rim: true, rimOnly: false };
    case 'triangulate': return { kind, enabled, minimum: 4 };
  }
}

const range = (n: number, min: number, max: number) => Number.isFinite(n) && n >= min && n <= max;
const integer = (n: number, min: number, max: number) => Number.isInteger(n) && range(n, min, max);
const vector = (v: Vec3) => Array.isArray(v) && v.length === 3 && v.every(n => range(n, -10000, 10000));
const flags = (...v: boolean[]) => v.every(b => typeof b === 'boolean');
const nodeId = (id?: string) => id === undefined || (typeof id === 'string' && /^[\w-]{1,80}$/.test(id));

function frame(value?: ModifierReference) {
  if (value === undefined) return true;
  const m = value?.matrix;
  return Array.isArray(m) && m.length === 16 && m.every(n => range(n,-1e7,1e7)) &&
    m[3] === 0 && m[7] === 0 && m[11] === 0 && Math.abs(m[15] - 1) < 1e-8 &&
    Math.abs(new Matrix4().fromArray(m).determinant()) > 1e-15 && nodeId(value.target);
}

function valid(mod: MeshModifier): boolean {
  if (!mod || !flags(mod.enabled)) return false;
  switch (mod.kind) {
    case 'geometryNodes': return !!validateGeometryGraph(mod.graph);
    case 'array': return integer(mod.count, 1, 10000) && vector(mod.relative) && vector(mod.offset) &&
      (mod.fitLength === undefined || range(mod.fitLength,0,1e6)) && frame(mod.reference) &&
      nodeId(mod.startCap) && nodeId(mod.endCap);
    case 'mirror': return integer(mod.axes, 0, 7) && flags(mod.merge) && range(mod.tolerance, 0, 10000) && frame(mod.reference);
    case 'deform': return ['twist','bend','taper','stretch'].includes(mod.method) && integer(mod.axis,0,2) &&
      range(mod.angle,-36000,36000) && range(mod.factor,-1000,1000) && integer(mod.lock,0,7) &&
      Array.isArray(mod.limits) && mod.limits.length === 2 && range(mod.limits[0],0,1) &&
      range(mod.limits[1],mod.limits[0],1) && frame(mod.reference);
    case 'cast': return ['sphere','cylinder','cuboid'].includes(mod.shape) && integer(mod.axes,0,7) &&
      flags(mod.transform,mod.useRadius) && range(mod.factor,-1000,1000) && range(mod.radius,0,10000) &&
      range(mod.size,0,10000) && frame(mod.reference);
    case 'displace': return ['x','y','z','normal'].includes(mod.direction) &&
      range(mod.strength,-10000,10000) && range(mod.midLevel,0,1);
    case 'screw': return integer(mod.axis,0,2) && integer(mod.steps,1,10000) && integer(mod.iterations,1,10000) &&
      range(mod.angle,-36000,36000) && range(mod.offset,-10000,10000) && range(mod.tolerance,0,10000) &&
      flags(mod.flip,mod.merge,mod.useObjectOffset) && frame(mod.reference);
    case 'weld': return range(mod.distance,0,10000) && flags(mod.connected);
    case 'bevel': return range(mod.angle, 0, 180) && range(mod.width, 0, 10000);
    case 'subdivision': return integer(mod.levels, 0, 6) && flags(mod.simple, mod.limit);
    case 'smooth': return integer(mod.axes, 0, 7) && integer(mod.repeat, 0, 100) && range(mod.factor, -10, 10);
    case 'solidify': return range(mod.thickness, -10000, 10000) && range(mod.offset, -1, 1) && flags(mod.rim, mod.rimOnly, mod.flip);
    case 'triangulate': return integer(mod.minimum, 3, 64);
    default: return false;
  }
}

export function validateModifiers(value: unknown): ModifierStack {
  const stack = value as ModifierStack;
  if (!stack || !Array.isArray(stack.items) || stack.items.length > 32 || !stack.items.every(valid)) {
    throw new Error('Check modifier parameters and use up to 32 modifiers per mesh.');
  }
  validateMesh(stack.control);
  return stack;
}

/** Mesh importers may need to carry source material slots and deform weights
 * through multiple passes before splitting the result into game objects. */
export interface ModifierGeometry extends PolygonMesh {
  slots: number[];
  weights?: Weights[];
}

interface ModifierContext {
  bones?: RigBone[];
  mirrorGroups?: boolean;
  reference?: Matrix4;
  fitLength?: number;
  /** Raw Blender coordinates use Z for the vertical axis until conversion. */
  upAxis?: 1 | 2;
  /** Explicit edges for a wire-only profile on the first Screw pass. */
  profile?: [number,number][];
  /** Cap objects contribute their evaluated local mesh, ignoring placement. */
  caps?: (id: string) => PolygonMesh | undefined;
  warnings?: Set<string>;
}

export function normalizeWeights(totals: Map<number, number>, warnings: Set<string>): Weights {
  const row = [...totals.entries()].sort((a,b) => b[1] - a[1]);
  if (row.length > 4) warnings.add('Vertices keep their four strongest bone influences, normalized to a total of one.');
  row.length = Math.min(4, row.length);
  const sum = row.reduce((sum, [,w]) => sum + w, 0);
  return row.map(([bone, weight]) => [bone, weight / sum]);
}

const point = (p: Vec3) => new Vector3(...p);
const corners = (mesh: PolygonMesh) => mesh.faces.reduce((n, face) => n + face.length, 0);

function budget(vertices: number, loops: number) {
  if (vertices > 100000 || loops > 100000) throw new Error('Result exceeds the scene geometry limit.');
}

function array(mesh: ModifierGeometry, mod: Settings<'array'>, context: ModifierContext) {
  const offset = point(mod.offset);
  const size = new Box3().setFromPoints(mesh.vertices.map(point)).getSize(new Vector3());
  offset.add(size.multiply(point(mod.relative)));
  const step = new Matrix4().makeTranslation(offset);
  if (context.reference) step.multiply(context.reference);
  else if (mod.reference) step.multiply(new Matrix4().fromArray(mod.reference.matrix));
  let count = mod.count;
  const length = context.fitLength ?? mod.fitLength;
  if (length !== undefined) {
    const distance = new Vector3().setFromMatrixPosition(step).length();
    // The first copy sits at distance zero, and the final copy can sit
    // exactly at the requested length (Blender's FIT_LENGTH behaviour).
    count = distance ? 1 + Math.floor((length + 1e-6) / distance) : 1;
  }
  if (count < 1 || count > 10000) throw new Error('Invalid or excessive array count.');
  budget(mesh.vertices.length * count, corners(mesh) * count);
  const matrix = new Matrix4();
  const result: ModifierGeometry = { vertices: [], faces: [], slots: [], weights: mesh.weights ? [] : undefined };
  function append(source: PolygonMesh, matrix: Matrix4) {
    const base = result.vertices.length;
    const reverse = matrix.determinant() < 0;
    source.vertices.forEach((v,j) => {
      result.vertices.push(point(v).applyMatrix4(matrix).toArray());
      if (mesh.weights) result.weights!.push(mesh.weights[j]);
    });
    source.faces.forEach((face,j) => {
      const next = face.map(v => base + v);
      result.faces.push(reverse ? next.reverse() : next);
      result.slots.push(source === mesh ? mesh.slots[j] : mesh.slots[0]);
    });
  }
  for (let i = 0; i < count; i++) {
    append(mesh, matrix);
    matrix.multiply(step);
  }
  const cap = (id: string | undefined, transform: Matrix4) => {
    if (!id) return;
    const source = context.caps?.(id);
    if (!source || mesh.weights) throw new Error('Array caps need editable, unskinned meshes.');
    budget(result.vertices.length + source.vertices.length, corners(result) + corners(source));
    append(source, transform);
  };
  cap(mod.startCap, step.clone().invert());
  cap(mod.endCap, matrix);
  return result;
}

function mirror(mesh: ModifierGeometry, mod: Settings<'mirror'>, context: ModifierContext) {
  const bones = context.bones ?? [];
  const plane = context.reference ?? (mod.reference ? new Matrix4().fromArray(mod.reference.matrix) : new Matrix4());
  const local = plane.clone().invert();
  const tolerance = mod.merge ? mod.tolerance : -1;
  // Blender mirrors vertex groups by their left/right suffix, independently
  // of vertex order. Preserve unmatched groups such as a spine.
  const swap = bones.map(({ name }, i) => {
    const opposite = name.replace(/([._ -])([LRlr])(?=(?:\.\d+)?$)/, (_, sep: string, side: string) =>
      sep + 'RLrl'['LRlr'.indexOf(side)]);
    const other = bones.findIndex(b => b.name === opposite);
    return context.mirrorGroups && other >= 0 ? other : i;
  });
  for (let axis = 0; axis < 3; axis++) {
    if (!(mod.axes & (1 << axis))) continue;
    budget(mesh.vertices.length * 2, corners(mesh) * 2);
    const vertices = mesh.vertices.slice(), faces = mesh.faces.slice(), slots = mesh.slots.slice();
    const weights = mesh.weights?.slice();
    const map = mesh.vertices.map((v,i) => {
      const p = point(v).applyMatrix4(local);
      const d = p.getComponent(axis);
      if (2 * Math.abs(d) <= tolerance) {
        vertices[i] = p.setComponent(axis, 0).applyMatrix4(plane).toArray();
        return i;
      }
      if (mesh.weights) weights!.push(mesh.weights[i].map(([bone, w]) => [swap[bone] ?? bone, w]));
      return vertices.push(p.setComponent(axis, -d).applyMatrix4(plane).toArray()) - 1;
    });
    mesh.faces.forEach((face,i) => {
      if (face.some(v => map[v] !== v)) {
        faces.push(face.map(v => map[v]).reverse());
        slots.push(mesh.slots[i]);
      }
    });
    mesh = { vertices, faces, slots, weights };
  }
  return mesh;
}

interface Edge { a: number; b: number; faces: number[]; index: number }
function topology(mesh: ModifierGeometry) {
  const edges = new Map<number, Edge>();
  const incident = mesh.vertices.map(() => [] as Edge[]);
  const loops = mesh.faces.map((face,i) => face.map((a,j) => {
    const b = face[(j + 1) % face.length];
    const key = Math.min(a,b) * 100001 + Math.max(a,b);
    let edge = edges.get(key);
    if (!edge) {
      edge = { a, b, faces: [], index: edges.size };
      incident[a].push(edge);
      incident[b].push(edge);
      edges.set(key, edge);
    }
    edge.faces.push(i);
    return edge;
  }));
  return { edges, loops, incident };
}

function mean(points: Vector3[], indices: number[]) {
  const v = new Vector3();
  for (const i of indices) v.add(points[i]);
  return v.divideScalar(indices.length);
}

function subdivide(mesh: ModifierGeometry, simple: boolean, warnings: Set<string>) {
  const count = corners(mesh);
  budget(mesh.vertices.length, count * 4);
  const { edges, loops, incident } = topology(mesh);
  const edgeBase = mesh.vertices.length, faceBase = edgeBase + edges.size;
  budget(faceBase + mesh.faces.length, count * 4);
  const points = mesh.vertices.map(point);
  const centers = mesh.faces.map(face => mean(points, face));
  const around = points.map(() => [] as number[]);
  mesh.faces.forEach((face, i) => face.forEach(v => around[v].push(i)));
  const vertices = points.map((p, i) => {
    const ring = incident[i];
    const n = ring.length;
    if (simple || n < 2) return p.toArray();
    const boundary = ring.filter(e => e.faces.length === 1);
    const other = (e: Edge) => e.a === i ? e.b : e.a;
    if (boundary.length === 2) return p.clone().lerp(mean(points, boundary.map(other)), .25).toArray();
    if (around[i].length !== n || ring.some(e => e.faces.length !== 2)) return p.toArray();
    // Catmull-Clark: (face mean + 2 * edge midpoint mean + (n-3) * P) / n.
    return mean(centers, around[i]).add(mean(points, ring.map(other))).addScaledVector(p, n - 2).divideScalar(n).toArray();
  });
  const weights = mesh.weights?.slice();
  function append(v: Vector3, indices: number[]) {
    vertices.push(v.toArray());
    if (!mesh.weights) return;
    const totals = new Map<number, number>();
    for (const i of indices) {
      for (const [bone, w] of mesh.weights[i]) totals.set(bone, (totals.get(bone) ?? 0) + w);
    }
    weights!.push(normalizeWeights(totals, warnings));
  }
  for (const {a,b,faces} of edges.values()) {
    const midpoint = mean(points, [a,b]);
    if (!simple && faces.length === 2) midpoint.lerp(mean(centers, faces), .5);
    append(midpoint, [a,b]);
  }
  centers.forEach((v,i) => append(v, mesh.faces[i]));
  const faces: number[][] = [], slots: number[] = [];
  mesh.faces.forEach((face,i) => {
    const ring = loops[i];
    face.forEach((v,j) => {
      faces.push([v, edgeBase + ring[j].index, faceBase + i, edgeBase + ring[(j+face.length-1) % face.length].index]);
      slots.push(mesh.slots[i]);
    });
  });
  return { vertices, faces, slots, weights };
}

// Blender's default Subdivision Surface snaps the final grid to its limit
// surface. All faces after the first pass are quads, even on n-gon input.
function limitSurface(mesh: ModifierGeometry) {
  const { incident } = topology(mesh);
  const points = mesh.vertices.map(point);
  const diagonals = points.map(() => [] as number[]);
  mesh.faces.forEach(face => face.forEach((v,i) => diagonals[v].push(face[(i + 2) % 4])));
  const vertices = points.map((p,i) => {
    const ring = incident[i];
    const n = ring.length;
    const other = (e: Edge) => e.a === i ? e.b : e.a;
    const boundary = ring.filter(e => e.faces.length === 1);
    if (boundary.length === 2) return p.clone().lerp(mean(points, boundary.map(other)), 1/3).toArray();
    if (!n || diagonals[i].length !== n || ring.some(e => e.faces.length !== 2)) return p.toArray();
    return mean(points, diagonals[i]).addScaledVector(mean(points, ring.map(other)), 4)
      .addScaledVector(p, n).divideScalar(n + 5).toArray();
  });
  return { ...mesh, vertices };
}

function smooth(mesh: ModifierGeometry, mod: Settings<'smooth'>) {
  const factor = mod.factor / 2;
  const { axes, repeat } = mod;
  if (repeat > 100 || repeat * (corners(mesh) + mesh.vertices.length) > 1000000) throw new Error('Excessive smoothing iterations.');
  const { incident } = topology(mesh);
  let points = mesh.vertices.map(point);
  for (let pass = 0; pass < repeat; pass++) {
    points = points.map((p,i) => {
      if (!incident[i].length) return p;
      const center = mean(points, incident[i].map(e => e.a === i ? e.b : e.a));
      const v = p.clone().lerp(center, factor);
      for (let k = 0; k < 3; k++) if (!(axes & (1 << k))) v.setComponent(k, p.getComponent(k));
      return v;
    });
  }
  return { ...mesh, vertices: points.map(p => p.toArray()) };
}

function faceNormal(points: Vector3[], face: number[]) {
  const normal = new Vector3();
  face.forEach((v,i) => normal.add(new Vector3().crossVectors(points[v], points[face[(i+1)%face.length]])));
  return normal.normalize();
}

/** Offset selected edges on both adjoining faces. Walking each vertex's
 * face fan in winding order groups corners across uncut edges, so an
 * angle-limited bevel can round a cylinder rim without splitting its sides. */
function bevel(mesh: ModifierGeometry, mod: Settings<'bevel'>, warnings: Set<string>) {
  let width = mod.width;
  if (width <= 0) return mesh;
  const { edges, incident, loops } = topology(mesh);
  const points = mesh.vertices.map(point);
  const normals = mesh.faces.map(face => faceNormal(points, face));
  const threshold = Math.cos(mod.angle * Math.PI / 180);
  const cut = new Set<Edge>();
  const invalid = () => new Error('Bevel requires consistently wound, closed meshes with convex faces.');
  for (const edge of edges.values()) {
    if (edge.faces.length !== 2) throw invalid();
    if (!mod.angle || normals[edge.faces[0]].dot(normals[edge.faces[1]]) < threshold) cut.add(edge);
  }
  if (!cut.size) return mesh;
  budget(corners(mesh), corners(mesh) + cut.size * 6);
  const faces = mesh.faces.map(face => face.slice());
  const slots = mesh.slots.slice();
  const source: number[] = [];
  const steps: Vector3[] = [];
  incident.forEach((ring,v) => {
    if (!ring.length) return;
    const start = ring.find(e => cut.has(e)) ?? ring[0];
    const first = start.faces[start.b === v ? 0 : 1];
    const cap: number[] = [];
    const delta = new Vector3();
    let f = first, count = 0;
    for (let step = 0; step < ring.length; step++) {
      const face = mesh.faces[f];
      const j = face.indexOf(v);
      const prev = (j + face.length - 1) % face.length;
      const edge = loops[f][j];
      if (!edge || (edge.a === v ? edge.faces[0] : edge.faces[1]) !== f) throw invalid();
      const before = cut.has(loops[f][prev]), after = cut.has(edge);
      faces[f][j] = source.length;
      if (before || after) {
        const u = points[face[prev]].clone().sub(points[v]).normalize();
        const w = points[face[(j+1)%face.length]].clone().sub(points[v]).normalize();
        const sine = new Vector3().crossVectors(w, u).dot(normals[f]);
        if (sine < 1e-7) throw invalid();
        if (before) delta.addScaledVector(w, 1/sine);
        if (after) delta.addScaledVector(u, 1/sine);
        count++;
      }
      if (after || step + 1 === ring.length) {
        cap.push(source.length);
        source.push(v);
        steps.push(delta.clone().divideScalar(count || 1));
        delta.setScalar(0);
        count = 0;
      }
      f = edge.faces[edge.a === v ? 1 : 0];
      if ((f === first) !== (step + 1 === ring.length)) throw invalid();
    }
    if (cap.length === 1) steps[cap[0]].setScalar(0);
    if (cap.length > 64) throw new Error('Too many edges at a bevel corner.');
    if (cap.length >= 3) { faces.push(cap.reverse()); slots.push(mesh.slots[first]); }
  });
  for (const { a,b,faces: [f,g] } of edges.values()) {
    const at = (face: number, v: number) => faces[face][mesh.faces[face].indexOf(v)];
    const fa = at(f,a), fb = at(f,b), ga = at(g,a), gb = at(g,b);
    const strip = [...new Set([fb,fa,ga,gb])];
    if (strip.length >= 3) { faces.push(strip); slots.push(mesh.slots[f]); }
    const axis = points[b].clone().sub(points[a]);
    const length = axis.length();
    axis.normalize();
    const shrink = Math.max(steps[fa].dot(axis) - steps[fb].dot(axis), steps[ga].dot(axis) - steps[gb].dot(axis));
    if (shrink > 0) width = Math.min(width, .999 * length / shrink);
  }
  const vertices = source.map((v,i) => points[v].clone().addScaledVector(steps[i], width).toArray());
  for (const face of faces) triangulate(vertices, face);
  warnings.add('Bevel uses a single straight segment, clamped offsets and approximate corner joins. It keeps the original vertex weights and material slots.');
  return { vertices, faces, slots, weights: mesh.weights && source.map(v => mesh.weights![v]) };
}

function solidify(mesh: ModifierGeometry, mod: Settings<'solidify'>) {
  const { thickness, offset: bias, rim } = mod;
  if (!thickness) return mesh;
  const { edges } = topology(mesh);
  const boundary = [...edges.values()].filter(e => e.faces.length === 1);
  const shell = !(rim && mod.rimOnly);
  budget(mesh.vertices.length * 2, corners(mesh) * (shell ? 2 : 1) + (rim ? boundary.length * 4 : 0));
  const points = mesh.vertices.map(point);
  const normals = points.map(() => new Vector3());
  for (const face of mesh.faces) {
    const normal = faceNormal(points, face);
    for (const v of face) normals[v].add(normal);
  }
  const layer = (side: number) => points.map((v,i) =>
    v.clone().addScaledVector(normals[i].normalize(), thickness * (bias + side) / 2).toArray());
  const vertices = [...layer(1), ...layer(-1)];
  const n = points.length;
  const faces = mesh.faces.slice(), slots = mesh.slots.slice();
  if (shell) mesh.faces.forEach((face,i) => { faces.push(face.map(v => v+n).reverse()); slots.push(mesh.slots[i]); });
  if (rim) for (const e of boundary) {
    faces.push([e.b,e.a,e.a+n,e.b+n]);
    slots.push(mesh.slots[e.faces[0]]);
  }
  const flip = (thickness < 0) !== mod.flip;
  return { vertices, faces: flip ? faces.map(f => [...f].reverse()) : faces, slots, weights: mesh.weights?.concat(mesh.weights) };
}

function triangles(mesh: ModifierGeometry, mod: Settings<'triangulate'>) {
  const min = mod.minimum;
  const faces: number[][] = [], slots: number[] = [];
  const count = mesh.faces.reduce((sum,f) => sum + (f.length < min ? f.length : (f.length-2) * 3), 0);
  budget(mesh.vertices.length, count);
  mesh.faces.forEach((face,i) => {
    const pieces = face.length < min ? [face] : triangulate(mesh.vertices, face);
    for (const piece of pieces) { faces.push(piece); slots.push(mesh.slots[i]); }
  });
  return { ...mesh, faces, slots };
}

/** One non-mutating geometry pass. Imported reference objects and weight
 * mappings are resolved at import time and never executed in a game. */
export function evaluateModifier(mesh: ModifierGeometry, mod: MeshModifier, context: ModifierContext = {}): ModifierGeometry {
  if (!valid(mod)) throw new Error('Invalid modifier settings.');
  if (!mod.enabled) return mesh;
  const warnings = context.warnings ?? new Set<string>();
  switch (mod.kind) {
    case 'geometryNodes': {
      if (mesh.weights) throw new Error('Geometry Nodes requires an unskinned mesh.');
      const result=evaluateGeometryGraph(mod.graph,mesh,context.upAxis);
      if (mesh.slots.some(s=>s!==mesh.slots[0])) warnings.add('Geometry Nodes uses the first source material.');
      return { ...result,slots:result.faces.map(()=>mesh.slots[0] ?? 0) };
    }
    case 'array': return array(mesh, mod, context);
    case 'deform': return deform(mesh, mod, context.reference, context.upAxis);
    case 'cast': return cast(mesh, mod, context.reference, context.upAxis);
    case 'displace': return displace(mesh, mod);
    case 'screw': return screw(mesh, mod, context.reference, context.profile);
    case 'weld': return weld(mesh, mod, warnings, normalizeWeights);
    case 'bevel': return bevel(mesh, mod, warnings);
    case 'mirror': return mirror(mesh, mod, context);
    case 'triangulate': return triangles(mesh, mod);
    case 'smooth': return smooth(mesh, mod);
    case 'solidify': return solidify(mesh, mod);
    case 'subdivision': {
      let next = mesh;
      for (let i = 0; i < mod.levels; i++) next = subdivide(next, mod.simple, warnings);
      return !mod.simple && mod.limit && mod.levels ? limitSurface(next) : next;
    }
  }
}

/** Recompute from the original control cage after every edit. An empty
 * stack restores the original vertices and clears the authoring metadata. */
export function modifierPatch(control: PolygonMesh, items: MeshModifier[], nodes: GameNode[] = []): {
  kind: 'mesh'; mesh: PolygonMesh; modifiers: ModifierStack | undefined;
} {
  const stack = validateModifiers({ control, items });
  let geometry: ModifierGeometry = { ...control, slots: control.faces.map(() => 0) };
  for (const mod of items) {
    geometry = evaluateModifier(geometry, mod, { caps: id => nodes.find(n => n.id === id)?.mesh });
    // Every prefix must be a valid editable mesh for "Apply first" to work.
    if (mod.enabled) validateMesh(geometry);
  }
  return { kind: 'mesh', mesh: { vertices: geometry.vertices, faces: geometry.faces },
    modifiers: items.length ? stack : undefined };
}

function placement(node: GameNode) {
  const [x,y,z] = node.rotation.map(v => v * Math.PI / 180);
  return new Matrix4().compose(point(node.position), new Quaternion().setFromEuler(new Euler(x,y,z)), point(node.scale));
}

export function modifierReference(owner: GameNode, target: GameNode): ModifierReference {
  if (owner.id === target.id) throw new Error('A modifier cannot reference its own object.');
  return { target: target.id, matrix: placement(owner).invert().multiply(placement(target)).toArray() };
}

// Transform links only read placement. Cap links read evaluated geometry,
// so a chain of cap modifiers must be visited in dependency order.
function inDependencyOrder(nodes: GameNode[], update?: (node: GameNode, resolved: GameNode[]) => GameNode) {
  const result = nodes.slice();
  const index = new Map(nodes.map((n,i) => [n.id,i]));
  const state = new Uint8Array(nodes.length);
  function visit(i: number) {
    if (state[i] === 2) return;
    if (state[i]) throw new Error('Array caps cannot form a dependency loop.');
    state[i] = 1;
    const node = nodes[i];
    for (const m of node.modifiers?.items ?? []) {
      const target = 'reference' in m ? m.reference?.target : undefined;
      if (target && (target === node.id || (!index.has(target) && !update))) throw new Error('Invalid modifier reference.');
      if (m.kind !== 'array') continue;
      for (const id of [m.startCap,m.endCap]) {
        if (!id) continue;
        const j = index.get(id);
        if (j === undefined || !nodes[j].mesh) {
          if (!update) throw new Error('An array cap must reference another editable mesh.');
        } else visit(j);
      }
    }
    if (update && node.modifiers) result[i] = update(node, result);
    state[i] = 2;
  }
  nodes.forEach((_,i) => visit(i));
  return result;
}

export function validateModifierLinks(nodes: GameNode[]) {
  inDependencyOrder(nodes);
}

/** Call after moving, replacing or removing linked objects. Deleted
 * transform references keep their last matrix, removed caps detach.
 * Supply the previous immutable nodes to skip unchanged geometry. */
export function refreshModifierDependencies(nodes: GameNode[], previous: GameNode[] = []) {
  const before = new Map(previous.map(n => [n.id,n]));
  return inDependencyOrder(nodes, (node,resolved) => {
    const { control, items } = node.modifiers!;
    let changed = false;
    const updated = items.map(m => {
      if ('reference' in m && m.reference?.target) {
        const target = m.reference.target;
        const last = m.reference!.matrix;
        const source = resolved.find(n => n.id === target);
        const reference = source ? modifierReference(node, source) : { matrix: last };
        if (!source || reference.matrix.some((n,i) => n !== last[i])) {
          m = { ...m, reference };
          changed = true;
        }
      }
      if (m.kind === 'array') {
        for (const field of ['startCap','endCap'] as const) {
          const id = m[field];
          if (!id) continue;
          const source = resolved.find(n => n.id === id);
          if (!source?.mesh) m = { ...m, [field]: undefined };
          if (!source?.mesh || before.get(id)?.mesh !== source.mesh) changed = true;
        }
      }
      return m;
    });
    return changed ? { ...node, ...modifierPatch(control, updated, resolved) } : node;
  });
}
