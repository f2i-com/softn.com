/**
 * What a web page's code commonly does as it starts, asks and formats: the window's own handlers,
 * a start-up that fails, dates and money for where the person is, the clipboard, popovers.
 * (e2e/tests/web-habits.spec.ts does the same in the browsers, against the browser's own answers.)
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { mountSoftNContainer } from '../src/index';
import { AppIntl, personsLanguages } from '../src/app-intl';
import { asyncNamesOf, classicScriptAsFunction, scriptForEval, transformEsModule, typeScriptScriptPublished } from '../src/esm-linker';

const ENGINES = path.join(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), 'dist', 'runtime', 'engines');
const engineWasm = { lite: path.join(ENGINES, 'zipp-javascript-lite.wasm'), javascript: path.join(ENGINES, 'zipp-javascript.wasm'), typescript: path.join(ENGINES, 'zipp-typescript.wasm') };

async function open(html: string, files: Record<string, string> = {}, options: Record<string, unknown> = {}) {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const said: string[] = [];
  const handle = await mountSoftNContainer(host, {
    isolation: 'inline', engineWasm, permissionMode: 'preapproved', source: { 'index.html': html, ...files },
    onConsole: (level: string, text: string) => said.push(`${level}: ${text}`), ...options,
  } as Parameters<typeof mountSoftNContainer>[1]);
  const get = <T extends Element = HTMLElement>(css: string) => handle.shadowRoot.querySelector<T>(css)!;
  return { handle, said, get, logs: () => said.filter((line) => line.startsWith('log: ')).map((line) => line.slice(5)), errors: () => said.filter((line) => line.startsWith('error: ')) };
}
const page = (script: string, body = '', tag = '<body>') => `<!doctype html><html><head></head>${tag}${body}<script>${script}</script></body></html>`;
const settle = () => new Promise((resolve) => setTimeout(resolve, 60));

beforeEach(() => { document.body.innerHTML = ''; });
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('the window’s own handlers', () => {
  it('are called with the window as this, one of each kind, where the first was given among the listeners', async () => {
    const app = await open(page(`addEventListener('load', () => console.log('first'));
      window.onload = () => console.log('replaced');
      addEventListener('load', () => console.log('last'));
      window.onload = function (e) { console.log(e.type + (this === window)); };
      window.onclick = function (e) { console.log('click ' + e.target.id); return false; };
      window.onkeydown = (e) => console.log('key ' + e.key);
      console.log(typeof onclick + onresize + ('onscroll' in window)); window.onkeyup = 5; console.log(onkeyup);
      document.getElementById('go').addEventListener('click', (e) => setTimeout(() => console.log('prevented ' + e.defaultPrevented), 0));`, '<button id="go">Go</button>'));
    expect(app.logs()).toEqual(['functionnulltrue', 'null', 'first', 'loadtrue', 'last']);
    app.get('#go').click();
    app.get('#go').dispatchEvent(new KeyboardEvent('keydown', { key: 'k', bubbles: true, composed: true }));
    await expect.poll(app.logs).toEqual(expect.arrayContaining(['click go', 'key k', 'prevented true']));
    app.handle.dispose();
  });

  it('are the body’s attributes too, each run once', async () => {
    const app = await open(page('console.log(typeof window.onload + (document.body.onload === window.onload)); document.body.onresize = () => console.log("resized"); dispatchEvent(new Event("resize"));', '', '<body onload="console.log(\'body \' + (this === window))">'));
    await settle();
    expect(app.logs()).toEqual(['functiontrue', 'resized', 'body true']);
    app.handle.dispose();
    const later = await open(page('window.onload = () => console.log("script")', '', '<body onload="console.log(\'body\')">'));
    await settle();
    expect(later.logs()).toEqual(['script']);
    later.handle.dispose();
  });
});

describe('a call whose answer is dropped', () => {
  const held = (code: string, url = 'https://app.softn.local/m.js') => transformEsModule(code, url).factoryCode;

  it('is marked where it is a statement, and nowhere else', () => {
    const marked: Array<[string, string]> = [
      ['load();', '__softnHeld=load();'],
      ['void load();', '__softnHeld= load();'],
      ['a.b?.c[0](1).then(f)\nx()', '__softnHeld=a.b?.c[0](1).then(f)\n__softnHeld=x()'],
      ['if (a) load(); else other()', 'if (a) __softnHeld=load(); else __softnHeld=other()'],
      ['async function go() {}\n(async () => {})()', 'async function go() {}\n__softnHeld=(async () => {})()'],
      ['new App().start()', '__softnHeld=new App().start()'],
      ['import("./x.js").then(run)', '__softnHeld=__import("./x.js", __meta.url).then(run)'],
      ['const save = async () => {}; button.onclick = () => { save(); draw(); }', 'const save = async () => {}; button.onclick = () => { __softnHeld=save(); draw(); }'],
      ['switch (a) { case 1: load(); break; default: load() }', 'switch (a) { case 1: __softnHeld=load(); break; default: __softnHeld=load() }'],
      ['function f() { Promise.all(jobs); Promise.all(jobs).catch(g); new Promise(go); }', 'function f() { __softnHeld=Promise.all(jobs); Promise.all(jobs).catch(g); new Promise(go); }'],
      ['function f() { fetch(x).then(g); this.#go(); }', 'function f() { __softnHeld=fetch(x).then(g); this.#go(); }'],
    ];
    for (const [code, want] of marked) expect(held(code), code).toContain(`\n${want}\n`);
    for (const code of [
      'const x = load();', 'await load();', 'return_ = load()', 'x = {\n load() {} }', 'class A { load() {}\n save() { return 1 } }', 'const f = function () {}\n(async () => {})()',
      'export default load()', 'const go = () => load()', 'function f() { draw(); console.log(1) }', '(function () { draw(); })()', 'new App()', 'async (x) => { a }', 'label: load()', 'const\n a = 1, b = 2',
      '`${load()}`', 'console.log(load())', 'try { x } catch (e) { }', 'import.meta.url', '"use strict"', 'let y = a\n(load())',
    ]) expect(held(code), code).not.toContain('__softnHeld');
    expect(held('load<Row>(); (async (): Promise<void> => {})(); interface X { load(): void }', 'https://app.softn.local/m.ts')).toContain('__softnHeld=load<Row>(); __softnHeld=(async (): Promise<void> => {})(); interface X { load(): void }');
    // Nothing is taken for what it may not be where the brackets do not balance.
    expect(held('load(); }')).not.toContain('__softnHeld');
    expect(asyncNamesOf(['async function one() {} const two = async (x) => x, a = async () => 1; class C { async three(x) {} static async four() {} } async function* many() {}'])).toEqual(new Set(['one', 'two', 'three', 'four']));
  });

  it('is marked where it is kept, or dropped by what the function is given to', () => {
    const names = new Set(['load', 'get']);
    const kept = (code: string, url = 'https://app.softn.local/m.js') => transformEsModule(code, url, names).factoryCode;
    const marked: Array<[string, string]> = [
      ['const a = load(1);', 'const a = __softnKept(load(1));'],
      ['let a = load(), b = fetch(u)', 'let a = __softnKept(load()), b = __softnKept(fetch(u))'],
      ['this.a = load().then((x) => { load(); })\nx()', 'this.a = __softnKept(load().then((x) => { __softnHeld=load(); }))\n__softnHeld=x()'],
      ['a ??= api.load(); a ||= load()', 'a ??= __softnKept(api.load()); a ||= __softnKept(load())'],
      ['class C { a = load(); }', 'class C { a = __softnKept(load()); }'],
      ['const m = import("./x.js")', 'const m = __softnKept(__import("./x.js", __meta.url))'],
      ['const a = (async () => 1)()', 'const a = __softnKept((async () => 1)())'],
      ['a.forEach(async (x) => { await x; }, this)', 'a.forEach(__softnEach(async (x) => { await x; }), this)'],
      ['a.forEach(load)', 'a.forEach(__softnEach(load))'],
      ['a = new Promise(async (r) => r())', 'a = new Promise(__softnEach(async (r) => r()))'],
    ];
    for (const [code, want] of marked) expect(kept(code), code).toContain(want);
    for (const code of [
      'const a = await load();', 'const a = load', 'const a = load().catch(f)', 'const a = load() || b', 'const a = load().length', 'if (a == load()) b()', 'a += load()', 'a >= load()', 'const a = () => load()', 'const a = map.get(k)',
      'const a = Promise.resolve()', 'const a = plain()', 'a.forEach((x) => x)', 'a.forEach(plain)', 'forEach(load)', 'new Promise(go)', 'const a = async () => load()',
    ]) expect(kept(code), code).not.toMatch(/__softn(?:Kept|Each)/);
    expect(kept('let a: Promise<void> = load<Row>();', 'https://app.softn.local/m.ts')).toContain('let a: Promise<void> = __softnKept(load<Row>());');
  });

  it('that is kept is told of when nothing had asked it anything as it failed, and only then', async () => {
    const app = await open(page('', '').replace('<script></script>', '<script type="module" src="m.js"></script>'), { 'm.js': `addEventListener('unhandledrejection', (e) => console.log('heard ' + e.reason.message));
      async function load(n) { await 0; throw new Error(n); }
      const a = load('a'); const o = {}; o.b = load('b'); const c = load('c').then(() => 1); class D { d = load('d'); } new D();
      ['e'].forEach(load); [1].forEach(async () => { throw new Error('f'); }); new Promise(async () => { throw new Error('g'); });
      const late = load('late'); setTimeout(() => late.catch(() => {}), 30);
      const h1 = load('no 1'); (async () => { try { await h1; } catch {} })(); const h2 = load('no 2'); h2.catch(() => {}); const h3 = load('no 3'); h3.then(null, () => {});
      const h4 = load('no 4'); Promise.all([1, h4]).catch(() => {}); const h5 = load('no 5'); Promise.allSettled([h5]); const h6 = load('no 6'); (async () => h6)().catch(() => {}); const h7 = load('no 7'); h7.finally(() => {}).catch(() => {});
      const own = load('no 8'); console.log((own instanceof Promise) + ' ' + (own.constructor === Promise) + ' ' + Object.keys(own).length); own.then = 1; console.log(own.then);
      const fine = (async () => 'fine')(); console.log(await fine);` });
    await expect.poll(() => app.logs().sort()).toEqual(['1', 'fine', ...['a', 'b', 'c', 'd', 'e', 'f', 'g', 'late'].map((n) => 'heard ' + n), 'true true 0']);
    app.handle.dispose();
  });

  it('that is kept is told of in every kind of script', async () => {
    const code = (n: string) => `{ const load = async () => { await 0; throw new Error('${n}'); }; const a = load(), b = load(); b.catch(() => {}); [1].forEach(load); }`;
    const app = await open(`<!doctype html><html><body><script>addEventListener('unhandledrejection', (e) => console.log(e.reason.message)); ${code('classic')}</script>
      <script type="module">${code('module')}</script><script type="module" src="m.ts"></script>
      <script>var s = document.createElement('script'); s.src = 'added.js'; document.body.appendChild(s); new Worker('w.js').onmessage = (e) => console.log(e.data);</script></body></html>`, {
      'm.ts': code('typed').replace('async () =>', 'async (): Promise<number> =>'), 'added.js': code('added'), 'w.js': `addEventListener('unhandledrejection', (e) => postMessage(e.reason.message)); ${code('worker')}`,
    });
    await expect.poll(() => app.logs().sort()).toEqual(['added', 'classic', 'module', 'typed', 'worker'].flatMap((n) => [n, n]));
    app.handle.dispose();
  });

  it('is marked in every kind of script', () => {
    expect(scriptForEval('load();')).toBe('__softnHeld=load();');
    expect(scriptForEval('"use strict"; let a = 1; load();')).toMatch(/^"use strict"; __softnGlobals\(.*\); let a = 1; __softnHeld=load\(\);$/);
    expect(scriptForEval('const { a } = b; load();')).toContain('__softnHeld=load();');
    expect(classicScriptAsFunction('var a = 1; load();', 'f').source).toContain('\n; a = 1; __softnHeld=load();\n');
    expect(typeScriptScriptPublished('let a: number = 1; load();')).toContain('__softnHeld=load();');
  });

  it('that fails is told to the app and to the console, and one that is caught is not', async () => {
    const files = { 'm.js': `addEventListener('unhandledrejection', (e) => console.log('heard ' + e.reason.message + ' ' + (e.promise instanceof Promise)));
      async function load(n) { await null; throw new Error('m' + n); }
      load(1); load(2).catch(() => console.log('caught')); void load(3);
      document.addEventListener('DOMContentLoaded', () => { load(4); });
      document.getElementById('go').onclick = () => { load(5); };`, 'added.js': 'Promise.reject(new Error("added")).finally(() => {});' };
    const app = await open(`<!doctype html><html><body><button id="go">Go</button><button id="by" onclick="late(7)">By</button>
      <script>async function late(n) { throw new Error('c' + n); } late(6);</script><script type="module" src="m.js"></script>
      <script>var s = document.createElement('script'); s.src = 'added.js'; document.body.appendChild(s);</script></body></html>`, files);
    app.get('#go').click();
    app.get('#by').click();
    const heard = () => app.logs().sort();
    await expect.poll(heard).toEqual(['caught', ...['added', 'c7', 'm1', 'm3', 'm4', 'm5'].map((name) => `heard ${name} true`)]);
    for (const name of ['c6', 'c7', 'm1', 'm3', 'm4', 'm5', 'added']) expect(app.errors().filter((line) => line.includes(`Unhandled promise rejection: `) && line.includes(name)), name).toHaveLength(1);
    expect(app.errors().join()).not.toContain('m2');
    app.handle.dispose();
  });

  // An async window.onload that failed left the page empty, and nothing said why.
  it.each(Object.entries({
    'window.onload': 'window.onload = F;', 'a load listener': 'addEventListener("load", F);', 'a resize listener': 'addEventListener("resize", F); dispatchEvent(new Event("resize"));',
    'window.onpopstate': 'window.onpopstate = F; dispatchEvent(new PopStateEvent("popstate"));', 'a hashchange listener': 'addEventListener("hashchange", F); location.hash = "a";', 'an event of its own at the window': 'addEventListener("mine", F); dispatchEvent(new Event("mine"));',
    'queueMicrotask': 'queueMicrotask(F);', 'requestIdleCallback': 'requestIdleCallback(F);', 'a MutationObserver': 'new MutationObserver(F).observe(document.body, { attributes: true }); document.body.title = "a";', 'a ResizeObserver': 'new ResizeObserver(F).observe(document.getElementById("box"));', 'an IntersectionObserver': 'new IntersectionObserver(F).observe(document.getElementById("box"));',
    'an element of its own': 'customElements.define("x-a", class extends HTMLElement { connectedCallback() { return F(); } }); document.body.append(document.createElement("x-a"));',
    'a message port': 'const c = new MessageChannel(); c.port1.onmessage = F; c.port2.postMessage(1);', 'a BroadcastChannel': 'const p = new BroadcastChannel("q"); p.onmessage = F; new BroadcastChannel("q").postMessage(1);', 'a FileReader': 'const r = new FileReader(); r.onload = F; r.readAsText(new Blob(["a"]));',
    'an IndexedDB request': 'indexedDB.open("a").onsuccess = F;',
    'a Worker’s page': 'new Worker(URL.createObjectURL(new Blob(["postMessage(1)"]))).onmessage = F;',
  }))('that is one of %s is told of too, and so is what it throws', async (_kind, use) => {
    for (const [F, name] of [['async () => { await 0; throw new Error("late"); }', 'late'], ['() => { throw new Error("now"); }', 'now']]) {
      const app = await open(page(`addEventListener('unhandledrejection', (e) => console.log('heard ' + e.reason.message)); addEventListener('error', (e) => console.log('heard ' + e.error.message)); { const F = ${F}; ${use} }`, '<div id="box">a</div>'));
      await expect.poll(app.logs).toEqual([`heard ${name}`]);
      expect(app.errors().filter((line) => line.includes(name))).toHaveLength(1);
      app.handle.dispose();
    }
  });

  it('in a Worker’s own listener is told to the Worker', async () => {
    const app = await open(page(`const w = new Worker('w.js'); w.onmessage = (e) => console.log(e.data); w.postMessage(1);`), {
      'w.js': `addEventListener('unhandledrejection', (e) => postMessage('heard ' + e.reason.message)); onmessage = async () => { await 0; throw new Error('a'); }; addEventListener('message', async () => { await 0; throw new Error('b'); });`,
    });
    await expect.poll(app.logs).toEqual(['heard a', 'heard b']);
    app.handle.dispose();
  });

  it('in a Worker of the app is told to the Worker', async () => {
    const app = await open(page(`const w = new Worker('w.js'); w.onmessage = (e) => console.log(e.data);`), {
      'w.js': `addEventListener('unhandledrejection', (e) => postMessage('heard ' + e.reason.message)); async function load() { throw new Error('w'); } load();`,
    });
    await expect.poll(app.logs).toEqual(['heard w']);
    app.handle.dispose();
  });
});

describe('dates, money and lists', () => {
  const LINES = [
    'new Date(Date.UTC(2027, 1, 1, 12)).toLocaleDateString("en-AU")', 'new Date(Date.UTC(2027, 1, 1, 12)).toLocaleString("en-GB", { dateStyle: "full", timeStyle: "long", timeZone: "Europe/London" })',
    'new Date(Date.UTC(2027, 1, 1, 12)).toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit", timeZone: "UTC" })',
    '(1234.5).toLocaleString("en-AU", { style: "currency", currency: "AUD" })', '(1234.5).toLocaleString("en-AU")', '(-0).toLocaleString("de")', '(1234567.891).toLocaleString("en-IN")', '(0.256).toLocaleString("en-GB", { style: "percent" })',
    '(12345678901234567890n).toLocaleString("de-DE")', '[1234.5, new Date(0)].toLocaleString("en-US", { timeZone: "UTC" })',
    'new Intl.NumberFormat("fr-CH", { style: "unit", unit: "kilometer-per-hour" }).format(1234.5)', 'new Intl.NumberFormat("de").formatToParts(1234.5).map((p) => p.type).join()',
    'new Intl.NumberFormat("ja-JP", { style: "currency", currency: "JPY" }).format("123456789012345678901")', 'Intl.NumberFormat("en-AU").resolvedOptions().locale', 'new Intl.NumberFormat("de").format(NaN) + new Intl.NumberFormat("de").format(-Infinity)',
    'new Intl.DateTimeFormat("en-GB", { month: "long", timeZone: "UTC" }).format(0)', 'new Intl.DateTimeFormat("fr", { timeZone: "UTC" }).formatRange(0, 864e5)', 'new Intl.DateTimeFormat("es", { timeZone: "UTC", weekday: "long" }).formatToParts(new Date(0)).map((p) => p.value).join("|")',
    'new Intl.PluralRules("pl").select(3) + new Intl.PluralRules("en-GB", { type: "ordinal" }).select(2)', 'new Intl.RelativeTimeFormat("en-GB", { numeric: "auto" }).format(-1, "day")', 'new Intl.ListFormat("en-GB").format(["a", "b", "c"])', 'new Intl.ListFormat("de", { type: "disjunction" }).format(new Set(["a", "b"]))',
    '["z", "ä", "a", "Z"].sort(new Intl.Collator("sv").compare).join()', '["z", "ä", "a", "Z"].sort((a, b) => a.localeCompare(b, "de")).join()', '["a10", "a9"].sort((a, b) => a.localeCompare(b, "en-GB", { numeric: true })).join()', '"a".localeCompare("A", "en-AU", { sensitivity: "base" })',
    '"istanbul".toLocaleUpperCase("tr") + "ISI".toLocaleLowerCase("tr") + "i".toLocaleUpperCase("en-GB")', 'new Intl.DisplayNames(["en-GB"], { type: "currency" }).of("AUD")', 'Intl.DateTimeFormat.supportedLocalesOf(["en-AU", "xx", "de"]).join()',
    '[...new Intl.Segmenter("en", { granularity: "word" }).segment("Hi there, you")].map((s) => s.segment + s.isWordLike).join()', '[...new Intl.Segmenter().segment("👍🏽e\\u0301")].length', 'new Intl.Segmenter("en", { granularity: "word" }).segment("Hi there").containing(4).segment',
    'new Intl.NumberFormat("de") instanceof Intl.NumberFormat', 'Object.keys(new Intl.NumberFormat("de")).length', 'new (class extends Intl.NumberFormat { twice(n) { return this.format(n * 2); } })("de").twice(1000)', 'Intl.supportedValuesOf("currency").includes("AUD")',
    '(function () { try { new Intl.NumberFormat("de", { style: "currency" }); } catch (e) { return e.name + (e instanceof TypeError); } })()', '(function () { try { new Intl.DateTimeFormat("de", { timeZone: "Mars/Base" }); } catch (e) { return e.name + (e instanceof RangeError); } })()',
    '(function () { try { (1).toLocaleString("not a locale"); } catch (e) { return e.name; } })()', '(function () { try { new Intl.DateTimeFormat("de").format(NaN); } catch (e) { return e.name; } })()', '(function () { try { Intl.PluralRules("de"); } catch (e) { return e.name; } })()',
    'new Intl.NumberFormat("de", { maximumFractionDigits: "1", useGrouping: false }).format(12345.678)', 'new Intl.NumberFormat(new Intl.Locale("de-AT")).resolvedOptions().locale',
    // American English is the engine's own to write, but for what it writes otherwise: A$5 was AUD 5, and EST was GMT-5.
    ...['undefined', '"narrowSymbol"', '"name"', '"code"'].map((display) => `["AUD", "CAD", "NZD", "INR", "BRL", "CHF", "KWD", "USD", "EUR"].map((currency) => new Intl.NumberFormat("en-US", { style: "currency", currency, currencyDisplay: ${display} }).format(-1234.5)).join(" ")`),
    '(1234.5).toLocaleString("en-US", { style: "currency", currency: "AUD" }) + (-2n).toLocaleString("en", { style: "currency", currency: "cad" })', '(-1234.5).toLocaleString("en-US", { numberingSystem: "arab" })',
    ...['{ timeZoneName: "short" }', '{ timeZoneName: "long", hour: "numeric" }', '{ timeZoneName: "shortOffset" }', '{ timeStyle: "full" }', '{ weekday: "long", hour: "numeric" }', '{ month: "narrow", day: "numeric", hour: "numeric" }', '{ dateStyle: "medium", timeStyle: "short" }', '{ weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }']
      .map((options) => `["America/New_York", "Australia/Sydney", "UTC"].map((timeZone) => new Date(1798643045678).toLocaleString("en-US", { timeZone, ...${options} }) + new Intl.DateTimeFormat("en-US", { timeZone, ...${options} }).format(0)).join(" ")`),
  ];
  // The same characters, whichever of its spaces each writes.
  const tidy = (value: unknown) => String(value).replace(/[\u202f\u00a0]/g, ' ');

  it('are written as the browser writes them for the place asked for', async () => {
    const app = await open(page(`${JSON.stringify(LINES)}.forEach(function (line) { var got; try { got = String((0, eval)(line)); } catch (e) { got = 'threw ' + e; } console.log(got); });`));
    const got = app.logs();
    LINES.forEach((line, i) => expect(tidy(got[i]), line).toBe(tidy((0, eval)(line))));
    app.handle.dispose();
  });

  it('are the person’s own where none is asked for, in the app and in its Workers', async () => {
    vi.spyOn(navigator, 'languages', 'get').mockReturnValue(['en-AU', 'en']);
    vi.spyOn(AppIntl.prototype as unknown as { ask: (...args: unknown[]) => unknown }, 'ask').mockImplementation((what, locales, _options, method) => (method === 'supportedLocalesOf' ? [] : method === 'resolvedOptions' ? { locale: 'en-AU' } : `${String(what)} ${String(locales ?? 'own')}`));
    const app = await open(page(`console.log([navigator.language, navigator.languages.join(), new Date(0).toLocaleDateString(), new Date(0).toLocaleDateString('en-US', { timeZone: 'UTC' }), (1234.5).toLocaleString(), new Intl.DateTimeFormat().format(0)].join('|'));
      const w = new Worker('w.js'); w.onmessage = (e) => console.log(e.data);`), { 'w.js': `postMessage(navigator.language + new Date(0).toLocaleDateString('en-GB'));` });
    await expect.poll(app.logs).toEqual(['en-AU|en-AU,en|Date en-AU|1/1/1970|1,234.5|DateTimeFormat en-AU', 'en-AUDate en-GB']);
    app.handle.dispose();
  });

  it('ask the browser for no more than they need', async () => {
    const asked = vi.spyOn(AppIntl.prototype, 'answer');
    const app = await open(page(`const names = []; for (let i = 0; i < 300; i++) names.push('name ' + (i * 7919 % 300)); names.sort((a, b) => a.localeCompare(b, 'de'));
      const money = new Intl.NumberFormat('en-AU', { style: 'currency', currency: 'AUD' }); for (let i = 0; i < 100; i++) money.format(i % 5);
      for (let i = 0; i < 100; i++) (i * 1000).toLocaleString('en-GB'); console.log(names[1]);`));
    expect(app.logs()).toEqual(['name 1']);
    expect(asked.mock.calls.length).toBeLessThan(10);
    app.handle.dispose();
  });

  it('are refused in words, and never do what was not asked for', () => {
    const intl = new AppIntl();
    const ask = (...what: unknown[]) => JSON.parse(intl.answer(JSON.stringify(what))) as { v?: unknown; e?: string[] };
    expect(ask('NumberFormat', 'de', null, 'format', [['n', '1234.5']])).toEqual({ v: '1.234,5' });
    for (const what of [['NumberFormat', 'de', null, 'constructor', []], ['Date', 'de', null, 'setTime', [1]], ['String', 'de', null, 'repeat', ['a']], ['Object', null, null, 'keys', []], ['Intl', null, null, 'getCanonicalLocales', ['de']]]) expect(ask(...what).e?.[0], String(what)).toBe('TypeError');
    expect(JSON.parse(intl.answer('{'))).toHaveProperty('e');
    // More formatters than are kept: each is still right.
    for (let i = 0; i < 90; i++) expect(ask('NumberFormat', 'de', { minimumIntegerDigits: (i % 20) + 1, maximumFractionDigits: i % 7 }, 'format', [['n', '1']]).v).toBe('1'.padStart((i % 20) + 1, '0').replace(/\B(?=(\d{3})+(?!\d))/g, '.'));
    vi.spyOn(navigator, 'languages', 'get').mockReturnValue(['en-AU', '"; alert(1)', 'de']);
    expect(personsLanguages()).toEqual(['en-AU', 'de']);
  });
});

describe('the clipboard', () => {
  const bridge = () => { const put: string[] = []; return { put, deviceBridge: { clipboardWrite: async (text: string) => { put.push(text); return { ok: true }; } } }; };
  const press = (el: HTMLElement) => { el.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, composed: true })); el.click(); };

  it('is written by a click, by each way a page has, and by nothing else', async () => {
    const { put, deviceBridge } = bridge();
    const app = await open(page(`navigator.clipboard.writeText('unasked').then(() => console.log('took it'), (e) => console.log(e.name + (e instanceof DOMException)));
      navigator.clipboard.readText().catch((e) => console.log('read ' + e.name)); console.log(document.execCommand('copy') + ' ' + ClipboardItem.supports('image/png'));
      const $ = (id) => document.getElementById(id);
      $('a').onclick = () => navigator.clipboard.writeText('one').then((r) => console.log('ok ' + r));
      $('b').onclick = () => navigator.clipboard.write([new ClipboardItem({ 'text/html': Promise.resolve('<b>two</b> words') })]).then(() => console.log('ok'));
      $('c').onclick = () => { const t = document.createElement('textarea'); t.value = 'three'; document.body.appendChild(t); t.select(); console.log(document.execCommand('copy')); t.remove(); };
      $('d').onclick = () => { const r = document.createRange(); r.selectNodeContents($('text')); getSelection().removeAllRanges(); getSelection().addRange(r); document.execCommand('copy'); };
      $('e').onclick = () => { const own = (e) => { e.clipboardData.setData('text/plain', 'five'); e.preventDefault(); }; document.addEventListener('copy', own); document.execCommand('copy'); document.removeEventListener('copy', own); };`,
    '<button id="a"></button><button id="b"></button><button id="c"></button><button id="d"></button><button id="e"></button><p id="text">four</p>'), {}, { deviceBridge });
    await expect.poll(() => app.logs().sort()).toEqual(['NotAllowedErrortrue', 'false false', 'read NotAllowedError']);
    for (const [i, id] of [...'abcde'].entries()) {
      press(app.get(`#${id}`));
      await expect.poll(() => put.length, { message: id }).toBe(i + 1);
    }
    expect(put).toEqual(['one', 'two words', 'three', 'four', 'five']);
    expect(app.logs()).toEqual(expect.arrayContaining(['ok undefined', 'ok', 'true']));
    app.handle.dispose();
  });
});

describe('a popover', () => {
  it('is never the browser’s own on the page, and opens and closes by the standard’s rules', async () => {
    const app = await open(page(`const menu = document.getElementById('menu'), sub = document.getElementById('sub'), note = document.getElementById('note'), note2 = document.createElement('div');
      for (const el of [menu, sub, note]) for (const type of ['beforetoggle', 'toggle']) el.addEventListener(type, (e) => console.log(el.id + ' ' + type + ' ' + e.newState));
      const is = () => [menu, sub, note].map((el) => Number(el.matches(':popover-open'))).join('');
      menu.showPopover(); sub.showPopover(); note.showPopover(); console.log(is());
      menu.hidePopover(); console.log(is() + note.togglePopover() + note.togglePopover(false) + is());
      note2.popover = 'x'; console.log(note2.popover + note2.getAttribute('popover')); try { note2.showPopover(); } catch (e) { console.log(e.name); } try { document.body.showPopover(); } catch (e) { console.log(e.name); }
      menu.addEventListener('beforetoggle', (e) => { if (window.no) e.preventDefault(); }); window.no = 1; menu.showPopover(); console.log('refused ' + is()); window.no = 0;
      document.getElementById('by').click(); console.log('clicked ' + is()); document.getElementById('by').click(); console.log(is());`,
    '<button id="by" popovertarget="menu">M</button><div id="menu" popover>Menu <div id="sub" popover="auto">Sub</div></div><div id="note" popover="manual">Note</div>'));
    await settle();
    const logs = app.logs();
    expect(logs.filter((line) => !/toggle/.test(line))).toEqual(['111', '001falsefalse000', 'manualx', 'InvalidStateError', 'NotSupportedError', 'refused 000', 'clicked 100', '000']);
    expect(logs.slice(0, 3)).toEqual(['menu beforetoggle open', 'sub beforetoggle open', 'note beforetoggle open']);
    expect(app.get('#menu').hasAttribute('popover')).toBe(false);
    expect(app.get('#menu').getAttribute('data-softn-popover')).toBe('auto');
    expect(app.get('#by').hasAttribute('popovertarget')).toBe(false);
    // By a person's click, with a press beside it and Escape to close.
    app.get('#by').click();
    await expect.poll(() => app.get('#menu').hasAttribute('data-softn-popover-open')).toBe(true);
    for (const type of ['pointerdown', 'pointerup']) app.get('#menu').dispatchEvent(new MouseEvent(type, { bubbles: true, composed: true }));
    await settle();
    expect(app.get('#menu').hasAttribute('data-softn-popover-open')).toBe(true);
    app.get('#menu').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, composed: true }));
    await expect.poll(() => app.get('#menu').hasAttribute('data-softn-popover-open')).toBe(false);
    app.handle.dispose();
  });

  it('opens by its button on a page with no script, styled by the app’s own sheet', async () => {
    const app = await open('<!doctype html><html><head><style>[popover] { color: red } #m:popover-open { color: blue } .x[popover="manual"] { color: green }</style></head><body><button id="b" popovertarget="m">M</button><div id="m" popover>Menu</div></body></html>');
    app.get('#b').click();
    await expect.poll(() => app.get('#m').hasAttribute('data-softn-popover-open')).toBe(true);
    const css = [...app.handle.shadowRoot.querySelectorAll('style')].map((style) => style.textContent).join('\n');
    expect(css).toContain('[data-softn-popover] { color: red }'.replace(/ /g, css.includes('[data-softn-popover] {') ? ' ' : ''));
    expect(css).toMatch(/#m\[data-softn-popover-open\]\s*\{/);
    expect(css).toMatch(/\.x\[data-softn-popover="manual"\]/);
    app.handle.dispose();
  });
});

describe('at the start', () => {
  it('the sizes of what the page was drawn with are there, for an app that reads them', async () => {
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) { return { left: 0, top: 0, width: this.id === 'box' ? 300 : 900, height: 20, right: 0, bottom: 0, x: 0, y: 0, toJSON: () => '' } as DOMRect; });
    const app = await open(page(`const box = document.getElementById('box'); console.log([box.offsetWidth, box.clientHeight, box.getBoundingClientRect().width].join());`, '<div id="box"></div>'));
    expect(app.logs()).toEqual(['300,20,300']);
    app.handle.dispose();
  });

  // A closed dialog was measured as it is, 0 by 0, and not again until the app asked: its first answer was that 0.
  it('what was hidden is measured with what is in it as it is shown, each time', async () => {
    let wide = 300;
    const drawn = (el: Element) => !el.closest('dialog:not([open]), [hidden]');
    vi.spyOn(Element.prototype, 'getClientRects').mockImplementation(function (this: Element) { return (drawn(this) ? [{}] : []) as unknown as DOMRectList; });
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) { const width = drawn(this) ? (this.id === 'text' ? wide - 20 : wide) : 0; return { left: 0, top: 0, width, height: width / 10, right: 0, bottom: 0, x: 0, y: 0, toJSON: () => '' } as DOMRect; });
    const app = await open(page(`const d = document.getElementById('d'); const at = (id) => document.getElementById(id);
      at('go').onclick = () => { d.showModal(); requestAnimationFrame(() => console.log('open ' + d.offsetWidth + ' ' + at('text').offsetWidth)); };
      at('tab').onclick = () => { at('panel').hidden = !at('panel').hidden; requestAnimationFrame(() => console.log('panel ' + (at('panel').hidden || at('in').offsetHeight))); };`,
    '<button id="go">Go</button><button id="tab">Tab</button><dialog id="d"><p id="text">Hello</p></dialog><div id="panel" hidden><b id="in">In</b></div>'));
    app.get('#go').click();
    await expect.poll(app.logs).toEqual(['open 300 280']);
    app.get('#tab').click();
    await expect.poll(app.logs).toContain('panel 30');
    app.get('#tab').click();
    await expect.poll(app.logs).toContain('panel true');
    app.handle.dispose();
    const again = await open(page(`const p = document.getElementById('panel'); const ask = [...document.querySelectorAll('b')];
      document.getElementById('tab').onclick = () => { p.hidden = !p.hidden; if (!p.hidden) requestAnimationFrame(() => console.log(ask.shift().offsetWidth)); };`, '<button id="tab">Tab</button><div id="panel" hidden><b>1</b><b>2</b></div>'));
    again.get('#tab').click();
    await expect.poll(again.logs).toEqual(['300']);
    again.get('#tab').click();
    await settle();
    wide = 500;
    again.get('#tab').click();
    await expect.poll(again.logs).toEqual(['300', '500']);
    again.handle.dispose();
  });

  it('confirm() and prompt() say what a web page has for them', async () => {
    const app = await open(page(`for (const ask of ['confirm', 'prompt']) try { window[ask]('?'); } catch (e) { console.log(e.message); }`));
    expect(app.logs()).toEqual([expect.stringMatching(/^confirm\(\) cannot wait.*<dialog>/), expect.stringMatching(/^prompt\(\) cannot wait.*<dialog>/)]);
    expect(app.logs().join()).not.toMatch(/<Confirm>|<Dialog>/);
    app.handle.dispose();
  });
});
