/**
 * The front page is written into the built index.html, where the API later puts another page's text instead, where
 * the page's own scripts must still run, and where React expects to find what it drew and nothing beside it.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { builtFiles, fillHome } from './prerender-home.mjs';
import { inlineScripts, scriptPolicy } from './script-policy.mjs';

const source = fs.readFileSync(new URL('../../apps/softn-site/index.html', import.meta.url), 'utf8');
const SHELF = '/api/apps?sort=runs&perPage=12&first=a%2Cb';
const MARKUP = '<a class="skip-link" href="#main">Skip to content</a><main id="main"><h1>Costs $& and $1</h1></main>';

test('the front page takes the place of the words for readers without scripts, and touches no script', () => {
  const page = fillHome(source, MARKUP, SHELF);
  // Side by side: a space between them is a node React did not draw.
  assert.ok(page.includes('<div id="root"><!--softn:ssr--><a id="boot" class="skip-link" href="#main">Skip to content</a><main id="main"><h1>Costs $& and $1</h1></main><!--/softn:ssr--></div>'));
  assert.equal(page.match(/id="boot"/g).length, 1);
  assert.doesNotMatch(page, /data-softn-ssr="home"/);
  assert.match(page, /<html data-softn-prerendered lang="en">/);
  assert.equal(scriptPolicy(inlineScripts(page)), scriptPolicy(inlineScripts(source)), 'the scripts the policy names are the ones that are there');
});

test('it asks for the shelf with the page, once, in the words the page itself will use', () => {
  const page = fillHome(fillHome(source, MARKUP, SHELF), MARKUP, SHELF);
  const asked = [...page.matchAll(/<link rel="preload" data-softn-home as="fetch" crossorigin href="([^"]+)" \/>/g)];
  assert.equal(asked.length, 1);
  // The browser hands the answer over only to the very same address: SHELF_URL in the site's prerender.tsx.
  assert.equal(asked[0][1].replaceAll('&amp;', '&'), SHELF);
});

test('it can be drawn again over itself, and says so when there is nowhere to draw', () => {
  const once = fillHome(source, MARKUP, SHELF);
  assert.equal(fillHome(once, MARKUP, SHELF).match(/<main\b/g).length, 1);
  assert.throws(() => fillHome('<html><body><div id="root"></div></body></html>', MARKUP, SHELF), /no <!--softn:ssr-->/);
  assert.throws(() => fillHome(source, '<main></main>', SHELF), /no skip link/);
  assert.throws(() => fillHome(source, MARKUP + '<!--/softn:ssr-->', SHELF), /comment that ends it/);
});

test('it knows which of the site’s built files the page asks for', () => {
  assert.deepEqual(
    builtFiles('<img src="/assets/a-1.webp"><a href="/apps"></a><img src="/examples/b.webp"><img src="/assets/a-1.webp">', '/assets/'),
    ['/assets/a-1.webp'],
  );
});
