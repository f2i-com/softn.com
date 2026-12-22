/**
 * What fields, elements and events say of themselves in the document a page's code is given,
 * as a browser's do.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { ZippWasmAdapter } from '../src/runtime/zipp-wasm-adapter';
import { shellPrelude } from '../src/document-shell/shell-source';

let engine: ZippWasmAdapter | null = null;
afterEach(() => {
  engine?.dispose();
  engine = null;
});

/** Runs a function's body in a page of its own, and answers what it returns. */
async function ask(body: string): Promise<unknown> {
  engine = await ZippWasmAdapter.create();
  await engine.initializeScript(`${shellPrelude(JSON.stringify({ next: 2, body: [] }))}\nfunction asked() { var make = function (tag, type) { var el = document.createElement(tag); if (type) el.type = type; return el; }; ${body} }`);
  return engine.callFunction('asked', []);
}

describe('a field of a date or a time', () => {
  it('is empty where no such day, month, week or minute is', async () => {
    expect(await ask(`
      var read = function (type, value) { var el = make('input', type); el.value = value; return el.value; };
      return [read('date', '2023-02-29'), read('date', '2024-02-29'), read('date', '2024-2-3'), read('month', '2024-13'), read('month', '2024-12'),
        read('week', '2021-W53'), read('week', '2020-W53'), read('time', '24:00'), read('time', '23:59:59'), read('datetime-local', '2024-04-31T10:00')].join('|');
    `)).toBe('|2024-02-29|||2024-12||2020-W53||23:59:59|');
  });

  const FIELD = `var field = function (type, value, given) { var el = make('input', type); for (var name in given) el.setAttribute(name, given[name]); el.value = value; return el; };
    var written = function (type, by, value) { var el = field(type, ''); el[by] = value; return el.value; };`;

  // The answers are Chromium's.
  it('counts a month by the months since 1970, and a week by its Monday', async () => {
    expect(await ask(`${FIELD}
      return [field('month', '2024-03').valueAsNumber, field('month', '1969-12').valueAsNumber, field('month', '0001-01').valueAsNumber,
        written('month', 'valueAsNumber', 651), written('month', 'valueAsNumber', -1), field('month', '2024-03').valueAsDate.toISOString().slice(0, 10),
        field('week', '2024-W09').valueAsNumber, field('week', '1970-W01').valueAsNumber, field('week', '2020-W53').valueAsDate.toISOString().slice(0, 10),
        written('week', 'valueAsNumber', 1708905600000)].join('|');
    `)).toBe('650|-1|-23628|2024-04|1969-12|2024-03-01|1708905600000|-259200000|2020-12-28|2024-W09');
  });

  it('writes the ISO week a day is in, whose year may be another', async () => {
    expect(await ask(`${FIELD}
      return ['2024-12-30', '2025-12-29T12:30Z', '2021-01-03', '2021-01-04', '2016-01-03T23:59:59.999Z', '1969-06-15'].map(function (day) { return written('week', 'valueAsDate', new Date(day)); }).join('|');
    `)).toBe('2025-W01|2026-W01|2020-W53|2021-W01|2015-W53|1969-W24');
  });

  it('writes a time with its seconds, and refuses a date or a number where its kind has none', async () => {
    expect(await ask(`${FIELD}
      var refused = function (type, by, value) { try { written(type, by, value); return 'taken'; } catch (error) { return error.name; } };
      return [written('time', 'valueAsNumber', 3723456), written('time', 'valueAsNumber', 37200000), written('datetime-local', 'valueAsNumber', 1720174830000), field('datetime-local', '2024-07-05T10:20:30').valueAsNumber,
        String(field('datetime-local', '2024-07-05T10:20').valueAsDate), refused('datetime-local', 'valueAsDate', new Date(0)), refused('text', 'valueAsNumber', 5), refused('number', 'valueAsDate', new Date(0)), refused('date', 'valueAsNumber', Infinity),
        String(field('text', '5').valueAsNumber), written('date', 'valueAsDate', new Date(NaN)), written('date', 'valueAsNumber', NaN)].join('|');
    `)).toBe('01:02:03.456|10:20|2024-07-05T10:20:30|1720174830000|null|InvalidStateError|InvalidStateError|InvalidStateError|TypeError|NaN||');
  });

  it('is held to its least, its most and its step in each kind', async () => {
    expect(await ask(`${FIELD}
      var says = function (type, given, value) { var v = field(type, value, given).validity; return v.rangeUnderflow ? 'under' : v.rangeOverflow ? 'over' : v.stepMismatch ? 'step' : 'fits'; };
      return [says('week', { min: '2024-W10' }, '2024-W09'), says('week', { max: '2024-W20' }, '2024-W21'), says('week', { min: '2024-W10', step: '2' }, '2024-W11'), says('week', { min: '2024-W10', step: '2' }, '2024-W12'),
        says('month', { step: '3' }, '2024-05'), says('month', { step: '3' }, '2024-04'), says('time', {}, '10:20:30'), says('time', { step: '1' }, '10:20:30'),
        says('time', { min: '22:00', max: '06:00' }, '23:00'), says('time', { min: '22:00', max: '06:00' }, '12:00'), says('number', { min: '1', step: '0.1' }, '1.3')].join();
    `)).toBe('under,over,step,fits,step,fits,step,fits,fits,under,fits');
  });

  it('stands somewhere between its ends when it is a range', async () => {
    expect(await ask(`${FIELD} var range = { min: '10', max: '20', step: '3' };
      return [field('range', '').value, field('range', '14', range).value, field('range', '25', range).value, field('range', '5', range).value].join();`)).toBe('50,13,19,10');
  });
});

