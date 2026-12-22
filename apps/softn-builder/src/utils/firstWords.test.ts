/** The file a copy of a web app opens at: the one with the first words on its screen. */

import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { useFilesStore } from '../stores/filesStore';
import { loadBundle } from './bundleLoader';
import { fileOfFirstWords } from './firstWords';
import { commitProjectSnapshot, prepareProjectSnapshot } from './openProject';

const page = (body: string, head = '<title>Service Desk</title>') => ({ path: 'index.html', source: `<!doctype html><html><head>${head}</head><body>${body}</body></html>` });
const files = (entries: Record<string, string>) => new Map(Object.entries(entries));

describe('the file with the first words', () => {
  it('is the page, where its body has them', () => {
    expect(fileOfFirstWords(page('<h1>Trail Pack</h1><script src="app.js"></script>'), files({ 'app.js': 'el.innerHTML = "<p>Boots</p>"' }))).toBe('index.html');
  });

  it('is the script that draws them, where the page only loads one', () => {
    const shell = page('<!-- The app --><div id="app"></div><noscript>Turn on JavaScript</noscript><script type="module" src="./js/main.js?v=2"></script>');
    const main = "import { render } from '../kit/dom.js';\nrender(html`<h1>Welcome to the desk</h1>`);";
    expect(fileOfFirstWords(shell, files({ 'kit/dom.js': "throw new Error('No such thing')", 'js/main.js': main }))).toBe('js/main.js');
  });

  it('does not take what a page says while it waits for the app’s words', () => {
    expect(fileOfFirstWords(page('<div id="app">Loading…</div><script src="/app.js"></script>'), files({ 'app.js': "title.textContent = 'Today'" }))).toBe('app.js');
  });

  it('follows the imports to it, by the names they may leave out', () => {
    const shell = page('<div id="root"></div><script type="module" src="src/main.jsx"></script>');
    const app = 'export function App() { return <main className="page">\n  <h1>Books I lend</h1></main>; }';
    expect(fileOfFirstWords(shell, files({
      'src/main.jsx': "import { createRoot } from 'react-dom/client';\nimport { App } from './App';\ncreateRoot(root).render(<App />);",
      'src/App.jsx': app,
      'src/Other.jsx': '<p>Not reached</p>',
    }))).toBe('src/App.jsx');
    expect(fileOfFirstWords(page('<script type="module">import App from "./App.vue"</script>'), files({ 'App.vue': '<template><p>Hello there</p></template>' }))).toBe('App.vue');
  });

  it('takes markup before a phrase, and a phrase before nothing', () => {
    const shell = page('<script type="module" src="main.js"></script>');
    const labels = "export const LABELS = ['Night shift'];";
    expect(fileOfFirstWords(shell, files({ 'main.js': "import './labels.js'; import './view.js';", 'labels.js': labels, 'view.js': "h('h1', null, 'Who is on')" }))).toBe('view.js');
    expect(fileOfFirstWords(shell, files({ 'main.js': "import './labels.js'; throw new Error('Not ready yet')", 'labels.js': labels }))).toBe('labels.js');
  });

  it('leaves out other people’s code, addresses, and a circle of imports', () => {
    const shell = page('<script src="https://example.com/a.js"></script><script src="vendor/react.js"></script><script type="module" src="a.js"></script>');
    expect(fileOfFirstWords(shell, files({ 'vendor/react.js': '"<p>Minified words</p>"', 'a.js': "import './b.js'", 'b.js': "import './a.js'" }))).toBeNull();
    expect(fileOfFirstWords(page('<script type="module" src="a.js"></script>'), files({ 'a.js': "import './look.css'", 'look.css': 'body { font-family: "Segoe UI" }' }))).toBeNull();
  });
});

it('is the tab a web app opens on, whatever its components are', async () => {
  commitProjectSnapshot(prepareProjectSnapshot(await loadBundle(zipSync(Object.fromEntries(Object.entries({
    'manifest.json': JSON.stringify({ name: 'Service Desk', version: '1.0.0', engine: 2, main: 'index.html' }),
    'index.html': '<!doctype html><html><head><title>Service Desk</title><link rel="stylesheet" href="styles.css"></head><body><div id="app"></div><script type="module" src="js/main.js"></script></body></html>',
    'js/main.js': "import { h } from './dom.js';\nh('<h1>Welcome to the desk</h1>');",
    'js/dom.js': 'export const h = (markup) => { document.body.innerHTML = markup; };',
    'styles.css': 'h1 { margin: 0; }',
  }).map(([path, text]) => [path, strToU8(text)]))))));
  const { openTabs, activeFileId, nodes } = useFilesStore.getState();
  expect(nodes.get(activeFileId!)?.path).toBe('js/main.js');
  expect(openTabs.map((id) => nodes.get(id)?.path)).toContain('styles.css');
});
