/**
 * What a web page's code commonly does as it starts, asks and formats, in the built runtime: the
 * window's own handlers, a start-up that fails, the clipboard, popovers, and dates and money
 * written for where the person is. The answers of `Intl` are held to the browser's own.
 */
import { expect, test, type Page } from '@playwright/test';
import { containerBundle } from '../helpers/bundle';
import { clickIn, keepShadowRoots, openBundle, seeIn, shown, textIn } from '../helpers/container';

/** An app of one page and one script; `say` writes a line on the page. */
const app = (script: string, body = '', tag = '<body>', head = ''): Buffer => containerBundle({
  'manifest.json': JSON.stringify({ name: 'Habits', version: '1.0.0', engine: 2, main: 'index.html' }),
  'index.html': `<!doctype html><html lang="en"><head><title>Habits</title>${head}</head>${tag}${body}<ul id="out"></ul><script>
function say(text) { document.getElementById('out').insertAdjacentHTML('beforeend', '<li>' + text + '</li>'); }</script>
<script type="module" src="./app.js"></script></body></html>`,
  'app.js': script,
});
const lines = async (page: Page): Promise<string[]> => (await page.evaluate(() =>
  ((window as unknown as { __softnRoots?: ShadowRoot[] }).__softnRoots ?? []).flatMap((root) => [...root.querySelectorAll('#out li')].map((li) => li.textContent ?? ''))));

test.beforeEach(({ page }) => keepShadowRoots(page));

test('the window\'s own handlers are called, and the body\'s', async ({ page }) => {
  const events = ['load', 'resize', 'scroll', 'keydown', 'keyup', 'click', 'mousemove', 'pointerdown', 'wheel'];
  await openBundle(page, 'habits.softn', app(
    `const seen = new Set(); const once = (t) => { if (!seen.has(t)) { seen.add(t); say(t); } };
${events.map((e) => `window.on${e} = function (event) { once('${e} ' + (this === window) + ' ' + event.type); };`).join('\n')}
say(typeof window.onclick + ' ' + window.onfocus);
window.onpointerup = () => say('taken back'); window.onpointerup = null;`,
    '<button id="go">Go</button><input id="field"><div style="height:3000px"></div>', '<body onload="say(\'body \' + event.type)">'
  ));
  await expect.poll(() => lines(page)).toContain('load true load');
  await clickIn(page, '#go');
  await page.keyboard.press('k');
  await page.mouse.move(400, 400);
  await page.mouse.wheel(0, 300);
  await page.setViewportSize({ width: 1000, height: 700 });
  for (const e of events) await expect.poll(() => lines(page), { message: e }).toContain(`${e} true ${e}`);
  const all = await lines(page);
  expect(all).toContain('function null');
  expect(all).not.toContain('taken back');
  // (window.onload was given after the body's: there is one handler, and the last one given is it)
  expect(all).not.toContain('body load');
});

test('the body\'s onload runs', async ({ page }) => {
  await openBundle(page, 'habits.softn', app('', '', '<body onload="say(\'body \' + event.type + \' \' + (this === window))">'));
  await expect.poll(() => lines(page)).toContain('body load true');
});

test('a promise that fails as the app starts is told to the app, and to who looks after it', async ({ page }) => {
  const said: string[] = [];
  page.on('console', (message) => { if (message.type() === 'error') said.push(message.text()); });
  await openBundle(page, 'habits.softn', app(`addEventListener('unhandledrejection', (e) => say('heard ' + e.reason.message));
async function load() { const r = await fetch('./none.json'); if (!r.ok) throw new Error('no such file'); }
load();
document.addEventListener('DOMContentLoaded', () => { load(); });
load().catch(() => say('caught'));
say('started');`));
  await expect.poll(() => lines(page)).toEqual(['started', 'heard no such file', 'caught', 'heard no such file']);
  expect(said.join('\n')).toContain('no such file');
});

const WRITTEN = `[
  new Date(2027, 1, 1).toLocaleDateString('en-AU'), new Date(2027, 1, 1, 15, 4).toLocaleString('en-GB'),
  new Date(2027, 1, 1).toLocaleDateString('de-DE', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' }),
  new Date(2027, 1, 1).toLocaleDateString(), (1234.5).toLocaleString('de-DE'), (1234.5).toLocaleString(),
  new Intl.NumberFormat('en-AU', { style: 'currency', currency: 'AUD' }).format(1234.5),
  new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP' }).format(-2),
  new Intl.DateTimeFormat('fr-FR', { dateStyle: 'full', timeStyle: 'short', timeZone: 'Europe/Paris' }).format(0),
  new Intl.DateTimeFormat('ja-JP').formatToParts(0).map((p) => p.type + p.value).join(),
  new Intl.ListFormat('en-GB').format(['a', 'b', 'c']), new Intl.RelativeTimeFormat('es', { numeric: 'auto' }).format(-1, 'day'),
  ...['AUD', 'CAD', 'INR', 'CHF', 'USD'].map((currency) => new Intl.NumberFormat('en-US', { style: 'currency', currency }).format(-1234.5)),
  new Date(1798643045678).toLocaleTimeString('en-US', { timeZone: 'America/New_York', timeZoneName: 'short' }), new Date(1798643045678).toLocaleString('en-US', { timeZone: 'Australia/Sydney', timeStyle: 'full', dateStyle: 'full' }),
  new Intl.PluralRules('ar').select(3), ['z', 'ä', 'a'].sort(new Intl.Collator('sv').compare).join(), ['z', 'ä', 'a'].sort((a, b) => a.localeCompare(b, 'de')).join(),
  new Intl.DateTimeFormat('en-AU').resolvedOptions().locale, new Intl.NumberFormat().resolvedOptions().locale, Intl.NumberFormat.supportedLocalesOf(['en-AU', 'de']).join(),
  navigator.language, new Intl.DisplayNames('de', { type: 'region' }).of('AU'), (12n).toLocaleString('hi-IN-u-nu-deva'),
]`;

