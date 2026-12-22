// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { TransformControls } from 'three/examples/jsm/controls/TransformControls.js';
import { createProject, makeNode, type GameNode } from '@softn/game';
import { Viewport } from '../src/Viewport';
import { stubBrowser } from './editorHarness';

const live = vi.hoisted(() => ({ controls: [] as unknown[] }));
vi.mock('three/examples/jsm/controls/TransformControls.js', async load => {
  const { TransformControls } = await load<typeof import('three/examples/jsm/controls/TransformControls.js')>();
  return { TransformControls: class extends TransformControls {
    constructor(...args: ConstructorParameters<typeof TransformControls>) { super(...args); live.controls.push(this); }
  } };
});

beforeEach(() => {
  stubBrowser();
  live.controls.length = 0;
  HTMLCanvasElement.prototype.getContext = ((kind: string) => kind === '2d' ? {} : null) as never;
});
afterEach(() => vi.unstubAllGlobals());

// A person modelled in centimetres. Import fits the largest side to 1.8 m.
const s = 1.8 / 170;
const person = makeNode('box', 'person', { scale: [s, s, s], position: [0.12345, 0.9, 0], rotation: [0, 33.33333, 0] });

async function drag(node: GameNode, tool: 'translate' | 'rotate' | 'scale', change: (object: NonNullable<TransformControls['object']>) => void) {
  const root = createRoot(document.createElement('div'));
  const onTransform = vi.fn();
  const nothing = () => {};
  await act(async () => root.render(<Viewport project={{ ...createProject('Scale'), nodes: [node] }} selected={node} tool={tool}
    graphics={{ mode: 'software' }} setGraphics={nothing} onSelect={nothing} onCamera={nothing} onViewCamera={nothing}
    onTransform={onTransform} moveLight={() => true} grid={false} snap={false} face={null} brush={null} setFace={nothing} view={{ current: null }}/>));
  await vi.waitFor(() => expect((live.controls.at(-1) as TransformControls | undefined)?.object).toBeTruthy());
  const controls = live.controls.at(-1) as TransformControls;
  change(controls.object!);
  controls.dispatchEvent({ type: 'mouseUp', mode: tool } as never);
  await act(async () => root.unmount());
  return onTransform.mock.lastCall![0];
}

it('moves an object without touching its rotation or size', async () => {
  expect(await drag(person, 'translate', o => { o.position.x += 1; o.position.z = 0.33333333; }))
    .toEqual({ position: [1.123, 0.9, 0.333] });
});

it('rotates an object without touching its place or size', async () => {
  const patch = await drag(person, 'rotate', o => { o.rotation.y = Math.PI / 4; });
  expect(patch).toEqual({ rotation: [0, 45, 0] });
});

it('scales a small object in proportion instead of to three decimals', async () => {
  const patch = await drag(person, 'scale', o => { o.scale.multiplyScalar(1.5); });
  expect(Object.keys(patch)).toEqual(['scale']);
  for (const v of patch.scale) expect(v / (s * 1.5)).toBeCloseTo(1, 4);
  // One axis at a time leaves the others exactly as they were.
  expect((await drag(person, 'scale', o => { o.scale.y *= 2; })).scale).toEqual([s, expect.closeTo(2 * s, 6), s]);
});

it('keeps a terrain upright when it is turned', async () => {
  const patch = await drag(makeNode('terrain', 'land'), 'rotate', o => { o.rotation.y = Math.PI / 6; });
  expect(patch).toEqual({ rotation: [0, 30, 0] });
});
