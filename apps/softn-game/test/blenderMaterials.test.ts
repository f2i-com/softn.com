/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { archiveScene, materialShader, validateProject } from '@softn/game';
import { importBlender } from '../src/blender';

// Test the real bNodeTree link records with a stand-in for browser image decoding.
// Playwright separately exercises native PNG decoding, compilation and ZIPP.
vi.mock('../src/importShader', () => ({
  readTexture: async (file: Blob) => {
    const signature = new Uint8Array(await file.slice(0, 4).arrayBuffer());
    expect([...signature]).toEqual([137, 80, 78, 71]);
    return { width: 1, height: 1, rgba: 'qrvM/w==' };
  },
}));

describe('Orrery shader groups and packed data textures', () => {
  const bytes = readFileSync(new URL('../../../examples/game-studio/Orrery.blend', import.meta.url));
  const loaded = importBlender('Orrery.blend', new Uint8Array(bytes));
  it('expands nested group instances with independent defaults and shared outputs', async () => {
    const { project, warnings } = await loaded;
    expect(warnings.join(' ')).not.toMatch(/fallback|skipped/);
    const planet = project.nodes.find(n => n.name === 'Azure planet')!.shader!;
    const graph = planet.graph!;
    const bump = graph.nodes.find(n => n.type === 'Bump')!;
    const mix = graph.nodes.find(n => n.type === 'Mix')!;
    expect(bump.links.Height).toEqual(mix.links.Factor);
    expect(graph.nodes.filter(n => n.type === 'Voronoi')).toHaveLength(1);
    expect(graph.nodes.find(n => n.type === 'Map range')?.operation).toBe('Smooth step');
    expect(graph.nodes.find(n => n.type === 'Vector math')?.operation).toBe('Multiply');
    const jade = project.nodes.find(n => n.name === 'Jade moon')!.shader!.graph!;
    const instances = jade.nodes.filter(n => n.type === 'Voronoi');
    expect(instances.map(n => n.values.Scale)).toEqual([4,11]);
    expect(instances[0].id).not.toEqual(instances[1].id);
    expect(jade.nodes.some(n => n.type === 'Add shader')).toBe(true);
    const changed = structuredClone(jade);
    changed.nodes.find(n => n.type === 'Voronoi')!.values.Scale = 9;
    expect(materialShader(changed).program!.fragment).toContain('vec3(9.0)');
    expect(materialShader(jade).program!.fragment).not.toContain('vec3(9.0)');
  });

  it('retains packed albedo and non-colour maps through an archive round trip', async () => {
    const { project } = await loaded;
    const scene = validateProject(archiveScene(project).scene);
    const moon = scene.nodes.find(n => n.name === 'Ember moon')!;
    expect(moon.shader?.program?.texture?.linear).toBe(false);
    expect(moon.shader?.program?.maps?.[0]?.linear).toBe(true);
    expect(moon.shader?.program?.fragment).toContain('studioNormal(');
  });
});
