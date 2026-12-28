import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { fillRoot, firstScreen, firstScreenPlugin } from './first-screen.mjs';
import { ENTRY_WATCH, inlineScripts, scriptPolicyPlugin } from './script-policy.mjs';

const pageOf = (app) => fs.readFileSync(new URL(`../../apps/softn-${app}/index.html`, import.meta.url), 'utf8');
const SECTIONS = { runtime: 'web', studio: 'studio', builder: 'builder', game: 'game' };

test('every section shows where it is and the way to the others before its script is there', async () => {
  for (const [section, app] of Object.entries(SECTIONS)) {
    const html = fillRoot(pageOf(app), await firstScreen(section, {}));
    assert.match(html, /<div id="root"><(?:div|main) id="boot"/, section);
    for (const link of ['/', '/apps', '/web/', '/studio/', '/builder/', '/game/', '/publish', '/docs/']) assert.ok(html.includes(`href="${link}"`), `${section}: ${link}`);
    assert.match(html, /<p class="first-wait" role="status">Opening [A-Z][\w ]+…<\/p>/);
    assert.match(html, /aria-current="page"/, `${section} marks itself`);
  }
  // Where a build has its sections at other addresses, the links are to those.
  assert.match(await firstScreen('studio', { VITE_BUILDER_URL: 'https://build.example/' }), /href="https:\/\/build\.example\/"/);
  await assert.rejects(firstScreen('constructor'), /No first screen/);
});

test('a page that opens an app does not begin with the start page’s bar', () => {
  const html = fillRoot(pageOf('web'), '<div id="boot"></div>', { startPageOnly: true });
  const script = inlineScripts(html).find((source) => source.includes('data-first-screen'));
  const hides = (address) => {
    const { pathname, search, hash } = new URL(address, 'https://softn.com');
    let set = null;
    new Function('location', 'document', script)({ pathname, search, hash }, { documentElement: { setAttribute: (name, value) => { set = `${name}=${value}`; } } });
    return set === 'data-first-screen=none';
  };
  for (const address of ['/web/', '/web', '/web/index.html', '/']) assert.equal(hides(address), false, address);
  for (const address of ['/web/?open=%2Fexamples%2FTrailPack.softn', '/web/#notes', '/web/?embed=1', '/web/app/notes', '/play/notes']) assert.equal(hides(address), true, address);
  assert.ok(html.indexOf(script) < html.indexOf('<style'), 'ahead of what it would wait for');
});

test('the site’s build alone has it, and the policy names its script', async () => {
  const before = process.env.SOFTN_SHARED_ASSETS;
  try {
    delete process.env.SOFTN_SHARED_ASSETS;
    const page = pageOf('web');
    assert.equal(await firstScreenPlugin('runtime').transformIndexHtml.handler(page), page);
    process.env.SOFTN_SHARED_ASSETS = '/shared/assets/';
    const built = scriptPolicyPlugin().transformIndexHtml.handler(await firstScreenPlugin('runtime').transformIndexHtml.handler(page));
    assert.equal(built.match(/<meta http-equiv="Content-Security-Policy"[^>]*>/)[0].match(/'sha256-/g).length, inlineScripts(built).length);
    // If the script never comes, the notice that says so takes the first screen's place.
    assert.match(ENTRY_WATCH, /getElementById\('boot'\)/);
  } finally {
    if (before === undefined) delete process.env.SOFTN_SHARED_ASSETS;
    else process.env.SOFTN_SHARED_ASSETS = before;
  }
});

test('a page whose root is not empty is refused, not filled over', () => {
  assert.throws(() => fillRoot('<html><head></head><body><div id="root"><p>x</p></div></body></html>', '<b></b>'), /no empty/);
});
