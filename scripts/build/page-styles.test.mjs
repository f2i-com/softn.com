import assert from 'node:assert/strict';
import test from 'node:test';
import { pageStylesPlugin, withStyles } from './page-styles.mjs';

const BASE = '/shared/assets/';
const PAGE = `<head>
    <script type="module" crossorigin src="${BASE}index-1.js"></script>
    <link rel="stylesheet" crossorigin href="${BASE}index-1.css">
    <link rel="stylesheet" href="/elsewhere.css">
  </head>`;
const CSS = '@charset "UTF-8";.a{background:url(/shared/assets/a.woff2)}.b{mask:url("data:image/svg+xml,<svg/>")}.c{filter:url(#blur)}\n';

test('a page carries the styles it names, and the link says they are there without fetching them', () => {
  const page = withStyles(PAGE, BASE, (name) => (name === 'index-1.css' ? CSS : undefined));
  assert.equal(page, PAGE.replace(`<link rel="stylesheet" crossorigin href="${BASE}index-1.css">`,
    `<style>.a{background:url(/shared/assets/a.woff2)}.b{mask:url("data:image/svg+xml,<svg/>")}.c{filter:url(#blur)}</style>\n    <link rel="stylesheet" crossorigin href="${BASE}index-1.css" disabled>`));
});

test('styles that would mean something else in the page stop the build', () => {
  for (const css of ['.a{background:url(a.woff2)}', '.a{background:url("./a.woff2")}', '@import "b.css";.a{}', '.a{content:"</style><script>"}']) {
    assert.throws(() => withStyles(PAGE, BASE, () => css), /index-1\.css/, css);
  }
  assert.throws(() => withStyles(PAGE, BASE, () => undefined), /has not made/);
});

test('only the site build does it', (t) => {
  const before = process.env.SOFTN_SHARED_ASSETS;
  t.after(() => { if (before === undefined) delete process.env.SOFTN_SHARED_ASSETS; else process.env.SOFTN_SHARED_ASSETS = before; });
  const run = () => pageStylesPlugin().transformIndexHtml.handler(PAGE, { bundle: { 'assets/index-1.css': { type: 'asset', source: new TextEncoder().encode('.a{}') } } });
  delete process.env.SOFTN_SHARED_ASSETS;
  assert.equal(run(), PAGE);
  process.env.SOFTN_SHARED_ASSETS = BASE;
  assert.match(run(), /<style>\.a\{\}<\/style>/);
});
