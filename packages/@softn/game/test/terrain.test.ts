import { describe, expect, it } from 'vitest';
import { Raycaster, Vector3 } from 'three';
import { createShader } from '../src/shader';
import type { GameNode } from '../src/project';
import {
  buildTerrain, createTerrain, sampleTerrainHeight, sculptTerrain, terrainHeight, updateTerrain,
  validateTerrain, type TerrainBrush, type TerrainData,
} from '../src/terrain';

function ground(terrain: TerrainData): GameNode {
  return {
    kind: 'terrain', terrain, id: 'land', name: 'Land', role: 'scenery', color: '#87b85a',
    roughness: .8, metalness: 0, scale: [1, 1, 1], position: [0, 0, 0], rotation: [0, 0, 0],
  };
}

describe('terrain', () => {
  it('generates reproducible hills and independent, serializable fields', () => {
    const data = createTerrain();
    const copy = createTerrain();
    expect(copy.heights).not.toBe(data.heights);
    expect(copy).toEqual(data);
    expect(terrainHeight(data, 0, 0)).toBe(0);
    expect(Math.max(...data.heights)).toBeGreaterThan(2);
    expect(() => validateTerrain(JSON.parse(JSON.stringify(data)))).not.toThrow();
  });

  it('rejects invalid grids before allocation', () => {
    const data = createTerrain(2, 1);
    for (const invalid of [null, {}, { ...data, size: Infinity }, { ...data, size: .5 }, { ...data, resolution: 1.1 },
      { ...data, heights: [1, 2] }, { ...data, heights: new Array(4) }, { ...data, heights: [0, 0, NaN, 1] },
      { ...data, heights: [0, -65, 0, 0] }]) {
      expect(() => validateTerrain(invalid)).toThrow();
    }
    expect(() => createTerrain(18, 5000)).toThrow();
  });

  it('samples the rendered triangles including edge vertices after translation, scale and yaw', () => {
    const node = ground({ size: 2, resolution: 1, heights: [0, 2, 4, 12] });
    node.position = [7, 2, -3];
    node.scale = [2, 3, .3];
    node.rotation = [0, 90, 0];
    const mesh = buildTerrain(node);
    mesh.position.set(...node.position);
    mesh.scale.set(...node.scale);
    mesh.rotation.y = Math.PI / 2;
    mesh.updateMatrixWorld();
    for (const [x, z] of [[6.82, -2], [7, -3], [7.2, -4]]) {
      const ray = new Raycaster(new Vector3(x, 50, z), new Vector3(0, -1, 0));
      const y = ray.intersectObject(mesh)[0].point.y;
      expect(sampleTerrainHeight(node, x, z)).toBeCloseTo(y, 6);
    }
    expect(sampleTerrainHeight(node, 7.3, -5)).toBeCloseTo(38);
    expect(sampleTerrainHeight(node, 6.7, -1)).toBeCloseTo(2);
    expect(sampleTerrainHeight(node, 7.31, -5)).toBeUndefined();
    expect(sampleTerrainHeight(node, 7, -5.1)).toBeUndefined();
    mesh.geometry.dispose();
    mesh.material.dispose();
  });

  it('sculpts with radial falloff without changing prior undo states', () => {
    const data = { size: 4, resolution: 4, heights: new Array(25).fill(0) };
    const brush: TerrainBrush = { mode: 'raise', radius: 2, strength: 1 };
    const hill = sculptTerrain(data, brush, 0, 0);
    expect(data.heights[12]).toBe(0);
    expect(hill.heights[12]).toBeGreaterThan(hill.heights[13]);
    expect(hill.heights[13]).toBeGreaterThan(0);
    expect(hill.heights[14]).toBe(0);
    expect(sculptTerrain(hill, { ...brush, mode: 'lower' }, 0, 0).heights[12]).toBe(0);
    const smooth = sculptTerrain(hill, { ...brush, mode: 'smooth' }, 0, 0);
    expect(smooth.heights[12]).toBeLessThan(hill.heights[12]);
    expect(smooth.heights[11]).toBe(smooth.heights[13]);
    const flat = sculptTerrain(smooth, { ...brush, mode: 'flatten' }, -2, -2, .9);
    expect(flat.heights[0]).toBe(.9);
    expect(flat.heights[12]).toBe(smooth.heights[12]);
    expect(() => sculptTerrain(hill, { ...brush, radius: 0 }, 0, 0)).toThrow();
    expect(() => sculptTerrain(hill, { ...brush, strength: NaN }, 0, 0)).toThrow();
  });

  it('updates geometry and colors in place while previewing a stroke', () => {
    const data = { size: 4, resolution: 4, heights: new Array(25).fill(0) };
    const node = ground(data);
    const mesh = buildTerrain(node);
    const pos = mesh.geometry.getAttribute('position'), colors = mesh.geometry.getAttribute('color');
    const before = colors.getX(12);
    const hill = sculptTerrain(data, { mode: 'flatten', radius: 2, strength: 1 }, 0, 0, 5);
    updateTerrain(mesh, hill, node.color);
    expect(mesh.geometry.getAttribute('position')).toBe(pos);
    expect(pos.getY(12)).toBe(5);
    expect(mesh.geometry.boundingBox!.max.y).toBe(5);
    expect(colors.getX(12)).not.toBe(before);
    mesh.geometry.dispose();
    mesh.material.dispose();
  });

  it('gives every corner the normal that three.js finds, and closes the box and the ball around it', () => {
    const heights = Array.from({ length: 81 }, (_, i) => 3 * Math.sin(i * 12.9898) + (i % 7));
    const mesh = buildTerrain(ground({ size: 20, resolution: 8, heights })), { geometry } = mesh, own = Array.from(geometry.getAttribute('normal').array);
    const { min, max } = geometry.boundingBox!.clone(), ball = geometry.boundingSphere!.clone();
    geometry.computeVertexNormals();
    geometry.getAttribute('normal').array.forEach((v, i) => expect(own[i]).toBeCloseTo(v, 5));
    geometry.computeBoundingBox();
    expect(min.distanceTo(geometry.boundingBox!.min)).toBeLessThan(1e-5);
    expect(max.distanceTo(geometry.boundingBox!.max)).toBeLessThan(1e-5);
    const place = new Vector3(), at = geometry.getAttribute('position');
    for (let i = 0; i < at.count; i++) expect(ball.center.distanceTo(place.fromBufferAttribute(at, i))).toBeLessThan(ball.radius + 1e-5);
    geometry.dispose();
  });

  it('mixes no colours for a ground that a program draws, unless the program reads them', () => {
    const node = ground({ size: 4, resolution: 4, heights: new Array(25).fill(0) });
    const drawn = (vertex: string) => buildTerrain({ ...node, shader: { ...createShader('Program'), program: { ...createShader('Program').program!, vertex } } });
    const plain = drawn('void main(){gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}'), tinted = drawn('varying vec3 c;void main(){c=color;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}');
    expect(plain.geometry.getAttribute('color')).toBeUndefined();
    expect(plain.material.vertexColors).toBe(false);
    expect(tinted.geometry.getAttribute('color').count).toBe(25);
    expect(tinted.material.vertexColors).toBe(true);
  });
});
