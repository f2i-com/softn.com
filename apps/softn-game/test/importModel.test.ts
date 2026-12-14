import { describe, expect, it } from 'vitest';
import { butterflySource } from '../src/butterfly';
import { embedGltf } from '../src/importModel';

const bytes = (text: string) => new TextEncoder().encode(text);
const asset = { version: '2.0' };
const fixture = butterflySource();
const decode = (uri: string) => Uint8Array.from(atob(uri.split(',')[1]), c => c.charCodeAt(0));

function glb(json: object, binary: Uint8Array) {
  const body = bytes(JSON.stringify(json));
  const padded = Math.ceil(body.length / 4) * 4;
  const n = Math.ceil(binary.length / 4) * 4;
  const data = new Uint8Array(28 + padded + n);
  const view = new DataView(data.buffer);
  for (const [i, value] of [0x46546c67, 2, data.length, padded, 0x4e4f534a].entries()) {
    view.setUint32(i * 4, value, true);
  }
  data.fill(32, 20, 20 + padded);
  data.set(body, 20);
  view.setUint32(20 + padded, n, true);
  view.setUint32(24 + padded, 0x004e4942, true);
  data.set(binary, 28 + padded);
  return data;
}

describe('glTF import', () => {
  it('preserves the embedded butterfly skin, texture and animation on round-trip', () => {
    const original = JSON.parse(fixture);
    const source = embedGltf('wings.gltf', bytes(fixture), new Map());
    const model = JSON.parse(source);
    expect(model.animations[0].name).toBe('Flutter');
    expect(model.animations).toEqual(original.animations);
    expect(model.skins[0].joints).toHaveLength(3);
    expect(model.buffers[0].uri).toBe(original.buffers[0].uri);
    expect(model.images[0].uri).toBe(original.images[0].uri);
    expect(embedGltf('wings.gltf', bytes(source), new Map())).toBe(source);
  });

  it('resolves selected binary and texture sidecars by decoded file name', () => {
    const original = JSON.parse(fixture);
    const files = new Map([
      ['wings.bin', decode(original.buffers[0].uri)],
      ['Blue wing.png', decode(original.images[0].uri)],
    ]);
    const doc = JSON.parse(fixture);
    doc.buffers[0].uri = './geometry/wings.bin';
    doc.images[0].uri = 'textures/Blue%20wing.png';
    const model = JSON.parse(embedGltf('wings.gltf', bytes(JSON.stringify(doc)), files));
    expect(model.buffers[0].uri).toBe(original.buffers[0].uri);
    expect(model.images[0].uri).toBe(original.images[0].uri);
  });

  it('extracts image buffer views from GLB and excludes binary padding', () => {
    const png = JSON.parse(fixture).images[0].uri;
    const image = decode(png);
    const binary = new Uint8Array(4 + image.length + 1);
    binary.set(image, 4);
    const raw = glb({
      asset, buffers: [{ byteLength: binary.length }],
      bufferViews: [{ buffer: 0, byteOffset: 4, byteLength: image.length }],
      images: [{ bufferView: 0, mimeType: 'image/png' }],
    }, binary);
    const slice = new Uint8Array(raw.length + 12);
    slice.set(raw, 8);
    const result = JSON.parse(embedGltf('demo.glb', slice.subarray(8, 8 + raw.length), new Map()));
    expect(result.images).toEqual([{ mimeType: 'image/png', uri: png }]);
    expect(decode(result.buffers[0].uri)).toEqual(binary);
  });

  it('rejects remote references, unknown files, invalid images and oversized output', () => {
    const read = (uri: string) => embedGltf('a.gltf', bytes(JSON.stringify({ asset, images: [{ uri }] })),
      new Map([['wing.png', new Uint8Array(8)]]));
    for (const p of ['https://cdn.invalid/wing.png', '//cdn.invalid/wing.png', 'file:/wing.png', 'blob:wing.png']) {
      expect(() => read(p)).toThrow(/selected local/);
    }
    expect(() => read('img/lost.png')).toThrow(/lost.png/);
    expect(() => read('wing.png')).toThrow(/PNG/);
    expect(() => read('data:image/png;base64,***')).toThrow(/base64/);
    const data = new Uint8Array(13 * 1024 * 1024);
    const json = JSON.stringify({ asset, buffers: [{ uri: 'large.bin', byteLength: data.length }] });
    expect(() => embedGltf('a.gltf', bytes(json), new Map([['large.bin', data]]))).toThrow(/16 MB/);
  });

  it('rejects truncated, incompatible and out-of-range GLB structures', () => {
    const invalid = glb({ asset, buffers: [{ byteLength: 4 }], bufferViews: [{ buffer: 0, byteOffset: 2, byteLength: 3 }] }, new Uint8Array(4));
    const read = (data: Uint8Array) => embedGltf('a.glb', data, new Map());
    expect(() => read(invalid)).toThrow(/buffer view/);
    expect(() => read(invalid.slice(0, -1))).toThrow(/GLB/);
    const badVersion = invalid.slice();
    badVersion[4] = 1;
    expect(() => read(badVersion)).toThrow(/version 2/);
    const badChunk = invalid.slice();
    badChunk[15] = 1;
    expect(() => read(badChunk)).toThrow(/chunk length/);
    expect(() => read(bytes('not a GLB'))).toThrow(/GLB/);
  });
});