describe('a property that is an attribute', () => {
  it('is told to the page when it is set', async () => {
    expect(await ask(`
      var card = make('p');
      card.draggable = true; card.contentEditable = 'plaintext-only'; card.slot = 's'; card.ariaLabel = 'q';
      var field = make('input');
      field.maxLength = 4; field.inputMode = 'numeric';
      return [card.outerHTML, field.outerHTML, card.isContentEditable, field.minLength, make('img').draggable, make('p').contentEditable, make('textarea').type].join('|');
    `)).toBe('<p draggable="true" contenteditable="plaintext-only" slot="s" aria-label="q"></p>|<input maxlength="4" inputmode="numeric">|true|-1|true|inherit|textarea');
  });

  it('refuses a contentEditable that is none, and lets go of one with inherit', async () => {
    expect(await ask(`
      var el = make('p'); var said = '';
      try { el.contentEditable = 'yes'; } catch (error) { said = error.name; }
      el.contentEditable = 'true'; el.contentEditable = 'inherit';
      return said + el.outerHTML;
    `)).toBe('SyntaxError<p></p>');
  });
});

describe('a select', () => {
  it('takes an option where it is put, and lets go of the one named', async () => {
    expect(await ask(`
      var el = make('select');
      ['b', 'c', 'a'].forEach(function (name, i) { var option = make('option'); option.textContent = name; el.add(option, i === 2 ? 0 : null); });
      el.remove(1); el.remove(9);
      return el.innerHTML;
    `)).toBe('<option>a</option><option>c</option>');
  });

  // Its choice, as Chromium has it: the option's own, not that of a place in the list.
  const SELECT = `var add = function (s, names) { names.split('').forEach(function (name) { var o = make('option'); o.value = name; s.appendChild(o); }); return s; };
    var says = function (s) { return s.value + s.selectedIndex; };`;

  it('keeps the option chosen when others come and go before it', async () => {
    expect(await ask(`${SELECT}
      var chosen = add(make('select'), 'abc'); chosen.value = 'b';
      var said = [says(chosen)];
      chosen.insertBefore(add(make('select'), 'z').firstChild, chosen.firstChild); said.push(says(chosen));
      chosen.removeChild(chosen.firstChild); chosen.removeChild(chosen.firstChild); said.push(says(chosen));
      var first = add(make('select'), 'ab'); first.insertBefore(add(make('select'), 'z').firstChild, first.firstChild); said.push(says(first));
      return said.join();
    `)).toBe('b1,b2,b0,a1');
  });

  it('goes back to the first that can be chosen when the one chosen goes, or there was none', async () => {
    expect(await ask(`${SELECT}
      var gone = add(make('select'), 'abc'); gone.value = 'c'; gone.removeChild(gone.lastChild);
      var swapped = add(make('select'), 'ab'); swapped.value = 'b'; swapped.innerHTML = ''; add(swapped, 'xy');
      var early = make('select'); early.value = 'b'; add(early, 'ab');
      var none = add(make('select'), 'ab'); none.value = 'q'; var before = says(none); add(none, 'c');
      var hint = make('select'); hint.innerHTML = '<option value="" disabled>Pick</option><optgroup disabled><option>x</option></optgroup><option>b</option>';
      var long = make('select'); long.size = 3; add(long, 'ab');
      return [says(gone), says(swapped), says(early), before, says(none), says(hint), says(long)].join();
    `)).toBe('a0,x0,a0,-1,a0,b2,-1');
  });

  it('takes an option chosen before it is in the select, and the last of two marked', async () => {
    expect(await ask(`${SELECT}
      var s = add(make('select'), 'ab'); var o = make('option'); o.value = 'c'; o.selected = true; s.appendChild(o); add(s, 'd');
      var marked = make('select'); marked.innerHTML = '<option selected>a</option><option selected>b</option><option>c</option>';
      var many = add(make('select'), 'abc'); many.multiple = true; many.options[1].selected = many.options[2].selected = true; many.removeChild(many.firstChild);
      return [says(s), says(marked), many.selectedOptions.length, says(many)].join();
    `)).toBe('c2,b1,2,b0');
  });

  it('has a list of options that may be written to', async () => {
    expect(await ask(`${SELECT}
      var s = add(make('select'), 'abc'); var list = s.options;
      list.length = 0; list[list.length] = add(make('select'), 'x').firstChild; list.add(add(make('select'), 'y').firstChild); list.selectedIndex = 1;
      var said = [says(s), list.length, list === s.options]; list.remove(0); s.length = 3;
      return said.concat(says(s), s.length, list.item(0).value).join();
    `)).toBe('y1,2,true,y0,3,y');
  });

  it('tells the page a choice after the options it is of, and again when they are others at the same place', async () => {
    engine = await ZippWasmAdapter.create();
    await engine.initializeScript(`${shellPrelude(JSON.stringify({ next: 2, body: [] }))}
      function told() { return JSON.stringify(__softnShell.take().filter(function (op) { return op[0] === 'c' || op[0] === 'p'; }).map(function (op) { return op[0] === 'c' ? 'children' : op[2] + ' ' + op[3]; })); }
      var s = document.createElement('select');
      function fill(names) { while (s.firstChild) s.removeChild(s.firstChild); names.split('').forEach(function (name) { var o = document.createElement('option'); o.value = name; s.appendChild(o); }); }
      function start() { document.body.appendChild(s); s.value = 'b'; fill('ab'); s.value = 'b'; return told(); }
      function swap() { fill('xy'); if (s.selectedIndex !== 1) s.selectedIndex = 1; return told(); }
      function more() { var o = document.createElement('option'); o.value = 'z'; s.appendChild(o); return told(); }`);
    const ends = (said: unknown) => (JSON.parse(String(said)) as string[]).slice(-2);
    expect(ends(engine.callFunction('start', []))).toEqual(['children', 'selectedIndex 1']);
    expect(ends(engine.callFunction('swap', []))).toEqual(['children', 'selectedIndex 1']);
    // Nothing where the page already shows it: a choice the person is making is not taken from them.
    expect(JSON.parse(String(engine.callFunction('more', [])))).not.toContain('selectedIndex 1');
  });
});

describe('an event of the pointer', () => {
  it('is a mouse’s, says which keys were held, and where it was', async () => {
    expect(await ask(`
      var e = new PointerEvent('pointerdown', { clientX: 3, clientY: 4, shiftKey: true });
      return [e instanceof MouseEvent, e.x, e.y, e.getModifierState('Shift'), e.getModifierState('Control'), new DragEvent('drop') instanceof MouseEvent].join();
    `)).toBe('true,3,4,true,false,true');
  });

  it('carries what is dragged under the old names of its kinds as under the new', async () => {
    expect(await ask(`var data = new DataTransfer(); data.setData('Text', 'a'); return data.getData('text/plain') + data.types.join();`)).toBe('atext/plain');
  });
});