for (const locale of ['en-US', 'en-AU', 'de-DE']) {
  test.describe(`for a person who reads ${locale}`, () => {
    test.use({ locale });
    test('dates, money and lists are written as the browser writes them there', async ({ page }) => {
      await openBundle(page, 'habits.softn', app(`say(JSON.stringify(${WRITTEN}));`));
      await expect.poll(async () => (await lines(page)).length).toBe(1);
      const want = JSON.parse(await page.evaluate((source) => JSON.stringify((0, eval)(source)), WRITTEN)) as string[];
      expect(JSON.parse((await lines(page))[0])).toEqual(want);
      expect(want).toContain(locale);
    });
  });
}

test('a Copy button copies, each way pages do it, and nothing is copied unasked', async ({ page, context, browserName }) => {
  if (browserName === 'chromium') await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await openBundle(page, 'habits.softn', app(`const $ = (id) => document.getElementById(id);
navigator.clipboard.writeText('unasked').then(() => say('took it'), (e) => say(e.name + ' ' + (e instanceof DOMException)));
$('write').onclick = () => navigator.clipboard.writeText('by writeText').then((r) => say('written ' + r), (e) => say('refused ' + e.message));
$('item').onclick = () => navigator.clipboard.write([new ClipboardItem({ 'text/plain': new Blob(['by an item'], { type: 'text/plain' }) })]).then(() => say('item'), (e) => say('refused ' + e.message));
$('old').onclick = () => { const t = document.createElement('textarea'); t.value = 'by execCommand'; document.body.appendChild(t); t.select(); say('old ' + document.execCommand('copy')); t.remove(); };`,
    '<button id="write">Write</button><button id="item">Item</button><button id="old">Old</button>'));
  await expect.poll(() => lines(page)).toEqual(['NotAllowedError true']);
  const held = () => (browserName === 'chromium' ? page.evaluate(() => navigator.clipboard.readText()) : null);
  await clickIn(page, '#write');
  await expect.poll(() => lines(page)).toContain('written undefined');
  if (browserName === 'chromium') expect(await held()).toBe('by writeText');
  await clickIn(page, '#item');
  await expect.poll(() => lines(page)).toContain('item');
  if (browserName === 'chromium') expect(await held()).toBe('by an item');
  await clickIn(page, '#old');
  await expect.poll(() => lines(page)).toContain('old true');
  if (browserName === 'chromium') await expect.poll(held).toBe('by execCommand');
});

test('a popover opens and closes by its button, by code, by Escape and by a press beside it', async ({ page }) => {
  await openBundle(page, 'habits.softn', app(`const menu = document.getElementById('menu');
menu.addEventListener('toggle', (e) => say(e.oldState + ' to ' + e.newState));
say(menu.matches(':popover-open') + ' ' + ('popover' in HTMLElement.prototype) + ' ' + menu.popover);
document.getElementById('code').onclick = () => menu.showPopover();`,
    '<button id="by" popovertarget="menu">Menu</button><button id="code">Code</button><p id="beside">Beside</p><div id="menu" popover><button id="in">In it</button></div>'));
  await expect.poll(() => lines(page)).toEqual(['false true auto']);
  const open = async () => (await seeIn(page, '#menu'))?.display !== 'none';
  expect(await open()).toBe(false);
  await clickIn(page, '#by');
  await expect.poll(open).toBe(true);
  await clickIn(page, '#in');
  expect(await open()).toBe(true);
  await clickIn(page, '#by');
  await expect.poll(open).toBe(false);
  await clickIn(page, '#code');
  await expect.poll(open).toBe(true);
  await page.keyboard.press('Escape');
  await expect.poll(open).toBe(false);
  await clickIn(page, '#code');
  await expect.poll(open).toBe(true);
  await clickIn(page, '#beside');
  await expect.poll(open).toBe(false);
  expect((await lines(page)).slice(1)).toEqual(['closed to open', 'open to closed', 'closed to open', 'open to closed', 'closed to open', 'open to closed']);
});

