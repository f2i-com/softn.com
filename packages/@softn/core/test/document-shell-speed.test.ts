/**
 * What the document a page's code is given costs that code, in the engine it runs in.
 *
 * Each of these grew with the page or was done again at every call: a node let go of was
 * looked up among all of them, an element found by its id was looked for through the whole
 * tree, a style was read from its text for each property. The bounds are ratios measured in
 * one run, a good way from both what they were and what they are, so that a slow machine
 * moves both sides.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { ZippWasmAdapter } from '../src/runtime/zipp-wasm-adapter';
import { SHELL_TAKE } from '../src/document-shell/names';
import { shellPrelude } from '../src/document-shell/shell-source';

// shadows: as a host that draws shadow trees asks (a web container).
const SEED = { next: 20, shadow: true, body: [{ i: 2, t: 'div', a: { id: 'box' }, c: [] }] };

let engine: ZippWasmAdapter | null = null;
afterEach(() => {
  engine?.dispose();
  engine = null;
});

async function page(code: string) {
  engine = await ZippWasmAdapter.create();
  await engine.initializeScript(shellPrelude(JSON.stringify(SEED)) + '\n' + code);
  const run = engine;
  const take = () => {
    while (run.callFunction(SHELL_TAKE, [false])) {
      // What the page is told, taken and dropped.
    }
  };
  return {
    call: (name: string, ...args: unknown[]) => run.callFunction(name, args),
    /** The fastest of a few runs, in milliseconds. */
    best: (name: string, args: unknown[], runs = 4) => {
      let least = Infinity;
      for (let i = 0; i < runs; i++) {
        const from = performance.now();
        run.callFunction(name, args);
        least = Math.min(least, performance.now() - from);
        take();
      }
      return least;
    },
  };
}

describe('what a page’s code pays for the document', () => {
  it('lets go of a node at the same cost on a large page as on a small one', async () => {
    const small = await page(LISTS);
    small.call('fill', 1000);
    small.best('retext', [], 1);
    const each = small.best('retext', []) / 1000;
    engine?.dispose();
    const large = await page(LISTS);
    large.call('fill', 6000);
    large.best('retext', [], 1);
    const eachOfMany = large.best('retext', [], 3) / 6000;
    // It was more than five times.
    expect(eachOfMany / each).toBeLessThan(2.5);
  }, 60_000);

  it('makes base64 of bytes, and bytes of base64, for less than two readings of the text', async () => {
    const doc = await page(`
      var bytes = '';
      for (var i = 0; i < 60000; i++) bytes += String.fromCharCode((i * 7) & 127);
      var coded = btoa(bytes);
      function read() { var sum = 0; for (var i = 0; i < bytes.length; i++) sum += bytes.charCodeAt(i); return sum; }
      function encode() { return btoa(bytes).length; }
      function decode() { return atob(coded).length; }
    `);
    const encode = doc.best('encode', []);
    const decode = doc.best('decode', []);
    const read = doc.best('read', []);
    // They were four and eight times what reading each character costs.
    expect(encode / read).toBeLessThan(2.2);
    expect(decode / read).toBeLessThan(2.2);
  }, 60_000);
});

