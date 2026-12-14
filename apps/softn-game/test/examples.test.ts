import { expect, it, vi } from 'vitest';
import { validateProject } from '@softn/game';
import { examples, findExamples } from '../src/examples';

it('finds editable scenes by category, partial title and gameplay feature', () => {
  expect(findExamples(' xDb ').map(item => item.name)).toEqual(['Amber Run']);
  expect(findExamples('cloth', 'Physics').map(item => item.name)).toEqual(['Silk Sky']);
  expect(findExamples('water REFLECTIONS', 'Rendering').map(item => item.name)).toContain('Mirror Lake');
  expect(findExamples('swimming pearls', 'Animation').map(item => item.name)).toEqual(['Manta School']);
  expect(findExamples('mantra reef').map(item => item.name)).toEqual(['Manta School']);
  expect(findExamples('animated characters distance').map(item => item.name)).toEqual(['Manta School']);
  expect(findExamples('physics', 'Animation')).toEqual([]);
  expect(findExamples('')).toEqual(examples);
});

it('opens every listed scene as a valid editable project', async ({ onTestFinished }) => {
  // Three's glTF loader needs browser image APIs to read Flutter Meadow's embedded texture.
  onTestFinished(() => { vi.unstubAllGlobals(); });
  vi.stubGlobal('self', globalThis);
  vi.stubGlobal('ProgressEvent', Event);
  vi.stubGlobal('createImageBitmap', async () => ({ width: 1, height: 1, close() {} }));
  expect(new Set(examples.map(item => item.name)).size).toBe(examples.length);
  for (const item of examples) {
    const scene = validateProject(await item.load());
    expect(scene.nodes.length, item.name).toBeGreaterThan(0);
    expect(new Set(scene.nodes.map(node => node.id)).size, item.name).toBe(scene.nodes.length);
  }
}, 30000);
