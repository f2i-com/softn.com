// node --test apps/formlogic-host/test/policy.test.mjs
// (Node 24 runs the TypeScript modules directly; they use only erasable syntax.)
//
// The two entry documents and the one thing that differs between them. A meta
// Content-Security-Policy can be tightened after it is written but never
// relaxed, so `host-js` — which compiles the author's `.logic` with this
// document's own engine — cannot be a flag on `index.html`. It is a second
// document, and the only difference between the two policies is the token that
// lets that engine exist.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { extensionsDirectory, framePolicy, zippDirectory } from '../src/framePolicy.ts';
import { HOST_JS_DOCUMENT_ENGINES, ZIPP_DOCUMENT_ENGINES, documentEngines } from '../src/engineInit.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const app = path.join(here, '..');
const ASSETS = 'https://runtime.example/hosted-runtime/';
const ZIPP = 'https://runtime.example/zipp/';
const EXTENSIONS = 'https://runtime.example/extensions/';

/**
 * The policy `index.html` carries, as one literal. It is written out rather
 * than built, because the point of the test is that nothing about serving a
 * second engine changed it: a diff here is a change to what every hosted app is
 * allowed to do. The one change since the hosted runtime shipped is `data:` in
 * `connect-src` (v0.0.28), which reaches no network: it lets an app fetch its
 * own bundled assets, which are served as data: URLs, as a model loader does.
 * The second (v0.0.36) is the site's ZIPP folder beside the runtime, `/zipp/`,
 * in `script-src` and `connect-src`: the host's own ZIPP install, whose glue the
 * shell imports (after checking its digest) and whose torch package it fetches.
 * The third (after v0.0.40) is `blob:` in `connect-src`, which reaches no network
 * either: a `blob:` address is one the document made from bytes it holds, and a
 * document with an opaque origin reads no one else's. three.js reads the
 * pictures inside a `.glb` that way, and without it every textured model was
 * drawn in plain colours. The fourth (after v0.0.40) is `blob:` in `font-src`:
 * the app's media are `blob:` addresses now (media.ts), its fonts among them,
 * where they were data: URLs. The fifth (v0.0.57) is `${ASSETS}` in `style-src`
 * so trusted ZIPP runtime extension packs under the hosted runtime directory
 * (such as `zipp-dotnet`'s `style.css`) can load their own stylesheets without
 * opening `style-src` to arbitrary origins. The sixth (v0.0.58) is the sibling
 * `${EXTENSIONS}` directory (`/extensions/` beside `/hosted-runtime/`) in
 * `script-src`, `connect-src`, and `style-src` so FormLogic deployments that
 * serve signed proprietary runtime extension packs from `/extensions/` work
 * under the same strict CSP without loosening arbitrary origins.
 */
const ZIPP_POLICY =
  `default-src 'none'; script-src ${ASSETS} ${ZIPP} ${EXTENSIONS} 'wasm-unsafe-eval'; connect-src ${ASSETS} ${ZIPP} ${EXTENSIONS} data: blob:; ` +
  `style-src ${ASSETS} ${EXTENSIONS} 'unsafe-inline'; img-src data: blob:; media-src data: blob:; font-src data: blob:; ` +
  `worker-src blob:; form-action 'none'; base-uri 'none'; frame-src 'none'`;

test('connect-src reaches the runtime directory, the site\'s ZIPP and extensions folders, and data: and blob: URLs, and no network beyond', () => {
  const sources = framePolicy(ASSETS, ZIPP_DOCUMENT_ENGINES).split('; ').find((d) => d.startsWith('connect-src ')).split(' ').slice(1);
  assert.deepEqual(sources, [ASSETS, ZIPP, EXTENSIONS, 'data:', 'blob:']);
  // Every source but the three host folders is a scheme that names no host.
  for (const source of sources.slice(3)) assert.match(source, /^[a-z]+:$/, source);
});

test('the app\'s media are read from data: and blob: addresses, its fonts too, and from no network', () => {
  const directives = Object.fromEntries(framePolicy(ASSETS, ZIPP_DOCUMENT_ENGINES).split('; ').map((d) => [d.split(' ')[0], d.split(' ').slice(1)]));
  for (const name of ['img-src', 'media-src', 'font-src']) assert.deepEqual(directives[name], ['data:', 'blob:'], name);
});

test('the ZIPP and extensions folders sit beside the runtime directory, wherever the runtime is', () => {
  assert.equal(zippDirectory(ASSETS), ZIPP);
  assert.equal(zippDirectory('https://site.example/formlogic/hosted-runtime/'), 'https://site.example/formlogic/zipp/');
  assert.equal(extensionsDirectory(ASSETS), EXTENSIONS);
  assert.equal(
    extensionsDirectory('https://site.example/formlogic/hosted-runtime/'),
    'https://site.example/formlogic/extensions/'
  );
  // Folders end in `/` so CSP matches only what sits under them.
  assert.ok(zippDirectory(ASSETS).endsWith('/'));
  assert.ok(extensionsDirectory(ASSETS).endsWith('/'));
});

