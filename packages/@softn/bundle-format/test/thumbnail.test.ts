import { describe, expect, it } from 'vitest';
import { createBundle } from '../src/builder';
import { MAX_THUMBNAIL_BYTES, thumbnailMime } from '../src/thumbnail';

const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/evsAAAAASUVORK5CYII=';
const image = () => Uint8Array.from(atob(png), c => c.charCodeAt(0));
const app = (thumbnail?: string) => createBundle({name:'Hello', thumbnail})
  .addText('index.html','<h1>Hi</h1>').addBinary('cards/hello.png',image());

describe('directory thumbnail', () => {
  it('uses only the opted-in asset relative to the bundle root', async () => {
    expect((await app().build()).inspection.thumbnailDataUrl).toBeUndefined();
    expect((await app('cards/hello.png').build()).inspection.thumbnailDataUrl).toBe('data:image/png;base64,' + png);
  });

  it.each(['missing.png', '../cards/hello.png', './cards/hello.png', '/cards/hello.png',
    'https://example.com/x.png', 'cards/hello.png?header', 'cards//hello.png', 'cards\\hello.png', 'index.html'])(
    'refuses invalid or non-image path %s', async path => {
      await expect(app(path).build()).rejects.toThrow(/thumbnail/i);
    });

  it('bounds dimensions, area and bytes before a browser decodes the thumbnail', () => {
    for (const [width,height] of [[0,1],[1,8193],[8193,1],[4001,4000]]) {
      const bytes = image();
      new DataView(bytes.buffer).setUint32(16,width);
      new DataView(bytes.buffer).setUint32(20,height);
      expect(thumbnailMime(bytes)).toBeNull();
    }
    const huge = new Uint8Array(MAX_THUMBNAIL_BYTES + 1);
    huge.set(image());
    expect(thumbnailMime(huge)).toBeNull();
    expect(thumbnailMime(image().slice(0,23))).toBeNull();
    expect(thumbnailMime(new TextEncoder().encode('<svg width="300"/>'))).toBeNull();
  });

  it('inspects JPEG, GIF and WebP frame headers in offset views', () => {
    const sample = (hex: string) => Uint8Array.from(('0000' + hex).match(/../g)!, h => parseInt(h,16)).subarray(2);
    expect(thumbnailMime(sample('ffd8ffe0000200'))).toBeNull();
    expect(thumbnailMime(sample('ffd8ffe00002ffc00008080007000a01'))).toBe('image/jpeg');
    expect(thumbnailMime(sample('47494638396101000100'))).toBe('image/gif');
    expect(thumbnailMime(sample('5249464612000000574542505650384c050000002f00000000'))).toBe('image/webp');
    expect(thumbnailMime(sample('524946461600000057454250565038580a00000000000000010000020000'))).toBe('image/webp');
    expect(thumbnailMime(sample('524946461600000057454250565038200a0000000000009d012a01000100'))).toBe('image/webp');
  });
});
