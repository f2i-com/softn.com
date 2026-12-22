/**
 * What the container's own layers cost an app's code, in the engine it runs in.
 *
 * The bounds are ratios measured in one run, a good way from both what they were and what
 * they are, so that a slow machine moves both sides.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { mountSoftNContainer } from '../src/index';

const PKG_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LITE_WASM = path.join(PKG_ROOT, 'dist', 'runtime', 'engines', 'zipp-javascript-lite.wasm');

/** Runs a page's script, and answers what it put in `out`. */
async function run(script: string, body = ''): Promise<Record<string, unknown>> {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const handle = await mountSoftNContainer(host, {
    isolation: 'inline',
    engineWasm: { lite: LITE_WASM },
    permissionMode: 'deny',
    source: {
      'index.html': `<!doctype html><html><body>${body}<p id="out">…</p><script>
        var out = {};
        // The fastest of a few runs, in milliseconds.
        var best = function (fn) { var least = Infinity; for (var i = 0; i < 4; i++) { var from = performance.now(); fn(); least = Math.min(least, performance.now() - from); } return least; };
        ${script}
        document.getElementById('out').textContent = JSON.stringify(out);
      </script></body></html>`,
    },
  });
  try {
    const said = () => handle.shadowRoot.querySelector('#out')?.textContent ?? '…';
    await expect.poll(said, { timeout: 20_000, interval: 20 }).not.toBe('…');
    return JSON.parse(said()) as Record<string, unknown>;
  } finally {
    handle.dispose();
  }
}

beforeEach(() => {
  localStorage.clear();
  document.body.innerHTML = '';
});

describe('what an app pays for the container', () => {
  it('hands a picture to its canvas for less than a reading of its bytes', async () => {
    const out = await run(`
      var canvas = document.createElement('canvas');
      canvas.width = 160; canvas.height = 120;
      document.body.appendChild(canvas);
      var context = canvas.getContext('2d');
      var picture = context.createImageData(160, 120);
      for (var i = 0; i < picture.data.length; i++) picture.data[i] = i & 255;
      out.read = best(function () { var sum = 0; for (var i = 0; i < picture.data.length; i++) sum += picture.data[i]; return sum; });
      out.put = best(function () { context.putImageData(picture, 0, 0); });
    `);
    // It was more than ten readings.
    expect((out.put as number) / (out.read as number)).toBeLessThan(1);
  });

  it('keeps and gives back a context’s state for no more than a few of its calls', async () => {
    const out = await run(`
      var canvas = document.createElement('canvas');
      document.body.appendChild(canvas);
      var context = canvas.getContext('2d');
      out.path = best(function () { for (var i = 0; i < 1500; i++) { context.beginPath(); context.closePath(); } });
      out.state = best(function () { for (var i = 0; i < 1500; i++) { context.save(); context.restore(); } });
    `);
    // It was more than fifteen times: every property copied, twice.
    expect((out.state as number) / (out.path as number)).toBeLessThan(5);
  });

  it('reads a style by the rules its element could match, not by every rule there is', async () => {
    const out = await run(`
      var rules = function (count) { var text = ''; for (var i = 0; i < count; i++) text += '.k' + i + ' { color: rgb(1, 2, 3); } .k' + i + ' > .in:hover { width: 1px }'; return text; };
      var sheet = document.createElement('style');
      document.head.appendChild(sheet);
      var el = document.createElement('p');
      el.className = 'k3';
      document.body.appendChild(el);
      var cost = function (count) {
        sheet.textContent = rules(count);
        out['said' + count] = getComputedStyle(el).color;
        return best(function () { for (var i = 0; i < 200; i++) getComputedStyle(el).color; });
      };
      out.few = cost(10);
      out.many = cost(1500);
    `);
    expect([out.said10, out.said1500]).toEqual(['rgb(1, 2, 3)', 'rgb(1, 2, 3)']);
    // Each rule asked in turn, it was more than fifty times.
    expect((out.many as number) / (out.few as number)).toBeLessThan(5);
  });

  it('gives back each property as it was at the save it belongs to, one inside another', async () => {
    const out = await run(`
      var canvas = document.createElement('canvas');
      document.body.appendChild(canvas);
      var context = canvas.getContext('2d');
      var blend = context.createLinearGradient(0, 0, 1, 1);
      context.fillStyle = blend; context.lineWidth = 3; context.setLineDash([4, 2]);
      context.save();
      context.fillStyle = '#00ff00'; context.lineWidth = 5;
      context.save();
      context.setLineDash([]); context.lineWidth = 7; context.globalAlpha = 0.5;
      context.restore();
      out.inner = [context.fillStyle, context.lineWidth, context.getLineDash().join('/'), context.globalAlpha].join();
      context.restore();
      out.outer = [context.fillStyle === blend, context.lineWidth, context.getLineDash().join('/')].join();
      context.restore();
      out.none = context.lineWidth;
    `);
    expect(out).toEqual({ inner: '#00ff00,5,4/2,1', outer: 'true,3,4/2', none: 3 });
  });
});
