import { Matrix4, Vector3 } from 'three';
import { normalizeWeights, type RigBone, type Weights } from '@softn/game';
import type { BlendRecord } from './dna';
import { attributes } from './mesh';

/** Blender stores bone endpoints in armature space, but skin influences are
 * indices into the mesh's vertex groups, in an independent order. */
export function readArmature(object: BlendRecord, mesh: BlendRecord, modifier: BlendRecord,
  intoMesh: Matrix4, warnings: Set<string>) {
  const armature = modifier.ref('object')?.ref('data');
  if (armature?.type !== 'bArmature') throw new Error('Missing armature data.');
  const deform = modifier.int('deformflag', 1);
  if (!(deform & 1)) throw new Error('Bone envelopes without vertex groups are unsupported.');
  if (deform !== 1 || modifier.string('defgrp_name')) {
    warnings.add('Armatures use linear skinning with vertex groups. Masks, preserve volume and envelopes are ignored.');
  }
  const bones: RigBone[] = [];
  const sourceBones: BlendRecord[] = [];
  const names = new Map<string, number>();
  const seen = new Set<DataView>();
  function visit(record: BlendRecord, key: string, parent: number) {
    for (const bone of record.list(key)) {
      if (bones.length >= 128 || seen.has(bone.data)) throw new Error('Cyclic or oversized bone hierarchy.');
      seen.add(bone.data);
      const point = (field: string) => {
        const v = bone.floats(field, 3);
        if (!v) throw new Error('Missing rest pose.');
        return new Vector3().fromArray(v).applyMatrix4(intoMesh).toArray();
      };
      const id = bones.length;
      const name = bone.string('name');
      sourceBones.push(bone);
      bones.push({ id, parent, name: name.slice(0, 64), head: point('arm_head'), tail: point('arm_tail') });
      if (!(bone.int('flag') & (1 << 12))) names.set(name, id); // BONE_NO_DEFORM
      visit(bone, 'childbase', id);
    }
  }
  visit(armature, 'bonebase', -1);
  if (!bones.length) throw new Error('Missing bones.');
  const groups = Array.from(mesh.list('vertex_group_names'));
  if (!groups.length) groups.push(...object.list('defbase'));
  const joint = groups.map(group => names.get(group.string('name')));
  const table = mesh.ref('dvert') ?? attributes(mesh).get('MDeformVert')?.block;
  const n = mesh.int('totvert');
  if (!table || table.count < n) throw new Error('Missing vertex weights.');
  const weights: Weights[] = [];
  let remaining = 500000;
  let loose = 0;
  for (let i = 0; i < n; i++) {
    const row = table.at(i);
    const dw = row.ref('dw');
    const count = row.int('totweight');
    remaining -= count;
    if (count < 0 || remaining < 0 || count > (dw?.count ?? 0)) throw new Error('Invalid or excessive vertex weights.');
    const totals = new Map<number, number>();
    for (let j = 0; j < count; j++) {
      const value = dw!.at(j);
      const bone = joint[value.int('def_nr', -1)];
      const weight = value.floats('weight', 1)?.[0] ?? 0;
      if (bone !== undefined && weight > 0) totals.set(bone, (totals.get(bone) ?? 0) + weight);
    }
    if (!totals.size) loose++;
    weights.push(normalizeWeights(totals, warnings));
  }
  if (loose === n) throw new Error('No matching bone weights.');
  if (loose) {
    if (bones.length === 128) throw new Error('No spare joint for unweighted vertices.');
    // glTF vertices require a unit weight sum. An independent root keeps
    // unassigned vertices still when the user animates the original root.
    const id = bones.length;
    bones.push({ id, name: 'Unweighted', parent: -1, head: [0,0,0], tail: [0,.1,0] });
    for (const row of weights) if (!row.length) row.push([id, 1]);
    warnings.add('An independent root keeps unweighted vertices stationary.');
  }
  return { bones, weights, sourceBones };
}
