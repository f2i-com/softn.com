import { Matrix4 } from 'three';
import { describe, expect, it } from 'vitest';
import { createModifier, evaluateModifier, modifierPatch, modifierReference, refreshModifierDependencies,
  validateModifiers, type ModifierGeometry } from '../src/modifiers';
import { primitiveMesh } from '../src/modeling';
import { makeNode, type PolygonMesh, type Vec3 } from '../src/project';

const cage: ModifierGeometry = {
  vertices: [[-1,-2,-3.31],[1,2,3],[.46,.6,.9],[.1,.2,1],[.3,0,-1],[.1,0,2.5]],
  faces: [[0,1,2],[3,4,5]], slots: [4,7],
};
const box = primitiveMesh('box');
const close = (p: Vec3) => p.map(n => expect.closeTo(n,5));

describe('shape modifiers', () => {
  // Expected positions sampled from Blender 5 before converting Z-up to Y-up.
  it.each([
    ['twist',1,0,.124334,-2,-3.455523],
    ['bend',0,0,-1,-.884470,-3.871519],
    ['bend',1,0,.046290,-2,-3.505890],
    ['bend',2,0,-1.606004,-1.626746,-3.31],
    ['taper',1,0,-.670638,-2,-2.219813],
    ['stretch',2,1,-1,-2.386352,-3.684309],
  ] as const)('clips %s around axis %i and extends past the limits', (method,axis,lock,x,y,z) => {
    const result = evaluateModifier(cage,{ ...createModifier('deform'), method, axis, lock,
      angle: .86 * 180 / Math.PI, factor: .86, limits: [.32,.79] },{ upAxis: 2 });
    expect(result.vertices[0]).toEqual(close([x,y,z]));
    expect(cage.vertices[0]).toEqual([-1,-2,-3.31]);
    expect(result.slots).toEqual([4,7]);
  });

  it.each([
    ['sphere',-.500711,-1.072749,-1.808568],
    ['cylinder',-1.044123,-2.081943,-3.31],
    ['cuboid',-1,-2,-3.31],
  ] as const)('casts to a %s using a rotated, scaled frame and auto sizing', (shape,x,y,z) => {
    const reference = new Matrix4().makeRotationZ(Math.PI/2).multiply(new Matrix4().makeScale(2,1,1))
      .setPosition(.4,.6,.9);
    const cast = { ...createModifier('cast'), shape, transform: true, useRadius: true, factor: .63 };
    const result = evaluateModifier(cage,cast,{ reference, upAxis: 2 });
    expect(result.vertices[0]).toEqual(close([x,y,z]));
    expect(evaluateModifier(cage,{ ...cast, radius: .01 }).vertices).toEqual(cage.vertices);
  });

  it('displaces along a local axis or angle-weighted normals without moving the control cage', () => {
    const displace = { ...createModifier('displace'), strength: 2, midLevel: .5 };
    const n = 1 / Math.sqrt(3);
    expect(modifierPatch(box,[displace]).mesh.vertices[0]).toEqual(close([-.5-n,-.5-n,.5+n]));
    expect(modifierPatch(box,[{ ...displace, direction: 'z' }]).mesh.vertices[0]).toEqual([-.5,-.5,1.5]);
    expect(box.vertices[0]).toEqual([-.5,-.5,.5]);
  });

  it('recomputes the linked deformation pivot when either object moves', () => {
    const owner = makeNode('mesh','strip',{ mesh: box });
    const pivot = makeNode('box','center');
    const twist = { ...createModifier('deform'), reference: modifierReference(owner,pivot) };
    const linked = { ...owner, ...modifierPatch(box,[twist]) };
    const [moved] = refreshModifierDependencies([linked,{ ...pivot, position: [1,0,0] }],[linked,pivot]);
    expect(moved.mesh).not.toEqual(linked.mesh);
    const [reset] = refreshModifierDependencies([{ ...moved, position: [1,0,0] },{ ...pivot, position: [1,0,0] }]);
    expect(reset.mesh).toEqual(linked.mesh);
  });
});

describe('Screw and Weld', () => {
  const profile: PolygonMesh = { vertices: [[1,0,0],[1,1,0],[2,1,0],[2,0,0]], faces: [[0,1,2,3]] };
  const screw = { ...createModifier('screw'), steps: 4 };
  const weld = createModifier('weld');

  it('closes the ring exactly once and keeps both ends of a helix', () => {
    const ring = modifierPatch(profile,[screw]).mesh;
    expect(ring.vertices).toHaveLength(16);
    expect(ring.vertices[4]).toEqual(close([0,0,-1]));
    expect(ring.faces[3]).toEqual([12,13,1,0]);
    const spring = modifierPatch(profile,[{ ...screw, offset: 2, iterations: 2 }]).mesh;
    expect(spring.vertices).toHaveLength(36);
    expect(spring.vertices[32]).toEqual(close([1,4,0]));
    expect(spring.faces).toHaveLength(32);
    expect(() => modifierPatch(box,[screw])).not.toThrow();
  });

  it('collapses a wire pole and preserves skinning and winding', () => {
    const input: ModifierGeometry = {
      vertices: [[0,0,0],[1,0,0]], faces: [], slots: [], weights: [[[0,1]],[[1,1]]],
    };
    const result = evaluateModifier(input,{ ...screw, flip: true },{ profile: [[0,1]] });
    expect(result.vertices).toHaveLength(5);
    expect(result.faces[0]).toEqual([2,1,0]);
    expect(result.weights).toEqual([[[0,1]],[[1,1]],[[1,1]],[[1,1]],[[1,1]]]);
    expect(() => evaluateModifier(input,screw,{ profile: [[0,2]] })).toThrow(/profile/);
  });

  it('joins disconnected seams across spatial cells and merges weights, preserving material slots', () => {
    const mesh: ModifierGeometry = {
      vertices: [[-.0002,0,0],[1,0,0],[0,1,0],[.0002,0,0],[0,1,0],[-1,0,0]],
      faces: [[0,1,2],[3,4,5]], slots: [7,5],
      weights: [[[0,1]],[[1,1]],[[1,1]],[[2,1]],[[1,1]],[[2,1]]],
    };
    expect(evaluateModifier(mesh,{ ...weld, connected: true })).toBe(mesh);
    const result = evaluateModifier(mesh,weld);
    expect(result.vertices).toHaveLength(4);
    expect(result.vertices[0]).toEqual([0,0,0]);
    expect(result.weights?.[0]).toEqual([[0,.5],[2,.5]]);
    expect(result.faces).toEqual([[0,1,2],[0,2,3]]);
    expect(result.slots).toEqual([7,5]);
  });

  it('rejects collapsed results, oversized revolutions and invalid values even on disabled items', () => {
    expect(() => modifierPatch(box,[{ ...weld, distance: 10 }])).toThrow(/collapsed/);
    expect(() => modifierPatch(profile,[{ ...screw, steps: 10000, iterations: 10000 }])).toThrow(/Reduce/);
    for (const mod of [{ ...screw, iterations: .5 },{ ...weld, distance: -1 },
      { ...createModifier('deform'), limits: [.8,.5] }, { ...createModifier('cast'), axes: 8 },
      { ...createModifier('displace'), midLevel: NaN }]) {
      expect(() => validateModifiers({ control: box, items: [{ ...mod, enabled: false }] })).toThrow();
    }
  });
});
