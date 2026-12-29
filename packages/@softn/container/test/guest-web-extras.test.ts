/**
 * What the comparison with a browser (web-battery.test.ts) does not show: which parts of the
 * guest's browser an app is given, what crosses to the page, and what never leaves the app.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { mountSoftNContainer } from '../src/index';
import { WEB_EXTRA_NAMES, webExtrasNamed, type WebExtra } from '../src/web-extras-names';
import { webExtrasSource } from '../src/guest-web-extras';

const PKG_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LITE_WASM = path.join(PKG_ROOT, 'dist', 'runtime', 'engines', 'zipp-javascript-lite.wasm');
const settle = (ms = 80): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

async function open(body: string, script: string, files: Record<string, string> = {}) {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const said: string[] = [];
  const errors: string[] = [];
  const handle = await mountSoftNContainer(host, {
    isolation: 'inline',
    engineWasm: { lite: LITE_WASM },
    permissionMode: 'deny',
    onConsole: (level, text) => said.push(`${level}: ${text}`),
    onError: (error) => errors.push(error.message),
    source: { 'index.html': `<!doctype html><html><body>${body}<pre id="out"></pre><script>var say = function (x) { document.getElementById('out').textContent += x + ' '; };\n${script}</script></body></html>`, ...files },
  });
  const get = <T extends Element>(selector: string) => handle.shadowRoot.querySelector<T>(selector)!;
  return { handle, get, said, errors, out: () => get('#out').textContent!.trim() };
}

beforeEach(() => { document.body.innerHTML = ''; });
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('the parts of a browser an app is given', () => {
  it('are those its files name, and none for an app that names none', () => {
    expect(webExtrasNamed(['document.querySelector("#a").textContent = "a selection of rows"'])).toEqual([]);
    expect(webExtrasNamed(['x', 'table.insertRow(-1)', 'new BroadcastChannel("a")'])).toEqual(['table', 'channel']);
    expect(webExtrasSource([])).toBe('');
  });

  it('each stand alone: any one runs without the others', async () => {
    // What each is asked for, and what an app without it finds.
    const asks: Record<WebExtra, string> = {
      locale: 'new Intl.NumberFormat("de").format(1)', clipboard: 'navigator.clipboard.writeText("a").catch(function () {})', popover: 'document.body.togglePopover.name.trim()',
      table: 'document.createElement("table").insertRow()', fields: 'new Option("a")', document: 'document.forms.length', css: 'CSS.escape("1")',
      performance: 'performance.mark("a")', text: 'new TextDecoder("latin1")', response: 'Response.error()', streams: 'new TransformStream()',
      channel: 'new BroadcastChannel("a").close()', range: 'document.createRange().comparePoint(document.body, 0)', path: 'new Path2D("M0 0")',
      xml: 'new DOMParser().parseFromString("<a/>", "text/xml").documentElement.nodeName', styles: 'getComputedStyle(document.body).display',
      pointer: 'document.exitPointerLock()', gamepad: 'navigator.getGamepads().length.toFixed()',
      media: '"video"; document.createElement("audio").pause()', player: 'new Audio().canPlayType("audio/wav").trim()', sound: 'new AudioContext().createGain().gain.value.toFixed()', samples: 'String(window.getChannelData)',
    };
    expect(Object.keys(asks).sort()).toEqual(Object.keys(WEB_EXTRA_NAMES).sort());
    for (const [name, code] of Object.entries(asks)) {
      // new Audio() as an element is made of the elements' own part.
      expect(webExtrasNamed([code]), name).toEqual(name === 'player' ? ['media', name] : [name]);
      const app = await open('', `try { ${code}; say('ok'); } catch (error) { say(error.message); }`);
      expect(app.out(), name).toBe('ok');
      app.handle.dispose();
    }
  }, 60_000);

  it('reads XML loosely where the app\'s own files do not name its parser', async () => {
    const app = await open('', `var Parser = window['DOM' + 'Parser'], Writer = window['XML' + 'Serializer'];
      var read = new Parser().parseFromString('<?xml version="1.0"?><list><item id="a"/><item id="b">two</item></list>', 'text/xml');
      say(read.querySelectorAll('item').length); say(read.querySelector('#b').textContent); say(new Writer().serializeToString(read).slice(0, 5));`);
    expect(app.out()).toBe('2 two <list');
    app.handle.dispose();
  });

  it('are warned of and gone without where they cannot be fetched: the rest of the app starts', async () => {
    vi.doMock('../src/guest-web-extras', () => { throw new Error('offline'); });
    try {
      const app = await open('', `say('started'); try { document.createElement('table').insertRow(); } catch (error) { say(error.name); }`);
      expect(app.out()).toBe('started TypeError');
      expect(app.said.join('\n')).toContain('could not be fetched: table');
      app.handle.dispose();
    } finally {
      vi.doUnmock('../src/guest-web-extras');
    }
  });

  it('gives a Worker of the app its streams, and no channel', async () => {
    const app = await open('', `var worker = new Worker('w.js'); worker.onmessage = function (e) { say(e.data); };`, {
      'w.js': `new Response('ab').body.pipeThrough(new TextDecoderStream()).pipeThrough(new TransformStream({ transform: function (x, c) { c.enqueue(x + '!'); } })).getReader().read()
        .then(function (got) { performance.mark('m'); postMessage(got.value + performance.getEntriesByName('m').length + typeof BroadcastChannel); });`,
    });
    await expect.poll(app.out, { timeout: 10_000 }).toBe('ab!1undefined');
    app.handle.dispose();
  });
});

describe('what does not leave the app', () => {
  it('a BroadcastChannel is the app\'s own: the site\'s is never opened', async () => {
    const real = vi.fn();
    vi.stubGlobal('BroadcastChannel', class { constructor(name: string) { real(name); } postMessage() {} close() {} });
    const app = await open('', `var a = new BroadcastChannel('n'), b = new BroadcastChannel('n'); b.onmessage = function (e) { say(e.data.x); }; a.postMessage({ x: 7 });`);
    await expect.poll(app.out).toBe('7');
    expect(real).not.toHaveBeenCalledWith('n');
    app.handle.dispose();
  });

  it('a data: address and a HEAD of the app\'s own file are answered without the network', async () => {
    const network = vi.spyOn(globalThis, 'fetch');
    const app = await open('', `(async function () {
      say(await (await fetch('data:,a%20b')).text());
      var head = await fetch('data.json', { method: 'HEAD' });
      say(head.status + ':' + (await head.text()).length + ':' + new URL(head.url).pathname);
      say((await fetch('none.json', { method: 'HEAD' })).status);
    })().catch(function (error) { say('failed ' + error.message); });`, { 'data.json': '{"a":1}' });
    await expect.poll(app.out).toBe('a b 200:0:/data.json 404');
    expect(network.mock.calls.map((call) => String(call[0])).filter((url) => !url.includes('.wasm'))).toEqual([]);
    app.handle.dispose();
  });
});

describe('the caret of a field', () => {
  it('goes to the page when the app moves it, and comes back with what the person does', async () => {
    const app = await open('<textarea id="t">one two</textarea><button id="b">bold</button>', `var t = document.getElementById('t');
      document.getElementById('b').addEventListener('click', function () { t.setRangeText('<b>' + t.value.slice(t.selectionStart, t.selectionEnd) + '</b>', t.selectionStart, t.selectionEnd, 'end'); t.focus(); say(t.selectionStart); });
      t.addEventListener('input', function () { say(t.selectionStart); });`);
    const field = app.get<HTMLTextAreaElement>('#t');
    field.focus();
    field.setSelectionRange(4, 7);
    field.dispatchEvent(new FocusEvent('focusout', { bubbles: true, composed: true }));
    app.get<HTMLElement>('#b').click();
    await expect.poll(() => field.value).toBe('one <b>two</b>');
    await expect.poll(() => field.selectionStart).toBe(14);
    expect(app.out()).toBe('14');
    field.value = 'a';
    field.setSelectionRange(1, 1);
    field.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true, inputType: 'deleteContentBackward' }));
    await expect.poll(app.out).toBe('14 1');
    app.handle.dispose();
  });
});

describe('an event from the page', () => {
  it('says what was done to a field, and what a transition was of', async () => {
    const app = await open('<input id="i"><p id="p">a</p>', `document.getElementById('i').addEventListener('input', function (e) { say(e.inputType + ':' + e.data); });
      document.getElementById('p').addEventListener('transitionend', function (e) { say(e.propertyName + ':' + e.elapsedTime); });
      document.getElementById('p').addEventListener('animationend', function (e) { say(e.animationName); });`);
    const field = app.get<HTMLInputElement>('#i');
    field.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true, inputType: 'deleteContentBackward' }));
    field.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true, inputType: 'insertText', data: 'x' }));
    await expect.poll(app.out).toBe('deleteContentBackward:null insertText:x');
    // jsdom has neither kind of event.
    const move = Object.assign(new Event('transitionend', { bubbles: true, composed: true }), { propertyName: 'opacity', elapsedTime: 0.3, pseudoElement: '' });
    app.get('#p').dispatchEvent(move);
    app.get('#p').dispatchEvent(Object.assign(new Event('animationend', { bubbles: true, composed: true }), { animationName: 'spin', elapsedTime: 1, pseudoElement: '' }));
    await expect.poll(app.out).toBe('deleteContentBackward:null insertText:x opacity:0.3 spin');
    app.handle.dispose();
  });
});

describe('the style of an element, by what only the page knows', () => {
  /** What the app says of its elements' style when it is asked by a click. */
  const asked = async (body: string, script: string, over: string | null) => {
    const app = await open(`<button id="ask">ask</button>${body}`, `document.getElementById('ask').addEventListener('click', function () { ${script} });`);
    if (over) app.get(over).dispatchEvent(new MouseEvent('mouseover', { bubbles: true, composed: true }));
    await settle();
    app.get('#ask').dispatchEvent(new MouseEvent('click', { bubbles: true, composed: true }));
    await expect.poll(app.out).not.toBe('');
    const said = app.out();
    app.handle.dispose();
    return said;
  };

  it('goes by what the pointer is over: an element, what it is in, and the field of its label', async () => {
    const body = `<style>.h{color:rgb(1,1,1)} .h:hover{color:rgb(2,2,2)}</style>
      <div class="h" id="around"><p class="h" id="on"><b id="deep">a</b></p></div><p class="h" id="off">b</p>
      <label id="named"><i id="word">x</i><input class="h" id="field"></label><label for="far" id="far-label">y</label><input class="h" id="far">`;
    const say = `say(['around', 'on', 'off', 'field', 'far'].map(function (id) { return getComputedStyle(document.getElementById(id)).color.slice(4, 5) || '?'; }).join(''));`;
    expect(await asked(body, say, null)).toBe('11111');
    expect(await asked(body, say, '#deep')).toBe('22111');
    expect(await asked(body, say, '#off')).toBe('11211');
    expect(await asked(body, say, '#word')).toBe('11121');
    expect(await asked(body, say, '#far-label')).toBe('11112');
    // Taken away under the pointer: what it was in is under it now, and not what is put in its place.
    const gone = `document.getElementById('on').remove(); var put = document.createElement('p'); put.className = 'h'; put.id = 'on'; document.getElementById('around').append(put); `;
    expect(await asked(body, gone + say, '#deep')).toBe('21111');
  });

  it('answers the colour an app that sets none is drawn in, which is the site\'s', async () => {
    const plain = window.getComputedStyle.bind(window);
    vi.spyOn(window, 'getComputedStyle').mockImplementation((el, part) => {
      const style = plain(el, part);
      const read = style.getPropertyValue.bind(style);
      style.getPropertyValue = (name) => (name === 'color' ? 'rgb(242, 240, 236)' : read(name));
      return style;
    });
    expect(await asked('<p id="p" style="border-top:1px solid">a</p><p id="q" style="color:rgb(1, 2, 3)">b</p>',
      `say([getComputedStyle(document.body).color, getComputedStyle(document.getElementById('p')).borderTopColor, getComputedStyle(document.getElementById('q')).color].join('|'));`, null))
      .toBe('rgb(242, 240, 236)|rgb(242, 240, 236)|rgb(1, 2, 3)');
  });
});

describe('an app hears its own errors', () => {
  it('on window, with what was thrown, and the host is told as well', async () => {
    const app = await open('<button id="b">b</button>', `
      window.addEventListener('error', function (e) { say('heard:' + e.error.message); });
      window.addEventListener('error', function () { throw new Error('the listener itself'); });
      window.onerror = function (message, file, line, column, error) { say('on:' + error.name); };
      document.getElementById('b').addEventListener('click', function () { throw new RangeError('click'); });
      setTimeout(function () { throw new TypeError('timer'); }, 0);`);
    await expect.poll(app.out).toBe('heard:timer on:TypeError');
    app.get<HTMLElement>('#b').click();
    await expect.poll(app.out).toBe('heard:timer on:TypeError heard:click on:RangeError');
    await settle();
    const told = [...app.errors, ...app.said].join('\n');
    expect(told).toContain('timer');
    expect(told).toContain('click');
    app.handle.dispose();
  });
});
