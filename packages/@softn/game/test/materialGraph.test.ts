import { describe, expect, it } from 'vitest';
import { archiveScene, createProject, makeNode, validateProject } from '../src/project';
import { arrangeMaterial, createMaterialGraph, materialNode, removeMaterialNode, setMaterialLink,
  validateMaterialGraph, type MaterialGraph } from '../src/materialGraph';
import { materialShader } from '../src/materialProgram';

function procedural() {
  const graph = createMaterialGraph();
  const clock = materialNode('Time', 'clock');
  const wave = materialNode('Wave', 'wave');
  const ramp = materialNode('Color ramp', 'ramp');
  graph.nodes.push(clock, wave, ramp);
  wave.links.Phase = { node: 'clock', port: 'Seconds' };
  ramp.links.Factor = { node: 'wave', port: 'Factor' };
  const surface = graph.nodes[1];
  surface.links['Base color'] = { node: 'ramp', port: 'Color' };
  surface.links.Roughness = { node: 'wave', port: 'Factor' };
  return arrangeMaterial(graph);
}

describe('Material graphs', () => {
  it('emits reachable outputs once and preserves shared dependencies after edits', () => {
    const graph = procedural();
    const initial = materialShader(graph);
    const program = initial.program!;
    expect(program.fragment.match(/20\.0 \* generated/g)).toHaveLength(1);
    expect(program.fragment).toContain('time * vec3(1.0).x');
    expect(program.fragment).not.toContain('0.18, 0.55, 0.82');
    const next = setMaterialLink(graph, 'wave', 'Phase', { node: 'color', port: 'Color' });
    expect(materialShader(next).program!.fragment).toContain('0.18, 0.55, 0.82');
    expect(materialShader(next).program!.fragment).not.toContain('time *');
    const cleared = removeMaterialNode(graph, 'wave');
    expect(cleared.nodes.find(n => n.id === 'ramp')!.links).toEqual({});
    expect(cleared.nodes.find(n => n.id === 'surface')!.links.Roughness).toBeUndefined();
    expect(materialShader(graph).program).toEqual(initial.program);
  });

  it('checks links, independent cycles and invalid operation and ramp data before generating code', () => {
    const graph = procedural();
    const source = { node: 'wave', port: 'Factor' };
    expect(() => setMaterialLink(graph, 'wave', 'Scale', source)).toThrow(/loop/);
    expect(() => setMaterialLink(graph, 'wave', 'Scale', { node: 'ramp', port: 'Color' })).toThrow(/loop/);
    expect(() => setMaterialLink(graph, 'wave', 'Scale', { ...source, port: 'constructor' })).toThrow(/socket/);
    expect(() => setMaterialLink(graph, 'wave', '__proto__', source)).toThrow(/socket/);
    expect(() => removeMaterialNode(graph, 'surface')).toThrow(/surface/);
    const math = materialNode('Math', 'off');
    const invalid = (change: object): MaterialGraph => ({ nodes: [...graph.nodes, { ...math, ...change }] });
    expect(() => validateMaterialGraph(invalid({ links: { A: { node: 'off', port: 'Value' } } }))).toThrow(/loop/);
    expect(() => materialShader(invalid({ operation: 'bad' }))).toThrow(/operation/);
    expect(() => materialShader(invalid({ x: Infinity }))).toThrow(/Invalid/);
    graph.nodes.find(n => n.id === 'ramp')!.stops![0].at = 5;
    expect(() => materialShader(graph)).toThrow(/ramp/);
  });

  it('keeps editable nodes and socket locations in the project and exports only the executable program', () => {
    const shader = materialShader(procedural(), [[-1,0,0],[1,1,2]]);
    const project = createProject();
    project.nodes.push(makeNode('sphere','material',{ shader }));
    const saved = validateProject(JSON.parse(JSON.stringify(project)));
    expect(saved.nodes[0].shader?.graph).toEqual(shader.graph);
    const { scene } = archiveScene(saved);
    expect(scene.nodes[0].shader?.graph).toBeUndefined();
    expect(scene.nodes[0].shader?.program).toEqual(shader.program);
    expect(saved.nodes[0].shader?.graph).toEqual(shader.graph);
    expect(() => validateProject(scene)).not.toThrow();
  });

  it('requires a texture for connected image outputs and emits the alpha channel', () => {
    const graph = createMaterialGraph();
    graph.nodes.push(materialNode('Image', 'image'));
    const linked = setMaterialLink(graph, 'surface', 'Alpha', { node: 'image', port: 'Alpha' });
    expect(() => materialShader(linked)).toThrow(/texture/);
    const texture = { width: 1, height: 1, rgba: 'AAAA/w==' };
    const program = materialShader(linked, [], texture).program!;
    expect(program.texture).toEqual(texture);
    expect(program.transparent).toBe(true);
    expect(program.fragment).toContain('texture(imageMap, vec3(texCoord, 0.0).xy).a');
  });
});
