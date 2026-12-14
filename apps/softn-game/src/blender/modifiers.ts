import { Matrix4, Vector3 } from 'three';
import {
  evaluateModifier, modifierPatch, triangulate, type GameNode, type MeshModifier, type ModifierReference, type RigBone, type Vec3,
} from '@softn/game';
import type { BlendRecord } from './dna';
import type { ControlMesh } from './mesh';
import { readGeometryGraph } from './geometryNodes';

type Relative = (object: BlendRecord) => Matrix4;

export interface ImportedStack {
  items: MeshModifier[];
  targets?: Map<DataView, GameNode>;
  references?: Map<ModifierReference, DataView>;
}

/** Cap geometry uses the target's evaluated local mesh. Visit the cap
 * first even if the object names put it later in Blender's ID list. */
export function dependencyOrder(objects: BlendRecord[], warnings: Set<string>) {
  const result: BlendRecord[] = [];
  const known = new Set(objects.map(o => o.data));
  const visited = new Set<DataView>();
  const active = new Set<DataView>();
  function visit(obj: BlendRecord) {
    if (visited.has(obj.data)) return;
    if (active.has(obj.data) || active.size >= 32) {
      warnings.add('Skipped a cyclic or overly deep array cap dependency.');
      return;
    }
    active.add(obj.data);
    if (obj.int('type') === 1) {
      let remaining = 32;
      for (const m of obj.list('modifiers')) {
        if (!remaining--) break;
        if (m.type !== 'ArrayModifierData') continue;
        for (const key of ['start_cap','end_cap']) {
          const target = m.ref(key);
          if (target && known.has(target.data)) visit(target);
        }
      }
    }
    active.delete(obj.data);
    visited.add(obj.data);
    result.push(obj);
  }
  objects.forEach(visit);
  return result;
}

export function enabledModifier(mod: BlendRecord) {
  return !!((mod.embedded('modifier')?.int('mode', 1) ?? 1) & 1);
}

function settings(mod: BlendRecord, enabled: boolean, warnings: Set<string>): MeshModifier {
  const flag = mod.int('flag');
  switch (mod.type) {
    case 'NodesModifierData':return {kind:'geometryNodes',enabled,graph:readGeometryGraph(mod,warnings)};
    case 'ArrayModifierData': {
      const mode = mod.int('offset_type', 2);
      const vector = (key: string) => (mod.floats(key, 3) ?? [1,0,0]) as Vec3;
      if (mod.int('fit_type') > 1) throw new Error('Curve fit is unsupported.');
      if (mod.int('flags') & 1) warnings.add('Array copies remain separate. The merge option is ignored.');
      return { kind: 'array', enabled, count: mod.int('count', 2),
        fitLength: mod.int('fit_type') === 1 ? mod.floats('length',1)?.[0] ?? 0 : undefined,
        offset: mode & 1 ? vector('offset') : [0,0,0], relative: mode & 2 ? vector('scale') : [0,0,0] };
    }
    case 'MirrorModifierData':
      if (flag & (7 << 8)) throw new Error('Bisect requires clipping geometry.');
      return { kind: 'mirror', enabled, axes: (flag >> 3) & 7, merge: !(flag & 128),
        tolerance: mod.floats('tolerance', 1)?.[0] ?? .001 };
    case 'SimpleDeformModifierData': {
      const method = (['twist','bend','taper','stretch'] as const)[mod.int('mode') - 1];
      const factor = mod.floats('factor',1)?.[0] ?? 0;
      const turn = method === 'twist' || method === 'bend';
      return { kind: 'deform', enabled, method, axis: mod.int('deform_axis'), lock: mod.int('axis') & 7,
        angle: turn ? factor * 180 / Math.PI : 45, factor: turn ? .5 : factor,
        limits: (mod.floats('limit',2) ?? [0,1]) as [number,number] };
    }
    case 'CastModifierData':
      return { kind: 'cast', enabled, shape: (['sphere','cylinder','cuboid'] as const)[mod.int('type')],
        factor: mod.floats('fac',1)?.[0] ?? .5, radius: mod.floats('radius',1)?.[0] ?? 0, size: mod.floats('size',1)?.[0] ?? 0,
        useRadius: !!(flag & 32), transform: !!(flag & 16), axes: (flag >> 1) & 7 };
    case 'DisplaceModifierData': {
      const direction = mod.int('direction');
      if (mod.ref('texture') || direction === 4) throw new Error('Displacement texture sampling is unsupported.');
      if (direction === 5) warnings.add('Displace uses mesh normals in place of custom normals.');
      if (mod.int('space') && direction < 3) throw new Error('Choose local space for axis displacement.');
      return { kind: 'displace', enabled, direction: direction === 5 ? 'normal' : (['x','y','z','normal'] as const)[direction],
        strength: mod.floats('strength',1)?.[0] ?? 1, midLevel: mod.floats('midlevel',1)?.[0] ?? .5 };
    }
    case 'ScrewModifierData':
      if (flag & 2) warnings.add('Screw retains source profile winding. Use Flip normals to reverse it.');
      return { kind: 'screw', enabled, axis: mod.int('axis'), steps: mod.int('steps'), iterations: mod.int('iter'),
        angle: (mod.floats('angle',1)?.[0] ?? 0) * 180 / Math.PI, offset: mod.floats('screw_ofs',1)?.[0] ?? 0,
        flip: !!(flag & 1), useObjectOffset: !!(flag & 4), merge: !!(flag & 256),
        tolerance: mod.floats('merge_dist',1)?.[0] ?? .001 };
    case 'WeldModifierData':
      if (mod.int('mode') && (flag & 2)) throw new Error('Loose-edge welding is unsupported.');
      return { kind: 'weld', enabled, distance: mod.floats('merge_dist',1)?.[0] ?? .001, connected: !!mod.int('mode') };
    case 'BevelModifierData': {
      const limit = mod.int('lim_flags');
      if (mod.int('affect_type', 1) !== 1 || mod.int('val_flags') || (limit && limit !== 8)) {
        throw new Error('Only edge offset bevels with angle or no limit are supported.');
      }
      return { kind: 'bevel', enabled, width: mod.floats('value', 1)?.[0] ?? 0,
        angle: limit ? Math.min(180, (mod.floats('bevel_angle', 1)?.[0] ?? Math.PI/6) * 180/Math.PI) : 0 };
    }
    case 'SubsurfModifierData':
      return { kind: 'subdivision', enabled, levels: mod.int('levels', 1),
        simple: mod.int('subdivType') === 1, limit: !(mod.int('flags') & 64) };
    case 'TriangulateModifierData':
      return { kind: 'triangulate', enabled, minimum: mod.int('min_vertices', 4) };
    case 'SmoothModifierData':
      return { kind: 'smooth', enabled, axes: (mod.int('flag', 14) >> 1) & 7,
        factor: mod.floats('fac', 1)?.[0] ?? .5, repeat: mod.int('repeat', 1) };
    case 'SolidifyModifierData':
      if (mod.int('mode') || (flag & 2) || mod.int('mat_ofs') || mod.int('mat_ofs_rim')) {
        warnings.add('Solidify uses simple shell normals and the original material slots.');
      }
      return { kind: 'solidify', enabled, thickness: mod.floats('offset', 1)?.[0] ?? .01,
        offset: mod.floats('offset_fac', 1)?.[0] ?? -1, rim: !!(flag & 1), flip: !!(flag & 32), rimOnly: !!(flag & 64) };
    default: throw new Error('Unsupported modifier.');
  }
}

