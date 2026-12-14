/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { archiveScene, materialShader, validateProject, type MaterialType } from '@softn/game';
import { importBlender } from '../src/blender';

it('imports the Blender 5 Inlay network with shared coordinates, profiles, closures and texture settings', async () => {
  const bytes = readFileSync(new URL('./fixtures/Inlay.blend', import.meta.url));
  const { project, warnings } = await importBlender('Inlay.blend', new Uint8Array(bytes));
  expect(warnings.join(' ')).not.toMatch(/fallback|skipped/);
  const shader = project.nodes[0].shader!;
  const graph = shader.graph!;
  const find = (type: MaterialType) => graph.nodes.find(n => n.type === type)!;
  expect(find('Glass').links.Roughness).toEqual({ node: find('Brick').id, port: 'Factor' });
  expect(find('Glossy').links.Color).toEqual({ node: find('Brick').id, port: 'Color' });
  expect(find('Toon').operation).toBe('Glossy');
  expect(find('Toon').links.Normal.port).toBe('Normal');
  expect(find('Velvet').links.Color.node).toBe(find('Gradient').id);
  expect(find('Color ramp').operation).toBe('Constant');
  expect(find('Gradient').operation).toBe('Quadratic sphere');
  expect(find('Wave')).toMatchObject({ operation: 'Rings Z', profile: 'Triangle' });
  expect(find('Vector rotate')).toMatchObject({ operation: 'Y axis', invert: true });
  expect(find('Vector rotate').links.Vector.node).toBe(find('Geometry').id);
  expect(find('Wave').links.Vector).toEqual(find('Brick').links.Vector);
  expect(find('Brick').values.Offset).toBeCloseTo(.33);
  expect(find('Brick').values['Offset frequency']).toBe(3);
  expect(find('Brick').values.Squash).toBeCloseTo(.72);
  expect(find('Brick').values['Squash frequency']).toBe(5);
  expect(find('Brick').values['Mortar size']).toBeCloseTo(.05);
  expect(shader.program!.transparent).toBe(true);
  expect(shader.program!.fragment.match(/studioBrick\(/g)).toHaveLength(2);
  const saved = validateProject(archiveScene(project).scene);
  expect(saved.nodes[0].shader?.program).toEqual(shader.program);
  find('Wave').profile = 'Saw';
  expect(materialShader(graph).program!.fragment).toContain('vec3(fract(');
});
