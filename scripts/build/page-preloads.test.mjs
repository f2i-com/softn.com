import assert from 'node:assert/strict';
import test from 'node:test';
import { DIRECTORY_FIRST, pageFiles, PAGES, preloadScript } from './page-preloads.mjs';

const chunk = (fileName, imports = [], more = {}) => ({ type: 'chunk', fileName, imports, dynamicImports: [], ...more });
const page = (name, imports, css = []) => chunk(`assets/${name}-1.js`, imports, { facadeModuleId: `E:\\site\\src\\pages\\${name}.tsx`, viteMetadata: { importedCss: new Set(css) } });
const bundle = Object.fromEntries([
  chunk('assets/index-1.js', ['assets/react-1.js'], { isEntry: true, viteMetadata: { importedCss: new Set(['assets/index-1.css']) } }),
  chunk('assets/react-1.js'),
  chunk('assets/share-1.js', ['assets/react-1.js']),
  page('AppPage', ['assets/index-1.js', 'assets/share-1.js'], ['assets/AppPage-1.css', 'assets/index-1.css']),
  page('PublishPage', ['assets/share-1.js']),
  page('RuntimesPage', []),
].map((file) => [file.fileName, file]));

test('a page asks for its own files and what they import, and not for what every page has', () => {
  assert.deepEqual(pageFiles(bundle), {
    app: ['assets/AppPage-1.js', 'assets/share-1.js', 'assets/AppPage-1.css'],
    publish: ['assets/PublishPage-1.js', 'assets/share-1.js'],
    runtimes: ['assets/RuntimesPage-1.js'],
  });
  assert.throws(() => pageFiles(bundle, { ...PAGES, new: 'NewPage' }), /no file of its own for NewPage/);
});

/** What the head's script asks for at `address`. */
function asked(address) {
  const links = [];
  const { pathname, search } = new URL(address, 'https://softn.com');
  const document = { createElement: () => ({}), head: { appendChild: (link) => links.push(link) } };
  new Function('location', 'document', preloadScript({ app: ['/a.js', '/a.css'], publish: ['/p.js'], runtimes: [] }))({ pathname, search }, document);
  assert.ok(links.every((link) => link.crossOrigin === ''), 'asked for as the page will ask, or the browser fetches it twice');
  return links.map((link) => `${link.rel}${link.as ? ` ${link.as}` : ''} ${link.href}`);
}

test('the address says what is asked for', () => {
  const app = ['modulepreload /a.js', 'preload style /a.css', 'preload fetch /api/apps/tide-table'];
  assert.deepEqual(asked('/app/tide-table'), app);
  assert.deepEqual(asked('/app/tide-table/?from=x'), app);
  assert.deepEqual(asked('/publish?remix=1'), ['modulepreload /p.js']);
  assert.deepEqual(asked('/apps'), [`preload fetch ${DIRECTORY_FIRST}`]);
  // A search has a list of its own, and the front page its own way (prerender-home.mjs).
  for (const address of ['/apps?q=tide', '/', '/runtimes', '/app/', '/app/a%22b', '/app/a/b', '/constructor', '/docs/']) assert.deepEqual(asked(address), [], address);
});
