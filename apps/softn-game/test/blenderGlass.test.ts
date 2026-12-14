/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { archiveScene, materialShader, validateProject } from '@softn/game';
import { importBlender } from '../src/blender';

it('imports Blender 5 Glass, Refraction and Principled transmission with material output thickness', async () => {
  const bytes = readFileSync(new URL('./fixtures/Lenses.blend', import.meta.url));
  const { project, warnings } = await importBlender('Lenses.blend', new Uint8Array(bytes));
  expect(warnings.join(' ')).not.toMatch(/fallback|skipped/);
  const graph = (name: string) => project.nodes.find(n => n.name === name)!.shader!.graph!;
  const glass = graph('Glass').nodes.find(n => n.type === 'Glass')!;
  expect(glass.values.IOR).toBeCloseTo(1.33);
  expect(glass.values.Roughness).toBeCloseTo(.08);
  expect(glass.values.Fresnel).toBe(1);
  const thickness = graph('Glass').nodes.find(n => n.id === glass.links.Thickness.node)!;
  expect(thickness.type).toBe('Value');
  expect(thickness.values.Value).toBeCloseTo(.28);
  const refraction = graph('Refraction').nodes.find(n => n.type === 'Glass')!;
  expect(refraction.values.Fresnel).toBe(0);
  expect(refraction.values.Thickness).toBe(.5);
  const principled = graph('Principled').nodes.find(n => n.type === 'Principled')!;
  expect(principled.values.Transmission).toBeCloseTo(.74);
  expect(principled.values.IOR).toBeCloseTo(1.53);
  expect(principled.values.Thickness).toBeCloseTo(.6);
  const saved = validateProject(archiveScene(project).scene);
  expect(saved.nodes).toHaveLength(3);
  for (const n of saved.nodes) {
    expect(n.shader?.program?.sceneColor).toBe(true);
    expect(n.shader?.program?.fragment).toContain('studioGlass(');
    expect(n.shader?.graph).toBeUndefined();
  }
  principled.values.Transmission = 0;
  expect(materialShader(graph('Principled')).program!.sceneColor).toBeUndefined();
});
