import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import { build } from 'esbuild';

type Probe = typeof import('../helpers/cinema-probe');
type Result = NonNullable<Awaited<ReturnType<Probe['cinemaPixels']>>>;
const force = process.env.SOFTN_TEST_WEBGPU === '1';
if (force) test.use({ channel: 'chromium', launchOptions: {
  args: ['--enable-unsafe-webgpu', '--enable-unsafe-swiftshader', '--use-webgpu-adapter=swiftshader'],
} });

/** Run the game's own scene and passes from their source, as in game-studio-look.spec.ts. */
async function load(page: Page, webgpu: boolean) {
  await page.route('**/cinema-probe', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html><body></body>' }));
  await page.goto('http://localhost/cinema-probe');
  const script = await build({
    entryPoints: [fileURLToPath(new URL('../helpers/cinema-probe.ts', import.meta.url))],
    bundle: true, write: false, platform: 'browser', format: 'iife', globalName: 'cinema', logLevel: 'error',
    define: { LOOK_WEBGPU: String(webgpu), __SOFTN_GAME_GUEST__: String(webgpu) },
    plugins: [{ name: 'one-three', setup(b) {
      if (webgpu) b.onResolve({ filter: /^three$/ }, args => b.resolve('three/webgpu', { resolveDir: args.resolveDir, kind: args.kind }));
    } }],
  });
  await page.addScriptTag({ content: script.outputFiles[0].text });
}
const floats = (page: Page) => page.evaluate(() => !!document.createElement('canvas').getContext('webgl2')?.getExtension('EXT_color_buffer_float'));

let webgl: Result | undefined;
for (const webgpu of [false, true]) test('every effect of the cinematic lens on ' + (webgpu ? 'WebGPU' : 'WebGL 2'), async ({ page }) => {
  test.setTimeout(240_000);
  if (!webgpu) test.skip(!await floats(page), 'Requires WebGL 2 with float buffers.');
  await load(page, webgpu);
  const result: Result | null = await page.evaluate(() => (window as unknown as { cinema: Probe }).cinema.cinemaPixels());
  test.skip(!result && !force, 'Requires WebGPU. Set SOFTN_TEST_WEBGPU=1 to use a software adapter.');
  const { mirror, contact, edges, revealed, motion, curves, eye, cells, error } = result!;
  expect(error).toBeUndefined();

  // A smooth floor shows the wall, and a rough one next to nothing of it.
  expect(mirror.on - mirror.off).toBeGreaterThan(15);
  expect(mirror.rough - mirror.off).toBeLessThan((mirror.on - mirror.off) / 3);
  expect(contact.on).toBeLessThan(contact.off - .15);
  expect(edges.off).toBeLessThan(20);
  expect(edges.on).toBeGreaterThan(120);
  for (const change of edges.flat) expect(change).toBeLessThan(2);
  // The side that a moving view has just uncovered is as smooth as the rest of the picture.
  expect(revealed.side).toBeGreaterThan(revealed.middle * .5);
  // What moves is smeared, and what stands still beside it stays sharp.
  expect(motion.on.fast).toBeGreaterThan(motion.off.fast + 6);
  expect(motion.on.still).toBeLessThanOrEqual(motion.off.still + 1);
  expect(motion.rest.fast).toBeLessThanOrEqual(motion.off.fast + 1);
  for (const [name, lamps] of Object.entries(curves)) expect(lamps, name).toEqual([...lamps].sort((a, b) => a - b));
  expect(new Set(Object.values(curves).map(lamps => lamps.join())).size).toBe(4);
  expect(eye.settled).toBeGreaterThan(eye.off * 1.25);
  expect(eye.settled).toBeGreaterThan(eye.start);

  // Two languages, one picture.
  if (!webgpu) webgl = result!;
  else if (webgl) {
    for (const [name, lamps] of Object.entries(curves)) lamps.forEach((lamp, i) => expect(Math.abs(lamp - webgl!.curves[name][i]), name + ' ' + i).toBeLessThanOrEqual(3));
    const apart = cells.map((cell, i) => Math.abs(cell - webgl!.cells[i]));
    expect(apart.reduce((sum, n) => sum + n, 0) / apart.length).toBeLessThan(4);
  }
});

// Phones showed it first: one bad pixel in a shader, and white blocks flashed over the whole game.
test('a pixel that is no number stays where it is', async ({ page }) => {
  test.skip(!await floats(page), 'Requires WebGL 2 with float buffers.');
  await load(page, false);
  const { result, shaders, error } = await page.evaluate(() => (window as unknown as { cinema: Probe }).cinema.brokenSpeck());
  expect(error).toBeUndefined();
  expect(shaders).toBeGreaterThan(10);
  for (const [name, { far }] of Object.entries(result)) expect(far, name).toBe(0);
});
