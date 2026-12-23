// The property lists a running game's objects have, written to packages/@softn/container/src/guest-three-layouts.ts.
//
//   npm run build -w @softn/container && node scripts/build/three-layouts.mjs
//
// ZIPP reads a property fast where objects share a layout: the same properties, added in the same order. Its sandbox
// build holds 4,096 layouts and never frees one, and loading three.js fills the table, so every kind of object a game
// makes after that is read three to four times slower. The container makes an object of each list below before
// anything else runs. This plays example games in ZIPP, with a stand-in for the renderer, and collects the lists.
//
// Run it again when three.js or a class @softn/game makes many of has changed: a list that no longer matches does no
// harm and no good. packages/@softn/game/test/layouts.test.ts says when that is.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { gameSdk } from './game-runtime.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url)).replaceAll('\\', '/');
const runtime = root + 'packages/@softn/container/dist/runtime/';
const target = root + 'packages/@softn/container/src/guest-three-layouts.ts';
const examples = root + 'examples/game-studio/';
/** The container's own code leaves about 1,100 layouts: past that the page's elements and events would lose theirs. No game was faster with more than these. */
const MAX_LAYOUTS = 700;

/** Games that between them hold most of what the SDK makes. */
const games = {
  'Maple Shrine': `export { createGrove as default } from '@softn/game'`,
  Skybound: `import p from '${examples}skybound/projects/Driftwood.game.json'; export default () => p`,
  'Cloud Post': `export { cloudPost as default } from '${examples}Cloud-Post.ts'`,
  'Slalom Course': `export { slalomCourse as default } from '${examples}Slalom-Course.ts'`,
  'Wildlight Ridge': `export { wildlightRidge as default } from '${examples}Wildlight-Trail.ts'`,
  'Manta School': `export { mantaSchool as default } from '${examples}Manta-School.ts'`,
  'Lantern Vale': `export { lanternVale as default } from '${examples}Lantern-Vale.ts'`,
  'Silk Sky': `import p from '${examples}Silk-Sky.game.json'; export default () => p`,
  'Stunt Lab': `import p from '${examples}Stunt-Lab.game.json'; export default () => p`,
  'Rally Chassis': `import p from '${examples}Rally-Chassis.game.json'; export default () => p`,
};

/**
 * An object's properties in the order they were added. One that is not a plain one has its attributes before its name:
 * 4 writable, 2 enumerable, 1 configurable, added up. Nothing for an object no list is made of: one with an accessor,
 * or a table of things by name.
 */
export function propertyList(object) {
  const names = Object.getOwnPropertyNames(object);
  if (names.length > 120) return '';
  const list = [];
  for (const name of names) {
    const own = Object.getOwnPropertyDescriptor(object, name);
    if (own.get || own.set || !/^[A-Za-z_$][\w$]*$/.test(name)) return '';
    const attributes = (own.writable ? 4 : 0) + (own.enumerable ? 2 : 0) + (own.configurable ? 1 : 0);
    list.push((attributes === 7 ? '' : attributes) + name);
  }
  return list.join(' ');
}

/** The lists of the objects reached from `roots`, each with how many objects have it. `beside` gives what is kept for an object elsewhere (in a WeakMap). */
export function propertyLists(roots, beside) {
  const seen = new Set(), queue = [], lists = new Map();
  const add = value => { if (value && typeof value === 'object' && !seen.has(value)) { seen.add(value); queue.push(value); } };
  roots.forEach(add);
  for (let at = 0; at < queue.length && at < 400000; at++) {
    const object = queue[at];
    if (ArrayBuffer.isView(object) || object instanceof ArrayBuffer) continue;
    if (Array.isArray(object)) { for (let i = 0; i < object.length && i < 20000; i++) add(object[i]); continue; }
    if (object instanceof Map) object.forEach((value, key) => { add(key); add(value); });
    else if (object instanceof Set) object.forEach(add);
    if (beside) beside(object).forEach(add);
    for (const name of Object.getOwnPropertyNames(object)) add(Object.getOwnPropertyDescriptor(object, name).value);
    const list = propertyList(object);
    if (list) lists.set(list, (lists.get(list) || 0) + 1);
  }
  return Array.from(lists);
}

/** The layouts a list goes through: one for each property, with those before it. Lists that begin alike share them. */
export const layoutsOf = list => list.split(' ').map((_, last, names) => names.slice(0, last + 1).join(' '));
const layoutCount = lists => new Set(lists.flatMap(layoutsOf)).size;