test('the ZIPP document keeps its policy, byte for byte', () => {
  assert.equal(framePolicy(ASSETS, ZIPP_DOCUMENT_ENGINES), ZIPP_POLICY);
  // A document whose attribute this build does not understand serves no engine
  // at all, and gets the strict policy rather than a guess.
  assert.equal(framePolicy(ASSETS, []), ZIPP_POLICY);
  assert.equal(framePolicy(ASSETS, documentEngines(null)), ZIPP_POLICY);
  // `'wasm-unsafe-eval'` is not `'unsafe-eval'`: it allows compiling WebAssembly
  // and nothing else, and the ZIPP document has always had it.
  assert.ok(!ZIPP_POLICY.includes("'unsafe-eval'"));
  assert.ok(ZIPP_POLICY.includes("'wasm-unsafe-eval'"));
});

test('the host-JavaScript document differs by exactly one unsafe-eval token', () => {
  const host = framePolicy(ASSETS, HOST_JS_DOCUMENT_ENGINES);
  assert.notEqual(host, ZIPP_POLICY);
  assert.equal(host.replace(" 'unsafe-eval'", ''), ZIPP_POLICY, 'one token is the whole difference');
  assert.equal([...host.matchAll(/'unsafe-eval'/g)].length, 1, 'it appears once');
  // And in script-src, not somewhere a reader would not look for it.
  const directives = Object.fromEntries(host.split('; ').map((d) => [d.split(' ')[0], d]));
  assert.ok(directives['script-src'].includes("'unsafe-eval'"));
  for (const [name, directive] of Object.entries(directives)) {
    if (name !== 'script-src') assert.ok(!directive.includes("'unsafe-eval'"), name);
  }
  assert.equal(framePolicy(ASSETS, documentEngines('host-js')), host);
});

test('host.html is index.html with one attribute, and nothing else', () => {
  const index = fs.readFileSync(path.join(app, 'index.html'), 'utf8');
  const host = fs.readFileSync(path.join(app, 'host.html'), 'utf8');
  assert.equal(host.replace(' data-softn-logic-engine="host-js"', ''), index);
  // Both documents run the same shell; the attribute is all it reads to tell
  // which one it is in.
  assert.ok(index.includes('<script type="module" src="/src/entry.ts"></script>'));
  assert.ok(host.includes('<script type="module" src="/src/entry.ts"></script>'));
});

test('host JavaScript is turned on in the host entry, and only there', () => {
  const entry = fs.readFileSync(path.join(app, 'src/hostEngine.ts'), 'utf8');
  const configured = entry.indexOf('configureLogicEngine(');
  assert.ok(configured > 0, 'the host entry is what configures the engine');
  // Both checks, and both BEFORE the engine is configured: the document has to
  // be the one that serves host JavaScript, and the frame has to be the opaque
  // origin the shell is only safe in.
  for (const guard of ["!== HOST_JS_DOCUMENT", "self.origin !== 'null'"]) {
    const at = entry.indexOf(guard);
    assert.ok(at > 0, guard);
    assert.ok(at < configured, `${guard} is checked before the engine is configured`);
  }
  // They are here and not in the adapter's constructor: the core suite drives
  // that adapter in a page that is neither sandboxed nor this document, and a
  // guard the engine carried would be one the engine could be asked to skip.
  const adapter = fs.readFileSync(
    path.join(app, '../../packages/@softn/core/src/runtime/host-js/host-js-adapter.ts'),
    'utf8'
  );
  assert.ok(!adapter.includes('self.origin'), 'the adapter does not check the frame it is in');
  assert.ok(!adapter.includes('data-softn-logic-engine'), 'nor which document it is in');

  // And the shell reaches the entry only on demand, so the ZIPP document never
  // loads the chunk the engine is in (scripts/checks/host-js-isolation.test.mjs).
  const main = fs.readFileSync(path.join(app, 'src/main.tsx'), 'utf8');
  assert.match(main, /await import\('\.\/hostEngine'\)/);
  assert.ok(!/^import .* from '\.\/hostEngine'/m.test(main), 'never statically');
});

test('the document sets its policy before loading either renderer', () => {
  const entry = fs.readFileSync(path.join(app, 'src/entry.ts'), 'utf8');
  const attribute = entry.indexOf('data-softn-logic-engine');
  const written = entry.indexOf('document.head.appendChild(policy)');
  assert.ok(attribute > 0 && written > attribute);
  assert.ok(entry.indexOf("import('./web')") > written);
  assert.ok(entry.indexOf("import('./main')") > written);
  assert.match(entry, /framePolicy\([^\n]+documentEngines\(engine\)\)/);
});