test('what an app adds has its size in the frame after, the first time it is asked', async ({ page }) => {
  await openBundle(page, 'habits.softn', app(`const box = (w) => { const d = document.createElement('div'); d.style.cssText = 'height:20px;width:' + w + 'px'; document.body.appendChild(d); return d; };
const early = box(90); requestAnimationFrame(() => say('early ' + early.offsetWidth));
document.getElementById('go').onclick = () => { const a = box(120), b = box(150); requestAnimationFrame(() => say('frame ' + a.offsetWidth)); setTimeout(() => say('later ' + b.getBoundingClientRect().width), 200); };`, '<button id="go">Go</button>'));
  await expect.poll(() => lines(page)).toEqual(['early 90']);
  await clickIn(page, '#go');
  await expect.poll(() => lines(page)).toEqual(['early 90', 'frame 120', 'later 150']);
});

test('the sizes of what the page has are there when its script starts', async ({ page }) => {
  await openBundle(page, 'habits.softn', app(`const box = document.getElementById('box');
say([box.offsetWidth, box.clientHeight, box.getBoundingClientRect().width].join());`,
    '<div id="box" class="wide"></div>', '<body>', '<style>.wide { width: 300px; height: 20px }</style>'));
  await expect.poll(() => lines(page)).toEqual(['300,20,300']);
});

test('a ResizeObserver hears of another size, and not of an element that moved, holds more, or is drawn larger', async ({ page }) => {
  // The app draws again each time it is told: told of what that moved, it never came to rest.
  await openBundle(page, 'habits.softn', app(`const box = document.getElementById('box'), above = document.getElementById('above'); let told = 0;
new ResizeObserver(() => { told++; above.style.height = told * 7.3 + 'px'; box.style.left = told * 11.7 + 'px'; box.insertAdjacentHTML('beforeend', '<p>line</p>'); }).observe(box);
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
(async () => {
  await wait(500); say('drawn ' + told);
  box.style.transform = 'scale(1.002)'; await wait(100); box.style.transform = 'scale(2)'; await wait(300); say('larger ' + told + ' ' + box.offsetWidth + ' ' + (box.getBoundingClientRect().width > box.offsetWidth * 1.9));
  box.style.width = '150px'; await wait(300); say('narrower ' + told);
})();`, '<div id="above"></div><div style="width:601px"><div id="box" style="position:relative;width:33.33%;height:20px;overflow:auto"></div></div>'));
  await expect.poll(() => lines(page)).toEqual(['drawn 1', 'larger 1 200 true', 'narrower 2']);
});

test('an async window.onload that fails is told to the app, and to who looks after it', async ({ page }) => {
  const said: string[] = [];
  page.on('console', (message) => { if (message.type() === 'error') said.push(message.text()); });
  await openBundle(page, 'habits.softn', app(`addEventListener('unhandledrejection', (e) => say('heard ' + e.reason.message));
window.onload = async () => { const r = await fetch('./none.json'); if (!r.ok) throw new Error('no such file'); };`));
  await expect.poll(() => lines(page)).toEqual(['heard no such file']);
  expect(said.join('\n')).toContain('no such file');
});

test('a dialog just opened, and a menu just shown, have their sizes in the next frame', async ({ page }) => {
  await openBundle(page, 'habits.softn', app(`const at = (id) => document.getElementById(id);
at('go').onclick = () => { at('d').showModal(); requestAnimationFrame(() => say('dialog ' + at('d').offsetWidth + ' ' + at('text').offsetWidth)); };
at('more').onclick = () => { at('menu').style.display = 'block'; requestAnimationFrame(() => say('menu ' + at('menu').getBoundingClientRect().height)); };
say('ready');`,
  '<button id="go">Go</button><button id="more">More</button><dialog id="d" style="width:300px;padding:0;border:0;box-sizing:border-box"><p id="text" style="width:120px">Hello</p></dialog><div id="menu" style="display:none;height:80px">Menu</div>'));
  await expect.poll(() => lines(page)).toEqual(['ready']);
  await clickIn(page, '#more');
  await expect.poll(() => lines(page)).toEqual(['ready', 'menu 80']);
  await clickIn(page, '#go');
  await expect.poll(() => lines(page)).toEqual(['ready', 'menu 80', 'dialog 300 120']);
});

test('confirm() says what a web page has for it', async ({ page }) => {
  await openBundle(page, 'habits.softn', app(`for (const ask of ['confirm', 'prompt']) try { window[ask]('Sure?'); say('works'); } catch (e) { say(e.message.replace(/</g, '&lt;')); }`));
  await expect.poll(async () => (await lines(page)).length).toBe(2);
  const all = (await lines(page)).join('\n');
  expect(all).toContain('<dialog>');
  expect(all).not.toMatch(/<Confirm>|<Dialog>/);
  expect(await textIn(page, '#out')).toContain('confirm()');
  expect(await shown(page)).toContain('prompt()');
});
