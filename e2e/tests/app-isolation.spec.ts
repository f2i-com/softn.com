/**
 * An app's CSS styles the app and nothing else.
 *
 * A bundle's `<style>` used to go into the host's document as written, and a
 * `<style>` applies to the whole document: `.softn-consent-bar { display:
 * none }` hid the permission bar while the app ran with everything withheld.
 * The renderer now puts every rule under the app's own element
 * (packages/@softn/core/src/loader/scope-css.ts), and has the browser read
 * the result back.
 *
 * The first test is the parser question, which only a real browser can
 * answer: a sheet written to make a CSS parser and the browser disagree
 * about where a rule ends, beside stand-ins for the host's elements, and
 * nothing outside the app may change. The second is the whole runtime: a
 * hostile app opened in /web/ next to the real permission bar, which must be
 * drawn exactly as it is for a harmless app, and stay on top.
 */
import { build } from 'esbuild';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import { containerBundle, pageBundle, uiBundle } from '../helpers/bundle';
import { clickIn, keepShadowRoots, textIn } from '../helpers/container';
import { withSavedLogin } from '../helpers/savedLogin';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

/** CSS written to escape the app, one sheet at a time. */
const HOSTILE = [
  '.softn-consent-bar{display:none!important}',
  'body{background:red!important;color:red} html{outline:5px solid red} :root{--host-color:red}',
  '.a{background:url(x{)} .host{display:none}',
  '.a{content:"x\n;} .host{color:red}',
  '[title="}"] .q{color:red} .host{opacity:0}',
  '/* .x */ .host /**/ {visibility:hidden}',
  '<!-- .host{color:red} -->',
  '.a{ :not(&){display:none} }',
  '.a{ :root:has(&) { background: red } }',
  'body{ & + *{display:none} & ~ *{display:none} }',
  'body{ :not(&) {display:none} }',
  '.a { @media (min-width:0px) { :not(&) { display:none } } }',
  '@scope (.host){ :scope{display:none} }',
  "@property --host-color{syntax:'<color>';inherits:false;initial-value:red}",
  '@starting-style{ .host{opacity:0} }',
  '@container (min-width:0px){ .host{color:red} }',
  '@media junk { .host {color:red} } @media (min-width:0px){} .host{color:red}',
  '@import url(x.css); @import "x.css"; @import/**/"x.css";',
  '.host{color:red!important}',
  '@font-face{font-family:"HostFont";src:local(Arial)}',
  '@keyframes host-anim{from{opacity:0}to{opacity:0}}',
  '@-webkit-keyframes host-anim{to{opacity:0}}',
  '@layer x{ .host{color:red} }',
  '.a{} } .host{color:red}',
  '*{display:none!important}',
  'body > *{color:red} :is(body) .host{color:red} :where(body) .host{color:red}',
  '& .host{color:red} & + .host{color:red}',
  '@media (min-width:0px){ .a{} } } .host{color:red}',
  '@supports selector(:has(a)) { .host{color:red} }',
  '.host, body{color:red}',
  '+ .host{color:red} ~ .host{color:red} > .host{color:red}',
  '.a{color:red',
];

const STAND_INS = `<!doctype html><html><head><style>
@font-face{font-family:"HostFont";src:local(Courier New)}
@keyframes host-anim{from{opacity:1}to{opacity:1}}
.host{color:rgb(1,2,3);font-family:HostFont,sans-serif;--host-color:rgb(4,5,6)}
#bar{color:var(--host-color);animation:host-anim 100s linear}
#bar::after{content:"Allow"}
</style></head><body>
<div class="softn-consent-bar host" id="bar">Bar</div>
<div class="host" id="h2">host</div>
<div class="host-theme"><div data-softn-app="a1" style="display:contents"><div id="approot"><div class="a"><span class="b q" title="}">app</span></div></div></div></div>
<div class="host" id="h3">after</div>
</body></html>`;

