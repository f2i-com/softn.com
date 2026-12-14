import { describe, expect, it } from 'vitest';
import { materialNode, sampleMaterialRamp, type MaterialNode } from '../src/materialGraph';
import { materialShader } from '../src/materialProgram';

const graph = (pattern: MaterialNode) => {
  const surface = materialNode('Surface','result');
  surface.links['Base color'] = { node: pattern.id, port: 'Color' };
  return { nodes: [pattern, surface] };
};

describe('procedural networks', () => {
  it('keeps the original linear ramps, gradients and undistorted X waves readable', () => {
    for (const kind of ['Color ramp','Gradient','Wave'] as const) {
      const node = materialNode(kind,'source');
      const expected = materialShader(graph(node)).program!;
      delete node.operation;
      if (kind === 'Wave') node.values = { Vector: [0,0,0], Scale: 5, Phase: 0 };
      expect(materialShader(graph(node)).program).toEqual(expected);
    }
  });

  it('retains sharp boundaries and interpolates RGBA for the editor and compiled material', () => {
    const ramp = materialNode('Color ramp','ramp');
    ramp.stops = [{ at: 0, color: [1,0,0], alpha: 0 }, { at: 1, color: [0,1,0], alpha: 1 }];
    ramp.operation = 'Constant';
    expect(sampleMaterialRamp(ramp,.999).color).toEqual([1,0,0]);
    expect(sampleMaterialRamp(ramp,1).color).toEqual([0,1,0]);
    ramp.operation = 'Ease';
    expect(sampleMaterialRamp(ramp,.25).alpha).toBeCloseTo(.15625);
    for (const operation of ['Cardinal','B-spline']) {
      ramp.operation = operation;
      expect(sampleMaterialRamp(ramp,.5)).toEqual({ at: .5, color: [.5,.5,0], alpha: .5 });
      const material = graph(ramp);
      material.nodes[1].links.Alpha = { node: 'ramp', port: 'Alpha' };
      const program = materialShader(material).program!;
      expect(program.transparent).toBe(true);
      expect(program.fragment.match(/studioSpline\(/g)).toHaveLength(2);
    }
  });

  it('validates wave profiles, bounded distortion and rotation modes', () => {
    const wave = materialNode('Wave','bands');
    const rotate = materialNode('Vector rotate','rot');
    wave.operation = 'Rings Y';
    wave.values.Distortion = 1;
    wave.values.Detail = 1000;
    wave.profile = 'Triangle';
    rotate.operation = 'Euler XYZ';
    rotate.invert = true;
    rotate.values.Rotation = [.1,.2,.3];
    wave.links.Vector = { node: rotate.id, port: 'Vector' };
    const pattern = graph(wave);
    pattern.nodes.push(rotate);
    const fragment = materialShader(pattern).program!.fragment;
    expect(fragment).toContain('studioDetail(');
    expect(fragment).toContain('i < 8');
    expect(fragment).toContain('1.0 - abs(2.0 * fract');
    expect(fragment.match(/studioRotate\(/g)).toHaveLength(4);
    expect(fragment).toMatch(/-1\.0 \* vec3\(0\.1, 0\.2, 0\.3\)\.z/);
    wave.profile = 'unknown' as typeof wave.profile;
    expect(() => materialShader(pattern)).toThrow(/profile/);
    wave.profile = 'Sine';
    rotate.operation = 'malformed';
    expect(() => materialShader(pattern)).toThrow(/operation/);
  });
});
