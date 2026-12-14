import { describe, expect, it } from 'vitest';
import { Matrix4, Vector3 } from 'three';
import { primitiveMesh } from '../src/modeling';
import { archiveScene, createProject, makeNode, validateProject } from '../src/project';
import { bindRig, createRig, removeBone, rigModel, rigOrder, setWeight, validateRig } from '../src/rig';

const mesh = primitiveMesh('sphere');
const seed = makeNode('mesh', 'actor', { mesh });

describe('armature authoring', () => {
  it('creates a chain with normalized weights and keeps changes local to one vertex', () => {
    const rig = createRig(mesh, 6, 1);
    expect(rig.bones.map(b => b.parent)).toEqual([-1,0,1,2,3,4]);
    expect(rig.weights[0][0][0]).toBe(0);
    for (const row of rig.weights) {
      expect(row.length).toBeLessThanOrEqual(4);
      expect(row.reduce((sum, [,w]) => sum + w, 0)).toBeCloseTo(1);
    }
    const weights = setWeight(rig.weights[0], 5, .73, 0);
    expect(weights.find(([i]) => i === 5)?.[1]).toBe(.73);
    expect(weights.reduce((sum, [,w]) => sum + w, 0)).toBeCloseTo(1);
    expect(setWeight([[0,1]], 0, 0, 1)).toEqual([[1,1]]);
    expect(setWeight(weights, 1, 1, 0)).toEqual([[1,1]]);
    expect(rig.weights[0][0][0]).toBe(0);
  });

  it('writes valid glTF skin attributes and inverse bind transforms in one self-contained asset', () => {
    const rig = createRig(mesh, 3);
    const model = rigModel(rig, seed);
    const doc = JSON.parse(model.source);
    const prim = doc.meshes[0].primitives[0];
    expect(doc.accessors[prim.attributes.JOINTS_0]).toMatchObject({ type: 'VEC4', count: mesh.vertices.length, componentType: 5123 });
    expect(doc.accessors[prim.attributes.WEIGHTS_0]).toMatchObject({ type: 'VEC4', count: mesh.vertices.length });
    expect(doc.skins[0].joints).toEqual([0,1,2]);
    const bytes = Uint8Array.from(atob(doc.buffers[0].uri.split(',')[1]), c => c.charCodeAt(0));
    const offset = doc.bufferViews[doc.accessors[doc.skins[0].inverseBindMatrices].bufferView].byteOffset;
    const matrices = new Float32Array(bytes.buffer, bytes.byteOffset + offset, rig.bones.length * 16);
    rig.bones.forEach(({ head }, i) => {
      const inv = new Matrix4().fromArray(matrices, i * 16);
      expect(new Vector3(...head).applyMatrix4(inv).length()).toBeLessThan(.00001);
    });
  });

  it('retains surviving keyed joints after reparenting and removal, and strips authoring data on export', () => {
    const rig = createRig(mesh, 4);
    rig.bones[2].parent = 0;
    rig.bones[3].parent = 1;
    expect(rigOrder(rig)).toEqual([0,1,3,2]);
    const node = bindRig(seed, rig);
    node.animation!.keys = [1,2].map(bone => ({ bone, time: 0, rotation: [1,0,0] }));
    node.animation!.constraints = [{ type:'ik',bone:2,target:[1,2,0],
      ikJoints:[{ bone:1,lock:1 },{ bone:2,lock:3 }] }];
    const next = bindRig(node, removeBone(rig, 1));
    expect(next.model!.bones).toEqual(['Root', 'Bone_2', 'Bone_3']);
    expect(next.animation!.keys.map(k => k.bone)).toEqual([2]);
    expect(next.animation!.constraints![0].ikJoints).toEqual([{ bone:2,lock:3 }]);
    const project = validateProject({ ...createProject(), nodes: [next] });
    const { scene, assets } = archiveScene(project);
    expect(assets['models/actor.gltf']).toBe(next.model!.source);
    expect(scene.nodes[0].rig).toBeUndefined();
    expect(scene.nodes[0].animation).toEqual(next.animation);
    expect(project.nodes[0].rig).toBeDefined();
  });

  it('rejects invalid hierarchies, missing weights and degenerate bones', () => {
    const rig = createRig(mesh);
    expect(() => validateRig({ ...rig, weights: [] })).toThrow();
    rig.weights[0] = [[1,1],[1,0]];
    expect(() => validateRig(rig)).toThrow();
    rig.weights[0] = [[1,1]];
    rig.bones[0].parent = 1;
    expect(() => validateRig(rig)).toThrow();
    rig.bones[0].parent = -1;
    rig.bones[1].tail = rig.bones[1].head;
    expect(() => validateRig(rig)).toThrow();
  });
});
