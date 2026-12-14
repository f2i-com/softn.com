/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { archiveScene, modifierPatch, validateProject } from '@softn/game';
import { importBlender } from '../src/blender';

describe('Blender 5 Candy Tower', () => {
  const path = new URL('../../../examples/game-studio/Candy-Tower.blend', import.meta.url);
  const scene = importBlender('Candy-Tower.blend', Uint8Array.from(readFileSync(path)));

  it('imports editable polygon stacks and applies the open wire profile to the plate', async () => {
    const { project, warnings } = await scene;
    const saved = validateProject(JSON.parse(JSON.stringify(project)));
    expect(saved.nodes.filter(n => n.modifiers)).toHaveLength(35);
    const find = (name: string) => saved.nodes.find(n => n.name === name)!;
    expect(find('Right cane').modifiers!.items).toMatchObject([
      { kind: 'deform', method: 'twist', axis: 1, angle: expect.closeTo(1260,3) },
      { kind: 'deform', method: 'bend', axis: 2, angle: expect.closeTo(180,4) },
    ]);
    expect(find('Jelly bean 0').modifiers!.items).toMatchObject([
      { kind: 'subdivision', simple: true }, { kind: 'cast', shape: 'sphere', size: expect.closeTo(.142,4) },
    ]);
    const core = find('Marshmallow');
    expect(core.modifiers!.items).toMatchObject([{ kind: 'weld' }, { kind: 'displace', direction: 'normal' }]);
    expect(core.modifiers!.control.vertices).toHaveLength(144);
    expect(core.mesh!.vertices).toHaveLength(72);
    const plate = find('Sugar plate');
    expect(plate.modifiers).toBeUndefined();
    expect(plate.mesh!.faces).toHaveLength(6 * 48);
    expect(warnings.join(' ')).toContain('Edge-only screw profiles');
    expect(warnings.join(' ')).not.toContain('skipped');
  });

  // Reference positions come from Blender's evaluated dependency graph, in Y-up coordinates.
  it.each([
    ['Right cane',675,1.069500,-.096666,-.090447],
    ['Left stripe',645,-1.049295,.134326,.100547],
    ['Berry ribbon',327,.314258,1.378016,.967187],
    ['Cherry',14,.143001,-.286001,.440102],
    ['Jelly bean 0',0,-.095984,-.084466,.095984],
    ['Marshmallow',66,.969948,-1.4,.56],
  ] as const)('matches evaluated %s vertex %i', async (name,index,x,y,z) => {
    const { project } = await scene;
    const node = project.nodes.find(n => n.name === name)!;
    expect(node.mesh!.vertices[index]).toEqual([x,y,z].map(n => expect.closeTo(n,5)));
  });

  it('retessellates a spiral from its control polygon and ships the result to ZIPP', async () => {
    const { project } = await scene;
    const node = project.nodes.find(n => n.name === 'Berry ribbon')!;
    const { items, control } = node.modifiers!;
    expect(items[0]).toMatchObject({ kind: 'screw', steps: 40, iterations: 2, axis: 1 });
    if (items[0].kind !== 'screw') throw new Error('Missing screw');
    const edited = modifierPatch(control,[{ ...items[0], steps: 32 }]);
    expect(edited.mesh.vertices).toHaveLength(650);
    expect(node.mesh!.vertices).toHaveLength(810);
    const archived = archiveScene({ ...project, nodes: [{ ...node, ...edited }] }).scene.nodes[0];
    expect(archived.modifiers).toBeUndefined();
    expect(archived.mesh).toEqual(edited.mesh);
  });
});
