/**
 * Web Audio in an app, against the browser it is shown in: one program is run as a page of its
 * own and as a SoftN app, and says the same of every node, envelope, file and refusal. Only a
 * browser has sound to compare with; what the page keeps an app from is in unit tests
 * (packages/@softn/container/test/sound-graph.test.ts).
 */
import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { containerBundle } from '../helpers/bundle';
import { clickIn, keepShadowRoots, openBundle, textIn } from '../helpers/container';

// What a trace reads from a page counts for the browser as a click in it.
test.use({ trace: 'off' });

const page = (script: string) => `<!doctype html><html><head><meta charset="utf-8"><title>Sounds</title></head>
<body><button id="go">Not yet</button><pre id="answers"></pre><script>${script}</script></body></html>`;

/** Whether a context here gets going, given ten seconds for it. */
const sounds = async (): Promise<boolean> => {
  const context = new AudioContext();
  void context.resume();
  for (let i = 0; i < 100 && !(context.currentTime > 0); i++) await new Promise((resolve) => setTimeout(resolve, 100));
  const going = context.currentTime > 0;
  void context.close();
  return going;
};

test('an app hears and makes what a page of the browser does', async ({ page: tab, browserName }) => {
  test.skip(browserName === 'webkit', 'the WebKit that Playwright drives has no sound to play');
  const program = await readFile(new URL('../helpers/web-audio-program.js', import.meta.url), 'utf8');
  const html = page(`${program}\nconst go = document.getElementById('go'); go.addEventListener('click', run, { once: true }); go.textContent = 'Play';`);
  await keepShadowRoots(tab);

  await tab.route('**/browser-itself.html', (route) => route.fulfill({ contentType: 'text/html', body: html }));
  await tab.goto('/browser-itself.html');
  await tab.click('#go');
  // Firefox starts no context on a machine without a sound output, such as a server, and then has nothing to compare with.
  test.skip(!(await tab.evaluate(sounds)), 'this browser plays no sound on this machine');
  await expect(tab.locator('#answers')).not.toBeEmpty({ timeout: 40_000 });
  const browser = JSON.parse((await tab.locator('#answers').textContent())!) as Record<string, string>;
  // Firefox reads a value from what is left of its schedule, and takes the samples of a buffer when a source is given it. An app has what Chromium does.
  if (browserName === 'firefox') browser['what is taken back, set now, and filled late'] = 'true,true,0.25,true,true,true,true0.5,0.5,0.5,0.5';

  await openBundle(tab, 'sounds.softn', containerBundle({ 'index.html': html }));
  await expect.poll(() => textIn(tab, '#go'), { timeout: 60_000 }).toBe('Play');
  await clickIn(tab, '#go');
  await expect.poll(() => textIn(tab, '#answers'), { timeout: 40_000 }).not.toBe('');
  expect(JSON.parse((await textIn(tab, '#answers')) ?? '{}')).toEqual(browser);
});

test('a context made before the first click begins with it', async ({ page: first, context, browserName }) => {
  test.skip(browserName !== 'chromium', 'whether a page may sound before a click is each browser\'s own setting');
  await openBundle(first, 'waits.softn', containerBundle({ 'index.html': page(`
    const c = new AudioContext(), o = c.createOscillator();
    o.connect(c.destination); o.start();
    setInterval(() => console.log('sound ' + c.state + (c.currentTime > 0.3)), 100);`) }));
  await first.waitForEvent('console', { predicate: (line) => line.text().includes('sound runningtrue'), timeout: 60_000 });
  // The click that opened the file counts for that tab, so another opens the app again. Reading
  // the page would count as a click as well: the app says how it goes in the console.
  const tab = await context.newPage();
  const says = (what: string) => tab.waitForEvent('console', { predicate: (line) => line.text().includes(`sound ${what}`), timeout: 60_000 });
  const waits = says('suspendedfalse');
  const early = says('running').then(() => 'early', () => 'closed');
  await tab.goto(first.url());
  await waits;
  expect(await Promise.race([early, new Promise((resolve) => setTimeout(resolve, 1500, 'silent'))])).toBe('silent');
  const heard = says('runningtrue');
  await tab.mouse.click(640, 500);
  await heard;
});
