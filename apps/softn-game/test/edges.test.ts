import { expect, it } from 'vitest';
import { edgeChoice, keepEdgesSmooth } from '../src/edges';

it('keeps edges smooth when an author turns on the first effect', () => {
  expect(keepEdgesSmooth({}, { bloom: 0.3 })).toEqual({ bloom: 0.3, lens: { edges: 'fast' } });
  expect(keepEdgesSmooth({}, { occlusion: 1 })).toEqual({ occlusion: 1, lens: { edges: 'fast' } });
  expect(keepEdgesSmooth({}, { lens: { filmic: true } })).toEqual({ lens: { filmic: true, edges: 'fast' } });
  // A choice the author made is theirs.
  expect(keepEdgesSmooth({}, { lens: { edges: 'fine' } })).toEqual({ lens: { edges: 'fine' } });
  expect(keepEdgesSmooth({}, { lens: { antialias: false } })).toEqual({ lens: { antialias: false } });
});

it('does not touch a project that already has effects', () => {
  expect(keepEdgesSmooth({ bloom: 0.2 }, { bloom: 0.4 })).toEqual({ bloom: 0.4 });
  expect(keepEdgesSmooth({ lens: { antialias: true } }, { bloom: 0.4 })).toEqual({ bloom: 0.4 });
  expect(keepEdgesSmooth({ bloom: 0.2, lens: { edges: 'fast' } }, { lens: { edges: undefined } })).toEqual({ lens: { edges: undefined } });
});

it('hands edges back to the renderer when the last effect goes', () => {
  expect(keepEdgesSmooth({ bloom: 0.2, lens: { edges: 'fast' } }, { bloom: 0 })).toEqual({ bloom: 0, lens: undefined });
  expect(keepEdgesSmooth({ bloom: 0.2, occlusion: 1, lens: { edges: 'fast' } }, { bloom: 0 })).toEqual({ bloom: 0 });
  expect(keepEdgesSmooth({ bloom: 0.2, lens: { edges: 'fast', filmic: true } }, { bloom: 0 })).toEqual({ bloom: 0 });
  expect(keepEdgesSmooth({ bloom: 0.2, lens: { edges: 'fine' } }, { bloom: 0 })).toEqual({ bloom: 0 });
});

it('shows the older switch as Fast', () => {
  expect([edgeChoice(), edgeChoice({ antialias: true }), edgeChoice({ antialias: true, edges: 'fine' }), edgeChoice({ filmic: true })])
    .toEqual(['off', 'fast', 'fine', 'off']);
});