// Editable settings use SoftN's Y-up axes. Blender +Y points toward -Z.
function convertAxes(mod: MeshModifier): MeshModifier {
  const mask = (axes: number) => (axes & 1) | ((axes & 2) << 1) | ((axes & 4) >> 1);
  const axis = [0,2,1];
  if (mod.kind === 'array') {
    const rotate = ([x,y,z]: Vec3): Vec3 => [x,z,-y];
    return { ...mod, offset: rotate(mod.offset), relative: rotate(mod.relative) };
  }
  if (mod.kind === 'smooth' || mod.kind === 'mirror' || mod.kind === 'cast') {
    return { ...mod, axes: mask(mod.axes) };
  }
  if (mod.kind === 'deform') {
    const alongY = mod.axis === 1;
    // Bend uses the other horizontal axis as its signed radius. A twist
    // reverses both the axis and the distance so its angle is unchanged.
    return { ...mod, axis: axis[mod.axis], lock: mask(mod.lock),
      angle: mod.method === 'bend' && !alongY ? -mod.angle : mod.angle,
      factor: mod.method === 'taper' && alongY ? -mod.factor : mod.factor,
      limits: mod.method !== 'bend' && alongY ? [1 - mod.limits[1],1 - mod.limits[0]] : mod.limits };
  }
  if (mod.kind === 'displace') {
    if (mod.direction === 'y') return { ...mod, direction: 'z', strength: -mod.strength };
    if (mod.direction === 'z') return { ...mod, direction: 'y' };
  }
  if (mod.kind === 'screw') {
    const sign = mod.axis === 1 ? -1 : 1;
    return { ...mod, axis: axis[mod.axis], offset: sign * mod.offset, angle: sign * mod.angle };
  }
  return mod;
}

/** Evaluate in the original Blender space, retaining editable equivalents
 * where possible. Separate settings keep the file parser out of the SDK. */
