/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { Matrix4, Object3D, Vector3 } from 'three';
import { archiveScene, solvePose, validateProject } from '@softn/game';
import { importBlender } from '../src/blender';

describe('Blender 5 joint controls and Locked Track', () => {
  const path = new URL('./fixtures/IK-controls.blend',import.meta.url);
  const result = importBlender('Controls.blend',Uint8Array.from(readFileSync(path))).then(({ project, warnings }) => {
    const saved = validateProject(JSON.parse(JSON.stringify(project)));
    const { nodes } = archiveScene(saved).scene;
    const rig = nodes.find(n => n.name === 'Mechanism')!;
    const objects = new Map(nodes.map(n => {
      const o = new Object3D();
      o.position.fromArray(n.position);
      return [n.id,o];
    }));
    const solve = () => solvePose(rig.model!,rig.animation!,0,new Matrix4(),objects)!;
    return { rig,warnings,objects,nodes,solve };
  });

  it('retains per-bone weights, limits, locks and negative track directions in a ZIPP archive', async () => {
    const { rig,warnings } = await result;
    const find = (name: string) => rig.animation!.constraints!.find(c => rig.model!.bones[c.bone] === name);
    expect(warnings.join(' ')).not.toContain('skipped');
    expect(find('Light1')).toMatchObject({ type:'ik',maxStretch:10,ikJoints:[{ stretch:.5 },{ stretch:1 }] });
    expect(find('Limit0')!.ikJoints![0]).toMatchObject({ limits:4,min:[-180,-180,expect.closeTo(-35,4)] });
    expect(find('Lock0')!.ikJoints![0]).toMatchObject({ lock:4 });
    expect(find('Inverse0')).toMatchObject({ type:'lockedTrack',axis:[0,0,1],lockAxis:[0,1,0] });
  });

  // Rest chains are parallel to Blender's +Y. These endpoint coordinates
  // are sampled from the evaluated bpy pose and converted into SoftN Y-up.
  it.each([
    ['Equal0',0,-2], ['Equal1',0,-4],
    ['Light0',3,-2.777771], ['Light1',3,-3.999992],
    ['Static0',6,-3], ['Static1',6,-4],
    ['Long0',9,-1.5], ['Long1',9,-4],
    ['Limit0',12.573576,-.819152], ['Lock0',15,-1],
    ['Track0',27.707107,-.707107], ['Inverse0',29.292893,.707107],
  ] as const)('matches the evaluated Blender tail of %s', async (name,x,z) => {
    const { rig,solve } = await result;
    const p = solve().tails[rig.model!.bones.indexOf(name)];
    expect(p.distanceTo(new Vector3(x,0,z))).toBeLessThan(.00001);
  });

  it('re-solves the tracking plane when a linked target moves', async () => {
    const { rig,objects,nodes,solve } = await result;
    const target = objects.get(nodes.find(n => n.name === 'Target Track')!.id)!;
    const start = target.position.clone();
    try {
      target.position.set(25,10,0);
      const p = solve().tails[rig.model!.bones.indexOf('Track0')];
      expect(p.distanceTo(new Vector3(26,0,0))).toBeLessThan(1e-6);
    } finally { target.position.copy(start); }
  });
});
