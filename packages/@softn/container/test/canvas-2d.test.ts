/**
 * The 2D canvas as games and charts use it: made the size of the screen again and again, moved
 * and scaled, asked what is under the pointer and how wide a text is.
 *
 * The app's calls go to a real context on the page, a thread away; what the app asks at once is
 * worked out on its side, or of a canvas of the Worker's own (canvas-ask.ts). This test's page
 * has no OffscreenCanvas: the sums are the app's side's own, except where a stand-in is given.
 * The answers are Chromium's.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { mountSoftNContainer } from '../src/index';
import { CanvasAsk } from '../src/canvas-ask';

const LITE_WASM = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist', 'runtime', 'engines', 'zipp-javascript-lite.wasm');
const opened: Array<{ dispose(): void }> = [];
afterEach(() => {
  for (const handle of opened.splice(0)) handle.dispose();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  document.body.innerHTML = '';
});

/** What was done to the page's context: each call and each property set, in order. */
function recorder(into: string[]): CanvasRenderingContext2D {
  const show = (value: unknown): string => (value !== null && typeof value === 'object' ? (Array.isArray(value) ? `[${value.join()}]` : 'paint') : String(value));
  const has: Record<string, unknown> = {};
  return new Proxy(has, {
    get: (_, name: string) => (name in has ? has[name] : (...args: unknown[]) => {
      into.push(`${name}(${args.map(show).join()})`);
      return /^create/.test(name) ? { addColorStop: (at: number, colour: string) => into.push(`stop(${at},${colour})`), setTransform: () => into.push('moved') } : undefined;
    }),
    set: (_, name: string, value) => {
      has[name] = value;
      into.push(`${name}=${show(value)}`);
      return true;
    },
  }) as unknown as CanvasRenderingContext2D;
}

/** Runs the body of a function in an app with a canvas `c` and its context `x`: what it answers, and what was drawn. */
async function run(body: string, files: Record<string, string> = {}, styles = ''): Promise<{ said: unknown; drawn: string[] }> {
  const drawn: string[] = [];
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation((() => recorder(drawn)) as never);
  const host = document.createElement('div');
  document.body.appendChild(host);
  const handle = await mountSoftNContainer(host, {
    isolation: 'inline',
    engineWasm: { lite: LITE_WASM },
    permissionMode: 'deny',
    source: {
      ...files,
      'index.html': `<!doctype html><html><head><style>${styles}</style></head><body><canvas id="c" width="100" height="100"></canvas><p id="out"></p><script>
        var c = document.getElementById('c'), x = c.getContext('2d');
        var M = function (m) { return [m.a, m.b, m.c, m.d, m.e, m.f].join(); };
        var said; try { said = (function () { ${body} })(); } catch (error) { said = 'THREW ' + error.message; }
        document.getElementById('out').textContent = JSON.stringify({ said: said });
      </script></body></html>`,
    },
  });
  opened.push(handle);
  const out = () => handle.shadowRoot.querySelector('#out')?.textContent ?? '';
  await expect.poll(out, { timeout: 10_000 }).not.toBe('');
  return { said: (JSON.parse(out()) as { said: unknown }).said, drawn };
}

describe('a canvas made another size', () => {
  it('has its transform, its path and what was saved as new, however it is made so', async () => {
    const { said } = await run(`
      var said = [];
      var fit = function (how) { how(); x.scale(2, 2); x.beginPath(); x.rect(10, 10, 20, 20); said.push(M(x.getTransform()) + ' ' + x.isPointInPath(50, 50) + x.isPointInPath(70, 70)); };
      fit(function () { c.width = 200; });
      fit(function () { c.width = 200; });
      fit(function () { c.width = c.width; });
      fit(function () { c.setAttribute('width', '200'); });
      fit(function () { c.height = 50; });
      fit(function () { x.reset(); });
      // The path is as new too, and a restore() finds nothing saved before.
      x.save(); c.width = 100; said.push(x.isPointInPath(12, 12)); x.scale(3, 3); x.restore(); said.push(M(x.getTransform()));
      return said;`);
    expect(said).toEqual([...Array(6).fill('2,0,0,2,0,0 truefalse'), false, '3,0,0,3,0,0']);
  });

  it('is as wide as its attribute says, as a browser reads one', async () => {
    const { said } = await run(`c.setAttribute('width', '800px'); var one = c.width; c.setAttribute('width', 'wide'); return [one, c.width];`);
    expect(said).toEqual([800, 300]);
  });
});

describe('what is under a point', () => {
  it('is told of a path as it was drawn, whatever the transform is by then', async () => {
    const { said } = await run(`
      x.translate(50, 0); x.beginPath(); x.arc(20, 20, 10, 0, Math.PI * 2); x.setTransform(1, 0, 0, 1, 0, 0);
      var path = new Path2D(); path.rect(0, 0, 10, 10); var moved = new Path2D(); moved.addPath(path, new DOMMatrix([1, 0, 0, 1, 30, 30]));
      var ring = new Path2D('M0 0H40V40H0Z M10 10H30V30H10Z');
      x.lineWidth = 6; var line = new Path2D(); line.moveTo(0, 50); line.lineTo(50, 50);
      return [x.isPointInPath(70, 20), x.isPointInPath(20, 20), x.isPointInPath(moved, 35, 35), x.isPointInPath(moved, 5, 5),
        x.isPointInPath(ring, 20, 20), x.isPointInPath(ring, 20, 20, 'evenodd'), x.isPointInStroke(line, 25, 52), x.isPointInStroke(line, 25, 54), x.isPointInPath(NaN, 1)].join();`);
    expect(said).toBe('true,false,true,false,true,false,true,false,false');
  });
});