/** What the page, the clock and the renderer are to a game here. Time moves only with step(). */
const harness = `
import { mountGame } from '@softn/game';
import { propertyLists } from ${JSON.stringify(fileURLToPath(import.meta.url).replaceAll('\\', '/') + '?walk')};
const g = globalThis, timers = new Map();
let clock = 0, ids = 0, frames = [], view;
Object.defineProperty(g.performance ??= {}, 'now', { value: () => clock, configurable: true });
g.setTimeout = run => (timers.set(++ids, run), ids);
g.clearTimeout = id => { timers.delete(id); };
g.requestAnimationFrame = run => frames.push(run);
g.cancelAnimationFrame = () => {};
g.window ??= g; g.addEventListener ??= () => {}; g.removeEventListener ??= () => {};
g.innerWidth = 1024; g.innerHeight = 640; g.devicePixelRatio = 1;
g.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
g.localStorage ??= { getItem: () => null, setItem() {}, removeItem() {} };
g.softn = { audio: { play: () => Promise.resolve({ handle: 0 }), stop() {}, setGain() {}, setVolume() {} } };
g.fetch = () => Promise.reject(new Error('offline'));
// Whatever else is asked of an element is an element, and so is what its methods give.
const element = () => new Proxy(Object.assign(() => {}, { style: { setProperty() {} }, dataset: {}, children: [], classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
  clientWidth: 1024, clientHeight: 640, width: 1024, height: 640, textContent: '', __softnNode: 7,
  getBoundingClientRect: () => ({ left: 0, top: 0, width: 1024, height: 640, right: 1024, bottom: 640 }), querySelectorAll: () => [], getContext: () => null }),
{ get: (own, name) => name in own || typeof name !== 'string' ? own[name] : /^(on|is|then$)/.test(name) ? undefined : element(), apply: () => element() });
g.document = element();
export function begin(project, script, cells) {
  const hooks = { ...(script.createHooks ? script.createHooks() : script) };
  if (cells) hooks.loadWorldCell = path => Promise.resolve(JSON.parse(cells[path]));
  view = mountGame(element(), project, hooks);
}
export const waiting = () => view.game.preparingPhysics || view.game.worldStats.pending > 0;
export function step(count) {
  for (const [id, run] of [...timers]) { timers.delete(id); run(); }
  for (let i = 0; i < count; i++) { clock += 1000 / 60; const due = frames; frames = []; for (const run of due) run(clock); }
}
export function key(name, down) { view.game.setKey(name, down); if (name === ' ' && down) view.game.jump(); }
export function lists() {
  const renderer = g.__renderer, kept = [renderer._objState, renderer._geoState, renderer._matState, renderer._texState];
  return JSON.stringify(propertyLists([view.game, renderer], object => kept.map(map => map.get(object))));
}
`;

/** Both three.js and the renderer the container puts in its place, as an app's import of three is answered. */
const library = native => `
globalThis.__host = { callSync: (kind, op) => op === 'init' ? { rendererId: 1, backend: 'webgpu', packedUpdates: true }
  : op === 'rendererInfo' ? { backend: 'webgpu', visibility: { instances: 0, batches: 0 } } : op === 'frame' ? true : null };
(function (host) {${native}})(__host);
globalThis.__three = Object.assign({}, three);
__softnPatchThreeNative(__three);
Object.defineProperty(__three, 'WebGLRenderer', { value: class extends __three.WebGLRenderer { constructor(options) { super(options); globalThis.__renderer = this; } } });
`;

async function bundled(options, plugins = []) {
  const { outputFiles } = await build({ bundle: true, write: false, format: 'iife', target: 'es2020', logLevel: 'error',
    absWorkingDir: root, alias: { '@softn/game': gameSdk }, define: { __SOFTN_GAME_GUEST__: 'true' }, minifySyntax: true, plugins, ...options });
  return outputFiles[0].text;
}
const text = (contents, loader = 'ts') => ({ stdin: { contents, loader, resolveDir: root + 'apps/softn-game/src' } });
const inNode = async code => import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'));

