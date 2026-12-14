import { describe, expect, it } from 'vitest';
import { MeshStandardMaterial, NoColorSpace, SRGBColorSpace } from 'three';
import { archiveScene, createProject, makeNode, validateProject } from '../src/project';
import { createMaterialGraph, materialNode, materialTypes, setMaterialLink, type MaterialGraph, type MaterialType } from '../src/materialGraph';
import { materialShader } from '../src/materialProgram';
import { samplerPatch, shaderMaterial, shaderTextureBytes, validateShader } from '../src/shader';

const pixel = { width: 1, height: 1, rgba: '/wAA/w==' };

describe('Layered materials', () => {
  it('validates closure links, blends straight alpha and evaluates each shared shader once', () => {
    const graph = createMaterialGraph();
    const transparent = materialNode('Transparent', 'clear');
    const glow = materialNode('Emission', 'lamp');
    const mix = materialNode('Mix shader', 'mix');
    const sum = materialNode('Add shader', 'sum');
    graph.nodes.push(transparent, glow, mix, sum);
    mix.links.A = { node: 'clear', port: 'Shader' };
    mix.links.B = sum.links.A = { node: 'lamp', port: 'Shader' };
    sum.links.B = { node: 'mix', port: 'Shader' };
    const layered = setMaterialLink(graph, 'surface', 'Shader', { node: 'sum', port: 'Shader' });
    const program = materialShader(layered).program!;
    expect(program.transparent).toBe(true);
    expect(program.fragment.match(/vec4\(vec3\(1.0, 1.0, 1.0\) \* vec3\(1.0\).x/g)).toHaveLength(1);
    expect(program.fragment).toContain('/ max(1e-8,');
    expect(() => setMaterialLink(layered,'mix','A',{ node: 'color', port: 'Color' })).toThrow(/shader/);
    expect(() => setMaterialLink(layered,'mix','Factor',mix.links.B)).toThrow(/shader/);
    expect(() => setMaterialLink(layered,'mix','B',{ node: 'sum', port: 'Shader' })).toThrow(/loop/);
  });

  it('generates a bounded program for every node, operation and output', () => {
    for (const type of Object.keys(materialTypes) as MaterialType[]) {
      const spec = materialTypes[type];
      for (const [port, kind] of Object.entries(spec.outputs)) {
        for (const op of spec.operations ?? [undefined]) {
          const input = materialNode(type,'input');
          input.operation = op;
          const surface = materialNode('Surface','out');
          surface.links[kind === 'shader' ? 'Shader' : 'Base color'] = { node: input.id, port };
          const code = materialShader({ nodes: [surface,input] }, [], pixel).program!.fragment;
          expect(code).not.toMatch(/undefined|NaN|Infinity/);
          expect(code.length).toBeLessThan(65536);
        }
      }
    }
  });

  it('keeps gaps in sampler slots and binds colour and data textures independently', () => {
    const graph = createMaterialGraph();
    const map = materialNode('Normal map', 'map');
    const data = materialNode('Image', 'data');
    const tint = materialNode('Image', 'tint');
    data.image = 3;
    graph.nodes.push(data, tint, map);
    graph.nodes[1].links.Normal = { node: map.id, port: 'Normal' };
    graph.nodes[1].links['Base color'] = { node: tint.id, port: 'Color' };
    map.links.Color = { node: data.id, port: 'Color' };
    expect(() => materialShader(graph, [], pixel)).toThrow('slot 4');
    const { maps } = samplerPatch({}, 3, { ...pixel, linear: true });
    const shader = materialShader(graph, [], pixel, 1, maps);
    const project = createProject();
    project.nodes.push(makeNode('box','cube',{ shader }));
    const { scene } = archiveScene(validateProject(JSON.parse(JSON.stringify(project))));
    const converted = scene.nodes[0].shader!;
    expect(converted.graph).toBeUndefined();
    const program = converted.program!;
    expect(program.fragment).toContain('texture(imageMap3,');
    expect(shaderTextureBytes(program)).toBe(16);
    const mat = shaderMaterial(converted, new MeshStandardMaterial());
    expect(mat.uniforms.imageMap.value.colorSpace).toBe(SRGBColorSpace);
    expect(mat.uniforms.imageMap1).toBeUndefined();
    expect(mat.uniforms.imageMap3.value.colorSpace).toBe(NoColorSpace);
    expect(samplerPatch(program, 3).maps).toBeUndefined();
    mat.uniforms.imageMap.value.dispose();
    mat.uniforms.imageMap3.value.dispose();
    mat.dispose();
    for (const maps of [[null,null,null,null], [{ ...pixel, rgba: 'invalid=' }], [{ ...pixel, linear: 2 }]]) {
      expect(() => validateShader({ ...shader, program: { ...program, maps } })).toThrow();
    }
    data.image = 4;
    expect(() => materialShader(graph)).toThrow(/slot/);
  });

  it('retains compatibility with six-input material output nodes', () => {
    const graph: MaterialGraph = createMaterialGraph();
    delete graph.nodes[1].values.Normal;
    delete graph.nodes[1].values.Shader;
    expect(materialShader(graph).program!.fragment).toContain('normalize(surfaceNormal)');
  });
});