export function applyModifiers(mesh: ControlMesh, modifiers: BlendRecord[], relative: Relative,
  bones: RigBone[], warnings: Set<string>, stack: ImportedStack = { items: [] }) {
  let work = 0;
  for (const mod of modifiers) {
    if (mod.type === 'ArmatureModifierData') continue;
    work += mesh.faces.reduce((n, face) => n + face.length, 0) + mesh.vertices.length;
    if (work > 1000000) { warnings.add('Remaining modifiers exceeded the evaluation limit.'); break; }
    const label = mod.type.replace(/ModifierData$/, '').slice(0, 48);
    try {
      const item = settings(mod, enabledModifier(mod), warnings);
      if (mesh.profile && item.kind !== 'geometryNodes' && item.kind !== 'screw' && item.kind !== 'cast' && item.kind !== 'deform') {
        throw new Error('This operation requires polygon faces before the screw.');
      }
      const target = item.kind === 'mirror' ? mod.ref('mirror_ob') :
        item.kind === 'deform' ? mod.ref('origin') :
        item.kind === 'cast' ? mod.ref('object') :
        item.kind === 'screw' ? mod.ref('ob_axis') :
        item.kind === 'array' && (mod.int('offset_type') & 4) ? mod.ref('offset_ob') : undefined;
      if (item.kind === 'array') {
        for (const [key,field] of [['start_cap','startCap'],['end_cap','endCap']] as const) {
          const obj = mod.ref(key);
          if (!obj) continue;
          const cap = stack.targets?.get(obj.data);
          if (!cap?.mesh || mesh.weights) {
            warnings.add('An array cap requires a single imported mesh and an unskinned array.');
            continue;
          }
          item[field] = cap.id;
          warnings.add('Array caps use the first material of the array object.');
        }
      }
      const reference = target && relative(target);
      const next = evaluateModifier(mesh, item, {
        bones, warnings, mirrorGroups: !!(mod.int('flag') & 64), reference, upAxis: 2, profile: mesh.profile,
        caps: id => {
          const cap = [...(stack.targets?.values() ?? [])].find(n => n.id === id)?.mesh;
          if (cap) return { vertices: cap.vertices.map(([x,y,z]) => [x,-z,y]), faces: cap.faces };
        },
      });
      if (mod.string('defgrp_name') || mod.string('vgroup_name')) warnings.add('Vertex masks on geometry modifiers are ignored.');
      if (next.vertices.some(v => v.some(x => !Number.isFinite(x)))) throw new Error('Invalid coordinates.');
      // A strong deformation can fold a face over itself. Retain the last
      // usable geometry and identify the modifier instead of losing the object.
      if (next !== mesh && ['deform','cast','displace','weld'].includes(item.kind)) {
        for (const face of next.faces) triangulate(next.vertices,face);
      }
      if (target && reference && (item.kind === 'array' || item.kind === 'mirror' || item.kind === 'deform' ||
          item.kind === 'cast' || item.kind === 'screw')) {
        const basis = new Matrix4().set(1,0,0,0, 0,0,1,0, 0,-1,0,0, 0,0,0,1);
        item.reference = { matrix: basis.clone().multiply(reference).multiply(basis.invert()).toArray() };
        stack.references?.set(item.reference, target.data);
      }
      stack.items.push(convertAxes(item));
      mesh = next;
    } catch (error) {
      warnings.add(label + ' was skipped. ' + (error instanceof Error ? error.message : 'Invalid settings.'));
    }
  }
  if (!mesh.faces.length) throw new Error(mesh.profile ? 'An edge profile needs a visible Screw modifier.' : 'No polygons were generated.');
  return mesh;
}

export function editableStack(source: ControlMesh, stack: ImportedStack, transform: Matrix4, basis: Matrix4,
  parts: number, warnings: Set<string>): Partial<GameNode> {
  if (!stack.items.length) return {};
  if (!source.vertices.length) {
    // Studio control cages must have faces even when the Blender object
    // started empty. Reuse the first generated surface only for graphs
    // independent of their input, so applying the stack remains idempotent.
    const generator=stack.items[0];
    if (generator.kind!=='geometryNodes' || !generator.enabled) {
      warnings.add('The empty input mesh was converted to the generated surface.');
      return {};
    }
    const root=generator.graph.groups[0];
    const geometry=new Set(root.parameters.filter(p=>p.type==='geometry').map(p=>p.id));
    if (root.nodes.some(n=>Object.values(n.inputs).some(s=>typeof s==='object' &&
      'parameter' in s && geometry.has(s.parameter)))) {
      warnings.add('Geometry Nodes with connected empty inputs are baked.');
      return {};
    }
    source=evaluateModifier(source,generator,{upAxis:2});
    warnings.add('This empty mesh now uses the first generated surface as its control cage.');
  }
  if (source.profile) {
    warnings.add('Edge-only screw profiles are converted to editable polygons with the screw applied.');
    return {};
  }
  if (!source.weights && parts === 1 &&
    transform.elements.every((n,i) => Math.abs(n - basis.elements[i]) < 1e-6)) {
    try {
      const vertices = source.vertices.map(v => new Vector3(...v).applyMatrix4(transform).toArray());
      const patch = modifierPatch({ vertices, faces: source.faces }, stack.items, [...(stack.targets?.values() ?? [])]);
      warnings.add('Supported modifiers remain editable. Seams, creases and triangulation diagonals may differ.');
      return patch;
    } catch {
      warnings.add('A modifier stack could not be represented as a single editable mesh.');
    }
  }
  warnings.add('Modifiers on split, skinned, sheared or reflected meshes are baked.');
  return {};
}
