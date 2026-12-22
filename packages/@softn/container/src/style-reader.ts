/**
 * The stylesheets of an app, read in the Worker for its getComputedStyle.
 *
 * The app's document is on the app's side, and so is the question which selector fits which of
 * its elements (guest-web-extras.ts, STYLES). Everything else is here: the sheets' text read as
 * CSS, what comes before what, what the window makes of an @media, and what a value comes to
 * (style-values.ts). It runs where the browser's own engine runs it, a hundred times as fast.
 *
 * What cannot be known here is said to be not known, and never taken for what it is by itself:
 * a sheet of another site, a rule under @container, a selector of the pointer's. A declaration
 * is therefore one of three: it holds, it does not, or it may.
 */
import { FLOWED, PROPS, SHORT, isProperty, lineHeight, partsOf, plainName, splitCss, workOut } from './style-values';
import type { PageFacts, PageSheet, PageStyle } from './types';

// ---- Rules ----

interface Condition { kind: string; text: string; up: Condition | null }
interface Rule {
  selector: string;
  body: string;
  when: Condition | null;
  layer: string;
  /** Which of its sheet's it is. */
  at: number;
  selectors?: Selector[] | null;
}
interface Declared { rule: Rule; name: string; text: string; important: boolean; line: number; got?: Map<string, Said> }
/** What a declaration says of one property: a value, or a text to be worked out with what it needs (`n`). */
interface Said { v?: string; t?: string; n?: string; name?: string }
interface Selector {
  /** What an element is asked whether it matches; its marks are filled in by what is known (textOf). */
  text: string;
  /** What its last part names: a class, an id, a tag; '' for none of them. */
  keys: string[];
  /** Whether the key is all there is to it. */
  alone: boolean;
  /** The pseudo-element it is of. */
  part: string;
  weight: number;
  /** The kinds of marks in it: H hovered, A held down, F focused by the keyboard, U not known here. */
  marks: string;
  /** Whether H is said of the element itself and of nothing around it. */
  self: boolean;
  /** Whether it goes by where among its siblings an element is (1), or one around it (2). */
  placed: 0 | 1 | 2;
  /** Whether the page may refuse the rule for this selector. */
  doubt: boolean;
}