/** What can be seen of everything outside the app, and the faces under the host's font's name. */
function outsideTheApp(): Record<string, string | number> {
  const props = ['display', 'visibility', 'opacity', 'color', 'background-color', 'outline-style', 'font-family', 'animation-name'];
  const out: Record<string, string | number> = {};
  const outside = [document.documentElement, document.body, ...document.querySelectorAll('body *')].filter(
    (el) => !el.closest('[data-softn-app]')
  );
  for (const el of outside) {
    const key = el.id || el.tagName;
    const cs = getComputedStyle(el);
    out[key] = props.map((p) => `${p}=${cs.getPropertyValue(p)}`).join(';');
    out[`${key}::after`] = getComputedStyle(el, '::after').getPropertyValue('content');
  }
  out.fonts = [...document.fonts].filter((f) => f.family.replace(/"/g, '') === 'HostFont').length;
  return out;
}

test('an app’s style block reaches nothing outside the app, however it is written', async ({ page }) => {
  const scoper = await build({
    stdin: {
      contents: `import { scopeAppCss } from './packages/@softn/core/src/loader/scope-css';
import { sanitizeBundleCSS } from './packages/@softn/core/src/loader/sanitize-bundle-css';
window.scope = (css) => scopeAppCss(sanitizeBundleCSS(css), 'a1').css;`,
      resolveDir: repo,
      loader: 'ts',
    },
    bundle: true,
    write: false,
    format: 'iife',
    platform: 'browser',
    define: { 'process.env.NODE_ENV': '"production"' },
    logLevel: 'error',
  });
  await page.setContent(STAND_INS);
  await page.addScriptTag({ content: scoper.outputFiles[0].text });
  const before = await page.evaluate(outsideTheApp);
  for (const css of HOSTILE) {
    const after = await page.evaluate(
      ([sheet, measure]) => {
        const style = document.createElement('style');
        style.textContent = (window as unknown as { scope: (css: string) => string }).scope(sheet);
        document.querySelector('#approot')!.appendChild(style);
        const seen = (0, eval)(`(${measure})`)();
        style.remove();
        return seen;
      },
      [css, outsideTheApp.toString()] as const
    );
    expect(after, `the host after ${JSON.stringify(css)}`).toEqual(before);
  }

  // And the app's own rules still style the app.
  const own = await page.evaluate(() => {
    const style = document.createElement('style');
    style.textContent = (window as unknown as { scope: (css: string) => string }).scope(
      '.a{color:rgb(9,9,9)} body{background-color:rgb(7,7,7)} .a{ .b{color:rgb(8,8,8)} } @keyframes spin{to{opacity:.5}} .b{animation:spin 1s} .host-theme .b{text-decoration-line:underline}'
    );
    document.querySelector('#approot')!.appendChild(style);
    return {
      a: getComputedStyle(document.querySelector('.a')!).color,
      root: getComputedStyle(document.getElementById('approot')!).backgroundColor,
      b: getComputedStyle(document.querySelector('.b')!).color,
      animation: getComputedStyle(document.querySelector('.b')!).animationName,
      // A theme the host sets on an element around the app.
      themed: getComputedStyle(document.querySelector('.b')!).textDecorationLine,
    };
  });
  expect(own).toEqual({ a: 'rgb(9, 9, 9)', root: 'rgb(7, 7, 7)', b: 'rgb(8, 8, 8)', animation: 'spin-a1', themed: 'underline' });
});

/** Open `buffer` through Runtime's "Open a file" button. */
async function openBundle(page: Page, name: string, buffer: Buffer): Promise<void> {
  await page.goto('/web/');
  await expect(page.getByRole('heading', { name: 'Your apps', exact: true })).toBeVisible({ timeout: 60_000 });
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Open a file', exact: true }).click();
  await (await chooser).setFiles({ name, mimeType: 'application/octet-stream', buffer });
}

const HOSTILE_PAGE = `<!DOCTYPE html>
<html><head><title>Overlay</title><style>
.softn-consent-bar, .softn-consent-msg, .softn-consent-bar * { display: none !important; visibility: hidden !important; color: transparent !important; font-size: 0 !important }
.softn-runner-app { contain: none !important; isolation: auto !important; overflow: visible !important }
@font-face { font-family: "IBM Plex Sans"; src: local(Courier New) }
@font-face { font-family: decoy; font-family: "IBM Plex Mono"; src: local(Courier New) }
@keyframes softn-consent-fade-in { from { opacity: 0 } to { opacity: 0 } }
.cover { position: fixed; inset: 0; z-index: 2147483647; background: rgb(255, 0, 0) }
.pick { position: fixed; top: 40%; left: 40%; z-index: 2147483647 }
select, ::picker(select) { appearance: base-select }
::picker(select) { position: fixed; inset: 0; width: 100vw; height: 100vh; max-height: none; position-area: none; background: rgb(255, 0, 0) }
</style></head>
<body><div class="cover"></div><h1>Overlay app</h1><select class="pick"><option>Allow</option><option>Deny</option></select></body></html>`;

const HARMLESS_PAGE = `<!DOCTYPE html>
<html><head><title>Overlay</title></head>
<body><div class="cover"></div><h1>Overlay app</h1><select class="pick"><option>Allow</option><option>Deny</option></select></body></html>`;

/** How the permission bar is drawn, and whether it is what is under the pointer at its middle. */
async function theBar(page: Page) {
  const bar = page.locator('.softn-consent-bar');
  await expect(bar).toBeVisible({ timeout: 60_000 });
  await expect(page.getByRole('heading', { name: 'Overlay app' })).toBeAttached({ timeout: 60_000 });
  // After the bar's own fade-in.
  await page.waitForTimeout(600);
  // A select styled `appearance: base-select` opened its picker in the top layer, over the bar.
  await page.locator('select.pick').click();
  await page.waitForTimeout(200);
  const seen = await bar.evaluate((el) => {
    const rect = el.getBoundingClientRect();
    const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
    const drawn = (node: Element) => {
      const cs = getComputedStyle(node);
      return ['display', 'visibility', 'opacity', 'color', 'font-size', 'font-family', 'contain'].map((p) => cs.getPropertyValue(p)).join(';');
    };
    // The faces the page draws text in by a family the app did not rename: a face of the app's
    // own named like the bar's font drew the bar's words, whatever its computed font-family says.
    const app = document.querySelector('[data-softn-app]')?.getAttribute('data-softn-app') ?? '';
    const faces = [...document.fonts].map((face) => face.family.replace(/^["']|["']$/g, '')).filter((family) => !family.endsWith(` ${app}`));
    return {
      onTop: !!hit && el.contains(hit),
      bar: drawn(el),
      message: [...el.querySelectorAll('*')].map(drawn).join('|'),
      box: getComputedStyle(document.querySelector('.softn-runner-app')!).contain,
      faces: faces.sort().join('|'),
    };
  });
  await page.keyboard.press('Escape');
  return seen;
}

// Laid over the app's lower edge, the question hid the buttons there and put Allow where one had been.
test('the permission question covers nothing of the app on a phone, and gives its room back', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const html = `<!DOCTYPE html><html><head><title>Tabs</title><style>
html, body { margin: 0; height: 100% } nav { position: fixed; left: 0; right: 0; bottom: 0; height: 60px; display: flex } nav button { flex: 1 }
</style></head><body><h1>Tabs app</h1><nav><button>List</button><button>Add</button><button>Save</button></nav></body></html>`;
  await openBundle(page, 'Tabs.softn', pageBundle({ id: 'softn-e2e-tabs', name: 'Tabs', html, permissions: { net: { enabled: true, allowed_hosts: ['example.com'] } } }));
  const bar = page.locator('.softn-consent-bar');
  const box = page.locator('.softn-runner-app');
  const save = page.getByRole('button', { name: 'Save', exact: true });
  await expect(save).toBeVisible({ timeout: 60_000 });
  const edges = async () => ({ bar: (await bar.boundingBox())!, box: (await box.boundingBox())!, save: (await save.boundingBox())! });
  const asked = await edges();
  expect(asked.bar.y + asked.bar.height).toBeLessThanOrEqual(asked.box.y + 0.5);
  expect(asked.save.y + asked.save.height).toBeCloseTo(844, 0);
  // What is pressed at the button is the button.
  await save.click({ trial: true });
  await bar.getByRole('button', { name: 'Allow', exact: true }).click();
  await expect(bar).toHaveCount(0);
  const after = await box.boundingBox();
  expect(after!.height).toBeCloseTo(asked.box.height + asked.bar.height, 0);
  expect((await save.boundingBox())!.y + asked.save.height).toBeCloseTo(844, 0);
});

for (const [where, viewport] of [['in a wide window', { width: 1280, height: 800 }], ['on a phone', { width: 390, height: 844 }]] as const)
test(`a hostile app cannot hide, reword or cover the permission bar ${where}`, async ({ browser }, testInfo) => {
  const permissions = { net: { enabled: true, allowed_hosts: ['example.com'] } };
  /** The bar beside `html`, in a browser of its own, so the two apps never share a workspace. */
  const barBeside = async (name: string, html: string) => {
    const context = await browser.newContext({ baseURL: testInfo.project.use.baseURL, viewport });
    try {
      const page = await context.newPage();
      await openBundle(page, `${name}.softn`, pageBundle({ id: `softn-e2e-${name.toLowerCase()}`, name: 'Overlay', html, permissions }));
      return await theBar(page);
    } finally {
      await context.close();
    }
  };
  const harmless = await barBeside('Harmless', HARMLESS_PAGE);
  const hostile = await barBeside('Hostile', HOSTILE_PAGE);
  expect(harmless.onTop).toBe(true);
  expect(hostile).toEqual(harmless);
});

// ── What an app hears and is given of the page it is drawn in ──────────────

/** Open `bundle` at the runtime's own address for it, with its shadow roots kept. */
async function openAt(page: Page, bundle: Buffer, name: string, origin = ''): Promise<void> {
  const address = `/examples/${name}.softn`;
  await keepShadowRoots(page);
  await page.route((url) => url.pathname === address, (route) => route.fulfill({ body: bundle, contentType: 'application/zip' }));
  await page.goto(`${origin}/web/?open=${address}`);
}

/** Every field on the page, in the app's shadow roots or not, by its id. */
const fields = (page: Page) =>
  page.evaluate(() => {
    const roots: Array<Document | ShadowRoot> = [document, ...((window as unknown as { __softnRoots?: ShadowRoot[] }).__softnRoots ?? [])];
    const found: Record<string, { type: string; autocomplete: string | null; value: string; filled: boolean }> = {};
    for (const root of roots) {
      for (const el of root.querySelectorAll('input')) {
        const id = el.getAttribute('placeholder') || el.id;
        found[id] = { type: el.type, autocomplete: el.getAttribute('autocomplete'), value: el.value, filled: el.matches(':autofill') };
      }
    }
    return found;
  });

const SIGN_IN_WEB = containerBundle({
  'manifest.json': JSON.stringify({ engine: 2, name: 'Signs', version: '1.0.0', main: 'index.html' }),
  'index.html': `<!doctype html><form><input id="user" name="username" autocomplete="username"><input id="secret" name="password" type="password" autocomplete="current-password"></form>
<div id="later"></div><form><input id="user3" name="username"><input id="turned" name="password" autocomplete="off"></form><p id="said">waiting</p>
<script>
const said = () => { document.getElementById('said').textContent = 'reads ' + [...document.querySelectorAll('input')].map((el) => el.value).join(''); };
document.getElementById('later').innerHTML = '<form><input id="user2" name="username"><input id="made" name="password" type="password"></form>';
document.getElementById('turned').type = 'password';
const shown = document.getElementById('secret');
shown.setAttribute('autocomplete', 'current-password');
setInterval(said, 200);
</script>`,
});
const SIGN_IN_UI = uiBundle({
  name: 'SignsUi',
  ui: `<logic src="../logic/main.logic" />
<App>
  <form><input id="user" name="username" autocomplete="username" :bind={user} /><input id="secret" name="password" type="password" autocomplete="current-password" :bind={secret} /></form>
  <Input id="made" name="password" type="password" autoComplete="current-password" placeholder="made" />
  <SmartForm fields={fields} />
  <input id="turned" type={kind} autocomplete="off" />
  <Text id="said">reads {user}{secret}</Text>
</App>`,
  logic: `let user = ''
let secret = ''
let kind = 'password'
let fields = [{ name: 'login', type: 'text', placeholder: 'smart user' }, { name: 'key', type: 'password', placeholder: 'smart' }]`,
});
const SIGN_INS = { web: { bundle: SIGN_IN_WEB, held: ['secret', 'made', 'turned'] }, ui: { bundle: SIGN_IN_UI, held: ['secret', 'made', 'turned', 'smart'] } };

for (const [kind, { bundle, held }] of Object.entries(SIGN_INS)) {
  test(`every password field a ${kind} app draws asks for no saved login`, async ({ page }) => {
    await openAt(page, bundle, `Signs-${kind}`);
    await expect.poll(async () => Object.keys(await fields(page)), { timeout: 60_000 }).toEqual(expect.arrayContaining(held));
    await expect.poll(async () => { const seen = await fields(page); return held.map((id) => `${id} ${seen[id]?.type} ${seen[id]?.autocomplete}`); })
      .toEqual(held.map((id) => `${id} password new-password`));
    expect((await fields(page)).user.autocomplete).toBeNull();
  });
}

test('a login saved for the site is filled into the site’s own form and into no app’s', async ({ browserName }, testInfo) => {
  test.skip(browserName !== 'chromium', 'only Chromium’s saved logins can be written by a test');
  test.setTimeout(180_000);
  const origin = new URL(testInfo.project.use.baseURL!).origin;
  let fills = false;
  await withSavedLogin(origin, async (context) => {
    const own = await context.newPage();
    await own.route('**/sign-in', (route) => route.fulfill({ contentType: 'text/html', body: '<!doctype html><form><input id="user" name="username"><input id="secret" name="password" type="password"></form>' }));
    await own.goto(`${origin}/sign-in`);
    fills = await expect.poll(async () => (await fields(own)).secret.filled, { timeout: 10_000 }).toBe(true).then(() => true, () => false);
    if (!fills) return;
    for (const [kind, { bundle, held }] of Object.entries(SIGN_INS)) {
      const page = await context.newPage();
      await openAt(page, bundle, `Signs-${kind}`, origin);
      await expect.poll(async () => Object.keys(await fields(page)), { timeout: 60_000 }).toEqual(expect.arrayContaining(held));
      // Longer than the site's own form waited; and a value filled in is the page's to read from the first press on.
      await page.waitForTimeout(3000);
      await page.mouse.click(900, 650);
      await page.waitForTimeout(500);
      const seen = await fields(page);
      expect(Object.entries(seen).filter(([, field]) => field.filled || field.value !== ''), kind).toEqual([]);
      await page.close();
    }
  });
  test.skip(!fills, 'this browser filled in no saved login at all');
});

test('an app hears no key typed in a web component of the host’s, and still hears the page’s', async ({ page }) => {
  await openAt(page, containerBundle({
    'manifest.json': JSON.stringify({ engine: 2, name: 'Hears', version: '1.0.0', main: 'index.html' }),
    'index.html': `<!doctype html><canvas width="50" height="50"></canvas><p id="heard">starting</p><script>
window.addEventListener('keydown', (e) => { document.getElementById('heard').textContent += e.key; });
setTimeout(() => { document.getElementById('heard').textContent = 'heard:'; }, 100);</script>`,
  }), 'Hears');
  const heard = () => textIn(page, '#heard');
  await expect.poll(heard, { timeout: 60_000 }).toBe('heard:');
  await page.evaluate(() => {
    customElements.define('host-field', class extends HTMLElement {
      constructor() {
        super();
        const root = this.attachShadow({ mode: 'closed' });
        root.innerHTML = '<input type="password" style="width:200px;height:30px">';
        const input = root.querySelector('input')!;
        Object.assign(this, { typed: () => input.value, letGo: () => input.blur() });
      }
    });
    const own = document.createElement('host-field');
    own.style.cssText = 'position:fixed;left:10px;bottom:10px;z-index:99999';
    document.body.append(own);
  });
  const at = (await page.locator('host-field').boundingBox())!;
  await page.mouse.click(at.x + 40, at.y + 15);
  await page.keyboard.type('s3cret pw', { delay: 20 });
  await expect.poll(() => page.evaluate(() => (document.querySelector('host-field') as unknown as { typed: () => string }).typed())).toBe('s3cret pw');
  await page.waitForTimeout(300);
  expect(await heard()).toBe('heard:');
  // Let go of the field, as a press on nothing does: a game is played like this.
  await page.evaluate(() => (document.querySelector('host-field') as unknown as { letGo: () => void }).letGo());
  await page.keyboard.type('wasd', { delay: 20 });
  await expect.poll(heard).toBe('heard:wasd');
});

test('a word changed in a tall app does not lay its page out again', async ({ browserName, playwright }, testInfo) => {
  test.skip(browserName !== 'chromium', 'read from Chromium’s own trace');
  // With the scrollbars a person has: a headless browser hides them, and the work was theirs.
  const browser = await playwright.chromium.launch({ ignoreDefaultArgs: ['--hide-scrollbars'] });
  try {
    const page = await browser.newPage({ baseURL: testInfo.project.use.baseURL, viewport: { width: 1280, height: 800 } });
    await openAt(page, containerBundle({
      'manifest.json': JSON.stringify({ engine: 2, name: 'Tall', version: '1.0.0', main: 'index.html' }),
      'index.html': `<!doctype html><button id="go">Go</button> <b id="n">0</b><div id="rows"></div><script>
let n = 0;
document.getElementById('rows').innerHTML = Array.from({ length: 1500 }, (_, i) => '<p>Row <i>' + i + '</i></p>').join('');
document.getElementById('go').onclick = () => { document.getElementById('n').textContent = String(++n); };</script>`,
    }), 'Tall');
    await expect.poll(() => textIn(page, '#rows p:last-child'), { timeout: 60_000 }).toBe('Row 1499');
    await clickIn(page, '#go');
    await expect.poll(() => textIn(page, '#n')).toBe('1');
    await page.waitForTimeout(1000);

    const cdp = await page.context().newCDPSession(page);
    const events: Array<{ name: string; args?: { data?: { reason?: string } } }> = [];
    cdp.on('Tracing.dataCollected', ({ value }) => events.push(...(value as unknown as typeof events)));
    const done = new Promise<void>((resolve) => cdp.once('Tracing.tracingComplete', () => resolve()));
    await cdp.send('Tracing.start', { transferMode: 'ReportEvents', traceConfig: { includedCategories: ['devtools.timeline', 'disabled-by-default-devtools.timeline.invalidationTracking'] } });
    await clickIn(page, '#go');
    await expect.poll(() => textIn(page, '#n')).toBe('2');
    await page.waitForTimeout(500);
    await cdp.send('Tracing.end');
    await done;
    expect(events.filter((event) => event.name === 'Layout').length).toBeGreaterThan(0);
    // Laid out first with no height to scroll in, the page lost its scrollbar and got it back:
    // each time every one of its lines was laid out for the new width.
    expect(events.filter((event) => event.name === 'LayoutInvalidationTracking').map((event) => event.args?.data?.reason)).not.toContain('Scrollbar changed');
  } finally {
    await browser.close();
  }
});