async function collect() {
  const three = { name: 'three', setup(b) {
    b.onResolve({ filter: /^three$/ }, () => ({ path: 'three', namespace: 'three' }));
    b.onLoad({ filter: /.*/, namespace: 'three' }, () => ({ contents: 'module.exports = globalThis.__three', loader: 'js' }));
    b.onLoad({ filter: /three-layouts\.mjs$/ }, () => ({ contents: propertyList + '\nexport ' + propertyLists, loader: 'js' }));
  } };
  const { GUEST_THREE_NATIVE_SOURCE } = await inNode(await bundled({ entryPoints: ['packages/@softn/container/src/guest-three-native.ts'], format: 'esm' }));
  const start = await bundled({ entryPoints: [runtime + 'vendor/three.js'], globalName: 'three' }) + library(GUEST_THREE_NATIVE_SOURCE) +
    await bundled({ ...text(harness, 'js'), globalName: 'run' }, [three]);
  const engines = await import(pathToFileURL(runtime + 'engines/zipp-javascript-lite.glue.js'));
  engines.initSync({ module: readFileSync(runtime + 'engines/zipp-javascript-lite.wasm') });
  const { archiveScene, validateProject } = await inNode(await bundled({ ...text(`export { archiveScene, validateProject } from '@softn/game'`), format: 'esm', platform: 'node' }));
  const found = new Map();
  for (const [name, source] of Object.entries(games)) {
    const made = await inNode(await bundled({ ...text(source), format: 'esm', platform: 'node', loader: { '.gltf': 'text' } }));
    const { scene, code, language, assets } = archiveScene(validateProject(await made.default()));
    const script = code ? await bundled({ ...text(code, language === 'ts' ? 'ts' : 'js'), globalName: 'script', external: ['*'] }) : 'var script = {};';
    const cells = Object.fromEntries(Object.entries(assets).filter(([path]) => path.startsWith('world/')));
    const engine = new engines.Engine();
    engine.setInstructionBudget(2_000_000_000);
    const call = (fn, ...args) => { engine.renewInstructionBudget(); const result = engine.callFunction(fn, args); engine.pump(); return result; };
    engine.initScript(`${start}\n${script}\nfunction __begin(p, c) { run.begin(JSON.parse(p), script, c && JSON.parse(c)); }
function __step(n) { run.step(n); return run.waiting(); }\nfunction __key(k, d) { run.key(k, d); }\nfunction __lists() { return run.lists(); }`);
    call('__begin', JSON.stringify(scene), Object.keys(cells).length ? JSON.stringify(cells) : null);
    for (let turns = 0, waits = true; turns < 60 || turns < 600 && waits; turns++) waits = call('__step', 1);
    for (const held of ['w', 'd', ' ', 'a']) { call('__key', held, true); for (let i = 0; i < 6; i++) call('__step', 5); call('__key', held, false); }
    const lists = JSON.parse(call('__lists'));
    engine.free();
    console.log(name.padEnd(16), String(lists.length).padStart(4), 'property lists');
    for (const [list, count] of lists) {
      const kept = found.get(list) ?? { count: 0, games: 0 };
      found.set(list, { count: kept.count + count, games: kept.games + 1 });
    }
  }
  return found;
}

/** The lists worth their room: those of most objects for the layouts each still adds. */
function choose(found) {
  const chosen = [], made = new Set();
  // A list a few objects of one game have is that game's own.
  const left = new Map([...found].filter(([, { games, count }]) => games > 1 || count >= 20)
    .map(([list, { count }]) => [list, { layouts: layoutsOf(list), count }]));
  for (;;) {
    let best = '', most = 0;
    for (const [list, { layouts, count }] of left) {
      const adds = layouts.filter(layout => !made.has(layout)).length;
      if (made.size + adds <= MAX_LAYOUTS && count / (adds || .5) > most) { best = list; most = count / (adds || .5); }
    }
    if (!best) return chosen;
    left.get(best).layouts.forEach(layout => made.add(layout));
    left.delete(best);
    chosen.push(best);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const chosen = choose(await collect()), layouts = layoutCount(chosen);
  writeFileSync(target, `/**
 * Made by scripts/build/three-layouts.mjs, which says what it is for: run it again rather than change this.
 *
 * The property lists of a running three.js game's objects: ${chosen.length}, for ${layouts} of the 4,096 layouts the engine keeps.
 */
export const THREE_LAYOUTS = ${JSON.stringify(chosen.join())};

/** Makes an object of each, on the first line of the program of an app that uses three.js. */
export const GUEST_THREE_LAYOUTS = \`(function(l){for(var i=0;i<l.length;i++)for(var o={},p=l[i].split(" "),k=0;k<p.length;k++){var n=p[k],a=+n[0];a>=0?Object.defineProperty(o,n.slice(1),{value:0,writable:a>3,enumerable:(a&2)>0,configurable:(a&1)>0}):o[n]=0}})(\${JSON.stringify(THREE_LAYOUTS)}.split(","));\`;
`.replaceAll('\n', '\r\n'));
  console.log(chosen.length, 'lists,', layouts, 'layouts');
}
