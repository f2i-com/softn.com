/**
 * Round 4: the hosted React 18 runtime an uncompiled .jsx/.tsx app runs on
 * (src/guest-react-vendor.ts), as React itself behaves.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { mountSoftNContainer } from '../src/index';

const PKG_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LITE_WASM = path.join(PKG_ROOT, 'dist', 'runtime', 'engines', 'zipp-javascript-lite.wasm');

async function open(main: string) {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const said: string[] = [];
  const handle = await mountSoftNContainer(host, {
    isolation: 'inline',
    engineWasm: { lite: LITE_WASM },
    permissionMode: 'deny',
    onConsole: (level, text) => said.push(`${level}: ${text}`),
    onError: (error) => said.push(`failed: ${error.message}`),
    source: {
      'index.html': `<!doctype html><html><body><div id="root"></div><p id="seen"></p><script type="module" src="/main.jsx"></script></body></html>`,
      'main.jsx': main,
    },
  });
  const q = <T extends Element = HTMLElement>(selector: string) => handle.shadowRoot.querySelector<T>(selector);
  const text = (selector: string) => q(selector)?.textContent ?? '(not on the page)';
  const shows = (selector: string, expected: string) => expect.poll(() => text(selector), { timeout: 5_000, interval: 10 }).toBe(expected);
  const settle = (ms = 150) => new Promise((resolve) => setTimeout(resolve, ms));
  return { handle, said, q, text, shows, settle };
}

beforeEach(() => {
  localStorage.clear();
  document.body.innerHTML = '';
});

describe('a field’s onChange', () => {
  it('is called once for each change, for a box and for text (it was called on input and on change both)', async () => {
    const { handle, said, q, shows, settle } = await open(`
      import { useState } from 'react';
      import { createRoot } from 'react-dom/client';
      var calls = 0;
      function App() {
        const [on, setOn] = useState(false);
        const [value, setValue] = useState('');
        return (<div>
          <input id="box" type="checkbox" checked={on} onChange={() => setOn((v) => !v)} />
          <b id="on">{String(on)}</b>
          <input id="field" value={value} onChange={(e) => { calls++; setValue(e.target.value); }} />
          <b id="value">{value + ':' + calls}</b>
        </div>);
      }
      createRoot(document.getElementById('root')).render(<App />);
    `);
    await shows('#on', 'false');
    // A click on a box says input and then change, as a browser says them.
    q<HTMLInputElement>('#box')!.click();
    await shows('#on', 'true');
    await settle();
    expect(q('#on')!.textContent).toBe('true');
    q<HTMLInputElement>('#box')!.click();
    await shows('#on', 'false');
    const field = q<HTMLInputElement>('#field')!;
    field.value = 'a';
    field.dispatchEvent(new Event('input', { bubbles: true }));
    await shows('#value', 'a:1');
    // Left: the field says change, and nothing has changed since its input.
    field.dispatchEvent(new Event('change', { bubbles: true }));
    await settle();
    expect(q('#value')!.textContent).toBe('a:1');
    expect(said.filter((line) => line.startsWith('failed') || line.startsWith('error'))).toEqual([]);
    handle.dispose();
  });
});

describe('what a place in the tree renders', () => {
  it('changes from one kind of node to another (it threw, and the rest of the render was left undone)', async () => {
    const { handle, q, shows, said } = await open(`
      import { useState } from 'react';
      import { createRoot } from 'react-dom/client';
      function A() { return <em>A</em>; }
      function App() {
        const [s, setS] = useState(0);
        const odd = s % 2 === 1;
        return <div>
          <button id="next" onClick={() => setS((v) => v + 1)}>next</button>
          <p id="host">{odd ? <span>span</span> : <b>b</b>}</p>
          <p id="comp">{odd ? <A /> : <i>i</i>}</p>
          <p id="text">{odd ? 'text' : <u>u</u>}</p>
          <p id="frag">{odd ? <>f1<s>f2</s></> : null}</p>
          <p id="count">{s}</p>
        </div>;
      }
      createRoot(document.getElementById('root')).render(<App />);
    `);
    const shown = () => ['#host', '#comp', '#text', '#frag', '#count'].map((s) => q(s)?.textContent).join('|');
    await expect.poll(shown, { timeout: 5_000 }).toBe('b|i|u||0');
    q('#next')!.click();
    await expect.poll(shown, { timeout: 5_000 }).toBe('span|A|text|f1f2|1');
    q('#next')!.click();
    await expect.poll(shown, { timeout: 5_000 }).toBe('b|i|u||2');
    expect(q('#host')!.children.length + q('#comp')!.children.length + q('#text')!.children.length).toBe(3);
    await shows('#count', '2');
    expect(said.filter((line) => line.startsWith('failed') || line.startsWith('error'))).toEqual([]);
    handle.dispose();
  });

  it('says a component’s render that throws, and still renders the others updated with it', async () => {
    const { handle, q, shows, said } = await open(`
      import { useState } from 'react';
      import { createRoot } from 'react-dom/client';
      var setFaulty = null;
      var setCounter = null;
      function Faulty() { const [n, setN] = useState(0); setFaulty = setN; if (n > 0) throw new Error('faulty render'); return <i id="faulty">ok</i>; }
      function Counter() { const [n, setN] = useState(0); setCounter = setN; return <b id="counter">{n}</b>; }
      // The faulty one is asked to render first, the counter after it, in one batch.
      createRoot(document.getElementById('root')).render(<div><Faulty /><Counter /><button id="go" onClick={() => { setFaulty((v) => v + 1); setCounter((v) => v + 1); }}>go</button></div>);
    `);
    await shows('#counter', '0');
    q('#go')!.click();
    await shows('#counter', '1');
    await expect.poll(() => said.some((line) => line.startsWith('error') && line.includes('faulty render')), { timeout: 5_000 }).toBe(true);
    handle.dispose();
  });
});

describe('a component’s defaultProps', () => {
  it('fill in the props it is not given, as React 18 fills them in', async () => {
    const { handle, shows } = await open(`
      import { memo, Component } from 'react';
      import { createRoot } from 'react-dom/client';
      function Label({ size, tone, children }) { return <span id="label">{size + '/' + tone + ':' + children}</span>; }
      Label.defaultProps = { size: 'md', tone: 'plain' };
      class Badge extends Component { render() { return <span id="badge">{this.props.kind}</span>; } }
      Badge.defaultProps = { kind: 'new' };
      function Inner({ n }) { return <span id="memo">{n}</span>; }
      Inner.defaultProps = { n: 7 };
      const Memo = memo(Inner);
      createRoot(document.getElementById('root')).render(<div><Label tone={undefined} size="lg">x</Label><Badge /><Memo /></div>);
    `);
    await shows('#label', 'lg/plain:x');
    await shows('#badge', 'new');
    await shows('#memo', '7');
    handle.dispose();
  });
});

describe('an effect’s cleanup', () => {
  it('runs for an effect replaced twice before effects ran (rendered again from its own render)', async () => {
    const { handle, q, shows } = await open(`
      import { useState, useEffect } from 'react';
      import { createRoot } from 'react-dom/client';
      var active = 0;
      function Ticker({ n }) {
        const [m, setM] = useState(0);
        // State derived from a prop, set while rendering, as React's documentation does it.
        if (m !== n) setM(n);
        useEffect(() => { active++; return () => { active--; }; }, [n, m]);
        return <i id="m">{m}</i>;
      }
      function App() {
        const [n, setN] = useState(0);
        return <div><button id="bump" onClick={() => setN((v) => v + 1)}>bump</button><Ticker n={n} /></div>;
      }
      createRoot(document.getElementById('root')).render(<App />);
      setInterval(function () { document.getElementById('seen').textContent = 'active ' + active; }, 20);
    `);
    await shows('#seen', 'active 1');
    q('#bump')!.click();
    await shows('#m', '1');
    q('#bump')!.click();
    await shows('#m', '2');
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(q('#seen')!.textContent).toBe('active 1');
    handle.dispose();
  });

  it('runs for an effect replaced just before its component is unmounted', async () => {
    const { handle, q, shows } = await open(`
      import { useState, useEffect } from 'react';
      import { createRoot } from 'react-dom/client';
      var active = 0;
      function Child({ hide }) {
        const [v, setV] = useState(0);
        useEffect(() => { active++; return () => { active--; }; }, [v]);
        return <button id="go" onClick={() => { setV((x) => x + 1); hide(); }}>go</button>;
      }
      function App() {
        const [shown, setShown] = useState(true);
        return <div>{shown ? <Child hide={() => setShown(false)} /> : <b id="gone">gone</b>}</div>;
      }
      createRoot(document.getElementById('root')).render(<App />);
      setInterval(function () { document.getElementById('seen').textContent = 'active ' + active; }, 20);
    `);
    await shows('#seen', 'active 1');
    q('#go')!.click();
    await shows('#gone', 'gone');
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(q('#seen')!.textContent).toBe('active 0');
    handle.dispose();
  });
});

describe('an update that changes little', () => {
  it('leaves the elements it does not change where they are (all but the last of a group were moved)', async () => {
    const { handle, said, q, shows, settle } = await open(`
      import { useState } from 'react';
      import { createRoot } from 'react-dom/client';
      function Pair({ n }) { return (<><i>{'a' + n}</i><i>{'b' + n}</i><i>{'c' + n}</i></>); }
      function App() {
        const [value, setValue] = useState('');
        return (<div id="app">
          <input id="field" value={value} onChange={(e) => setValue(e.target.value)} />
          <b id="value">{value}</b>
          <section id="group">{[1, 2, 3].map((n) => <Pair key={n} n={n} />)}<Pair n={4} /></section>
        </div>);
      }
      createRoot(document.getElementById('root')).render(<App />);
    `);
    await shows('#group', 'a1b1c1a2b2c2a3b3c3a4b4c4');
    const moved: string[] = [];
    const watch = new MutationObserver((records) => {
      for (const record of records) for (const node of [...record.addedNodes, ...record.removedNodes]) if (node.nodeType === 1) moved.push(node.textContent ?? '');
    });
    watch.observe(q('#app')!, { childList: true, subtree: true });
    const field = q<HTMLInputElement>('#field')!;
    field.value = 'x';
    field.dispatchEvent(new Event('input', { bubbles: true }));
    await shows('#value', 'x');
    await settle();
    expect(moved).toEqual([]);
    expect(q('#field')).toBe(field);
    expect(said.filter((line) => line.startsWith('failed') || line.startsWith('error'))).toEqual([]);
    watch.disconnect();
    handle.dispose();
  });

  it('keeps the elements after a child that comes and goes (they were made anew, and a field lost its focus)', async () => {
    const { handle, q, shows } = await open(`
      import { useState } from 'react';
      import { createRoot } from 'react-dom/client';
      function App() {
        const [value, setValue] = useState('');
        return (<div>
          {value === 'x' && <p id="wrong">wrong</p>}
          <label id="label"><input id="field" value={value} onChange={(e) => setValue(e.target.value)} /></label>
          {value ? <em>typed</em> : null}
          <b id="value">{value}</b>
        </div>);
      }
      createRoot(document.getElementById('root')).render(<App />);
    `);
    await shows('#value', '');
    const field = q<HTMLInputElement>('#field')!;
    const after = q('#value')!;
    for (const value of ['x', 'xy', '', 'x']) {
      field.value = value;
      field.dispatchEvent(new Event('input', { bubbles: true }));
      await shows('#value', value);
      expect(q('#wrong') !== null).toBe(value === 'x');
      expect(q('#field')).toBe(field);
      expect(q('#value')).toBe(after);
    }
    handle.dispose();
  });

  it('leaves a ref on the element now in the page when it goes from one place to another (it was left null)', async () => {
    const { handle, q, shows } = await open(`
      import { useCallback, useEffect, useRef, useState } from 'react';
      import { createRoot } from 'react-dom/client';
      const calls = [];
      function App() {
        const [step, setStep] = useState(0);
        const [seen, setSeen] = useState('');
        const plain = useRef(null);
        const kept = useRef(null);
        const left = useRef(null);
        const right = useRef(null);
        const called = useCallback((el) => { calls.push(el ? el.id : '-'); kept.current = el; }, []);
        const name = (ref) => (ref.current ? ref.current.id : 'null');
        useEffect(() => { setSeen([step, name(plain), name(kept), name(left), name(right)].join(' ')); }, [step]);
        const first = step % 2 === 0;
        return (<div>
          {first ? <i id="one" ref={plain} /> : null}
          {first ? null : <u id="two" ref={plain} />}
          {first ? <i id="three" ref={called} /> : null}
          {first ? null : <u id="four" ref={called} />}
          <s id="five" ref={first ? left : right} />
          <s id="six" ref={first ? right : left} />
          <button id="next" onClick={() => setStep((n) => n + 1)}>Next</button>
          <b id="seen-refs">{seen}</b>
          <b id="calls">{seen && calls.join('')}</b>
        </div>);
      }
      createRoot(document.getElementById('root')).render(<App />);
    `);
    await shows('#seen-refs', '0 one three five six');
    q<HTMLButtonElement>('#next')!.click();
    await shows('#seen-refs', '1 two four six five');
    // Taken off the old element before it is put on the new one, as React does.
    expect(q('#calls')!.textContent).toBe('three-four');
    q<HTMLButtonElement>('#next')!.click();
    await shows('#seen-refs', '2 one three five six');
    expect(q('#calls')!.textContent).toBe('three-four-three');
    handle.dispose();
  });

  it('keeps lists side by side apart when they use the same keys (one took over the other’s rows)', async () => {
    const { handle, q, shows } = await open(`
      import { useState } from 'react';
      import { createRoot } from 'react-dom/client';
      function Row({ id, list }) {
        const [n, setN] = useState(0);
        return <button id={list + id} onClick={() => setN((v) => v + 1)}>{list + id + ':' + n}</button>;
      }
      function App() {
        const [ins, setIns] = useState([1, 2]);
        const [outs, setOuts] = useState([1, 2]);
        return (<div>
          <p id="rows">{ins.map((id) => <Row key={id} id={id} list="in" />)}{outs.map((id) => <Row key={id} id={id} list="out" />)}</p>
          <button id="less" onClick={() => setIns([2])}>Less</button>
          <button id="more" onClick={() => setOuts([3, 1, 2])}>More</button>
        </div>);
      }
      createRoot(document.getElementById('root')).render(<App />);
    `);
    await shows('#rows', 'in1:0in2:0out1:0out2:0');
    q<HTMLButtonElement>('#in2')!.click();
    q<HTMLButtonElement>('#out1')!.click();
    await shows('#rows', 'in1:0in2:1out1:1out2:0');
    const kept = [q('#in2'), q('#out1'), q('#out2')];
    q<HTMLButtonElement>('#less')!.click();
    await shows('#rows', 'in2:1out1:1out2:0');
    q<HTMLButtonElement>('#more')!.click();
    await shows('#rows', 'in2:1out3:0out1:1out2:0');
    expect([q('#in2'), q('#out1'), q('#out2')]).toEqual(kept);
    expect([q('#in2') === kept[0], q('#out1') === kept[1], q('#out2') === kept[2]]).toEqual([true, true, true]);
    handle.dispose();
  });

  it('leaves what follows a list alone when the list grows or shrinks (a field after it was made anew)', async () => {
    const { handle, q, shows } = await open(`
      import { useState } from 'react';
      import { createRoot } from 'react-dom/client';
      function App() {
        const [items, setItems] = useState(['a', '', 'b']);
        return (<div>
          <b id="count">{items.length}</b>
          {items.map((item) => (item ? <i>{item}</i> : null))}
          <input id="after" />
          <button id="grow" onClick={() => setItems(['a', '', 'b', '', 'c'])}>Grow</button>
          <button id="shrink" onClick={() => setItems([''])}>Shrink</button>
        </div>);
      }
      createRoot(document.getElementById('root')).render(<App />);
    `);
    await shows('#count', '3');
    const field = q<HTMLInputElement>('#after')!;
    field.value = 'typed';
    q<HTMLButtonElement>('#grow')!.click();
    await shows('#count', '5');
    expect(q('#after') === field).toBe(true);
    expect(handle.shadowRoot.querySelector('div')!.textContent).toContain('5abcGrow');
    q<HTMLButtonElement>('#shrink')!.click();
    await shows('#count', '1');
    expect(q('#after') === field).toBe(true);
    handle.dispose();
  });

  it('starts a component’s only child again when its key changes (it kept what was typed for the last one)', async () => {
    const { handle, q, shows } = await open(`
      import { useState } from 'react';
      import { createRoot } from 'react-dom/client';
      function Form({ id }) {
        const [first] = useState(id);
        return <p id="form">{'started for ' + first + ', shows ' + id}</p>;
      }
      function Pick({ id }) { return <Form key={id} id={id} />; }
      function App() {
        const [id, setId] = useState(1);
        return <div><b>before</b><Pick id={id} /><i>after</i><button id="next" onClick={() => setId((v) => v + 1)}>Next</button></div>;
      }
      createRoot(document.getElementById('root')).render(<App />);
    `);
    await shows('#form', 'started for 1, shows 1');
    q<HTMLButtonElement>('#next')!.click();
    await shows('#form', 'started for 2, shows 2');
    expect(handle.shadowRoot.querySelector('div')!.textContent).toContain('beforestarted for 2, shows 2after');
    handle.dispose();
  });

  it('writes React’s names for SVG attributes as SVG has them (strokeWidth did nothing)', async () => {
    const { handle, q, shows } = await open(`
      import { useState } from 'react';
      import { createRoot } from 'react-dom/client';
      function App() {
        const [n, setN] = useState(1);
        return (<div>
          <svg viewBox="0 0 20 10" preserveAspectRatio="none">
            <clipPath id="cut" clipPathUnits="userSpaceOnUse"><rect width="20" height="10" /></clipPath>
            <g clipPath="url(#cut)">
              <line id="line" x1="0" x2="20" strokeWidth={n} strokeDasharray={n === 1 ? '2 1' : undefined} stroke-linecap="round" vectorEffect="non-scaling-stroke" />
              <text id="words" textAnchor="middle" fontSize="4">hello</text>
            </g>
          </svg>
          <b id="count">{n}</b>
          <button id="next" onClick={() => setN((v) => v + 1)}>Next</button>
        </div>);
      }
      createRoot(document.getElementById('root')).render(<App />);
    `);
    const said = (selector: string) => Object.fromEntries([...q<Element>(selector)!.attributes].filter((a) => !/^(id|data-)/.test(a.name)).map((a) => [a.name, a.value]));
    await shows('#count', '1');
    expect(said('#line')).toEqual({ x1: '0', x2: '20', 'stroke-width': '1', 'stroke-dasharray': '2 1', 'stroke-linecap': 'round', 'vector-effect': 'non-scaling-stroke' });
    expect(said('#words')).toEqual({ 'text-anchor': 'middle', 'font-size': '4' });
    expect(said('g')).toEqual({ 'clip-path': 'url("#cut")' });
    // Names SVG itself writes with capitals stay as they are.
    expect(said('svg')).toEqual({ viewBox: '0 0 20 10', preserveAspectRatio: 'none' });
    expect(said('#cut')).toEqual({ clipPathUnits: 'userSpaceOnUse' });
    q<HTMLButtonElement>('#next')!.click();
    await shows('#count', '2');
    expect(said('#line')).toEqual({ x1: '0', x2: '20', 'stroke-width': '2', 'stroke-linecap': 'round', 'vector-effect': 'non-scaling-stroke' });
    handle.dispose();
  });

  it('writes true and false in words where React does (a ticked box was read out as unticked)', async () => {
    const { handle, q, shows } = await open(`
      import { useState } from 'react';
      import { createRoot } from 'react-dom/client';
      function App() {
        const [on, setOn] = useState(true);
        return (<div>
          <button id="box" role="checkbox" aria-checked={on} aria-label={on ? 'Seen' : undefined} data-on={on} draggable={on} hidden={false}>Box</button>
          <p id="words" contentEditable={on} spellCheck={false} aria-hidden={null}>words</p>
          <button id="off" disabled={on} title="t">Off</button>
          <b id="state">{on ? 'on' : 'off'}</b>
          <button id="flip" onClick={() => setOn((v) => !v)}>Flip</button>
        </div>);
      }
      createRoot(document.getElementById('root')).render(<App />);
    `);
    const said = (selector: string) => Object.fromEntries([...q<Element>(selector)!.attributes].filter((a) => !/^(id|data-softn)/.test(a.name)).map((a) => [a.name.toLowerCase(), a.value]));
    await shows('#state', 'on');
    expect(said('#box')).toEqual({ role: 'checkbox', 'aria-checked': 'true', 'aria-label': 'Seen', 'data-on': 'true', draggable: 'true' });
    expect(said('#words')).toEqual({ contenteditable: 'true', spellcheck: 'false' });
    // Those that are simply there or not stay so.
    expect(said('#off')).toEqual({ disabled: '', title: 't' });
    q<HTMLButtonElement>('#flip')!.click();
    await shows('#state', 'off');
    expect(said('#box')).toEqual({ role: 'checkbox', 'aria-checked': 'false', 'data-on': 'false', draggable: 'false' });
    expect(said('#words')).toEqual({ contenteditable: 'false', spellcheck: 'false' });
    expect(said('#off')).toEqual({ title: 't' });
    handle.dispose();
  });

  it('counts and gives out children as React does', async () => {
    const { handle, shows } = await open(`
      import { Children } from 'react';
      import { createRoot } from 'react-dom/client';
      function Kids({ children }) {
        const seen = [];
        Children.forEach(children, (child, i) => seen.push(i + (child ? child.type : '-')));
        const kept = Children.map(children, (child) => child && child.type);
        return <p id="kids">{[Children.count(children), Children.toArray(children).length, seen.join(''), kept.join('')].join(' ')}</p>;
      }
      createRoot(document.getElementById('root')).render(<Kids>{false}<a>1</a>{null}<b>2</b></Kids>);
    `);
    await shows('#kids', '4 2 0-1a2-3b ab');
    handle.dispose();
  });
});
