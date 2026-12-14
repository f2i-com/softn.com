import { describe, expect, it } from 'vitest';
import { materialNode } from '../src/materialGraph';
import { materialShader } from '../src/materialProgram';

describe('screen-space material transmission', () => {
  it('requests scene capture only for reachable glass shader outputs', () => {
    const glass = materialNode('Glass', 'pane');
    const surface = materialNode('Surface', 'out');
    const graph = { nodes: [glass, surface] };
    expect(materialShader(graph).program!.sceneColor).toBeUndefined();
    surface.links.Emission = { node: glass.id, port: 'Reflectance' };
    const reflection = materialShader(graph).program!;
    expect(reflection.sceneColor).toBeUndefined();
    expect(reflection.transparent).toBe(false);
    expect(reflection.fragment).toContain('studioReflectance(');
    expect(reflection.fragment).not.toContain('softnSceneColor');
    surface.links.Shader = { node: glass.id, port: 'Shader' };
    const full = materialShader(graph).program!;
    expect(full.sceneColor).toBe(true);
    expect(full.transparent).toBe(true);
    expect(full.fragment).toContain('refract(incident');
    expect(full.fragment).toContain('textureLod(softnSceneColor');
    expect(full.fragment).toContain('softnSceneReady < 0.5');
    expect(full.fragment).toContain('gl_FragCoord.xy / softnViewport');
    expect(full.fragment).toContain('log(clamp(tint');
    expect(full.vertex).toContain('projectionMatrix[3][3]');
  });

  it('shares linked physical parameters and emits a single capture sampler across glass layers', () => {
    const a = materialNode('Glass', 'top'), b = materialNode('Glass', 'bottom');
    const thickness = materialNode('Value', 'width');
    thickness.values.Value = .427;
    a.links.Thickness = b.links.Thickness = { node: thickness.id, port: 'Value' };
    const mix = materialNode('Mix shader', 'blend');
    mix.links = { A: { node: a.id, port: 'Shader' }, B: { node: b.id, port: 'Shader' },
      Factor: { node: a.id, port: 'Reflectance' } };
    const surface = materialNode('Surface', 'out');
    surface.links.Shader = { node: mix.id, port: 'Shader' };
    const program = materialShader({ nodes: [a,b,thickness,mix,surface] }).program!;
    expect(program.fragment.match(/uniform sampler2D softnSceneColor/g)).toHaveLength(1);
    expect(program.fragment.match(/studioReflectance\(/g)).toHaveLength(3);
    expect(program.fragment.match(/vec3\(0\.427\)/g)).toHaveLength(1);
    expect(program.fragment.match(/studioGlass\(/g)).toHaveLength(3);
  });

  it('opens legacy glass and principled graphs, including a newly linked transmission input', () => {
    for (const type of ['Glass', 'Principled'] as const) {
      const pane = materialNode(type, 'pane');
      const surface = materialNode('Surface', 'out');
      surface.links.Shader = { node: pane.id, port: 'Shader' };
      const graph = { nodes: [surface, pane] };
      const expected = materialShader(graph).program;
      delete pane.values.Thickness;
      if (type === 'Glass') delete pane.values.Fresnel;
      else {
        delete pane.values.Transmission;
        delete pane.values.IOR;
      }
      expect(materialShader(graph).program).toEqual(expected);
      if (type !== 'Principled') continue;
      expect(expected!.sceneColor).toBeUndefined();
      const amount = materialNode('Value','amount');
      pane.links.Transmission = { node: amount.id, port: 'Value' };
      graph.nodes.push(amount);
      expect(materialShader(graph).program!.sceneColor).toBe(true);
    }
  });
});