const SPACE = /[\t\n\f\r ]/;
/** The end of the string, comment or bracket that opens at `i`, one past it. */
function skip(text: string, i: number): number {
  const c = text[i];
  if (c === '\\') return i + 2;
  if (c === '"' || c === "'") {
    for (i++; i < text.length && text[i] !== c; i++) {
      if (text[i] === '\\') i++;
      else if (text[i] === '\n') return i;
    }
    return i + 1;
  }
  if (c === '(' || c === '[' || c === '{') {
    const close = c === '(' ? ')' : c === '[' ? ']' : '}';
    if (c === '(' && /url$/i.test(text.slice(Math.max(0, i - 3), i)) && !/^\(\s*["']/.test(text.slice(i, i + 40))) {
      for (; i < text.length && text[i] !== ')'; i++) if (text[i] === '\\') i++;
      return i + 1;
    }
    for (i++; i < text.length && text[i] !== close;) i = skip(text, i);
    return i + 1;
  }
  return i + 1;
}

const withoutComments = (css: string): string =>
  !css.includes('/*') ? css : css.replace(/"(?:[^"\\\n]|\\[\s\S])*"|'(?:[^'\\\n]|\\[\s\S])*'|url\((?!\s*["'])(?:[^)\\]|\\[\s\S])*\)|\/\*[\s\S]*?(?:\*\/|$)/gi, (all) => (all.startsWith('/*') ? '' : all));

interface Imported { href: string; layer: string | null; when: string; supports: string }

/** One text of CSS, read. */
class Chunk {
  readonly rules: Rule[] = [];
  readonly layers: Array<{ name: string; when: Condition | null }> = [];
  readonly imports: Imported[] = [];
  readonly frames: Array<{ name: string; body: string; when: Condition | null }> = [];
  readonly typed: Array<{ name: string; body: string; when: Condition | null }> = [];
  /** Whether it ends where a rule does: what comes after it is read by itself. */
  whole = true;
  /** Whether it has nothing but what may stand before an @import. */
  leading = true;
  private names: Map<string, Declared[]> | null = null;
  private readonly found = new Map<string, Map<string, Entry[]>>();

  constructor(readonly text: string, private readonly newLayer: () => string) {
    this.read(withoutComments(text), null, '', null, 0);
  }

  private read(css: string, when: Condition | null, layer: string, parent: string | null, depth: number): void {
    if (depth > 32) return;
    let plain = '';
    const rule = (selector: string, body: string) => { if (body.trim() !== '') this.rules.push({ selector, body, when, layer, at: this.rules.length }); };
    const flush = () => { if (parent !== null) rule(parent, plain); plain = ''; };
    const top = depth === 0;
    let i = 0;
    while (i < css.length) {
      const from = i;
      while (i < css.length && css[i] !== ';' && css[i] !== '{' && !(top && css[i] === '}')) i = skip(css, i);
      let head = css.slice(from, i);
      if (i >= css.length) {
        if (parent !== null) plain += head;
        else if (top && head.replace(/<!--|-->/g, '').trim() !== '') this.whole = false;
        break;
      }
      if (css[i] === '}') { i++; this.leading = false; continue; }
      if (css[i] === ';') {
        i++;
        const at = /^\s*@([\w-]+)\s*([\s\S]*)$/.exec(head);
        if (!at) { if (parent !== null) plain += `${head};`; else this.leading = false; continue; }
        const word = at[1].toLowerCase();
        if (word === 'layer') for (const name of at[2].split(',')) this.named(layer, name.trim(), when);
        else if (word === 'import' && top && this.leading) this.import(at[2].trim());
        else if (word !== 'charset') this.leading = this.leading && word === 'import';
        continue;
      }
      // A custom property's value may be in braces of its own.
      if (parent !== null && /^\s*--[\w-]+\s*:/.test(head)) {
        while (i < css.length && css[i] !== ';') i = skip(css, i);
        plain += `${css.slice(from, i++)};`;
        continue;
      }
      const end = skip(css, i);
      if (top && (end > css.length || css[end - 1] !== '}')) this.whole = false;
      const body = css.slice(i + 1, Math.min(end, css.length + 1) - 1);
      i = end;
      this.leading = false;
      head = head.replace(/<!--|-->/g, '').trim();
      flush();
      if (head[0] !== '@') {
        const selector = parent === null ? head : nested(parent, head);
        if (selector === '') continue;
        if (!body.includes('{')) rule(selector, body);
        else this.read(body, when, layer, selector, depth + 1);
        continue;
      }
      const at = /^@([\w-]+)\s*([\s\S]*)$/.exec(head);
      if (!at) continue;
      const word = at[1].toLowerCase();
      const text = at[2].trim();
      if (word === 'media' || word === 'supports' || word === 'container' || word === 'scope') {
        this.read(body, { kind: word, text, up: when }, layer, word === 'scope' ? null : parent, depth + 1);
      } else if (word === 'layer') {
        this.read(body, when, this.named(layer, text === '' ? this.newLayer() : text, when), parent, depth + 1);
      } else if (/^(?:-webkit-)?keyframes$/.test(word)) {
        this.frames.push({ name: text.replace(/^(["'])([\s\S]*)\1$/, '$2'), body, when });
      } else if (word === 'property') this.typed.push({ name: text, body, when });
    }
    flush();
  }

  /** A layer's whole name, those it is in written down before it. */
  private named(inside: string, name: string, when: Condition | null): string {
    let whole = inside;
    for (const part of name.split('.')) {
      whole = whole ? `${whole}.${part.trim()}` : part.trim();
      this.layers.push({ name: whole, when });
    }
    return whole;
  }

  private import(text: string): void {
    const m = /^(?:url\(\s*(?:"([^"]*)"|'([^']*)'|([^)"']*))\s*\)|"([^"]*)"|'([^']*)')\s*([\s\S]*)$/i.exec(text);
    if (!m) return;
    let rest = m[6];
    let layer: string | null = null;
    let supports = '';
    const layered = /^layer(?:\(([^)]*)\))?(?=\s|$)\s*/i.exec(rest);
    if (layered) { layer = layered[1]?.trim() ?? this.newLayer(); rest = rest.slice(layered[0].length); this.named('', layer, null); }
    if (/^supports\(/i.test(rest)) { const end = skip(rest, 8); supports = rest.slice(9, end - 1); rest = rest.slice(end).trim(); }
    this.imports.push({ href: (m[1] ?? m[2] ?? m[3] ?? m[4] ?? m[5] ?? '').trim(), layer, when: rest, supports });
  }

  private declared(): Map<string, Declared[]> {
    if (this.names) return this.names;
    const names = this.names = new Map<string, Declared[]>();
    for (const rule of this.rules) {
      splitCss(rule.body, ';').forEach((line, at) => {
        const said = declaration(line);
        if (!said) return;
        const list = names.get(said.name);
        const one: Declared = { rule, ...said, line: at };
        if (list) list.push(one);
        else names.set(said.name, [one]);
      });
    }
    return names;
  }

  /** The names it declares anything of. */
  declares(): Iterable<string> { return this.declared().keys(); }

  /** What it declares of one property, by what the selectors end in. */
  entries(prop: string): Map<string, Entry[]> {
    let by = this.found.get(prop);
    if (by) return by;
    this.found.set(prop, by = new Map());
    const names = this.declared();
    if (names.size === 0) return by;
    for (const name of namesSetting(prop)) {
      for (const declared of names.get(name) ?? []) {
        for (const selector of selectorsOf(declared.rule) ?? []) {
          const entry: Entry = { declared, selector };
          for (const key of selector.keys) {
            const list = by.get(key);
            if (list) list.push(entry);
            else by.set(key, [entry]);
          }
        }
      }
    }
    return by;
  }
}

interface Entry { declared: Declared; selector: Selector }

/** `name: value !important`, or null. */
function declaration(line: string): { name: string; text: string; important: boolean } | null {
  const m = /^\s*(--[^\s:]+|-?[a-z_*][\w-]*)\s*:([\s\S]*)$/i.exec(line);
  if (!m) return null;
  const custom = m[1].startsWith('--');
  let text = m[2].trim();
  const important = /!\s*important$/i.test(text);
  if (important) text = text.replace(/\s*!\s*important$/i, '');
  if (!custom && (text === '' || text.includes('!'))) return null;
  return { name: custom ? unescapeCss(m[1]) : plainName(m[1].toLowerCase()), text, important };
}

/** The names a property may be set by: its own, each shorthand of it, `all`, and the names that go by the way a line runs. */
const settingNames = new Map<string, string[]>();
function namesSetting(prop: string): string[] {
  let names = settingNames.get(prop);
  if (names) return names;
  names = [prop];
  if (!prop.startsWith('--')) {
    for (const short of Object.keys(SHORT)) if (SHORT[short].includes(prop)) names.push(short);
    for (const flowed of Object.keys(FLOWED)) if (FLOWED[flowed] === prop || (SHORT[FLOWED[flowed]]?.includes(prop) ?? false)) names.push(flowed);
    if (prop !== 'direction') names.push('all');
  }
  if (settingNames.size > 4000) settingNames.clear();
  settingNames.set(prop, names);
  return names;
}

const KEYWORD = /^(?:inherit|initial|unset|revert|revert-layer)$/i;

/** What a declaration says of one property; null where the page leaves the declaration out. */
const LEFT_OUT: Said = { n: '-' };
function saysOf(declared: Declared, prop: string, facts: PageFacts | null, resolve: (address: string) => string | null): Said {
  const got = declared.got ??= new Map();
  let said = got.get(prop);
  if (!said) {
    said = readSaid(declared.name, prop, declared.text, resolve);
    if (/[urv]/.test(said.n ?? '')) said = { ...said };
    got.set(prop, said);
  }
  // By the window's size, which may be another the next time.
  if (said.n === 'v' && facts) return worked(said.name!, prop, said.t!, { ...windowOf(facts) }, resolve) ?? LEFT_OUT;
  return said;
}

const windowOf = (facts: PageFacts) => ({ vw: facts.box[0] / 100, vh: facts.box[1] / 100, ratio: facts.ratio });

/** `t` is kept for what a value is worked out from later; `x` stands for one that is not known. */
function readSaid(name: string, prop: string, text: string, resolve: (address: string) => string | null): Said {
  if (prop.startsWith('--')) return KEYWORD.test(text) ? { t: text.toLowerCase(), n: 'k' } : /\bvar\(/i.test(text) ? { t: text, n: '$', name } : /\benv\(/i.test(text) ? { n: 'x' } : { v: text };
  if (KEYWORD.test(text)) return { t: text.toLowerCase(), n: 'k' };
  if (name === 'all') return LEFT_OUT;
  if (text === '?') return { n: 'x' };
  if (/\b(?:var|env|attr|if)\(/i.test(text)) return /\b(?:env|attr|if)\(/i.test(text) ? { n: 'x' } : { t: text, n: '$', name };
  return worked(name, prop, text, null, resolve) ?? LEFT_OUT;
}

/** The value of `prop` that `name: text` gives; null for none. */
function worked(name: string, prop: string, text: string, ctx: Parameters<typeof workOut>[2], resolve: (address: string) => string | null): Said | null {
  let plain = FLOWED[name] ?? name;
  let flow = plain !== name;
  if (SHORT[plain]) {
    const parts = partsOf(plain, text);
    if (parts === undefined) return { n: 'x' };
    if (parts === null || parts[prop] === undefined) return parts === null ? null : { n: 'x' };
    if (/-(?:inline|block)\b/.test(plain)) flow = true;
    text = parts[prop];
    plain = prop;
  }
  if (/color$/.test(prop) && /^currentcolor$/i.test(text)) return { v: 'currentcolor', ...(flow ? { n: 'f' } : {}) };
  const done = workOut(prop, text, ctx, resolve);
  if (done === undefined) return { n: 'x' };
  if (done === null) return null;
  if ('needs' in done) return { t: text, n: done.needs + (flow ? 'f' : ''), name: prop };
  // A size by its name is another where the font is of even widths.
  if (prop === 'font-size' && /^[a-z-]+$/i.test(text)) return { v: done.value, n: 'm' };
  return flow ? { v: done.value, n: 'f' } : { v: done.value };
}

// ---- Selectors ----

const unescapeCss = (text: string): string =>
  !text.includes('\\') ? text : text.replace(/\\([0-9a-f]{1,6})[\t\n\f\r ]?|\\([\s\S])/gi, (_, hex: string | undefined, char: string) => (hex ? String.fromCodePoint(Math.min(0x10ffff, parseInt(hex, 16)) || 0xfffd) : char));

/** What the app's document matches by itself (shell-source.ts `matchesPseudo`). */
const KNOWN_PSEUDOS = new Set('first-child last-child only-child first-of-type last-of-type only-of-type nth-child nth-last-child nth-of-type nth-last-of-type checked disabled enabled required optional read-write read-only placeholder-shown default indeterminate valid invalid in-range out-of-range empty root scope focus focus-within link any-link target lang dir modal open'.split(' '));
const PLACED_PSEUDO = /^(?:first|last|only|nth)-|^(?:empty|has)$/;
/** What it knows less of than the page does: a field the person has not touched, an address with a drawing in it. */
const HALF_KNOWN = new Set('valid invalid in-range out-of-range default indeterminate read-only read-write lang dir'.split(' '));
const OLD_ELEMENTS = /^(?:before|after|first-line|first-letter)$/;
const ELEMENTS = /^(?:before|after|first-line|first-letter|marker|placeholder|selection|backdrop|file-selector-button|cue|part|slotted|highlight|target-text|spelling-error|grammar-error|details-content|view-transition.*|-webkit-.*|-internal-.*)$/;

const mark = (kind: string, not: boolean): string => `:\u0001${kind}${not ? '-' : '+'}`;

interface Compound { text: string; keys: string[]; alone: boolean; part: string; weight: number; marks: string; placed: boolean; doubt: boolean }

/** The parts of `text` between commas, or null where it is no list. */
function listOf(text: string): string[] | null {
  const parts = splitCss(text, ',');
  return parts.some((part) => part === '') ? null : parts;
}

const NAME = /^(?:[-\w\u0080-\uffff]|\\[0-9a-f]{1,6}[\t\n\f\r ]?|\\[^\n0-9a-f])+/i;

/** One compound (`a.b:hover`) read; null where it is not one. */
function compoundOf(text: string, not: boolean): Compound | null {
  const out: Compound = { text: '', keys: [], alone: true, part: '', weight: 0, marks: '', placed: false, doubt: false };
  let id = '';
  let cls = '';
  let tag = '';
  let among: string[] | null = null;
  let pieces = 0;
  let i = 0;
  const word = (): string | null => { const m = NAME.exec(text.slice(i)); if (!m) return null; i += m[0].length; return m[0]; };
  while (i < text.length) {
    const c = text[i];
    pieces++;
    if (out.part && c !== ':') return null;
    if (c === '*') { if (text[i + 1] === '|') { i += 2; continue; } out.text += '*'; i++; if (pieces > 1) return null; pieces = 0; }
    else if (c === '|') i++;
    else if (c === '&') { i++; out.text += mark('U', not); out.marks += 'U'; out.weight += 1000; out.alone = false; }
    else if (c === '#' || c === '.') {
      i++;
      const name = word();
      if (name === null) return null;
      out.text += c + name;
      out.weight += c === '#' ? 1000000 : 1000;
      if (c === '#') id ||= `#${unescapeCss(name)}`;
      else cls ||= `.${unescapeCss(name)}`;
    } else if (c === '[') {
      const end = skip(text, i);
      out.text += text.slice(i, end);
      if (text[end - 1] !== ']') return null;
      i = end;
      out.weight += 1000;
      out.alone = false;
    } else if (c === ':') {
      const element = text[i + 1] === ':';
      i += element ? 2 : 1;
      const name = word()?.toLowerCase();
      if (!name) return null;
      let args: string | null = null;
      if (text[i] === '(') { const end = skip(text, i); if (text[end - 1] !== ')') return null; args = text.slice(i + 1, end - 1).trim(); i = end; }
      if (element || OLD_ELEMENTS.test(name)) {
        if (!ELEMENTS.test(name)) { if (/^-(?:moz|ms|o)-/.test(name)) return null; out.doubt = true; }
        out.part = name + (args !== null ? `(${args})` : '');
        out.weight += 1;
        continue;
      }
      out.alone = false;
      const own = pseudoOf(name, args, not);
      if (!own) return null;
      out.text += own.text;
      out.weight += own.weight;
      out.marks += own.marks;
      out.placed ||= own.placed;
      out.doubt ||= own.doubt;
      if (own.keys && !among) among = own.keys;
    } else {
      const name = word();
      if (name === null || out.text !== '') return null;
      if (text[i] === '|') { out.marks += 'U'; out.text += mark('U', not); i++; continue; }
      out.text = name;
      tag = unescapeCss(name).toLowerCase();
      out.weight += 1;
    }
  }
  const key = id || cls || tag;
  out.keys = key ? [key] : among ?? [''];
  if (key && pieces > 1) out.alone = false;
  if (out.text === '') out.text = '*';
  return out;
}

function pseudoOf(name: string, args: string | null, not: boolean): { text: string; weight: number; marks: string; placed: boolean; doubt: boolean; keys?: string[] } | null {
  const plain = { weight: 1000, marks: '', placed: false, doubt: false };
  if (name === '-webkit-any' || name === '-webkit-any-link') name = name === '-webkit-any' ? 'is' : 'any-link';
  if (name === 'not' || name === 'is' || name === 'where' || name === 'has') {
    if (args === null) return null;
    const parts = listOf(args);
    if (!parts) return name === 'not' || name === 'has' ? null : { ...plain, text: ':not(*)', weight: 0 };
    const inside: Selector[] = [];
    for (const part of parts) {
      const lead = name === 'has' ? /^[>+~]/.exec(part)?.[0] ?? '' : '';
      const read = selectorOf(part.slice(lead.length).trim(), name === 'not' ? !not : not);
      // One bad part of :is() and :where() is passed over; of the others, it ends the rule.
      if (!read || read.part) { if (name === 'is' || name === 'where') continue; return null; }
      inside.push({ ...read, text: `${lead} ${read.text}`.trim() });
    }
    if (!inside.length) return { ...plain, text: ':not(*)', weight: 0 };
    return {
      text: `:${name}(${inside.map((one) => one.text).join(', ')})`,
      weight: name === 'where' ? 0 : Math.max(...inside.map((one) => one.weight)),
      marks: inside.map((one) => one.marks.replace(/H/g, 'h')).join(''),
      placed: name === 'has' || inside.some((one) => one.placed),
      doubt: inside.some((one) => one.doubt),
      ...(name === 'is' || name === 'where' ? { keys: [...new Set(inside.flatMap((one) => one.keys))] } : {}),
    };
  }
  if (name === 'hover') return { ...plain, text: mark('H', not), marks: 'H' };
  if (name === 'active') return { ...plain, text: mark('A', not), marks: 'A' };
  if (name === 'focus-visible') return { ...plain, text: mark('F', not), marks: 'F' };
  // Never said to have been, so that no page reads where the person has gone.
  if (name === 'visited') return { ...plain, text: ':not(*)' };
  if (name === 'host') {
    const inside = args === null ? null : compoundOf(args, not);
    if (args !== null && !inside) return null;
    return { ...plain, text: inside ? inside.text : '*', weight: 1000 + (inside?.weight ?? 0), marks: inside?.marks ?? '', keys: [':host'] };
  }
  if (KNOWN_PSEUDOS.has(name)) {
    let weight = 1000;
    let text = args === null ? `:${name}` : `:${name}(${args})`;
    const of = args === null || !/^nth-(?:last-)?child$/.test(name) ? null : /^([^o]*?)\s+of\s+([\s\S]+)$/i.exec(args);
    if (of) {
      const inside = (listOf(of[2]) ?? []).map((part) => selectorOf(part, not));
      if (!inside.length || inside.some((one) => !one || one.marks)) return { ...plain, text: mark('U', not), marks: 'U' };
      weight += Math.max(...inside.map((one) => one!.weight));
      text = `:${name}(${of[1]} of ${inside.map((one) => one!.text).join(', ')})`;
    }
    if (HALF_KNOWN.has(name)) return { ...plain, text: mark('U', not), marks: 'U' };
    return { ...plain, text, weight, placed: PLACED_PSEUDO.test(name) };
  }
  if (/^-(?:moz|ms|o|khtml)-/.test(name)) return null;
  return { ...plain, text: mark('U', not), marks: 'U', doubt: !/^(?:-webkit-|-internal-|autofill$|fullscreen$|defined$|popover-open$|user-(?:valid|invalid)$|playing$|paused$|state$|host-context$|picture-in-picture$|target-within$|local-link$)/.test(name) };
}

/** One selector, its compounds put together again as the app's document reads them. */
function selectorOf(text: string, not: boolean): Selector | null {
  const parts: Array<{ by: string; one: Compound }> = [];
  let by = '';
  let from = -1;
  const cut = (end: number): boolean => {
    if (from < 0) return true;
    const one = compoundOf(text.slice(from, end), not);
    if (!one) return false;
    parts.push({ by, one });
    by = '';
    from = -1;
    return true;
  };
  for (let i = 0; i < text.length;) {
    const c = text[i];
    if (SPACE.test(c)) { if (!cut(i)) return null; if (parts.length && by === '') by = ' '; i++; }
    else if (c === '>' || c === '+' || c === '~') { if (!cut(i) || (by !== '' && by !== ' ') || !parts.length) return null; by = c; i++; }
    else { if (from < 0) from = i; i = skip(text, i); }
  }
  if (!cut(text.length) || !parts.length || (by !== '' && by !== ' ')) return null;
  const last = parts[parts.length - 1].one;
  // A pseudo-element ends a selector (but for what may be said of one, which nothing here is).
  if (parts.slice(0, -1).some(({ one }) => one.part)) return null;
  const marks = parts.map(({ one }) => one.marks).join('');
  const whole = parts.map((part, at) => (at === 0 ? '' : part.by === ' ' ? ' ' : ` ${part.by} `) + part.one.text).join('');
  const slotted = /^slotted\(([\s\S]*)\)$/.exec(last.part);
  return {
    text: slotted ? slotted[1] : whole,
    keys: slotted ? ['::slotted'] : last.part.startsWith('part(') ? ['::part'] : last.keys,
    alone: last.alone && parts.length === 1,
    part: slotted || last.part.startsWith('part(') ? '' : last.part,
    weight: parts.reduce((sum, { one }) => sum + one.weight, 0),
    marks: slotted || last.part.startsWith('part(') ? `${marks}U` : marks,
    self: /H/.test(last.marks) && !/[Hh]/.test(parts.slice(0, -1).map(({ one }) => one.marks).join('')) && !last.marks.includes('h'),
    placed: placedOf(parts),
    doubt: parts.some(({ one }) => one.doubt),
  };
}

/** The compounds that `+` and `~` join to the last are of the same parent as the element. */
function placedOf(parts: Array<{ by: string; one: Compound }>): 0 | 1 | 2 {
  let near = true;
  let got: 0 | 1 | 2 = 0;
  for (let i = parts.length - 1; i >= 0; i--) {
    const { by, one } = parts[i];
    const beside = by === '+' || by === '~';
    if (one.placed || beside) { if (!near || /:(?:has|empty)\b/.test(one.text)) return 2; got = 1; }
    if (!beside) near = false;
  }
  return got;
}

/** The selectors of a rule, or null where one of them is none, and the page leaves the rule out. */
function selectorsOf(rule: Rule): Selector[] | null {
  if (rule.selectors !== undefined) return rule.selectors;
  const parts = listOf(rule.selector);
  const read = parts?.map((part) => selectorOf(part, false));
  const all = read && read.every((one): one is Selector => one !== null) ? read : null;
  if (all?.some((one) => one.doubt)) for (const one of all) one.doubt = true;
  return rule.selectors = all;
}

/** The selector of a rule inside another's, with the outer one said in it. */
function nested(parent: string, child: string): string {
  const outer = splitCss(parent, ',').filter((part) => !/::?(?:before|after|first-line|first-letter)$|::/.test(part));
  if (!outer.length) return '';
  const simple = outer.length === 1 && /^[.#]?(?:[-\w]|\\.)+$/.test(outer[0]) ? outer[0] : `:is(${outer.join(', ')})`;
  return splitCss(child, ',').map((part) => {
    let out = '';
    let said = false;
    for (let i = 0; i < part.length;) {
      if (part[i] === '&') { said = true; out += i > 0 && /[\w-]/.test(part[i - 1]) && !/^[.#:]/.test(simple) ? `:is(${simple})` : simple; i++; }
      else if (part[i] === '(') {
        // Inside :is() and :not() too.
        out += '(';
        i++;
      } else { const end = part[i] === ')' ? i + 1 : skip(part, i); out += part.slice(i, end); i = end; }
    }
    if (/^[>+~]/.test(part)) return `${simple} ${out}`;
    return said ? out : `${simple} ${out}`;
  }).join(', ');
}

// ---- What holds ----

type Maybe = boolean | null;
const and = (a: Maybe, b: Maybe): Maybe => (a === false || b === false ? false : a === null || b === null ? null : true);
const or = (a: Maybe, b: Maybe): Maybe => (a === true || b === true ? true : a === null || b === null ? null : false);
const no = (a: Maybe): Maybe => (a === null ? null : !a);

/** `a and (b or not c)`, each part in brackets asked of `one`. */
function combined(text: string, one: (part: string) => Maybe): Maybe {
  text = text.trim();
  const words: string[] = [];
  for (let i = 0; i < text.length;) {
    if (SPACE.test(text[i])) { i++; continue; }
    const from = i;
    while (i < text.length && !SPACE.test(text[i])) { const open = text[i] === '('; i = skip(text, i); if (open) break; }
    words.push(text.slice(from, i));
  }
  if (!words.length) return null;
  const read = (word: string): Maybe => {
    if (word[0] !== '(') return one(word);
    const inside = word.slice(1, -1).trim();
    return /^\(|^not\b|^[a-z-]+\(/i.test(inside) && !/^[a-z-]+\s*:/i.test(inside) ? combined(inside, one) : one(word);
  };
  if (/^not$/i.test(words[0])) return words.length === 2 ? no(read(words[1])) : null;
  let got = read(words[0]);
  const joined = words[1]?.toLowerCase();
  for (let i = 1; i < words.length; i += 2) {
    if (words[i].toLowerCase() !== joined || words[i + 1] === undefined) return null;
    const next = read(words[i + 1]);
    got = joined === 'and' ? and(got, next) : joined === 'or' ? or(got, next) : null;
  }
  return got;
}

const pixels = (text: string): number | null => {
  const m = /^([-+]?[\d.]+)(px|em|rem|pt|in|cm|mm)?$/i.exec(text.trim());
  if (!m) return null;
  const by: Record<string, number> = { px: 1, em: 16, rem: 16, pt: 4 / 3, in: 96, cm: 96 / 2.54, mm: 96 / 25.4 };
  return m[2] ? Number(m[1]) * by[m[2].toLowerCase()] : Number(m[1]) === 0 ? 0 : null;
};
const ratioOf = (text: string): number | null => {
  const m = /^([\d.]+)(?:\s*\/\s*([\d.]+))?$/.exec(text.trim());
  return m ? Number(m[1]) / Number(m[2] ?? 1) : null;
};

/** One feature of a media query, `(min-width: 600px)`, of a window of this size. */
function featureOf(part: string, facts: PageFacts, [width, height]: readonly [number, number]): Maybe {
  if (part[0] !== '(') {
    const word = part.toLowerCase();
    return word === 'all' || word === 'screen' || word === 'only' ? true : /^(?:print|speech|tty|tv|projection|handheld|braille|embossed|aural)$/.test(word) ? false : null;
  }
  const text = part.slice(1, -1).trim().toLowerCase();
  const measure = (name: string): { is: number; read: (value: string) => number | null } | null =>
    name === 'width' ? { is: width, read: pixels } : name === 'height' ? { is: height, read: pixels }
      : name === 'aspect-ratio' ? { is: width / height, read: ratioOf }
        : name === 'resolution' ? { is: facts.ratio, read: (value) => { const m = /^([\d.]+)(dppx|x|dpi|dpcm)$/.exec(value.trim()); return m ? Number(m[1]) / (m[2] === 'dpi' ? 96 : m[2] === 'dpcm' ? 96 / 2.54 : 1) : null; } }
          : name === '-webkit-device-pixel-ratio' ? { is: facts.ratio, read: (value) => (/^[\d.]+$/.test(value) ? Number(value) : null) } : null;
  const compare = (is: number, by: string, value: number): Maybe => {
    if (Math.abs(is - value) < 0.02 && is !== value) return null;
    return by === '<' ? is < value : by === '<=' ? is <= value : by === '>' ? is > value : by === '>=' ? is >= value : is === value;
  };
  const range = /^(?:([^<>=]+?)\s*([<>]=?|=)\s*)?(-?[a-z-]+)\s*(?:([<>]=?|=)\s*([^<>=]+))?$/.exec(text);
  if (range && (range[2] || range[4])) {
    const of = measure(range[3]);
    if (!of) return null;
    let got: Maybe = true;
    if (range[2]) { const value = of.read(range[1]); got = value === null ? null : compare(value, range[2], of.is); }
    if (range[4]) { const value = of.read(range[5]); got = and(got, value === null ? null : compare(of.is, range[4], value)); }
    return got;
  }
  const m = /^(-?[a-z-]+)(?:\s*:\s*([\s\S]+))?$/.exec(text);
  if (!m) return null;
  const [, name, value] = m;
  const bound = /^(-webkit-)?(min|max)-([\s\S]+)$/.exec(name);
  const of = measure(bound ? (bound[1] ?? '') + bound[3] : name);
  if (of) {
    if (value === undefined) return of.is > 0;
    const than = of.read(value.trim());
    return than === null ? null : compare(of.is, bound ? (bound[2] === 'min' ? '>=' : '<=') : '=', than);
  }
  if (name === 'orientation') return value === 'portrait' ? height >= width : value === 'landscape' ? height < width : null;
  if (value === undefined) {
    const said = facts.media[name];
    return said === undefined ? null : said !== 'none' && said !== 'no-preference' && said !== '0';
  }
  const said = facts.media[name];
  return said === undefined ? null : said.split(' ').includes(value.trim());
}

/** Whether a media query list holds: of the window the page's styles go by, and of the box the app is told is its window. */
function mediaHolds(list: string, facts: PageFacts | null): Maybe {
  if (list.trim() === '') return true;
  if (!facts) return null;
  const at = (size: readonly [number, number]): Maybe => {
    let any: Maybe = false;
    for (const query of splitCss(list, ',')) {
      const text = query.replace(/^only\s+/i, '');
      const typed = /^not\s+(?=[a-z])/i.exec(text);
      const got = typed ? no(combined(text.slice(typed[0].length), (part) => featureOf(part, facts, size))) : combined(text, (part) => featureOf(part, facts, size));
      any = or(any, got);
    }
    return any;
  };
  const drawn = at(facts.window);
  const told = at(facts.box);
  return drawn === told ? drawn : null;
}

function supports(text: string): Maybe {
  return combined(text, (part) => {
    const asked = /^([a-z-]+)\(/i.exec(part)?.[1].toLowerCase();
    if (asked === 'selector') { const inside = part.slice(9, -1).trim(); const read = selectorOf(inside, false); return read ? (read.doubt || /U/.test(read.marks) ? null : true) : false; }
    if (asked) return null;
    const m = /^\(\s*(--[\w-]+|-?[a-z][\w-]*)\s*:\s*([\s\S]*?)\s*(?:!important\s*)?\)$/i.exec(part);
    if (!m) return null;
    if (m[1].startsWith('--')) return true;
    const name = plainName(m[1].toLowerCase());
    const known = isProperty(m[1].toLowerCase());
    if (known !== true) return known === false ? false : null;
    if (KEYWORD.test(m[2]) || /\bvar\(/.test(m[2])) return true;
    const parts = SHORT[name] ? partsOf(name, m[2]) : undefined;
    if (SHORT[name]) return parts === undefined ? null : parts !== null;
    const got = workOut(FLOWED[name] ?? name, m[2], { em: 16, rem: 16, vw: 100, vh: 100, color: 'rgb(0, 0, 0)', weight: 400, ratio: 1 }, () => '');
    return got === undefined ? null : got !== null;
  });
}

// ---- The browser's own sheet ----

/**
 * What a browser gives each element before any sheet of the page's (Chromium's html.css), for
 * the properties of style-values.ts. A `?` is one that is not known here: a field's own look is
 * the system's, a link's colour the theme's.
 */
const UNSURE_FIELD = 'display color background-color font-size font-family font-weight font-style line-height letter-spacing word-spacing text-align text-indent text-transform text-shadow margin padding border border-radius cursor box-sizing overflow white-space resize user-select appearance min-width min-height max-width max-height width height align-items justify-content vertical-align overflow-wrap word-break field-sizing touch-action position pointer-events outline transition isolation gap'.split(' ').map((name) => `${name}:?`).join(';');
const BROWSER_CSS = `
html,body,address,article,aside,blockquote,center,dialog,dd,div,dl,dt,fieldset,figcaption,figure,footer,form,h1,h2,h3,h4,h5,h6,header,hgroup,hr,legend,listing,main,menu,nav,ol,option,p,plaintext,pre,search,section,ul,xmp,details,dir{display:block}
summary{display:?;list-style-type:?;list-style-position:?}
head,link,meta,script,style,title,template,datalist,param,base,area,noembed,noframes,rp,basefont{display:none}
noscript{display:?}
body{margin:?}
p,dl,listing,plaintext,pre,xmp{margin-top:1em;margin-bottom:1em}
dd{margin-inline-start:40px}
blockquote,figure{margin:1em 40px}
h1,h2,h3,h4,h5,h6{font-weight:bold}
h1{font-size:2em;margin:.67em 0}
h2{font-size:1.5em;margin:.83em 0} h3{font-size:1.17em;margin:1em 0} h4{margin:1.33em 0} h5{font-size:.83em;margin:1.67em 0} h6{font-size:.67em;margin:2.33em 0}
b,strong{font-weight:bolder} th{font-weight:bold;text-align:?}
i,cite,em,var,address,dfn{font-style:italic}
tt,code,kbd,samp,pre,xmp,plaintext,listing{font-family:monospace}
pre,xmp,plaintext,listing{white-space:pre} nobr{white-space:nowrap}
mark{color:?;background-color:?}
big{font-size:larger} small,sub,sup{font-size:smaller} sub{vertical-align:sub} sup{vertical-align:super}
s,strike,del{text-decoration:line-through} u,ins{text-decoration:underline} abbr[title],acronym[title]{text-decoration:underline dotted}
a:any-link{color:?;text-decoration:underline;cursor:pointer} area:any-link{color:?;cursor:?}
ul,menu,dir,ol{margin-top:1em;margin-bottom:1em;padding-inline-start:40px}
ul,menu,dir{list-style-type:disc} ol{list-style-type:decimal}
:is(ul,ol,menu,dir) :is(ul,menu,dir){list-style-type:circle}
:is(ul,ol,menu,dir) :is(ul,ol,menu,dir) :is(ul,menu,dir){list-style-type:square}
:is(ul,ol,menu,dir) :is(ul,ol,menu,dir,dl),dl dl{margin-top:0;margin-bottom:0}
dl :is(ul,ol,menu,dir){margin:?}
li{display:list-item;text-align:?}
table{display:table;border-spacing:2px;border-collapse:separate;box-sizing:border-box;text-indent:0;border-color:?}
thead{display:table-header-group} tbody{display:table-row-group} tfoot{display:table-footer-group} thead,tbody,tfoot{vertical-align:middle;border-color:?}
tr{display:table-row;vertical-align:inherit;border-color:?} td,th{display:table-cell;vertical-align:inherit;padding:1px}
col{display:table-column} colgroup{display:table-column-group} caption{display:table-caption;text-align:-webkit-center}
center{text-align:-webkit-center}
hr{color:?;overflow:hidden;border:?;margin:.5em auto;box-sizing:?}
img,video,canvas,iframe,embed,object,svg,audio{overflow:?;display:inline;width:?;height:?;object-fit:?;border:?;object-position:?}
video{object-fit:contain} audio:not([controls]){display:?} iframe{border:?}
fieldset{margin:?;padding:?;border:?;min-width:?} legend{padding:?}
input,textarea,select,button{${UNSURE_FIELD}} input[type="hidden" i]{display:none !important}
meter,progress,marquee,ruby,rt,rb,rtc,optgroup,option,output,dialog,frame,frameset,keygen,selectedcontent,fencedframe{${UNSURE_FIELD};top:?;right:?;bottom:?;left:?}
output{display:inline} option,optgroup{display:block} dialog:not([open]){display:none} dialog[open]{display:block}
[popover]{${UNSURE_FIELD};top:?;right:?;bottom:?;left:?}
slot{display:contents} label{cursor:default}
text,foreignObject{display:?;white-space:?}
bdi,output{direction:?} [dir]{direction:?}
:focus{outline:?}
[contenteditable]{white-space:?;overflow-wrap:?;-webkit-user-modify:?}
[tabindex],[draggable]{user-select:?}
`;

// ---- The reader ----

interface Sheet {
  id: number;
  /** Its texts, one after another. */
  chunks: Chunk[];
  /** Where in `chunks` the rules begin that script put in, each a text of its own: -1 for none. */
  loose: number;
  /** Whether a text of it ends in the middle of a rule: it is then read as one. */
  joined: Chunk | null;
  texts: string[];
  media: string;
  off: boolean;
  /** Another site's, or not there yet. */
  away: boolean;
  /** Of the page's own markup: in its head, or its body. */
  page: '' | 'head' | 'body';
  /** Which may come before the page's own, though the page here draws it after them. */
  early: boolean;
  /** The first of the page's scripts that comes after it. */
  script: number;
  base: string;
}
interface Source { sheet: Sheet; chunk: Chunk; loose: boolean; imported: boolean; media: string; layer: string | null }
interface Scope { ids: number[]; sources: Source[] | null; ranks: Map<string, number>; layersUnsure: boolean; unknown: boolean }

const MAX_KEPT_TEXT = 8 * 1024 * 1024;
/** Sheets of nothing but fonts, whose rules say nothing of any element. */
const FONTS_ALONE = /^(?:https?:)?\/\/(?:fonts\.googleapis\.com\/css2?|fonts\.bunny\.net\/css2?|use\.typekit\.net\/[\w]+\.css|api\.fontshare\.com\/v\d\/css)(?:[?#]|$)(?![\s\S]*\bmaterial\b)/i;

export interface StyleSources {
  /** An app file's text by the address a sheet names it by, from the file it is named in; null for another site's, undefined for none. */
  file(address: string, from: string): { path: string; text: string } | null | undefined;
  /** The whole address of a picture a sheet names. */
  address(target: string, from: string): string | null;
}

/** What an entry is told to the app's side as: how it is matched, its flags, its value, its text, what that needs, its name. */
type Told = [string | string[] | 0, number, string | null, string | null, string, string];
const MAY = 1;
const BROWSERS = 2;
const IMPORTANT = 4;

export class StyleReader {
  private facts: PageFacts | null = null;
  private factsVersion = 1;
  private readonly sheets = new Map<number, Sheet>();
  private readonly scopes = new Map<number, Scope>();
  private readonly texts = new Map<string, Chunk>();
  private kept = 0;
  private layerSeq = 0;
  private pageSheets: PageSheet[] = [];
  /** The script of the page's own that is running, while its markup is not read past it. */
  private running = 0;
  private browser: Chunk | null = null;
  /** The elements a sheet or a <noscript> was taken out from under, which the app's document does not have. */
  private gaps: number[] = [];
  private hollow = false;

  /** `entry` is the page's own file, by which its addresses go; `late` the scripts of it that wait until it is read. */
  constructor(private readonly from: StyleSources, private readonly entry: string, private readonly late: ReadonlySet<number> = new Set()) {}

  /** The page's own sheets, in the order it has them, and what it knows of itself. */
  page({ sheets, facts, gaps }: PageStyle): void {
    if (gaps) { this.gaps = gaps; this.hollow = gaps.length > 0; }
    if (sheets) {
      this.pageSheets = sheets;
      sheets.forEach((sheet, i) => {
        const id = -1 - i;
        const file = sheet.f !== undefined ? this.from.file(`/${sheet.f}`, this.entry) : undefined;
        const text = sheet.x ?? file?.text ?? '';
        this.sheets.set(id, {
          id, chunks: [], loose: -1, joined: null, texts: [], media: sheet.m ?? '', off: false,
          away: sheet.k === 'away' ? !FONTS_ALONE.test(sheet.h ?? '') : sheet.k === 'other' || (sheet.f !== undefined && !file), page: sheet.b ? 'body' : 'head', early: false, script: sheet.s, base: file?.path ?? this.entry,
        });
        this.write(this.sheets.get(id)!, 0, 0, [text], -1);
      });
    }
    if (facts) { this.facts = facts; this.factsVersion++; }
  }

  /** What the app's side asks, in one word and its arguments. */
  take(op: string, args: unknown[]): unknown {
    switch (op) {
      case 'start': return { sheets: this.pageSheets.map((sheet, i) => ({ id: -1 - i, h: sheet.h ?? null, m: sheet.m ?? '', x: sheet.k === 'away' })), gaps: this.gaps };
      case 'facts': return this.now(Number(args[0]) || 0);
      case 'sheet': return this.edit(args[0] as SheetEdit);
      case 'scope': {
        // The same sheets again: what they go by has changed.
        if (!args[1]) { const scope = this.scopes.get(Number(args[0])); if (scope) scope.sources = null; return this.scope(Number(args[0])).unknown; }
        this.scopes.set(Number(args[0]), { ids: (args[1] as number[]).slice(), sources: null, ranks: new Map(), layersUnsure: false, unknown: false });
        return this.scope(Number(args[0])).unknown;
      }
      case 'gone': for (const id of args[0] as number[]) this.sheets.delete(id); return null;
      case 'about': return this.about(Number(args[0]), String(args[1]));
      case 'find': return this.find(Number(args[0]), String(args[1]), args[2] as string[], String(args[3] ?? ''));
      case 'inline': return this.inline(String(args[0]));
      case 'value': return this.value(String(args[0]), String(args[1]), String(args[2]), args[3] as { e?: number; r?: number; c?: string; w?: number });
      case 'names': return Object.keys(PROPS).sort();
      case 'name': return this.name(String(args[0]));
      case 'join': return joined(String(args[0]), args[1] as string[]);
      case 'frames': return this.frames(Number(args[0]), args[1] as string[] | null);
      case 'rules': return this.rules(Number(args[0]));
      default: return null;
    }
  }

  private now(running: number): unknown {
    // A script that waits for the markup has all of it before it.
    if (this.late.has(running)) running = 0;
    if (this.running !== running) { this.running = running; this.factsVersion++; }
    return [this.factsVersion, this.facts?.over ?? [], this.facts?.down ? 1 : 0];
  }

  // ---- The sheets ----

  private chunkOf(text: string): Chunk {
    let chunk = this.texts.get(text);
    if (chunk) { this.texts.delete(text); this.texts.set(text, chunk); return chunk; }
    chunk = new Chunk(text, () => `\u0002${++this.layerSeq}`);
    this.texts.set(text, chunk);
    this.kept += text.length;
    for (const [old] of this.texts) { if (this.kept <= MAX_KEPT_TEXT || old === text) break; this.texts.delete(old); this.kept -= old.length; }
    return chunk;
  }

  private write(sheet: Sheet, at: number, remove: number, texts: string[], loose: number): void {
    const chunks = texts.map((text) => this.chunkOf(text));
    if (at === sheet.texts.length && remove === 0) { sheet.texts.push(...texts); sheet.chunks.push(...chunks); }
    else { sheet.texts.splice(at, remove, ...texts); sheet.chunks.splice(at, remove, ...chunks); }
    sheet.loose = loose;
    const own = loose < 0 ? sheet.chunks.length : loose;
    sheet.joined = null;
    for (let i = 0; i < own - 1; i++) if (!sheet.chunks[i].whole) { sheet.joined = this.chunkOf(sheet.texts.slice(0, own).join('')); break; }
  }

  private edit(edit: SheetEdit): boolean {
    let sheet = this.sheets.get(edit.id);
    if (!sheet) this.sheets.set(edit.id, sheet = { id: edit.id, chunks: [], loose: -1, joined: null, texts: [], media: '', off: false, away: false, page: '', early: false, script: 0, base: this.entry });
    if (edit.media !== undefined) sheet.media = edit.media;
    if (edit.off !== undefined) sheet.off = edit.off;
    if (edit.early !== undefined) sheet.early = edit.early;
    if (edit.href !== undefined) {
      const file = this.from.file(edit.href, this.entry);
      // Another site's is not given to the page; a file the app does not have has no rules.
      // (One the page has and is not among these is not known.)
      sheet.away = file === null ? !FONTS_ALONE.test(edit.href) : edit.wait === true || (!file && !edit.failed);
      sheet.base = file?.path ?? this.entry;
      this.write(sheet, 0, sheet.texts.length, [file && !edit.wait ? file.text : ''], -1);
    }
    for (const [at, remove, texts] of edit.cuts ?? []) this.write(sheet, at, remove, texts, edit.loose ?? -1);
    if (edit.cuts?.length === 0) sheet.loose = edit.loose ?? -1;
    if (edit.last && edit.scope !== undefined) this.scopes.get(edit.scope)?.ids.push(edit.id);
    for (const scope of this.scopes.values()) if (scope.ids.includes(edit.id)) scope.sources = null;
    return edit.scope === undefined ? false : this.scope(edit.scope).unknown;
  }

  private scope(id: number): Scope {
    let scope = this.scopes.get(id);
    if (!scope) this.scopes.set(id, scope = { ids: [], sources: null, ranks: new Map(), layersUnsure: false, unknown: false });
    if (scope.sources) return scope;
    const sources: Source[] = scope.sources = [];
    scope.unknown = false;
    for (const sheetId of scope.ids) {
      const sheet = this.sheets.get(sheetId);
      if (!sheet || sheet.off) continue;
      if (sheet.away) { if (mediaHolds(sheet.media, this.facts) !== false) scope.unknown = true; continue; }
      const own = sheet.loose < 0 ? sheet.chunks.length : sheet.loose;
      const chunks = sheet.joined ? [sheet.joined, ...sheet.chunks.slice(own)] : sheet.chunks;
      const looseFrom = sheet.joined ? 1 : own;
      let leading = true;
      chunks.forEach((chunk, i) => {
        if (leading) this.imported(scope!, sheet, chunk, sheet.base, sheet.media, null, 0);
        leading = leading && chunk.leading;
        sources.push({ sheet, chunk, loose: i >= looseFrom, imported: false, media: sheet.media, layer: null });
      });
    }
    this.rank(scope);
    return scope;
  }

  /** What a sheet takes in with @import comes before what it says itself. The page here does not draw it (css-policy.ts), and a browser does. */
  private imported(scope: Scope, sheet: Sheet, chunk: Chunk, base: string, media: string, inside: string | null, depth: number): void {
    for (const one of chunk.imports) {
      if (depth > 5 || (one.supports !== '' && supports(/^\(|\(/.test(one.supports) && !/^[a-z-]+\s*:/i.test(one.supports) ? one.supports : `(${one.supports})`) === false)) continue;
      const file = this.from.file(one.href, base);
      const when = one.when === '' ? media : media === '' ? one.when : `${media}, ${one.when}`;
      if (file === null) { if (!FONTS_ALONE.test(one.href) && mediaHolds(one.when, this.facts) !== false) scope.unknown = true; continue; }
      if (!file) continue;
      const read = this.chunkOf(file.text);
      const layer = one.layer === null ? inside : inside ? `${inside}.${one.layer}` : one.layer;
      this.imported(scope, sheet, read, file.path, when, layer, depth + 1);
      if (mediaHolds(one.when, this.facts) !== false) scope.sources!.push({ sheet, chunk: read, loose: false, imported: true, media: when, layer });
    }
  }

  /** The order of the layers: each as it is first named, those in it before it. */
  private rank(scope: Scope): void {
    interface Node { name: string; inside: Node[] }
    const top: Node = { name: '', inside: [] };
    const known = new Map<string, Node>([['', top]]);
    scope.layersUnsure = false;
    for (const source of scope.sources!) {
      for (const layer of source.layer === null ? source.chunk.layers : [{ name: '', when: null }, ...source.chunk.layers]) {
        const held = this.holds(layer.when);
        if (held === false) continue;
        if (held === null) scope.layersUnsure = true;
        const whole = source.layer === null ? layer.name : layer.name === '' ? source.layer : `${source.layer}.${layer.name}`;
        let path = '';
        for (const part of whole.split('.')) {
          const up = known.get(path)!;
          path = path ? `${path}.${part}` : part;
          if (known.has(path)) continue;
          const node: Node = { name: path, inside: [] };
          known.set(path, node);
          up.inside.push(node);
        }
      }
    }
    scope.ranks.clear();
    let rank = 0;
    const visit = (node: Node) => { node.inside.forEach(visit); if (node !== top) scope.ranks.set(node.name, ++rank); };
    visit(top);
  }

  private holds(when: Condition | null): Maybe {
    let got: Maybe = true;
    for (let one = when; one && got !== false; one = one.up) {
      got = and(got, one.kind === 'media' ? mediaHolds(one.text, this.facts) : one.kind === 'supports' ? supports(one.text) : null);
    }
    return got;
  }

  // ---- What they say ----

  private browserSheet(): Chunk { return this.browser ??= new Chunk(BROWSER_CSS, () => ''); }

  /** Of one property: whether it is inherited, what it is by itself, whether an animation may move it, and what the selectors that declare it end in. */
  private about(id: number, prop: string): { h: boolean; i: string | null; m: boolean; k: string[] | null; t?: boolean } {
    const scope = this.scope(id);
    const keys = new Set<string>();
    for (const source of scope.sources!) for (const key of source.chunk.entries(prop).keys()) keys.add(key);
    const custom = prop.startsWith('--');
    if (!custom) for (const key of this.browserSheet().entries(prop).keys()) keys.add(key);
    const k = keys.size > 200 ? null : [...keys];
    if (custom) {
      const typed = this.typedOf(prop);
      return typed ? { h: typed.inherits, i: typed.initial, m: typed.moves, k, t: typed.moves } : { h: true, i: null, m: false, k };
    }
    const found = PROPS[prop];
    if (!found) return { h: false, i: null, m: false, k };
    let initial = found.initial;
    // An app that sets no colour is drawn on the site's ground in the site's: that is what its text has.
    if (prop === 'color') initial = this.facts?.base.color ?? null;
    // What else the app's page inherits from the site's is not always what a page of its own begins with.
    else if (found.inherited && initial !== null && initial !== 'currentcolor' && (!this.facts || (this.facts.base[prop] ?? initial) !== initial)) initial = null;
    // Which font a page begins with is the person's to choose: one with a name of its own is all that is known of it.
    if (prop === 'font-family' && this.facts && this.facts.base[prop] !== 'monospace') initial = '';
    return { h: found.inherited, i: initial, m: found.moves, k };
  }

  private typedOf(prop: string): { inherits: boolean; initial: string | null; moves: boolean } | null {
    let got: { inherits: boolean; initial: string | null; moves: boolean } | null = null;
    for (const scope of this.scopes.values()) for (const source of this.scopeSources(scope)) for (const one of source.chunk.typed) {
      if (one.name !== prop || this.holds(one.when) === false) continue;
      const of = (name: string) => new RegExp(`(?:^|;)\\s*${name}\\s*:([^;]*)`, 'i').exec(one.body)?.[1].trim();
      const syntax = (of('syntax') ?? '').replace(/^["']|["']$/g, '').trim();
      got = { inherits: of('inherits') !== 'false', initial: of('initial-value') ?? null, moves: syntax !== '*' };
    }
    return got;
  }
  private scopeSources(scope: Scope): Source[] { return scope.sources ?? []; }

  /** A picture's whole address, by the file it is named in. */
  private readonly resolver = (base: string) => (address: string): string | null => this.from.address(address, base);

  /** The declarations of a property that may be an element's of these keys, the strongest first. */
  private find(id: number, prop: string, keys: string[], part: string): Told[] {
    const scope = this.scope(id);
    interface One { entry: Entry; source: Source | null; at: number; may: boolean; rank: number; weight: number; said: Said; text: string | string[] | 0 }
    const all: One[] = [];
    const add = (chunk: Chunk, source: Source | null, at: number) => {
      const by = chunk.entries(prop);
      if (by.size === 0) return;
      for (const key of keys) for (const entry of by.get(key) ?? []) {
        const { selector, declared } = entry;
        if (selector.part !== part) continue;
        let may = selector.doubt || (source !== null && (source.imported || (this.running > 0 && source.sheet.script > this.running)));
        const held = and(this.holds(declared.rule.when), source === null || source.media === '' ? true : mediaHolds(source.media, this.facts));
        if (held === false) continue;
        if (held === null) may = true;
        const said = saysOf(declared, prop, this.facts, this.resolver(source?.sheet.base ?? this.entry));
        if (said === LEFT_OUT) continue;
        const text = this.textOf(selector);
        if (text === null) continue;
        const layer = source?.layer ? (declared.rule.layer ? `${source.layer}.${declared.rule.layer}` : source.layer) : declared.rule.layer;
        if (layer && scope.layersUnsure) may = true;
        const rank = layer ? scope.ranks.get(layer) ?? 0 : 1e9;
        all.push({ entry, source, at, may, rank: declared.important ? -rank : rank, weight: selector.weight, said, text });
      }
    };
    if (!prop.startsWith('--')) add(this.browserSheet(), null, -1);
    scope.sources!.forEach((source, at) => add(source.chunk, source, at));
    const origin = (one: One) => (one.entry.declared.important ? (one.source ? 2 : 3) : one.source ? 1 : 0);
    all.sort((a, b) => origin(b) - origin(a) || b.rank - a.rank || b.weight - a.weight || b.at - a.at || b.entry.declared.rule.at - a.entry.declared.rule.at || b.entry.declared.line - a.entry.declared.line);
    // Which of two of one weight comes later is in doubt where the page draws them in another order than a browser would.
    for (let i = 0; i < all.length; i++) {
      const a = all[i];
      for (let j = i + 1; j < all.length && !a.may; j++) {
        const b = all[j];
        if (origin(a) !== origin(b) || a.rank !== b.rank || a.weight !== b.weight) break;
        if (a.source && b.source && a.source !== b.source && disordered(a.source, b.source) && !same(a.said, b.said)) a.may = true;
      }
    }
    const out: Told[] = [];
    for (const one of all) {
      const { said } = one;
      out.push([one.text, (one.may ? MAY : 0) | (one.source ? 0 : BROWSERS) | (one.entry.declared.important ? IMPORTANT : 0), said.v ?? null, said.t ?? null, said.n ?? '', said.name ?? prop]);
      // Nothing after one that fits whoever is asked for.
      if (one.text === 0 && !one.may) break;
    }
    return out;
  }

  /**
   * What an element is asked for a selector: 0 where its key is enough; the selector; or
   * two, that it matches at least and at most (what is between them may be), and with a third
   * word where the first is for an element the pointer is over. Null: nothing matches it.
   */
  private textOf(selector: Selector): string | string[] | 0 | null {
    const { marks, text } = selector;
    if (marks === '') {
      if (selector.alone) return 0;
      return this.hollow && selector.placed ? [text, loosely(text), selector.placed === 1 ? 'near' : 'far'] : text;
    }
    const over = !this.facts || this.facts.over.length > 0;
    const down = this.facts?.down === true || !this.facts;
    // eslint-disable-next-line no-control-regex
    const fill = (at: (kind: string, not: boolean) => boolean): string => text.replace(/:\u0001([HAFU])([-+])/g, (_, kind: string, sign: string) => (at(kind, sign === '-') ? ':is(*)' : ':not(*)'));
    // What is known not to be so is left at that: nothing is pointed at, nothing held down.
    const known = (kind: string): boolean | null => (kind === 'H' ? (over ? null : false) : kind === 'A' ? (down ? null : false) : null);
    if (selector.self && over && !/[AFU]/.test(marks) && this.facts) return [fill(() => true), fill(() => false), 'over'];
    const least = fill((kind, not) => known(kind) ?? not);
    const most = fill((kind, not) => known(kind) ?? !not);
    if (this.hollow && selector.placed) return [least, loosely(most), 'far'];
    if (least === most) return least;
    return /F/.test(marks) ? [least, most, 'focus', fill((kind, not) => known(kind) ?? (kind === 'F' ? false : not))] : [least, most];
  }

  /** A `style` attribute's declarations, by the property. */
  private inline(text: string): Record<string, [string | null, string | null, string, string, boolean]> {
    const out: Record<string, [string | null, string | null, string, string, boolean]> = {};
    const seen: Record<string, { name: string; text: string }> = {};
    for (const line of splitCss(withoutComments(text), ';')) {
      const said = declaration(line);
      if (!said) continue;
      const parts = SHORT[said.name] ?? (FLOWED[said.name] ? SHORT[FLOWED[said.name]] ?? [FLOWED[said.name]] : said.name === 'all' ? Object.keys(PROPS).filter((name) => name !== 'direction') : [said.name]);
      for (const prop of parts) {
        if (!prop.startsWith('--') && !PROPS[prop]) continue;
        const got = readSaid(said.name, prop, said.text, this.resolver(this.entry));
        // One that is no value at all: the style object holds what a browser would have refused, and kept what it had.
        const before = out[prop];
        if (got === LEFT_OUT) { out[prop] = [null, null, 'x', prop, said.important]; continue; }
        // A shorthand that is set again keeps its place here, before the part that was set after it.
        const conflict = before !== undefined && seen[prop].name !== said.name && !same({ v: before[0] ?? undefined, t: before[1] ?? undefined, n: before[2] }, got);
        seen[prop] = { name: said.name, text: said.text };
        if (before && before[4] && !said.important) continue;
        out[prop] = conflict ? [null, null, 'x', prop, said.important] : [got.v ?? null, got.t ?? null, got.n ?? '', got.name ?? prop, said.important];
      }
    }
    return out;
  }

  /** A text worked out with what the element has: its value, null where that is not known, false where the text is no value. */
  private value(name: string, prop: string, text: string, ctx: { e?: number; r?: number; c?: string; w?: number }): string | null | false | string[] {
    text = text.trim();
    if (KEYWORD.test(text)) return ['k', text.toLowerCase()];
    if (text === '') return false;
    // `rem` is of the site's page in what is drawn, and of the app's own in a browser.
    const rem = ctx.r !== undefined && this.facts && Math.abs(ctx.r - this.facts.rem) < 0.001 ? ctx.r : undefined;
    const got = worked(name, prop, text, { em: ctx.e, rem, color: ctx.c, weight: ctx.w, ...(this.facts ? windowOf(this.facts) : {}) }, this.resolver(this.entry));
    if (got === null) return false;
    if (got.v !== undefined) return got.n === 'f' ? ['f', got.v] : got.v;
    if (got.n === 'x') return null;
    return ['n', got.n ?? '', got.t ?? '', got.name ?? prop];
  }

  private name(name: string): unknown {
    const plain = plainName(name);
    if (plain.startsWith('--')) return { p: plain };
    const flowed = FLOWED[plain];
    if (SHORT[flowed ?? plain]) return { s: SHORT[flowed ?? plain], j: flowed ?? plain, f: flowed !== undefined || /-(?:inline|block)\b/.test(plain) };
    const prop = flowed ?? plain;
    return PROPS[prop] ? { p: prop, f: flowed !== undefined } : null;
  }

  /** The properties the named animations of a scope go through: all it has with no names. */
  private frames(id: number, names: string[] | null): string[] {
    const out = new Set<string>();
    for (const source of this.scope(id).sources!) for (const frame of source.chunk.frames) {
      if ((names && !names.includes(frame.name)) || this.holds(frame.when) === false) continue;
      for (const m of frame.body.matchAll(/(?:^|[{;])\s*(--[\w-]+|-?[a-z][\w-]*)\s*:/gi)) {
        const plain = m[1].startsWith('--') ? m[1] : plainName(m[1].toLowerCase());
        for (const one of SHORT[plain] ?? (FLOWED[plain] ? SHORT[FLOWED[plain]] ?? [FLOWED[plain]] : [plain])) out.add(one);
      }
    }
    return [...out];
  }

  /** One of the page's own sheets as its rules, for document.styleSheets. */
  private rules(id: number): unknown[] {
    const sheet = this.sheets.get(id);
    return sheet && !sheet.away ? rulesOf(sheet.texts.join('')) : [];
  }
}

export interface SheetEdit {
  id: number;
  scope?: number;
  /** Whether it is a new one, after all the others of the scope. */
  last?: boolean;
  /** `[at, remove, texts]`, one after another. */
  cuts?: Array<[number, number, string[]]>;
  loose?: number;
  media?: string;
  off?: boolean;
  early?: boolean;
  href?: string;
  /** Whether the page has not said yet that it is there, or has said that it is not. */
  wait?: boolean;
  failed?: boolean;
}

const same = (a: Said, b: Said): boolean => (a.n === 'x' || b.n === 'x' ? false : a.v === b.v && a.t === b.t && (a.n ?? '') === (b.n ?? ''));

/** A selector with nothing said in it of which among its siblings an element is. */
const loosely = (text: string): string =>
  text.replace(/\s\+\s/g, ' ~ ').replace(/:(?:first|last|only|nth)-[a-z-]+(?:\([^()]*(?:\([^()]*\)[^()]*)*\))?|:empty\b/g, ':is(*)');

/** Whether the page here may draw two sheets in another order than a browser. */
function disordered(a: Source, b: Source): boolean {
  if (a.sheet === b.sheet) return a.loose !== b.loose;
  if ((a.sheet.page === '') === (b.sheet.page === '')) return false;
  const [own, added] = a.sheet.page ? [a.sheet, b.sheet] : [b.sheet, a.sheet];
  return own.page === 'body' || added.early;
}

/** A shorthand's value of its parts', as a browser writes it; null where it writes none. */
function joined(short: string, parts: string[]): string | null {
  const four = (all: string[]): string => {
    const [top, right, bottom, left] = all;
    return right === left ? (top === bottom ? (top === right ? top : `${top} ${right}`) : `${top} ${right} ${bottom}`) : `${top} ${right} ${bottom} ${left}`;
  };
  if (/^(?:margin|padding|inset|border-(?:width|style|color))$/.test(short)) return four(parts);
  if (short === 'border-radius') {
    const across = parts.map((part) => part.split(' ')[0]);
    const down = parts.map((part) => part.split(' ')[1] ?? part.split(' ')[0]);
    return four(across) === four(down) ? four(across) : `${four(across)} / ${four(down)}`;
  }
  if (/^(?:gap|overflow|overscroll-behavior|(?:margin|padding|inset)-(?:inline|block))$/.test(short)) return parts[0] === parts[1] ? parts[0] : parts.join(' ');
  if (/^border(?:-(?:top|right|bottom|left))?$/.test(short)) {
    if (parts.length > 3 && parts.some((part, i) => part !== parts[i % 3])) return '';
    return parts.slice(0, 3).join(' ');
  }
  if (short === 'flex' || short === 'flex-flow') return parts.join(' ');
  if (short === 'outline') return `${parts[2]} ${parts[1]} ${parts[0]}`;
  if (short === 'font') {
    const [style, weight, size, height, family] = parts;
    return [style === 'normal' ? '' : style, weight === '400' ? '' : weight, height === 'normal' ? size : `${size} / ${height}`, family].filter(Boolean).join(' ');
  }
  return null;
}

/** Rules as an app reads them of a sheet: each kind with its text, its selector or condition, and what is in it. */
function rulesOf(css: string): unknown[] {
  const out: unknown[] = [];
  css = withoutComments(css);
  let i = 0;
  while (i < css.length && out.length < 20000) {
    const from = i;
    while (i < css.length && css[i] !== ';' && css[i] !== '{') i = skip(css, i);
    const head = css.slice(from, i).replace(/<!--|-->/g, '').trim();
    if (i >= css.length) break;
    if (css[i] === ';') { i++; if (/^@(?:import|layer|namespace)\b/i.test(head)) out.push({ k: head.slice(1).split(/[\s"'(]/)[0].toLowerCase(), t: `${head};` }); continue; }
    const end = skip(css, i);
    const body = css.slice(i + 1, end - 1).trim();
    i = end;
    if (head === '') continue;
    const at = /^@([\w-]+)\s*([\s\S]*)$/.exec(head);
    if (!at) {
      const lines = splitCss(body.includes('{') ? body.slice(0, body.indexOf('{')).replace(/[^;]*$/, '') : body, ';').map(declaration).filter((one) => one !== null);
      out.push({ k: '', s: head.replace(/\s+/g, ' '), d: lines.map((one) => [one!.name, one!.text, one!.important]) });
    } else if (/^(?:media|supports|layer|container|scope|starting-style)$/i.test(at[1])) out.push({ k: at[1].toLowerCase(), c: at[2].trim(), r: rulesOf(body) });
    else out.push({ k: at[1].toLowerCase(), c: at[2].trim(), t: `${head} { ${body.replace(/\s+/g, ' ')} }`, ...(/^(?:-webkit-)?keyframes$/i.test(at[1]) ? { r: rulesOf(body) } : {}) });
  }
  return out;
}

export { lineHeight };
