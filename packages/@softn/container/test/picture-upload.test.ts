import { afterEach, describe, expect, it, vi } from 'vitest';
import { pictureForUpload } from '../src/worker-gpu-utils';
import { WebGLWorkerHost } from '../src/webgl-worker-host';

const drawn: unknown[] = [];
class Canvas {
  constructor(public width: number, public height: number) {}
  getContext(kind: string) { return kind === '2d' ? { drawImage: (picture: unknown) => drawn.push(picture) } : gl; }
}
const gl = {
  UNPACK_FLIP_Y_WEBGL: 37440, UNPACK_PREMULTIPLY_ALPHA_WEBGL: 37441, state: new Map<number, unknown>(), sent: [] as unknown[],
  pixelStorei(name: number, value: unknown) { this.state.set(name, value); },
  getParameter(name: number) { return this.state.get(name) ?? false; },
  texImage2D(...args: unknown[]) { this.sent.push(args[args.length - 1]); },
  getSupportedExtensions: () => [], getExtension: () => null, getError: () => 0, getContextAttributes: () => ({}), getShaderPrecisionFormat: () => null,
};
const bitmap = () => ({ width: 4, height: 2, close() {} }) as unknown as ImageBitmap;
afterEach(() => { vi.unstubAllGlobals(); drawn.length = 0; gl.sent.length = 0; gl.state.clear(); });

describe('a picture on its way into a texture', () => {
  it('goes as it was decoded, or on a canvas when it is to be changed', () => {
    vi.stubGlobal('OffscreenCanvas', Canvas);
    const picture = bitmap();
    expect(pictureForUpload(picture, false)).toBe(picture);
    const canvas = pictureForUpload(picture, true);
    expect(canvas).toBeInstanceOf(Canvas);
    expect(canvas).toMatchObject({ width: 4, height: 2 });
    expect(drawn).toEqual([picture]);
    expect(pictureForUpload(picture, true)).toBe(canvas);
    expect(pictureForUpload(null, true)).toBeNull();
  });

  // WebGL ignores both settings for an ImageBitmap, and a page's own <img> follows them.
  it('follows the settings of an app that uses WebGL itself', () => {
    vi.stubGlobal('OffscreenCanvas', Canvas);
    const host = new WebGLWorkerHost(), picture = bitmap(), resolvers = { getImageBitmap: () => picture };
    const context = Number(host.init(1, 'webgl', 8, 8)?.ctxId);
    const upload = ['v', 'texImage2D', 3553, 0, 6408, 6408, 5121, ['$img', 'p.png']];
    host.exec(context, [upload], null, resolvers);
    host.exec(context, [['v', 'pixelStorei', 37440, true], upload], null, resolvers);
    host.exec(context, [['v', 'pixelStorei', 37440, false], ['v', 'pixelStorei', 37441, true], upload], null, resolvers);
    expect(gl.sent[0]).toBe(picture);
    expect(gl.sent[1]).toBeInstanceOf(Canvas);
    expect(gl.sent[2]).toBeInstanceOf(Canvas);
  });
});