describe('finding elements and reading their styles', () => {
  it('finds an element by its id without looking through the page', async () => {
    const doc = await page(`
      function fill(n) {
        var html = '';
        for (var i = 0; i < n; i++) html += '<p id="r' + i + '"><b class="q">a</b></p>';
        document.getElementById('box').innerHTML = html;
      }
      function find(id) { for (var i = 0; i < 20; i++) if (!document.querySelector('#' + id + ' > .q')) throw new Error('not found'); }
    `);
    doc.call('fill', 100);
    const few = doc.best('find', ['r90']);
    doc.call('fill', 1500);
    // It was about fifteen times: the page read from its start to the element.
    expect(doc.best('find', ['r1450']) / few).toBeLessThan(4);
  }, 60_000);

  it('reads a style’s property without reading the whole style again', async () => {
    const doc = await page(`
      var one = document.createElement('p');
      for (var i = 0; i < 30; i++) one.style.setProperty('--colour-of-part-' + i, 'rgb(' + i + ', 2, 3)');
      one.title = 'x';
      function style() { for (var i = 0; i < 300; i++) if (one.style.left !== '') throw new Error('left'); }
      function attribute() { for (var i = 0; i < 300; i++) if (one.getAttribute('title') !== 'x') throw new Error('title'); }
    `);
    // It was more than a hundred times.
    expect(doc.best('style', []) / doc.best('attribute', [])).toBeLessThan(20);
  }, 60_000);

  it('finds by id what a walk through the page finds: twice the same id, a shadow tree, a tree off the page', async () => {
    const doc = await page(`
      var ids = function (list) { return Array.prototype.map.call(list, function (e) { return e.title; }).join(); };
      var box = document.getElementById('box');
      box.innerHTML = '<section id="a" title="1"><i class="q" title="2"></i><b id="b" title="3"><i class="q" title="4"></i></b></section><p title="5"><i class="q" title="6"></i></p>';
      function read() {
        var out = [];
        var ask = function (from, selector) { out.push(ids(from.querySelectorAll(selector)) + '/' + (from.querySelector(selector) || {}).title); };
        var a = document.getElementById('a');
        ask(document, '#a'); ask(document, '#a .q'); ask(document, '#a > .q'); ask(document, 'section#a.none'); ask(document, '#none .q');
        ask(a, '#a'); ask(a, '#a .q'); ask(a.lastElementChild, '#a .q'); ask(a.lastElementChild, '#b'); ask(box.lastElementChild, '#a .q'); ask(box.lastElementChild, '.q');
        ask(a, ':scope > #b'); ask(document, '#a + p'); ask(document, '#a ~ p .q'); ask(document, '.none, #b');
        // Off the page, and in a shadow tree: neither is among the page's ids.
        var off = document.createElement('div');
        off.innerHTML = '<i id="a" title="7"><u class="q" title="8"></u></i>';
        ask(off, '#a'); ask(off, '#a .q');
        var root = box.lastElementChild.attachShadow({ mode: 'open' });
        root.innerHTML = '<i id="a" title="9"><u class="q" title="10"></u></i><i id="c" title="11"></i>';
        ask(root, '#a .q'); ask(root, '#c'); ask(document, '#c'); ask(document, '#a');
        // An id given to an element of the shadow tree is that tree's too.
        root.lastElementChild.id = 'd';
        out.push(String(document.getElementById('d'))); ask(root, '#d');
        // The same id twice: all of them, in the page's order.
        box.insertAdjacentHTML('afterbegin', '<i id="b" title="12"></i>');
        ask(document, '#b'); ask(document, '#a #b');
        a.id = 'z';
        ask(document, '#a'); ask(document, '#z .q');
        a.remove();
        ask(document, '#z'); ask(a, '#b');
        return out;
      }
    `);
    expect(doc.call('read')).toEqual([
      '1/1', '2,4/2', '2/2', '/undefined', '/undefined',
      '/undefined', '2,4/2', '4/4', '/undefined', '/undefined', '6/6',
      '3/3', '5/5', '6/6', '3/3',
      '7/7', '8/8',
      '10/10', '11/11', '/undefined', '1/1',
      'null', '11/11',
      '12,3/12', '3/3',
      '/undefined', '2,4/2',
      '/undefined', '3/3',
    ]);
  });

  it('reads a style back as its text says, whatever was set into it', async () => {
    const doc = await page(`
      function read() {
        var out = [];
        var p = document.createElement('p');
        var say = function () { out.push(p.getAttribute('style') + ' | ' + p.style.cssText + ' | ' + p.style.length + ' | ' + p.style.color); };
        p.style.color = 'red'; say();
        p.style.color = 'blue; left: 1px'; say();
        p.setAttribute('style', 'color:green;top:2px'); say();
        p.style.background = 'url("a;b")'; say();
        p.style.setProperty('color', 'tan', 'important'); say();
        p.style.color = 'plum !important'; out.push(p.style.getPropertyPriority('color')); say();
        p.style.cssText = 'color: a; color: b'; say();
        p.style['left:3px;color'] = 'c'; say();
        p.style.color = ''; say();
        p.removeAttribute('style'); say();
        var q = p.cloneNode(); q.style.color = 'red'; say();
        return out;
      }
    `);
    expect(doc.call('read')).toMatchInlineSnapshot(`
      [
        "color: red; | color: red; | 1 | red",
        "color: blue; left: 1px; | color: blue; left: 1px; | 2 | blue",
        "color:green;top:2px | color: green; top: 2px; | 2 | green",
        "color: green; top: 2px; background: url("a;b"); | color: green; top: 2px; background: url("a;b"); | 3 | green",
        "color: tan !important; top: 2px; background: url("a;b"); | color: tan !important; top: 2px; background: url("a;b"); | 3 | tan",
        "important",
        "color: plum !important; top: 2px; background: url("a;b"); | color: plum !important; top: 2px; background: url("a;b"); | 3 | plum",
        "color: b; | color: b; | 1 | b",
        "color: b; left:3px;color: c; | left: 3px; color: c; | 2 | c",
        "left: 3px; | left: 3px; | 1 | ",
        "null |  | 0 | ",
        "null |  | 0 | ",
      ]
    `);
  });
});

describe('btoa and atob, as a browser has them', () => {
  it('answers what the browser answers, for text of any length and what is not base64', async () => {
    const doc = await page(`
      function said(fn, text) { try { return 'v' + fn(text); } catch (e) { return e.name; } }
      function encode(text) { return said(btoa, text); }
      function decode(text) { return said(atob, text); }
    `);
    const browser = (fn: (text: string) => string, text: string) => {
      try {
        return 'v' + fn(text);
      } catch (e) {
        return (e as Error).name;
      }
    };
    let seed = 1;
    const next = (n: number) => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) >>> 8) % n;
    const DIGITS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
    for (let turn = 0; turn < 400; turn++) {
      const length = turn < 130 ? turn : next(600);
      const range = turn % 9 === 0 ? 300 : turn % 3 === 0 ? 128 : 256;
      const text = Array.from({ length }, () => String.fromCharCode(next(range))).join('');
      expect(doc.call('encode', text)).toBe(browser(btoa, text));
      let coded = Array.from({ length }, () => DIGITS[next(64)]).join('');
      if (turn % 7 === 0) coded += '=';
      if (turn % 11 === 0) coded += '==';
      if (turn % 13 === 0) coded = coded.slice(0, 5) + ' \n\t' + coded.slice(5);
      if (turn % 17 === 0) coded += ['-', '_', '*', '\u00e9', '\v', '\0'][turn % 6];
      expect(doc.call('decode', coded)).toBe(browser(atob, coded));
    }
  }, 60_000);
});

const LISTS = `
  var rows = [];
  var turn = 0;
  function fill(n) {
    var html = '';
    for (var i = 0; i < n; i++) html += '<p><b>a</b><i class="q">b</i></p>';
    document.getElementById('box').innerHTML = html;
    rows = Array.from(document.querySelectorAll('.q'));
  }
  // A new text in every row: a text node made and one let go of for each.
  function retext() { turn++; for (var i = 0; i < rows.length; i++) rows[i].textContent = 'v' + turn; }
`;
