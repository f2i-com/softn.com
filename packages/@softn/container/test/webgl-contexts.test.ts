import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mountSoftNContainer } from '../src/index';

const lite = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../dist/runtime/engines/zipp-javascript-lite.wasm');

// Run the actual ZIPP guest and WebGLWorkerHost. Only the browser's OffscreenCanvas is
// substituted so the two versions and the absence of either one are deterministic in jsdom.
async function probe(script: string, supported = ['webgl', 'webgl2']) {
  const opened: string[] = [];
  vi.stubGlobal('OffscreenCanvas', class {
    constructor(public width: number, public height: number) {}
    getContext(kind: string) {
      if (!supported.includes(kind)) return null;
      opened.push(kind);
      return {
        TRIANGLES: 4,
        drawArrays() {},
        getSupportedExtensions: () => [],
        getContextAttributes: () => ({}),
        getExtension: () => null,
        ...(kind === 'webgl2' ? { TEXTURE_3D: 32879, createVertexArray() {}, texImage3D() {} } : {}),
      };
    }
  });
  const host = document.createElement('div');
  document.body.appendChild(host);
  const handle = await mountSoftNContainer(host, {
    source: {
      'index.html': `<!doctype html><body><canvas id="a"></canvas><canvas id="b"></canvas><p id="out"></p>
        <script>
          var a = document.getElementById('a'), b = document.getElementById('b');
          document.getElementById('out').textContent = JSON.stringify((function () { ${script} })());
        </script></body>`,
    },
    engineWasm: { lite },
    isolation: 'inline',
    permissionMode: 'deny',
  });
  try {
    const output = () => handle.shadowRoot.querySelector('#out')?.textContent;
    await expect.poll(output).toBeTruthy();
    return { opened, result: JSON.parse(output()!) };
  } finally {
    handle.dispose();
    host.remove();
  }
}

afterEach(() => vi.unstubAllGlobals());

describe('canvas context selection in a ZIPP application', () => {
  it.each(['webgl', 'webgl2'])('keeps the WebGL API surfaces separate when %s opens first', async (first) => {
    const second = first === 'webgl' ? 'webgl2' : 'webgl';
    const { opened, result } = await probe(`
      var first = a.getContext('${first}'), second = b.getContext('${second}');
      var one = ${first === 'webgl' ? 'first' : 'second'}, two = ${first === 'webgl' ? 'second' : 'first'};
      return {
        types: [one instanceof WebGLRenderingContext, two instanceof WebGL2RenderingContext],
        shared: [typeof one.drawArrays, typeof two.drawArrays, one.TRIANGLES, two.TRIANGLES],
        one: ['createVertexArray' in one, 'texImage3D' in one, 'TEXTURE_3D' in one, 'TEXTURE_3D' in WebGLRenderingContext],
        two: [typeof two.createVertexArray, typeof two.texImage3D, two.TEXTURE_3D, WebGL2RenderingContext.TEXTURE_3D],
        same: [one.canvas.getContext('experimental-webgl') === one, two.canvas.getContext('webgl2') === two],
        incompatible: [one.canvas.getContext('webgl2') === null, two.canvas.getContext('webgl') === null,
          two.canvas.getContext('experimental-webgl') === null, one.canvas.getContext('2d') === null]
      };
    `);
    expect(opened).toEqual([first, second]);
    expect(result).toEqual({
      types: [true, true],
      shared: ['function', 'function', 4, 4],
      one: [false, false, false, false],
      two: ['function', 'function', 32879, 32879],
      same: [true, true],
      incompatible: [true, true, true, true],
    });
  });

  it('allows a WebGL 1 alias after WebGL 2 fails and preserves an existing 2D context', async () => {
    const { opened, result } = await probe(`
      var two = a.getContext('webgl2'), one = a.getContext('experimental-webgl'), flat = b.getContext('2d');
      return [two === null, !!one, one === a.getContext('webgl'), a.getContext('webgl2') === null,
        !!flat, b.getContext('webgl') === null, b.getContext('2d') === flat];
    `, ['webgl']);
    expect(opened).toEqual(['webgl']);
    expect(result).toEqual([true, true, true, true, true, true, true]);
  });

  it('allows Canvas 2D on the same canvas after both WebGL requests fail', async () => {
    const { result } = await probe(`
      var gl = a.getContext('webgl2') || a.getContext('webgl');
      return [gl === null, !!a.getContext('2d')];
    `, []);
    expect(result).toEqual([true, true]);
  });
});
