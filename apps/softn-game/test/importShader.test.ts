import { afterEach, expect, it, vi } from 'vitest';
import { createProject, makeNode } from '@softn/game';
import { checkPrograms, programShader } from '../src/importShader';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('keeps an imported scene when the browser refuses the worker its renderer', () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  let asked = 0;
  // The first context is granted. The one Three.js then asks for is not.
  vi.stubGlobal('OffscreenCanvas', class {
    getContext() { return asked++ ? null : {}; }
    addEventListener() {}
    removeEventListener() {}
  });
  const shader = programShader({ vertex: 'void main() { gl_Position = vec4(position, 1.); }',
    fragment: 'void main() { gl_FragColor = vec4(1.); }', uniforms: {} });
  const project = { ...createProject('Imported'), nodes: [makeNode('box', 'wall', { shader })] };
  const warnings: string[] = [];
  checkPrograms({ project, warnings });
  expect(asked).toBeGreaterThan(1);
  expect(project.nodes[0].shader).toBe(shader);
  expect(warnings).toEqual([expect.stringContaining('could not be checked')]);
});
