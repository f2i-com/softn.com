import { describe, expect, it } from 'vitest';
import { surfaceKinds, surfaceLooks, surfaceMap, surfacePaints, surfaceSide, validSurfaceRequest } from '../src/surface-maps';
import * as T from 'three';
import { skyTexture, validEnvironment } from '../src/studio-sky';

const N = surfaceSide;
const mean = (data: Uint8Array, channel: number) => { let sum = 0; for (let i = channel; i < data.length; i += 4) sum += data[i]; return sum / (data.length / 4); };
/** How much one row or column of pixels differs from the next. */
const step = (data: Uint8Array, a: number, b: number, across: boolean) => {
  let sum = 0;
  for (let i = 0; i < N; i++) for (let c = 0; c < 3; c++) sum += Math.abs(data[((across ? i * N + a : a * N + i)) * 4 + c] - data[((across ? i * N + b : b * N + i)) * 4 + c]);
  return sum / (N * 3);
};

describe('the pictures of a surface', () => {
  it.each(surfaceKinds)('%s repeats without a seam and has a normal, a roughness and a shade', kind => {
    const color = surfaceMap(kind, 'color'), normal = surfaceMap(kind, 'normal'), detail = surfaceMap(kind, 'detail');
    for (const map of [color, normal, detail]) {
      expect(map).toHaveLength(N * N * 4);
      for (const across of [true, false]) {
        // The last row meets the first as some two rows inside meet, which may be the edge of a tile.
        let most = 0;
        for (let i = 1; i < N; i++) most = Math.max(most, step(map, i - 1, i, across));
        expect(step(map, N - 1, 0, across)).toBeLessThanOrEqual(most * 1.25 + 1);
      }
    }
    // Normals point out of the surface, and lean to no side on the whole.
    expect(mean(normal, 2)).toBeGreaterThan(150);
    for (const c of [0, 1]) expect(Math.abs(mean(normal, c) - 127.5)).toBeLessThan(12);
    expect(mean(detail, 1)).toBeGreaterThan(60);
    expect(surfaceLooks[kind].size).toBeGreaterThan(0);
  });

  it('draws the same picture every time, in the colours asked for', () => {
    expect(surfaceMap('brick', 'color', '#aa3322', '#dddddd')).toEqual(surfaceMap('brick', 'color', '#aa3322', '#dddddd'));
    const red = surfaceMap('brick', 'color', '#cc2222'), blue = surfaceMap('brick', 'color', '#2222cc');
    expect(mean(red, 0)).toBeGreaterThan(mean(red, 2) + 30);
    expect(mean(blue, 2)).toBeGreaterThan(mean(blue, 0) + 30);
    // One picture of grey does for every paint.
    expect(surfacePaints('plaster')).toBe(false);
    expect(surfaceMap('plaster', 'color', '#cc2222')).toEqual(surfaceMap('plaster', 'color', '#2222cc'));
  });

  it('takes only names it knows from a game', () => {
    expect(validSurfaceRequest({ kind: 'leaves', map: 'color', color: '#112233' })).toBe(true);
    for (const wrong of [null, 'brick', {}, { kind: 'toString', map: 'color' }, { kind: 'brick', map: 'pixels' }, { kind: 'brick', map: 'color', color: 'red' }, { kind: 'brick', map: 'color', second: 5 }])
      expect(validSurfaceRequest(wrong), JSON.stringify(wrong)).toBe(false);
  });
});

it('lights a scene with the sky that is drawn', () => {
  // Sun direction and style, sun colour and cover, colour above, and colour at the horizon.
  const look = (zenith: number[], cover = 0) => [0, .5, -.866, cover ? 1 : 0, 1, .9, .8, cover, ...zenith, 0, .9, .5, .2, 0];
  const config = { preset: 'sky', intensity: 1, rotation: 0, background: true, sky: { style: 'clear', zenith: '#2040c0', horizon: '#e0a060', cover: 0, drift: 0 } } as const;
  const at = (zenith: number[], row: number, cover = 0) => {
    const { data, width } = skyTexture(T, config, look(zenith, cover)).image as unknown as { data: Uint16Array; width: number }, sum = [0, 0, 0];
    for (let x = 0; x < width; x++) for (let k = 0; k < 3; k++) sum[k] += T.DataUtils.fromHalfFloat(data[(row * width + x) * 4 + k]) / width;
    return sum;
  };
  const blue = [.05, .15, .6], red = [.6, .1, .05], top = 245, edge = 131;
  expect(at(blue, top)[2]).toBeGreaterThan(at(blue, top)[0] * 2);
  expect(at(red, top)[0]).toBeGreaterThan(at(red, top)[2] * 2);
  // Warm at the horizon, dark on the ground, and grey under clouds.
  expect(at(blue, edge)[0]).toBeGreaterThan(at(blue, edge)[2]);
  expect(at(blue, 20)[0]).toBeLessThan(at(blue, edge)[0] * .7);
  expect(at(blue, 200, .9)).not.toEqual(at(blue, 200));
  expect(validEnvironment(config)).toBe(true);
  expect(validEnvironment({ ...config, sky: undefined })).toBe(false);
});
