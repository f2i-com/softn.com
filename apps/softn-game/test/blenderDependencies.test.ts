/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { Matrix4, Object3D, Quaternion, Vector3 } from 'three';
import {
  archiveScene, modifierPatch, refreshModifierDependencies, solvePose, validateProject, type Vec3,
} from '@softn/game';
import { importBlender } from '../src/blender';

it('copies local and world transforms with axis masks, power, location limits and scale limits', async () => {
  const file = readFileSync(new URL('./fixtures/Constraint-limits.blend', import.meta.url));
  const { project } = await importBlender('Limits.blend', Uint8Array.from(file));
  const node = project.nodes[0];
  const animation = node.animation!;
  expect(animation.playing).toBe(false);
  const poses = solvePose(node.model!,animation,0)!.pose;
  const check = (bone: string, translation: Vec3, scale: Vec3, angle = 0) => {
    const joint = node.model!.bones.indexOf(bone);
    const pose = poses.find(p => p[0] === joint)!;
    expect(pose.slice(1)).toEqual([0,Math.sin(angle/2),0,Math.cos(angle/2),
      ...translation,...scale].map(n => expect.closeTo(n,5)));
  };
  // Expected values from Blender's evaluated pose converted to local Y-up axes.
  check('Local',[.6,0,-.75],[1.96,.3844,1]);
  check('Absolute',[2.4,-.45,-.75],[1.4,.62,.9],.58);
  check('Clamped',[-.25,-.45,-.42],[1.2,.8,.9],.58);
  check('Child',[0,0,0],[1,1,1]);
});

it('tracks a moving object from a saved Blender IK limb in a ZIPP scene', async () => {
  const path = new URL('../../../examples/game-studio/Beacon.blend', import.meta.url);
  const { project } = await importBlender('Beacon.blend',Uint8Array.from(readFileSync(path)));
  const { nodes } = archiveScene(validateProject(JSON.parse(JSON.stringify(project)))).scene;
  const arm = nodes.find(n => n.name === 'Arm')!, beacon = nodes.find(n => n.name === 'Beacon')!;
  const obj = new Object3D();
  obj.position.fromArray(beacon.position);
  const root = new Matrix4().makeTranslation(...arm.position);
  const solve = () => solvePose(arm.model!,arm.animation!,0,root,new Map([[beacon.id,obj]]))!;
  expect(arm.animation?.constraints?.[0]).toMatchObject({type:'ik',chain:2,target:beacon.id});
  const result = solve();
  expect(result.heads[1].toArray()).toEqual([-.489993334,2.72623491,0].map(n => expect.closeTo(n,5)));
  expect(result.tails[1].distanceTo(obj.position)).toBeLessThan(.00001);
  obj.position.set(-1,1,2);
  expect(solve().tails[1].distanceTo(obj.position)).toBeLessThan(.00001);
  obj.position.set(12,1,0);
  expect(solve().tails[1].x).toBeCloseTo(2.5,5);
});

describe('Blender 5 Windmill dependencies', () => {
  const path = new URL('../../../examples/game-studio/Windmill.blend', import.meta.url);
  const scene = importBlender('Windmill.blend', Uint8Array.from(readFileSync(path)));

  it('converts radial array and mirror dependencies even when the target appears later in the file', async () => {
    const { project } = await scene;
    const saved = validateProject(JSON.parse(JSON.stringify(project)));
    const find = (name: string) => saved.nodes.find(n => n.name === name)!;
    const hub = find('Hub'), blades = find('Blades'), windows = find('Windows');
    expect(blades.modifiers?.items[0]).toMatchObject({ kind: 'array', reference: { target: hub.id } });
    expect(windows.modifiers?.items[0]).toMatchObject({ kind: 'mirror', reference: { target: find('Door').id } });
    // Blender's evaluated first vertex on the second instance, rotated into Y-up.
    expect(blades.mesh!.vertices[8]).toEqual([.55,-.036,.04].map(n => expect.closeTo(n,5)));
    expect(windows.mesh!.vertices[8]).toEqual([-.98,-.255,.06].map(n => expect.closeTo(n,5)));
    const moved = refreshModifierDependencies(saved.nodes.map(n => n !== hub ? n :
      { ...n, rotation: [0,0,60] }),saved.nodes);
    for (const name of ['Blades','Timber','Tips']) {
      expect(moved.find(n => n.name === name)?.mesh).not.toEqual(find(name).mesh);
    }
    expect(moved.find(n => n.name === 'Windows')?.mesh).toEqual(windows.mesh);
    const archived = archiveScene({ ...saved, nodes: moved }).scene;
    expect(archived.nodes.find(n => n.id === blades.id)!.mesh).toEqual(moved.find(n => n.id === blades.id)!.mesh);
    expect(archived.nodes.some(n => n.modifiers)).toBe(false);
  });

  it('uses evaluated bevel geometry for both end caps and refreshes after edits', async () => {
    const { project } = await scene;
    const owner = project.nodes.find(n => n.name === 'Fence')!;
    const cap = project.nodes.find(n => n.name === 'Fence cap')!;
    expect(owner.modifiers?.items[0]).toMatchObject({ fitLength: 2.25, startCap: cap.id, endCap: cap.id });
    expect(owner.mesh!.vertices).toHaveLength(7 * 8 + 2 * 24);
    const edited = { ...cap, ...modifierPatch(cap.modifiers!.control,[]) };
    const nodes = refreshModifierDependencies(project.nodes.map(n => n === cap ? edited : n),project.nodes);
    expect(nodes.find(n => n.id === owner.id)!.mesh!.vertices).toHaveLength(9 * 8);
  });

  // Compare the skinned pennant tip against Blender's evaluated mesh. It is
  // affected by a Copy Rotation, a Limit Rotation, an inverted Copy Rotation
  // with animated influence and a Damped Track targeting another root.
  it.each([
    [13,1.649408,-.07581,.185185],
    [37,1.617863,.001967,.068436],
    [61,1.651407,.144925,.022081],
  ])('matches a constrained vertex at Blender frame %i', async (frame,x,y,z) => {
    const { project, warnings } = await scene;
    expect(warnings.join(' ')).toContain('constraints are live');
    const node = project.nodes.find(n => n.name === 'Ribbon')!;
    const { bones, mesh } = node.rig!;
    const animation = archiveScene(project).scene.nodes.find(n => n.id === node.id)!.animation!;
    const pose = solvePose(node.model!,animation, (frame-1)/24)!.pose;
    const tip = new Vector3(...mesh.vertices[13]);
    for (const joint of [2,1,0]) {
      const key = pose.find(k => k[0] === joint)!;
      const head = new Vector3(...bones[joint].head);
      const scale = new Vector3().fromArray(key,8);
      const local = new Matrix4().compose(new Vector3().fromArray(key,5),new Quaternion().fromArray(key,1),scale);
      tip.sub(head).applyMatrix4(local).add(head);
    }
    const expected: Vec3 = [x,z,-y];
    expect(tip.toArray()).toEqual(expected.map(n => expect.closeTo(n,5)));
  });
});
