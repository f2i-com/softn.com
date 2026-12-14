import { describe, expect, it } from 'vitest';
import { createModifier, modifierPatch, modifierReference, refreshModifierDependencies, validateModifiers } from '../src/modifiers';
import { moveVertex, primitiveMesh } from '../src/modeling';
import { createProject, makeNode, validateProject } from '../src/project';

describe('editable mesh modifiers', () => {
  const control = primitiveMesh('box');
  const array = createModifier('array');
  const subdivision = createModifier('subdivision');
  const triangles = createModifier('triangulate');

  it('evaluates an ordered stack without modifying the original polygon cage', () => {
    const original = structuredClone(control);
    const before = modifierPatch(control, [triangles, subdivision]);
    const after = modifierPatch(control, [subdivision, triangles]);
    expect(before.mesh.faces).toHaveLength(36);
    expect(before.mesh.faces.every(face => face.length === 4)).toBe(true);
    expect(after.mesh.faces).toHaveLength(48);
    expect(after.mesh.faces.every(face => face.length === 3)).toBe(true);
    expect(control).toEqual(original);
    expect(modifierPatch(control, []).modifiers).toBeUndefined();
    expect(modifierPatch(control, [{ ...array, enabled: false }]).mesh).toEqual(control);
  });

  it('re-evaluates changed control points and can apply a prefix independently', () => {
    const edited = moveVertex(control, 0, [.2,0,0]);
    const whole = modifierPatch(edited, [array, subdivision]);
    const applied = modifierPatch(edited, [array]);
    const rest = modifierPatch(applied.mesh, [subdivision]);
    expect(whole.mesh).toEqual(rest.mesh);
    expect(whole.mesh).not.toEqual(modifierPatch(control, [array, subdivision]).mesh);
    expect(rest.modifiers!.control.vertices).toHaveLength(16);
    expect(rest.mesh.vertices).toHaveLength(52);
  });

  it('validates disabled settings and rejects invalid, excessive or misapplied stacks', () => {
    const check = (items: unknown[]) => validateModifiers({ control, items });
    expect(() => check([{ enabled: false, kind: 'unknown' }])).toThrow();
    expect(() => check([{ ...array, count: 1.4 }])).toThrow();
    expect(() => check([{ ...array, offset: [NaN,0,0] }])).toThrow();
    expect(() => check(Array(33).fill(triangles))).toThrow();
    expect(() => modifierPatch(control, [{ ...subdivision, levels: 6 }])).toThrow();
    const node = makeNode('box','bad',{ modifiers: { control, items: [subdivision] } });
    expect(() => validateProject({ ...createProject(), nodes: [node] })).toThrow();
  });

  it('links mirror planes in mesh space and retains the last frame if the target is deleted', () => {
    const owner = makeNode('mesh','panel',{ mesh: control, position: [1,0,0], scale: [2,1,1] });
    const plane = makeNode('box','pivot',{ position: [3,0,0] });
    const mirror = { ...createModifier('mirror'), reference: modifierReference(owner,plane) };
    const linked = { ...owner, ...modifierPatch(control,[mirror]) };
    expect(linked.mesh.vertices[8][0]).toBeCloseTo(2 - control.vertices[0][0]);
    const moved = refreshModifierDependencies([linked,{ ...plane, position: [5,0,0] }]);
    expect(moved[0].mesh!.vertices[8][0]).toBeCloseTo(4 - control.vertices[0][0]);
    const [detached] = refreshModifierDependencies([moved[0]],moved);
    expect(detached.mesh).toEqual(moved[0].mesh);
    expect(detached.modifiers!.items[0]).toMatchObject({ reference: { matrix: expect.any(Array) } });
    expect(validateProject({ ...createProject(), nodes: [detached] })).toBeTruthy();
    expect(() => validateProject({ ...createProject(), nodes: [linked] })).toThrow(/reference/);
    expect(() => modifierReference(owner,owner)).toThrow(/own object/);
    expect(() => modifierPatch(control,[{ ...mirror, reference: { matrix: Array(16).fill(0) } }])).toThrow();
  });

  it('updates nested fitted array caps in dependency order, including after removal', () => {
    const end = makeNode('mesh','end',{ mesh: control });
    const mid = makeNode('mesh','mid',modifierPatch(control,[{ ...array, endCap: end.id }],[end]));
    const first = makeNode('mesh','first',modifierPatch(control,[{ ...array,
      startCap: mid.id, fitLength: 2.2 }],[mid]));
    expect(first.mesh!.vertices).toHaveLength(6 * 8);
    const changed = { ...end, ...modifierPatch(control,[subdivision]) };
    const result = refreshModifierDependencies([first,mid,changed],[first,mid,end]);
    expect(result[0].mesh!.vertices).toHaveLength(5 * 8 + 26);
    expect(result[1].mesh!.vertices).toHaveLength(2 * 8 + 26);
    const [again] = refreshModifierDependencies(result.slice(0,2),result);
    expect(again.mesh!.vertices).toHaveLength(5 * 8);
    const cyclic = { ...end, ...modifierPatch(control,[{ ...array, startCap: first.id }],[first]) };
    expect(() => refreshModifierDependencies([first,mid,cyclic])).toThrow(/loop/);
    expect(() => validateProject({ ...createProject(), nodes: [first,mid,cyclic] })).toThrow(/loop/);
    expect(() => modifierPatch(control,[{ ...array, fitLength: 1e6 }])).toThrow();
  });
});