describe('what is drawn', () => {
  it('leaves out a call with a number that is none, where it was drawn to 0', async () => {
    const { drawn } = await run('x.beginPath(); x.moveTo(1, 2); x.lineTo(NaN, 5); x.lineTo(3, undefined); x.lineTo(3, 4); x.fillRect(0, 0, Infinity, 1); x.globalAlpha = 7; x.lineWidth = -1; x.stroke();');
    expect(drawn.filter((call) => /To\(|fillRect|globalAlpha|lineWidth/.test(call))).toEqual(['moveTo(1,2)', 'lineTo(3,4)']);
  });

  it('takes a matrix, a tangent arc, a cone of colours and a pattern of another canvas', async () => {
    const { said, drawn } = await run(`
      var tile = document.createElement('canvas'); tile.width = tile.height = 4; tile.getContext('2d').fillRect(0, 0, 2, 2);
      x.setTransform(new DOMMatrix([2, 0, 0, 2, 5, 6])); x.beginPath(); x.moveTo(0, 0); x.arcTo(10, 0, 10, 10, 5);
      var cone = x.createConicGradient(0.5, 10, 20); cone.addColorStop(0, 'red'); x.fillStyle = cone; x.fillRect(0, 0, 9, 9); cone.addColorStop(1, 'blue'); x.fillRect(1, 1, 9, 9);
      x.fillStyle = x.createPattern(tile, 'repeat-x'); x.fillRect(2, 2, 9, 9);
      return M(x.getTransform());`);
    expect(said).toBe('2,0,0,2,5,6');
    expect(drawn).toEqual(expect.arrayContaining(['setTransform(2,0,0,2,5,6)', 'arcTo(10,0,10,10,5)', 'createConicGradient(0.5,10,20)', 'createPattern(paint,repeat-x)']));
    // A colour added after the first use is in the next.
    expect(drawn.filter((call) => /^stop/.test(call))).toEqual(['stop(0,red)', 'stop(0,red)', 'stop(1,blue)']);
  });

  it('is written in the app’s own font under the name the page has it by', async () => {
    const { drawn } = await run(`x.font = '20px "My Face", serif'; x.fillText('a', 0, 20); x.font = '12px Arial'; x.fillText('b', 0, 40);`, { 'my.woff2': 'x' }, '@font-face { font-family: "My Face"; src: url("my.woff2"); }');
    const fonts = drawn.filter((call) => /^font=/.test(call));
    expect(fonts[0]).toMatch(/^font=20px "?softn-[^",]*My[ _-]?Face[^",]*"?, serif$/i);
    expect(fonts[1]).toBe('font=12px Arial');
  });
});

describe('a matrix', () => {
  it('turns, moves and undoes as a browser’s does', async () => {
    const { said } = await run(`
      var round = function (m) { return [m.a, m.b, m.c, m.d, m.e, m.f].map(function (n) { return Math.round(n * 1000) / 1000 + 0; }).join(); };
      var m = new DOMMatrix().translate(10, 20).rotate(90).scale(2, 3), p = new DOMPoint(1, 1).matrixTransform(m);
      return [round(m), Math.round(p.x) + ' ' + Math.round(p.y), round(m.inverse()), round(m.multiply(m.inverse())), round(new DOMMatrix('translate(5px, 6px) scale(2)')), new DOMMatrix().is2D, new DOMMatrix().translate(0, 0, 1).is2D, String(new DOMMatrix([1, 2, 3, 4, 5, 6]))].join('|');`);
    expect(said).toBe('0,2,-3,0,10,20|7 22|0,-0.333,0.5,0,-10,3.333|1,0,0,1,0,0|2,0,0,2,5,6|true|false|matrix(1, 2, 3, 4, 5, 6)');
  });
});

describe('what the Worker’s own canvas is asked', () => {
  /** An OffscreenCanvas whose texts are ten a letter, and which remembers what was set on it. */
  function standIn() {
    const set: string[] = [];
    vi.stubGlobal('OffscreenCanvas', class {
      width = 1;
      private readonly ctx = new Proxy({ canvas: this } as Record<string, unknown>, {
        get: (has, name: string) => (name === 'measureText' ? (text: string) => ({ width: text.length * 10, actualBoundingBoxAscent: 7 }) : has[name]),
        set: (has, name: string, value) => (set.push(`${name}=${String(value)}`), (has[name] = value), true),
      });
      getContext() {
        return this.ctx;
      }
    });
    return set;
  }

  it('measures a text in the font and the spacing it is drawn in, and once for each', async () => {
    const set = standIn();
    const { said } = await run(`x.font = 'bold 20px Arial'; var m = x.measureText('four'); x.measureText('four'); x.letterSpacing = '3px'; x.measureText('four'); return [m.width, m.actualBoundingBoxAscent];`);
    expect(said).toEqual([40, 7]);
    expect(set.filter((one) => /^font=/.test(one))).toEqual(['font=bold 20px Arial', 'font=bold 20px Arial']);
    expect(set).toContain('letterSpacing=3px');
  });

  it('answers nothing where the browser has none, and the app keeps its own estimate', async () => {
    expect(new CanvasAsk().answer('measure', '[["font"],["10px serif"]]', 'text')).toBe(null);
    const { said } = await run(`x.font = '10px serif'; return x.measureText('four').width > 0;`);
    expect(said).toBe(true);
  });
});
