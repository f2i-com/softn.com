/**
 * What a CSS value comes to, as a browser says it in getComputedStyle: `red` as
 * `rgb(255, 0, 0)`, `.5s` as `0.5s`, `bold` as `700`, `1.5em` in px.
 *
 * It runs in the Worker beside the engine, for the app's side (style-reader.ts). It answers for
 * the properties in PROPS and for the ways of writing them it knows. Anything else is not known,
 * and is said to be: the app is then told '' and not a value that may be wrong. Every answer here
 * was compared with Chromium's (e2e/tests/web-battery.spec.ts).
 */

/** What a value relative to something is worked out with. Lengths are in px. */
export interface ValueContext {
  /** The font size `em` is of: the element's own, and its parent's for `font-size` itself. */
  em?: number;
  rem?: number;
  vw?: number;
  vh?: number;
  /** `currentcolor`. */
  color?: string;
  /** The parent's font weight, for `bolder` and `lighter`. */
  weight?: number;
  /** The screen's pixels to one of CSS's: a border is a whole number of them. */
  ratio?: number;
  /** An SVG attribute's value, whose lengths may have no unit. */
  svg?: boolean;
}

/** What it still needs: `e` the font size, `r` the root's, `v` the window, `c` the colour, `w` the parent's weight. */
export type Needs = string;

/** The value, or what it needs; null for one CSS leaves out, undefined for one that is not known here. */
export type Worked = { value: string } | { needs: Needs } | null | undefined;

class NotKnown extends Error {}
class NotValid extends Error {}

/** One reading of one value: what it was given, and what it turned out to need. */
interface Reading {
  ctx: ValueContext | null;
  needs: Set<string>;
}

const notKnown = (): never => { throw new NotKnown(); };
const notValid = (): never => { throw new NotValid(); };

// ---- Text ----

/** `text` cut at each `mark` (or at white space) that is in no brackets and no quotes. */
export function splitCss(text: string, mark: ',' | ' ' | ';' | '/'): string[] {
  const out: string[] = [];
  let depth = 0;
  let from = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '\\') i++;
    else if (c === '"' || c === "'") {
      for (i++; i < text.length && text[i] !== c; i++) if (text[i] === '\\') i++;
    } else if (c === '(' || c === '[' || c === '{') depth++;
    else if (c === ')' || c === ']' || c === '}') depth--;
    else if (depth === 0 && (mark === ' ' ? /\s/.test(c) : c === mark)) {
      out.push(text.slice(from, i));
      from = i + 1;
    }
  }
  out.push(text.slice(from));
  const parts = out.map((part) => part.trim());
  return mark === ' ' ? parts.filter((part) => part !== '') : parts;
}

/** Whether nothing in the text is left open and nothing closes what was not opened. */
function balanced(text: string): boolean {
  let depth = 0;
  for (const c of text) {
    if (c === '(') depth++;
    else if (c === ')' && --depth < 0) return false;
  }
  return depth === 0;
}

/** A number as a browser writes it: six digits, and no more than it has. */
export function numberText(n: number): string {
  if (!Number.isFinite(n)) return notKnown();
  const short = Number(Math.fround(n).toPrecision(6));
  return String(short === 0 ? 0 : short);
}
const px = (n: number): string => `${numberText(n)}px`;

/** `name(inside)`, or null. */
function functionOf(text: string): { name: string; inside: string } | null {
  const open = text.indexOf('(');
  if (open <= 0 || text[text.length - 1] !== ')') return null;
  const name = text.slice(0, open).toLowerCase();
  if (!/^-?[a-z][\w-]*$/.test(name)) return null;
  const inside = text.slice(open + 1, -1);
  return balanced(inside) ? { name, inside } : null;
}

// ---- Numbers and lengths ----

const NUMBER = /^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?$/i;
const DIMENSION = /^([-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?)([a-z%]+)$/i;
const ABSOLUTE: Record<string, number> = { px: 1, in: 96, cm: 96 / 2.54, mm: 96 / 25.4, q: 96 / 101.6, pt: 4 / 3, pc: 16 };
const MATHS = /^(?:calc|min|max|clamp|-webkit-calc)$/;

/** A sum of a length and a share of something: `50% + 10px`. A bare number has neither. */
interface Amount {
  kind: 'number' | 'length' | 'percent' | 'mixed' | 'angle' | 'time';
  n: number;
  /** The share, where it is mixed with a length. */
  share: number;
}

function need(reading: Reading, what: string): void {
  reading.needs.add(what);
}

function dimension(text: string, reading: Reading): Amount {
  if (NUMBER.test(text)) return { kind: 'number', n: Number(text), share: 0 };
  const m = DIMENSION.exec(text);
  if (!m) return notValid();
  const n = Number(m[1]);
  const unit = m[2].toLowerCase();
  const length = (of: number | undefined, what: string): Amount => {
    if (of === undefined) need(reading, what);
    return { kind: 'length', n: n * (of ?? 0), share: 0 };
  };
  if (unit === '%') return { kind: 'percent', n, share: 0 };
  if (ABSOLUTE[unit] !== undefined) return { kind: 'length', n: n * ABSOLUTE[unit], share: 0 };
  const ctx = reading.ctx;
  if (unit === 'em') return length(ctx?.em, 'e');
  if (unit === 'rem') return length(ctx?.rem, 'r');
  if (/^[sld]?vw$/.test(unit)) return length(ctx?.vw, 'v');
  if (/^[sld]?vh$/.test(unit)) return length(ctx?.vh, 'v');
  if (/^[sld]?vmin$/.test(unit)) return length(ctx?.vw === undefined || ctx.vh === undefined ? undefined : Math.min(ctx.vw, ctx.vh), 'v');
  if (/^[sld]?vmax$/.test(unit)) return length(ctx?.vw === undefined || ctx.vh === undefined ? undefined : Math.max(ctx.vw, ctx.vh), 'v');
  const turn: Record<string, number> = { deg: 1, grad: 0.9, rad: 180 / Math.PI, turn: 360 };
  if (turn[unit] !== undefined) return { kind: 'angle', n: n * turn[unit], share: 0 };
  if (unit === 's' || unit === 'ms') return { kind: 'time', n: unit === 's' ? n : n / 1000, share: 0 };
  // By the letters of a font (ex, ch, lh), a container (cqw), or a newer unit.
  if (/^(?:r?ex|r?ch|r?cap|r?ic|r?lh|cq(?:w|h|i|b|min|max)|[sld]?v[ib]|dpi|dpcm|dppx|x|fr|hz|khz)$/.test(unit)) return notKnown();
  return notValid();
}

const plus = (a: Amount, b: Amount, by: 1 | -1): Amount => {
  if (a.kind === b.kind && a.kind !== 'mixed') return { kind: a.kind, n: a.n + by * b.n, share: 0 };
  const lengthOf = (x: Amount) => (x.kind === 'length' || x.kind === 'mixed' ? x.n : x.kind === 'percent' ? 0 : notValid());
  const shareOf = (x: Amount) => (x.kind === 'percent' ? x.n : x.share);
  return { kind: 'mixed', n: lengthOf(a) + by * lengthOf(b), share: shareOf(a) + by * shareOf(b) };
};
const times = (a: Amount, by: number): Amount => ({ kind: a.kind, n: a.n * by, share: a.share * by });

/** What is inside `calc()` and its like. */
function sum(text: string, reading: Reading): Amount {
  const tokens: string[] = [];
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if (/\s/.test(c)) {
      let j = i;
      while (j < text.length && /\s/.test(text[j])) j++;
      // A sign with a space on both sides is a sum's; without, a number's.
      if (/[-+]/.test(text[j] ?? '') && /\s/.test(text[j + 1] ?? '')) { tokens.push(text[j]); i = j + 2; }
      else i = j;
    } else if (c === '*' || c === '/' || c === '(' || c === ')') { tokens.push(c); i++; }
    else {
      const m = /^(?:[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?[a-z%]*|-?[a-z][\w-]*)/i.exec(text.slice(i));
      if (!m) return notValid();
      i += m[0].length;
      if (text[i] === '(') {
        let depth = 0;
        const from = i;
        for (; i < text.length; i++) { if (text[i] === '(') depth++; else if (text[i] === ')' && --depth === 0) break; }
        tokens.push(`${m[0]}${text.slice(from, ++i)}`);
      } else tokens.push(m[0]);
    }
  }
  let at = 0;
  const one = (): Amount => {
    const token = tokens[at++];
    if (token === undefined) return notValid();
    if (token === '(') {
      const inside = add();
      if (tokens[at++] !== ')') return notValid();
      return inside;
    }
    if (/^pi$/i.test(token)) return { kind: 'number', n: Math.PI, share: 0 };
    if (/^e$/i.test(token)) return { kind: 'number', n: Math.E, share: 0 };
    return amount(token, reading);
  };
  const multiply = (): Amount => {
    let left = one();
    while (tokens[at] === '*' || tokens[at] === '/') {
      const by = tokens[at++];
      const right = one();
      if (by === '/') {
        if (right.kind !== 'number') return notKnown();
        if (right.n === 0) return notKnown();
        left = times(left, 1 / right.n);
      } else if (right.kind === 'number') left = times(left, right.n);
      else if (left.kind === 'number') left = times(right, left.n);
      else return notValid();
    }
    return left;
  };
  const add = (): Amount => {
    let left = multiply();
    while (tokens[at] === '+' || tokens[at] === '-') {
      const by = tokens[at++] === '+' ? 1 : -1;
      left = plus(left, multiply(), by);
    }
    return left;
  };
  const got = add();
  return at === tokens.length ? got : notValid();
}

/** One number, length, share, angle or time, `calc()` and its like worked out. */
function amount(text: string, reading: Reading): Amount {
  const made = functionOf(text);
  if (!made) return dimension(text, reading);
  if (!MATHS.test(made.name)) return /^(?:abs|sign|round|mod|rem|sin|cos|tan|asin|acos|atan2?|pow|sqrt|hypot|log|exp|env|attr|anchor(?:-size)?|fit-content|if|random|progress|calc-size|sibling-(?:index|count))$/.test(made.name) ? notKnown() : notValid();
  if (made.name === 'calc' || made.name === '-webkit-calc') return sum(made.inside, reading);
  const parts = splitCss(made.inside, ',').map((part) => sum(part, reading));
  // Which is the greater of a length and a share is the page's to say.
  if (parts.some((part) => part.kind !== parts[0].kind || part.kind === 'mixed')) return notKnown();
  const all = parts.map((part) => part.n);
  if (made.name === 'clamp') {
    if (all.length !== 3) return notValid();
    return { kind: parts[0].kind, n: Math.max(all[0], Math.min(all[1], all[2])), share: 0 };
  }
  return { kind: parts[0].kind, n: made.name === 'min' ? Math.min(...all) : Math.max(...all), share: 0 };
}

interface LengthRule {
  /** Words it may be instead. */
  words?: string;
  /** Whether it may be a share. */
  share?: boolean;
  /** Whether it may be below nought. */
  below?: boolean;
  /** Whether a bare number is one of its values (`line-height: 1.5`). */
  bare?: boolean;
}
const SIZING = 'min-content max-content fit-content -webkit-fill-available stretch';

function length(text: string, rule: LengthRule, reading: Reading): string {
  const word = text.toLowerCase();
  if (rule.words && ` ${rule.words} `.includes(` ${word} `)) return word;
  const got = amount(text, reading);
  if (got.kind === 'number') {
    if (got.n === 0 && !text.includes('(')) return '0px';
    if (reading.ctx?.svg) return px(got.n);
    if (!rule.bare) return notValid();
    if (got.n < 0) return notValid();
    return numberText(got.n);
  }
  if (got.kind === 'percent') {
    if (!rule.share) return notValid();
    if (got.n < 0 && !rule.below) return text.includes('(') ? '0%' : notValid();
    return `${numberText(got.n)}%`;
  }
  if (got.kind === 'mixed') return rule.share ? notKnown() : notValid();
  if (got.kind !== 'length') return notValid();
  if (got.n < 0 && !rule.below) return text.includes('(') ? '0px' : notValid();
  return px(got.n);
}

const numberOf = (text: string, reading: Reading): number => {
  const got = amount(text, reading);
  return got.kind === 'number' ? got.n : notValid();
};

// ---- Colours ----

const NAMED: Record<string, string> = {};
('aliceblue f0f8ff antiquewhite faebd7 aqua 00ffff aquamarine 7fffd4 azure f0ffff beige f5f5dc bisque ffe4c4 black 000000 blanchedalmond ffebcd blue 0000ff blueviolet 8a2be2 brown a52a2a burlywood deb887 cadetblue 5f9ea0 chartreuse 7fff00 chocolate d2691e coral ff7f50 cornflowerblue 6495ed cornsilk fff8dc crimson dc143c cyan 00ffff darkblue 00008b darkcyan 008b8b darkgoldenrod b8860b darkgray a9a9a9 darkgreen 006400 darkgrey a9a9a9 darkkhaki bdb76b darkmagenta 8b008b darkolivegreen 556b2f darkorange ff8c00 darkorchid 9932cc darkred 8b0000 darksalmon e9967a darkseagreen 8fbc8f darkslateblue 483d8b darkslategray 2f4f4f darkslategrey 2f4f4f darkturquoise 00ced1 darkviolet 9400d3 deeppink ff1493 deepskyblue 00bfff dimgray 696969 dimgrey 696969 dodgerblue 1e90ff firebrick b22222 floralwhite fffaf0 forestgreen 228b22 fuchsia ff00ff gainsboro dcdcdc ghostwhite f8f8ff gold ffd700 goldenrod daa520 gray 808080 green 008000 greenyellow adff2f grey 808080 honeydew f0fff0 hotpink ff69b4 indianred cd5c5c indigo 4b0082 ivory fffff0 khaki f0e68c lavender e6e6fa lavenderblush fff0f5 lawngreen 7cfc00 lemonchiffon fffacd lightblue add8e6 lightcoral f08080 lightcyan e0ffff lightgoldenrodyellow fafad2 lightgray d3d3d3 lightgreen 90ee90 lightgrey d3d3d3 lightpink ffb6c1 lightsalmon ffa07a lightseagreen 20b2aa lightskyblue 87cefa lightslategray 778899 lightslategrey 778899 lightsteelblue b0c4de lightyellow ffffe0 lime 00ff00 limegreen 32cd32 linen faf0e6 magenta ff00ff maroon 800000 mediumaquamarine 66cdaa mediumblue 0000cd mediumorchid ba55d3 mediumpurple 9370db mediumseagreen 3cb371 mediumslateblue 7b68ee mediumspringgreen 00fa9a mediumturquoise 48d1cc mediumvioletred c71585 midnightblue 191970 mintcream f5fffa mistyrose ffe4e1 moccasin ffe4b5 navajowhite ffdead navy 000080 oldlace fdf5e6 olive 808000 olivedrab 6b8e23 orange ffa500 orangered ff4500 orchid da70d6 palegoldenrod eee8aa palegreen 98fb98 paleturquoise afeeee palevioletred db7093 papayawhip ffefd5 peachpuff ffdab9 peru cd853f pink ffc0cb plum dda0dd powderblue b0e0e6 purple 800080 rebeccapurple 663399 red ff0000 rosybrown bc8f8f royalblue 4169e1 saddlebrown 8b4513 salmon fa8072 sandybrown f4a460 seagreen 2e8b57 seashell fff5ee sienna a0522d silver c0c0c0 skyblue 87ceeb slateblue 6a5acd slategray 708090 slategrey 708090 snow fffafa springgreen 00ff7f steelblue 4682b4 tan d2b48c teal 008080 thistle d8bfd8 tomato ff6347 turquoise 40e0d0 violet ee82ee wheat f5deb3 white ffffff whitesmoke f5f5f5 yellow ffff00 yellowgreen 9acd32')
  .split(' ').forEach((word, i, all) => { if (i % 2 === 0) NAMED[word] = all[i + 1]; });
const COLOR_FUNCTIONS = /^(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color|color-mix|light-dark|device-cmyk|contrast-color|-webkit-gradient)$/;
const SYSTEM_COLORS = /^(?:-webkit-(?:link|activelink|focus-ring-color|text)|-internal-.*|accentcolor(?:text)?|activetext|buttonborder|buttonface|buttontext|canvas(?:text)?|field(?:text)?|graytext|highlight(?:text)?|linktext|mark(?:text)?|selecteditem(?:text)?|visitedtext|window(?:text|frame)?|menu(?:text)?|threed(?:darkshadow|face|highlight|lightshadow|shadow)|(?:in)?active(?:border|caption|captiontext)|inactivecaptiontext|appworkspace|background|button(?:highlight|shadow)|captiontext|info(?:background|text)|scrollbar)$/;

const clampTo = (n: number, low: number, high: number): number => Math.max(low, Math.min(high, n));

function rgb(r: number, g: number, b: number, a: number): string {
  const byte = (n: number) => clampTo(Math.round(n), 0, 255);
  const alpha = clampTo(a, 0, 1);
  return alpha === 1 ? `rgb(${byte(r)}, ${byte(g)}, ${byte(b)})` : `rgba(${byte(r)}, ${byte(g)}, ${byte(b)}, ${alphaText(alpha)})`;
}
/** It is kept as one of 256 steps: said in two digits where they read back as the same one, and in three where they do not. */
function alphaText(alpha: number): string {
  const step = Math.round(alpha * 255);
  const two = Math.round((step / 255) * 100) / 100;
  return numberText(Math.round(two * 255) === step ? two : Math.round((step / 255) * 1000) / 1000);
}

/** The parts of `rgb(1 2 3 / 50%)` or `rgb(1, 2, 3, .5)`; `none` is null. */
function channels(inside: string, reading: Reading): { parts: Array<Amount | null>; alpha: number; old: boolean } {
  if (/^\s*from\b/i.test(inside)) return notKnown();
  const old = inside.includes(',') && splitCss(inside, ',').length > 1;
  let words: string[];
  let alpha: string | undefined;
  if (old) {
    words = splitCss(inside, ',');
    alpha = words[3];
    if (words.length > 4) return notValid();
    words = words.slice(0, 3);
  } else {
    const halves = splitCss(inside, '/');
    if (halves.length > 2) return notValid();
    words = splitCss(halves[0], ' ');
    alpha = halves[1];
  }
  if (words.length !== 3) return notValid();
  const parts = words.map((word) => (/^none$/i.test(word) ? (old ? notValid() : null) : amount(word, reading)));
  let a = 1;
  if (alpha !== undefined) {
    if (/^none$/i.test(alpha)) a = old ? notValid() : 0;
    else {
      const got = amount(alpha, reading);
      a = got.kind === 'number' ? got.n : got.kind === 'percent' ? got.n / 100 : notValid();
    }
  }
  return { parts, alpha: a, old };
}

export function color(text: string, reading: Reading): string {
  const word = text.toLowerCase();
  if (word === 'transparent') return 'rgba(0, 0, 0, 0)';
  if (word === 'currentcolor') {
    if (reading.ctx?.color === undefined) { need(reading, 'c'); return ''; }
    return reading.ctx.color;
  }
  const hex = /^#([0-9a-f]+)$/.exec(Object.prototype.hasOwnProperty.call(NAMED, word) ? `#${NAMED[word]}` : word);
  if (hex) {
    if (![3, 4, 6, 8].includes(hex[1].length)) return notValid();
    const d = hex[1].length < 6 ? hex[1].replace(/./g, '$&$&') : hex[1];
    const at = (from: number) => parseInt(d.slice(from, from + 2), 16);
    return rgb(at(0), at(2), at(4), d.length === 8 ? at(6) / 255 : 1);
  }
  const made = functionOf(word);
  if (!made) return SYSTEM_COLORS.test(word) ? notKnown() : notValid();
  if (!COLOR_FUNCTIONS.test(made.name)) return MATHS.test(made.name) ? notValid() : /^(?:if|attr|env|image-set|url|.*gradient)$/.test(made.name) ? notValid() : notValid();
  if (/^rgba?$/.test(made.name)) {
    const { parts, alpha, old } = channels(made.inside, reading);
    if (old && parts.some((part) => part!.kind !== parts[0]!.kind)) return notValid();
    const [r, g, b] = parts.map((part) => (part === null ? 0 : part.kind === 'number' ? part.n : part.kind === 'percent' ? part.n * 2.55 : notValid()));
    return rgb(r, g, b, alpha);
  }
  if (/^hsla?$/.test(made.name)) {
    const { parts, alpha, old } = channels(made.inside, reading);
    const [hue, saturation, light] = parts;
    const h = hue === null ? 0 : hue.kind === 'number' || hue.kind === 'angle' ? hue.n : notValid();
    const share = (part: Amount | null) => (part === null ? 0 : part.kind === 'percent' || (part.kind === 'number' && !old) ? clampTo(part.n, 0, 100) / 100 : notValid());
    const s = share(saturation);
    const l = share(light);
    const turned = ((h % 360) + 360) % 360;
    const at = (k: number) => {
      const place = (k + turned / 30) % 12;
      return 255 * (l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(place - 3, 9 - place, 1)));
    };
    return rgb(at(0), at(8), at(4), alpha);
  }
  if (made.name === 'oklch' || made.name === 'oklab' || made.name === 'lab' || made.name === 'lch') {
    const { parts, alpha, old } = channels(made.inside, reading);
    if (old) return notValid();
    // `none` and what is out of its range are said in ways that changed from one version to the next.
    if (parts.some((part) => part === null)) return notKnown();
    const ok = made.name.startsWith('ok');
    const polar = made.name.endsWith('ch');
    const [lightness, second, third] = parts as Amount[];
    const l = lightness.kind === 'percent' ? (ok ? lightness.n / 100 : lightness.n) : lightness.kind === 'number' ? lightness.n : notValid();
    const whole = ok ? 0.4 : polar ? 150 : 125;
    const flat = (part: Amount) => (part.kind === 'percent' ? (part.n / 100) * whole : part.kind === 'number' ? part.n : notValid());
    const a = flat(second);
    const b = polar ? (third.kind === 'number' || third.kind === 'angle' ? third.n : notValid()) : flat(third);
    if (l < 0 || l > (ok ? 1 : 100) || (polar && (a < 0 || b < 0 || b >= 360))) return notKnown();
    const opacity = clampTo(alpha, 0, 1);
    return `${made.name}(${numberText(l)} ${numberText(a)} ${numberText(b)}${opacity === 1 ? '' : ` / ${numberText(opacity)}`})`;
  }
  return notKnown();
}

// ---- Lists, functions, pictures ----

const isWord = (text: string, words: string): boolean => ` ${words} `.includes(` ${text.toLowerCase()} `);

function time(text: string, reading: Reading): string {
  const got = amount(text, reading);
  return got.kind === 'time' ? `${numberText(got.n)}s` : notValid();
}
function curve(text: string, reading: Reading): string {
  const word = text.toLowerCase();
  if (isWord(word, 'ease linear ease-in ease-out ease-in-out')) return word;
  if (word === 'step-start') return 'steps(1, start)';
  if (word === 'step-end') return 'steps(1)';
  const made = functionOf(word);
  if (made?.name === 'cubic-bezier') {
    const n = splitCss(made.inside, ',').map((part) => numberOf(part, reading));
    if (n.length !== 4 || n[0] < 0 || n[0] > 1 || n[2] < 0 || n[2] > 1) return notValid();
    return `cubic-bezier(${n.map(numberText).join(', ')})`;
  }
  if (made?.name === 'steps') {
    const [count, where = 'end'] = splitCss(made.inside, ',');
    if (!/^\+?\d+$/.test(count) || Number(count) < 1 || !isWord(where, 'start end jump-start jump-end jump-none jump-both')) return notValid();
    if (!isWord(where, 'start end')) return notKnown();
    return where === 'end' ? `steps(${Number(count)})` : `steps(${Number(count)}, start)`;
  }
  return made ? notKnown() : notValid();
}

/** Each part of a list by itself. */
const listed = (text: string, one: (part: string) => string): string => {
  const parts = splitCss(text, ',');
  if (parts.some((part) => part === '')) return notValid();
  return parts.map(one).join(', ');
};

function shadow(text: string, reading: Reading, box: boolean): string {
  if (/^none$/i.test(text)) return 'none';
  return listed(text, (one) => {
    const words = splitCss(one, ' ');
    const lengths: string[] = [];
    let paint = '';
    let inset = false;
    let ended = false;
    for (const word of words) {
      if (box && /^inset$/i.test(word) && !inset) inset = true;
      else if (/^[-+.\d]|^(?:calc|min|max|clamp)\(/i.test(word)) {
        if (ended) return notValid();
        lengths.push(length(word, { below: lengths.length !== 2 }, reading));
        continue;
      } else if (paint === '') paint = color(word, reading) || 'needed';
      else return notValid();
      if (lengths.length) ended = true;
    }
    if (lengths.length < 2 || lengths.length > (box ? 4 : 3)) return notValid();
    while (lengths.length < (box ? 4 : 3)) lengths.push('0px');
    return `${paint || color('currentcolor', reading)} ${lengths.join(' ')}${inset ? ' inset' : ''}`;
  });
}

function filter(text: string, reading: Reading): string {
  if (/^none$/i.test(text)) return 'none';
  return splitCss(text, ' ').map((one) => {
    const made = functionOf(one);
    if (!made) return notValid();
    if (made.name === 'blur') return `blur(${made.inside.trim() === '' ? '0px' : length(made.inside.trim(), {}, reading)})`;
    if (/^(?:brightness|contrast|saturate|grayscale|sepia|invert|opacity)$/.test(made.name)) {
      const got = made.inside.trim() === '' ? { kind: 'number', n: 1 } : amount(made.inside.trim(), reading);
      const n = got.kind === 'percent' ? got.n / 100 : got.kind === 'number' ? got.n : notValid();
      if (n < 0) return notValid();
      return `${made.name}(${numberText(/^(?:grayscale|sepia|invert|opacity)$/.test(made.name) ? Math.min(1, n) : n)})`;
    }
    if (made.name === 'hue-rotate') {
      const got = made.inside.trim() === '' ? { kind: 'angle', n: 0 } : amount(made.inside.trim(), reading);
      return got.kind === 'angle' || got.n === 0 ? `hue-rotate(${numberText(got.n)}deg)` : notValid();
    }
    return /^(?:drop-shadow|url)$/.test(made.name) ? notKnown() : notValid();
  }).join(' ');
}

type Matrix = number[];
const IDENTITY: Matrix = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
/** `b` done first, then `a`; by columns, as CSS writes a matrix. */
function multiplied(a: Matrix, b: Matrix): Matrix {
  const out: Matrix = [];
  for (let col = 0; col < 4; col++) for (let row = 0; row < 4; row++) {
    let n = 0;
    for (let k = 0; k < 4; k++) n += a[k * 4 + row] * b[col * 4 + k];
    out.push(n);
  }
  return out;
}

function transform(text: string, reading: Reading): string {
  if (/^none$/i.test(text)) return 'none';
  let all = IDENTITY;
  for (const one of splitCss(text.replace(/\)(?=[a-z])/gi, ') '), ' ')) {
    const made = functionOf(one);
    if (!made) return notValid();
    const args = splitCss(made.inside, ',');
    // Of the element's own size, which is the page's to know.
    const move = (arg: string | undefined): number => {
      if (arg === undefined) return 0;
      const got = amount(arg, reading);
      if ((got.kind === 'percent' && got.n !== 0) || got.kind === 'mixed') return notKnown();
      return got.kind === 'length' || got.n === 0 ? got.n : notValid();
    };
    const share = (arg: string): number => { const got = amount(arg, reading); return got.kind === 'number' ? got.n : got.kind === 'percent' ? got.n / 100 : notValid(); };
    const turn = (arg: string): number => { const got = amount(arg, reading); return got.kind === 'angle' || got.n === 0 ? (got.n * Math.PI) / 180 : notValid(); };
    const takes = (least: number, most = least) => { if (args.length < least || args.length > most || args.some((arg) => arg === '')) notValid(); };
    const m = IDENTITY.slice();
    switch (made.name) {
      case 'matrix': takes(6); { const n = args.map((arg) => numberOf(arg, reading)); m[0] = n[0]; m[1] = n[1]; m[4] = n[2]; m[5] = n[3]; m[12] = n[4]; m[13] = n[5]; } break;
      case 'matrix3d': takes(16); args.forEach((arg, i) => { m[i] = numberOf(arg, reading); }); break;
      case 'translate': takes(1, 2); m[12] = move(args[0]); m[13] = move(args[1]); break;
      case 'translatex': takes(1); m[12] = move(args[0]); break;
      case 'translatey': takes(1); m[13] = move(args[0]); break;
      case 'translatez': takes(1); m[14] = move(args[0]); break;
      case 'translate3d': takes(3); m[12] = move(args[0]); m[13] = move(args[1]); m[14] = move(args[2]); break;
      case 'scale': takes(1, 2); m[0] = share(args[0]); m[5] = args[1] === undefined ? m[0] : share(args[1]); break;
      case 'scalex': takes(1); m[0] = share(args[0]); break;
      case 'scaley': takes(1); m[5] = share(args[0]); break;
      case 'scalez': takes(1); m[10] = share(args[0]); break;
      case 'scale3d': takes(3); m[0] = share(args[0]); m[5] = share(args[1]); m[10] = share(args[2]); break;
      case 'rotate': case 'rotatez': { takes(1); const a = turn(args[0]); m[0] = m[5] = Math.cos(a); m[1] = Math.sin(a); m[4] = -m[1]; break; }
      case 'rotatex': { takes(1); const a = turn(args[0]); m[5] = m[10] = Math.cos(a); m[6] = Math.sin(a); m[9] = -m[6]; break; }
      case 'rotatey': { takes(1); const a = turn(args[0]); m[0] = m[10] = Math.cos(a); m[8] = Math.sin(a); m[2] = -m[8]; break; }
      case 'skew': takes(1, 2); m[4] = Math.tan(turn(args[0])); m[1] = args[1] === undefined ? 0 : Math.tan(turn(args[1])); break;
      case 'skewx': takes(1); m[4] = Math.tan(turn(args[0])); break;
      case 'skewy': takes(1); m[1] = Math.tan(turn(args[0])); break;
      case 'perspective': { takes(1); const d = /^none$/i.test(args[0]) ? 0 : move(args[0]); if (d < 0) return notValid(); if (d > 0) m[11] = -1 / Math.max(1, d); break; }
      case 'rotate3d': return notKnown();
      default: return notValid();
    }
    all = multiplied(all, m);
  }
  const flat = [2, 3, 6, 7, 8, 9, 11, 14].every((i) => all[i] === 0) && all[10] === 1 && all[15] === 1;
  const said = (flat ? [0, 1, 4, 5, 12, 13] : all.map((_, i) => i)).map((i) => {
    // What a turn by a quarter leaves of nought is written out by a browser, and not alike by each.
    if (all[i] !== 0 && Math.abs(all[i]) < 1e-5) return notKnown();
    return numberText(all[i]);
  });
  return `${flat ? 'matrix' : 'matrix3d'}(${said.join(', ')})`;
}

/** `url("…")` of an address, made whole by the page's own. */
export type ResolveAddress = (address: string) => string | null;

const stringOf = (text: string): string | null => {
  const m = /^(["'])([\s\S]*)\1$/.exec(text);
  return m && !m[2].includes('\\') && !m[2].includes(m[1]) ? m[2] : null;
};

function picture(text: string, resolve: ResolveAddress): string {
  return listed(text, (one) => {
    if (/^none$/i.test(one)) return 'none';
    const made = functionOf(one);
    if (!made) return notValid();
    if (made.name === 'url') {
      const inside = made.inside.trim();
      const address = stringOf(inside) ?? (/["'\s\\()]/.test(inside) ? notKnown() : inside);
      const whole = resolve(address);
      return whole === null || /["\\]/.test(whole) ? notKnown() : `url("${whole}")`;
    }
    return /gradient$|^(?:image-set|-webkit-image-set|cross-fade|-webkit-cross-fade|element|paint|image|light-dark)$/.test(made.name) ? notKnown() : notValid();
  });
}

const GENERIC = 'serif sans-serif monospace cursive fantasy system-ui ui-serif ui-sans-serif ui-monospace ui-rounded math emoji fangsong -webkit-body -webkit-standard -webkit-pictograph';
function family(text: string): string {
  return listed(text, (one) => {
    if (/^["']/.test(one)) {
      const name = stringOf(one);
      if (name === null) return notKnown();
      if (name === '') return '""';
      // Said without its quotes where it is one name of plain letters, and not a word of CSS's.
      return /^-?[a-z_][\w-]*$/i.test(name) && !isWord(name, `${GENERIC} inherit initial unset revert revert-layer default`) ? name : `"${name}"`;
    }
    const words = one.split(/\s+/);
    if (words.some((word) => !/^-?-?[a-z_\u0080-\uffff][\w\u0080-\uffff-]*$/i.test(word))) return one.includes('\\') ? notKnown() : notValid();
    if (words.length === 1) return isWord(one, GENERIC) ? one.toLowerCase() : isWord(one, 'inherit initial unset revert revert-layer default') ? notValid() : one;
    return `"${words.join(' ')}"`;
  });
}

// ---- The properties ----

type Read = (text: string, reading: Reading, resolve: ResolveAddress) => string;
export interface StyleProperty {
  inherited: boolean;
  /** What it is where nothing says; null where that is not known here. */
  initial: string | null;
  /** Whether a transition goes through what is between two of its values. */
  moves: boolean;
  read: Read;
}

const words = (list: string, unsure = ''): Read => (text) => {
  const word = text.toLowerCase().replace(/\s+/g, ' ');
  return isWord(word, list) ? word : unsure !== '' && splitCss(word, ' ').every((part) => isWord(part, unsure)) ? notKnown() : notValid();
};
const lengths = (rule: LengthRule): Read => (text, reading) => length(text, rule, reading);
/** Lengths of a border are whole pixels of the screen's, and at least one. */
const line: Read = (text, reading) => {
  const word = text.toLowerCase();
  const got = word === 'thin' ? '1px' : word === 'medium' ? '3px' : word === 'thick' ? '5px' : length(text, {}, reading);
  if (reading.needs.size) return got;
  const n = parseFloat(got);
  const ratio = reading.ctx?.ratio;
  if (Number.isInteger(n)) return got;
  if (ratio === undefined) { need(reading, 'v'); return got; }
  return n * ratio < 1 ? px(1 / ratio) : px(Math.floor(n * ratio + 1e-4) / ratio);
};
const paint: Read = (text, reading) => color(text, reading);
/** A number as it is written, of no other kind. */
const plain = (from: number, to: number, share = false, whole = false): Read => (text, reading) => {
  const got = amount(text, reading);
  const n = got.kind === 'number' ? got.n : share && got.kind === 'percent' ? got.n / 100 : notValid();
  if (whole && !Number.isInteger(n)) return text.includes('(') ? numberText(Math.round(n)) : notValid();
  return numberText(n);
  // (Bounds are the caller's: opacity keeps to them, a flex below nought is none.)
  void from; void to;
};
const PLACES = 'normal stretch center start end flex-start flex-end baseline';
const LINES = 'none hidden dotted dashed solid double groove ridge inset outset';

export const PROPS: Record<string, StyleProperty> = Object.create(null);
function property(names: string, read: Read, initial: string | null, { inherited = false, moves = false } = {}): void {
  for (const name of names.split(' ')) PROPS[name] = { inherited, initial, moves, read };
}
const INHERITED = { inherited: true };
const MOVES = { moves: true };
const BOTH = { inherited: true, moves: true };

property('display', words('none block inline inline-block flex inline-flex grid inline-grid flow-root contents list-item table inline-table table-row table-cell table-column table-column-group table-caption table-row-group table-header-group table-footer-group', '-webkit-box -webkit-inline-box -webkit-flex -webkit-inline-flex block inline flow flow-root table flex grid list-item math ruby ruby-text grid-lanes inline-grid-lanes'), 'inline');
property('position', (text, reading, resolve) => (/^-webkit-sticky$/i.test(text) ? 'sticky' : words('static relative absolute fixed sticky')(text, reading, resolve)), 'static');
property('float', words('none left right', 'inline-start inline-end'), 'none');
property('clear', words('none left right both', 'inline-start inline-end'), 'none');
property('visibility', words('visible hidden collapse'), 'visible', BOTH);
property('box-sizing', words('content-box border-box'), 'content-box');
property('overflow-x overflow-y', (text, reading, resolve) => (/^overlay$/i.test(text) ? 'auto' : words('visible hidden scroll auto clip')(text, reading, resolve)), 'visible');
property('top right bottom left', lengths({ words: 'auto', share: true, below: true }), 'auto', MOVES);
property('margin-top margin-right margin-bottom margin-left', lengths({ words: 'auto', share: true, below: true }), '0px', MOVES);
property('padding-top padding-right padding-bottom padding-left', lengths({ share: true }), '0px', MOVES);
property('width height', lengths({ words: `auto ${SIZING}`, share: true }), 'auto', MOVES);
property('min-width min-height', lengths({ words: `auto ${SIZING}`, share: true }), 'auto', MOVES);
property('max-width max-height', lengths({ words: `none ${SIZING}`, share: true }), 'none', MOVES);
property('border-top-width border-right-width border-bottom-width border-left-width outline-width', line, '3px', MOVES);
property('border-top-style border-right-style border-bottom-style border-left-style', words(LINES), 'none');
property('outline-style', words(`auto ${LINES.replace('hidden ', '')}`), 'none');
property('border-top-color border-right-color border-bottom-color border-left-color outline-color text-decoration-color -webkit-text-fill-color -webkit-text-stroke-color', paint, 'currentcolor', MOVES);
PROPS['-webkit-text-fill-color'].inherited = PROPS['-webkit-text-stroke-color'].inherited = true;
property('outline-offset', lengths({ below: true }), '0px', MOVES);
property('border-top-left-radius border-top-right-radius border-bottom-right-radius border-bottom-left-radius', (text, reading) => {
  const [across, down, more] = splitCss(text, ' ').map((part) => length(part, { share: true }, reading));
  if (more !== undefined) return notValid();
  return down === undefined || down === across ? across : `${across} ${down}`;
}, '0px', MOVES);
property('color', paint, null, BOTH);
property('background-color', paint, 'rgba(0, 0, 0, 0)', MOVES);
property('caret-color accent-color', (text, reading) => (/^auto$/i.test(text) ? 'auto' : color(text, reading)), 'auto', MOVES);
PROPS['caret-color'].inherited = PROPS['accent-color'].inherited = true;
property('background-image', (text, _, resolve) => picture(text, resolve), 'none');
property('background-repeat', (text) => listed(text, (one) => {
  const [across, down, more] = splitCss(one.toLowerCase(), ' ');
  if (more !== undefined) return notValid();
  if (down === undefined) return isWord(across, 'repeat no-repeat repeat-x repeat-y space round') ? across : notValid();
  if (!isWord(across, 'repeat no-repeat space round') || !isWord(down, 'repeat no-repeat space round')) return notValid();
  return across === down ? across : across === 'repeat' && down === 'no-repeat' ? 'repeat-x' : across === 'no-repeat' && down === 'repeat' ? 'repeat-y' : `${across} ${down}`;
}), 'repeat');
property('background-size', (text, reading) => listed(text, (one) => {
  if (/^(?:cover|contain)$/i.test(one)) return one.toLowerCase();
  const [across, down, more] = splitCss(one, ' ').map((part) => length(part, { words: 'auto', share: true }, reading));
  if (more !== undefined) return notValid();
  return down === undefined || (across === 'auto' && down === 'auto') ? across : `${across} ${down}`;
}), 'auto', MOVES);
property('background-position', (text, reading) => listed(text, (one) => place(one, reading)), '0% 0%', MOVES);
property('object-position', (text, reading) => place(text, reading), '50% 50%', MOVES);
property('background-attachment', (text) => listed(text, (one) => words('scroll fixed local')(one, NONE, NOWHERE)), 'scroll');
property('background-clip', (text) => listed(text, (one) => words('border-box padding-box content-box text', 'border-area')(one, NONE, NOWHERE)), 'border-box');
property('background-origin', (text) => listed(text, (one) => words('border-box padding-box content-box')(one, NONE, NOWHERE)), 'padding-box');
property('z-index', (text, reading, resolve) => (/^auto$/i.test(text) ? 'auto' : plain(-Infinity, Infinity, false, true)(text, reading, resolve)), 'auto', MOVES);
property('order', plain(-Infinity, Infinity, false, true), '0', MOVES);
property('opacity', (text, reading) => numberText(clampTo(Number(plain(0, 1, true)(text, reading, NOWHERE)), 0, 1)), '1', MOVES);
property('fill-opacity stroke-opacity', (text, reading) => numberText(clampTo(Number(plain(0, 1, true)(text, reading, NOWHERE)), 0, 1)), '1', BOTH);
property('flex-grow flex-shrink', (text, reading) => {
  const said = plain(0, Infinity)(text, reading, NOWHERE);
  return Number(said) < 0 ? notValid() : said;
}, '0', MOVES);
PROPS['flex-shrink'] = { ...PROPS['flex-shrink'], initial: '1' };
property('flex-basis', lengths({ words: `auto content ${SIZING}`, share: true }), 'auto', MOVES);
property('flex-direction', words('row row-reverse column column-reverse'), 'row');
property('flex-wrap', words('nowrap wrap wrap-reverse'), 'nowrap');
property('justify-content', words(`${PLACES} left right space-between space-around space-evenly`, `${PLACES} left right safe unsafe first last`), 'normal');
property('align-content', words(`${PLACES} space-between space-around space-evenly`, `${PLACES} safe unsafe first last`), 'normal');
property('align-items', words(`${PLACES} self-start self-end`, `${PLACES} safe unsafe first last anchor-center`), 'normal');
property('align-self', words(`auto ${PLACES} self-start self-end`, `${PLACES} safe unsafe first last anchor-center`), 'auto');
property('justify-self', words(`auto ${PLACES} self-start self-end left right`, `${PLACES} safe unsafe first last anchor-center`), 'auto');
property('row-gap column-gap', lengths({ words: 'normal', share: true }), 'normal', MOVES);
property('grid-template-columns grid-template-rows', (text) => (/^none$/i.test(text) ? 'none' : notKnown()), 'none', MOVES);
property('grid-auto-flow', words('row column', 'row column dense'), 'row');
property('font-size', (text, reading) => {
  const word = text.toLowerCase();
  const named: Record<string, number> = { 'xx-small': 9, 'x-small': 10, small: 13, medium: 16, large: 18, 'x-large': 24, 'xx-large': 32, 'xxx-large': 48 };
  if (named[word]) return `${named[word]}px`;
  const parent = (): number => { if (reading.ctx?.em === undefined) need(reading, 'e'); return reading.ctx?.em ?? 0; };
  if (word === 'smaller') return px(parent() / 1.2);
  if (word === 'larger') return px(parent() * 1.2);
  if (word === 'math') return notKnown();
  const got = amount(text, reading);
  if (got.kind === 'number' && got.n !== 0 && !reading.ctx?.svg) return notValid();
  const size = got.kind === 'percent' ? (got.n / 100) * parent() : got.kind === 'mixed' ? got.n + (got.share / 100) * parent() : got.kind === 'length' || got.kind === 'number' ? got.n : notValid();
  if (size < 0 && !text.includes('(')) return notValid();
  return px(Math.max(0, size));
}, '16px', BOTH);
property('font-weight', (text, reading) => {
  const word = text.toLowerCase();
  if (word === 'normal') return '400';
  if (word === 'bold') return '700';
  if (word === 'bolder' || word === 'lighter') {
    const parent = reading.ctx?.weight;
    if (parent === undefined) { need(reading, 'w'); return ''; }
    if (word === 'bolder') return numberText(parent < 350 ? 400 : parent < 550 ? 700 : Math.max(900, parent));
    return numberText(parent < 100 ? parent : parent < 550 ? 100 : parent < 750 ? 400 : 700);
  }
  const n = numberOf(text, reading);
  return n < 1 || n > 1000 ? notValid() : numberText(n);
}, '400', BOTH);
property('font-style', words('normal italic', 'oblique italic'), 'normal', INHERITED);
property('font-family', family, null, INHERITED);
property('line-height', (text, reading) => {
  if (/^normal$/i.test(text)) return 'normal';
  const got = amount(text, reading);
  if (got.n < 0) return notValid();
  // A bare number is of each element's own size, whoever it is inherited from: kept as it is (lineHeight).
  if (got.kind === 'number') return numberText(got.n);
  if (got.kind === 'length') return px(got.n);
  if (got.kind !== 'percent') return got.kind === 'mixed' ? notKnown() : notValid();
  if (reading.ctx?.em === undefined) { need(reading, 'e'); return ''; }
  return px((got.n / 100) * reading.ctx.em);
}, 'normal', BOTH);
property('letter-spacing', (text, reading) => { const said = length(text, { words: 'normal', below: true }, reading); return said === '0px' && !reading.needs.size ? 'normal' : said; }, 'normal', BOTH);
property('word-spacing', (text, reading) => (/^normal$/i.test(text) ? '0px' : length(text, { below: true }, reading)), '0px', BOTH);
property('text-align', words('start end left right center justify -webkit-left -webkit-right -webkit-center', 'match-parent justify-all'), 'start', INHERITED);
property('text-transform', words('none capitalize uppercase lowercase', 'full-width full-size-kana capitalize uppercase lowercase math-auto'), 'none', INHERITED);
property('text-indent', (text, reading) => (/\s(?:hanging|each-line)|^(?:hanging|each-line)\b/i.test(text) ? notKnown() : length(text, { share: true, below: true }, reading)), '0px', BOTH);
property('text-overflow', words('clip ellipsis'), 'clip');
property('text-decoration-line', (text) => {
  const got = splitCss(text.toLowerCase(), ' ');
  if (got.length === 1 && got[0] === 'none') return 'none';
  const kinds = ['underline', 'overline', 'line-through', 'blink'];
  if (got.some((word, i) => !kinds.includes(word) || got.indexOf(word) !== i)) return isWord(got[0], 'spelling-error grammar-error') ? notKnown() : notValid();
  return kinds.filter((word) => got.includes(word)).join(' ');
}, 'none');
property('text-decoration-style', words('solid double dotted dashed wavy'), 'solid');
property('text-shadow', (text, reading) => shadow(text, reading, false), 'none', BOTH);
property('box-shadow', (text, reading) => shadow(text, reading, true), 'none', MOVES);
property('white-space', words('normal nowrap pre pre-wrap pre-line break-spaces', 'normal nowrap pre wrap balance pretty stable collapse preserve preserve-breaks break-spaces preserve-spaces'), 'normal', INHERITED);
property('word-break', words('normal break-all keep-all break-word', 'auto-phrase manual'), 'normal', INHERITED);
property('overflow-wrap', words('normal break-word anywhere'), 'normal', INHERITED);
property('hyphens', words('none manual auto'), 'manual', INHERITED);
property('direction', words('ltr rtl'), 'ltr', INHERITED);
property('writing-mode', words('horizontal-tb vertical-rl vertical-lr', 'sideways-rl sideways-lr tb tb-rl lr lr-tb rl rl-tb'), 'horizontal-tb', INHERITED);
property('vertical-align', lengths({ words: 'baseline sub super text-top text-bottom middle top bottom', share: true, below: true }), 'baseline', MOVES);
property('list-style-type', (text) => (/^["']/.test(text) ? notKnown() : words('none disc circle square decimal', 'decimal-leading-zero lower-roman upper-roman lower-alpha upper-alpha lower-latin upper-latin lower-greek disclosure-open disclosure-closed')(text, NONE, NOWHERE)), 'disc', INHERITED);
property('list-style-position', words('outside inside'), 'outside', INHERITED);
property('list-style-image', (text, _, resolve) => picture(text, resolve), 'none', INHERITED);
property('border-collapse', words('separate collapse'), 'separate', INHERITED);
property('caption-side', words('top bottom'), 'top', INHERITED);
property('empty-cells', words('show hide'), 'show', INHERITED);
property('table-layout', words('auto fixed'), 'auto');
property('border-spacing', (text, reading) => {
  const [across, down, more] = splitCss(text, ' ').map((part) => length(part, {}, reading));
  return more !== undefined ? notValid() : down === undefined || down === across ? across : `${across} ${down}`;
}, '0px', BOTH);
property('cursor', words('auto default none context-menu help pointer progress wait cell crosshair text vertical-text alias copy move no-drop not-allowed grab grabbing e-resize n-resize ne-resize nw-resize s-resize se-resize sw-resize w-resize ew-resize ns-resize nesw-resize nwse-resize col-resize row-resize all-scroll zoom-in zoom-out', '-webkit-grab -webkit-grabbing -webkit-zoom-in -webkit-zoom-out'), 'auto', INHERITED);
PROPS.cursor.read = ((plainCursor: Read): Read => (text, reading, resolve) => (/url\(|image-set\(/i.test(text) ? notKnown() : plainCursor(text, reading, resolve)))(PROPS.cursor.read);
property('pointer-events', words('auto none visiblepainted visiblefill visiblestroke visible painted fill stroke bounding-box all'), 'auto', INHERITED);
property('user-select', words('auto none text all contain'), 'auto');
property('touch-action', words('auto none pan-x pan-y pan-left pan-right pan-up pan-down pinch-zoom manipulation', 'pan-x pan-y pan-left pan-right pan-up pan-down pinch-zoom'), 'auto');
property('resize', words('none both horizontal vertical', 'block inline'), 'none');
property('object-fit', words('fill contain cover none scale-down'), 'fill');
property('isolation', words('auto isolate'), 'auto');
property('mix-blend-mode', words('normal multiply screen overlay darken lighten color-dodge color-burn hard-light soft-light difference exclusion hue saturation color luminosity plus-lighter'), 'normal');
property('scroll-behavior', words('auto smooth'), 'auto');
property('overscroll-behavior-x overscroll-behavior-y', words('auto contain none'), 'auto');
property('backface-visibility', words('visible hidden'), 'visible');
property('transform-style', words('flat preserve-3d'), 'flat');
property('contain', words('none strict content size layout style paint inline-size', 'size layout style paint inline-size'), 'none');
property('container-type', words('normal size inline-size', 'scroll-state size inline-size anchored'), 'normal');
property('content-visibility', words('visible auto hidden'), 'visible');
property('will-change', (text) => listed(text, (one) => (/^-?[a-z][\w-]*$/i.test(one) ? one.toLowerCase() : notValid())), 'auto');
property('transform', transform, 'none', MOVES);
property('translate', (text) => (/^none$/i.test(text) ? 'none' : notKnown()), 'none', MOVES);
property('scale', (text, reading) => {
  if (/^none$/i.test(text)) return 'none';
  const n = splitCss(text, ' ').map((part) => { const got = amount(part, reading); return got.kind === 'number' ? got.n : got.kind === 'percent' ? got.n / 100 : notValid(); });
  if (n.length > 3) return notValid();
  if (n.length === 3) return n[2] === 1 ? notKnown() : n.map(numberText).join(' ');
  return n.length === 1 || n[0] === n[1] ? numberText(n[0]) : `${numberText(n[0])} ${numberText(n[1])}`;
}, 'none', MOVES);
property('rotate', (text, reading) => {
  if (/^none$/i.test(text)) return 'none';
  if (splitCss(text, ' ').length > 1) return notKnown();
  const got = amount(text, reading);
  return got.kind === 'angle' ? `${numberText(got.n)}deg` : notValid();
}, 'none', MOVES);
property('perspective', (text, reading) => (/^none$/i.test(text) ? 'none' : length(text, {}, reading)), 'none', MOVES);
property('filter backdrop-filter', filter, 'none', MOVES);
property('clip-path', (text) => (/^none$/i.test(text) ? 'none' : notKnown()), 'none', MOVES);
property('content', (text) => {
  if (/^(?:normal|none)$/i.test(text)) return text.toLowerCase();
  if (/^["'][\s\S]*["']$/.test(text)) {
    const said = stringOf(text);
    // eslint-disable-next-line no-control-regex
    return said === null || said.includes('"') || /[\u0000-\u001f]/.test(said) ? notKnown() : `"${said}"`;
  }
  return notKnown();
}, 'normal');
property('transition-property', (text) => (/^none$/i.test(text) ? 'none' : listed(text, (one) => {
  if (/^--/.test(one)) return one;
  if (!/^-?[a-z][\w-]*$/i.test(one) || /^none$/i.test(one)) return notValid();
  return plainName(one.toLowerCase());
})), 'all');
property('transition-duration', (text, reading) => listed(text, (one) => { const said = time(one, reading); return said[0] === '-' ? notValid() : said; }), '0s');
property('transition-delay animation-delay', (text, reading) => listed(text, (one) => time(one, reading)), '0s');
property('animation-duration', (text, reading) => listed(text, (one) => { if (/^auto$/i.test(one)) return notKnown(); const said = time(one, reading); return said[0] === '-' ? notValid() : said; }), '0s');
property('transition-timing-function animation-timing-function', (text, reading) => listed(text, (one) => curve(one, reading)), 'ease');
property('animation-name', (text) => listed(text, (one) => {
  if (/^none$/i.test(one)) return 'none';
  const quoted = stringOf(one);
  if (quoted !== null) return /^-?[a-z_][\w-]*$/i.test(quoted) && !/^none$/i.test(quoted) ? quoted : notKnown();
  return /^-?-?[a-z_][\w-]*$/i.test(one) ? one : one.includes('\\') ? notKnown() : notValid();
}), 'none');
property('animation-iteration-count', (text, reading) => listed(text, (one) => { if (/^infinite$/i.test(one)) return 'infinite'; const n = numberOf(one, reading); return n < 0 ? notValid() : numberText(n); }), '1');
property('animation-direction', (text) => listed(text, (one) => words('normal reverse alternate alternate-reverse')(one, NONE, NOWHERE)), 'normal');
property('animation-fill-mode', (text) => listed(text, (one) => words('none forwards backwards both')(one, NONE, NOWHERE)), 'none');
property('animation-play-state', (text) => listed(text, (one) => words('running paused')(one, NONE, NOWHERE)), 'running');
property('tab-size', (text, reading) => length(text, { bare: true }, reading), '8', INHERITED);
property('fill stroke', (text, reading) => (/^none$/i.test(text) ? 'none' : /^(?:url\(|context-)/i.test(text) ? notKnown() : color(text, reading)), 'none', BOTH);
PROPS.fill = { ...PROPS.fill, initial: 'rgb(0, 0, 0)' };
property('stroke-width', (text, reading) => { const got = amount(text, reading); return got.kind === 'number' && !text.includes('(') ? (got.n < 0 ? notValid() : px(got.n)) : length(text, { share: true }, reading); }, '1px', BOTH);
property('stroke-linecap', words('butt round square'), 'butt', INHERITED);
property('stroke-linejoin', words('miter round bevel', 'arcs miter-clip'), 'miter', INHERITED);
property('stroke-dasharray', (text, reading) => {
  if (/^none$/i.test(text)) return 'none';
  return text.split(/\s*,\s*|\s+/).filter(Boolean).map((part) => { const got = amount(part, reading); return got.kind === 'number' ? (got.n < 0 ? notValid() : px(got.n)) : length(part, { share: true }, reading); }).join(', ');
}, 'none', BOTH);
property('fill-rule clip-rule', words('nonzero evenodd'), 'nonzero', INHERITED);
property('text-anchor', words('start middle end'), 'start', INHERITED);
property('color-scheme', words('normal', 'light dark only'), 'normal', INHERITED);
property('appearance', words('none auto', 'button checkbox listbox menulist menulist-button meter progress-bar push-button radio searchfield textarea textfield square-button slider-horizontal'), 'none');
property('-webkit-line-clamp', (text) => (/^none$/i.test(text) ? 'none' : /^\d+$/.test(text) && Number(text) > 0 ? String(Number(text)) : notValid()), 'none');
property('-webkit-font-smoothing', words('auto none antialiased subpixel-antialiased'), 'auto', INHERITED);
property('text-rendering', words('auto optimizespeed optimizelegibility geometricprecision'), 'auto', INHERITED);
property('image-rendering', words('auto pixelated crisp-edges -webkit-optimize-contrast'), 'auto', INHERITED);

const NONE: Reading = { ctx: null, needs: new Set() };
const NOWHERE: ResolveAddress = () => null;

/** Where a picture is put: `center` as `50% 50%`, `right 10px` as `100% 10px`. */
function place(text: string, reading: Reading): string {
  const got = splitCss(text.toLowerCase(), ' ');
  if (got.length > 2) return got.length > 4 ? notValid() : notKnown();
  const across: Record<string, string> = { left: '0%', center: '50%', right: '100%' };
  const down: Record<string, string> = { top: '0%', center: '50%', bottom: '100%' };
  const one = (word: string, as: Record<string, string>) => as[word] ?? (/^[a-z-]+$/.test(word) ? notValid() : length(word, { share: true, below: true }, reading));
  if (got.length === 1) return down[got[0]] && got[0] !== 'center' ? `50% ${down[got[0]]}` : `${one(got[0], across)} 50%`;
  if (/^(?:top|bottom)$/.test(got[0]) || /^(?:left|right)$/.test(got[1])) return isWord(got[0], 'top bottom center') && isWord(got[1], 'left right center') ? `${across[got[1]]} ${down[got[0]]}` : notValid();
  return `${one(got[0], across)} ${one(got[1], down)}`;
}

/** What a computed line height is where it is a bare number: of the element's own size. */
export const lineHeight = (said: string, size: number): string => (/^[\d.]+$/.test(said) ? px(Number(said) * size) : said);

// ---- Names ----

const SIDES = ['top', 'right', 'bottom', 'left'];
const CORNERS = ['top-left', 'top-right', 'bottom-right', 'bottom-left'];
const four = (before: string, after = '', of = SIDES): string[] => of.map((side) => `${before}${side}${after}`);
const LINE_PARTS = ['width', 'style', 'color'];

/** What each shorthand sets, of the properties here. */
export const SHORT: Record<string, string[]> = Object.assign(Object.create(null), {
  margin: four('margin-'), padding: four('padding-'), inset: SIDES,
  'border-width': four('border-', '-width'), 'border-style': four('border-', '-style'), 'border-color': four('border-', '-color'),
  'border-radius': four('border-', '-radius', CORNERS),
  overflow: ['overflow-x', 'overflow-y'], 'overscroll-behavior': ['overscroll-behavior-x', 'overscroll-behavior-y'], gap: ['row-gap', 'column-gap'],
  outline: LINE_PARTS.map((part) => `outline-${part}`),
  background: ['background-color', 'background-image', 'background-repeat', 'background-size', 'background-position', 'background-attachment', 'background-clip', 'background-origin'],
  flex: ['flex-grow', 'flex-shrink', 'flex-basis'], 'flex-flow': ['flex-direction', 'flex-wrap'],
  font: ['font-style', 'font-weight', 'font-size', 'line-height', 'font-family'],
  transition: ['transition-property', 'transition-duration', 'transition-timing-function', 'transition-delay'],
  animation: ['animation-name', 'animation-duration', 'animation-timing-function', 'animation-delay', 'animation-iteration-count', 'animation-direction', 'animation-fill-mode', 'animation-play-state'],
  'list-style': ['list-style-type', 'list-style-position', 'list-style-image'],
  'text-decoration': ['text-decoration-line', 'text-decoration-style', 'text-decoration-color'],
  'place-content': ['align-content', 'justify-content'], 'place-items': ['align-items'], 'place-self': ['align-self', 'justify-self'],
  'grid-template': ['grid-template-rows', 'grid-template-columns'], grid: ['grid-template-rows', 'grid-template-columns', 'grid-auto-flow'],
  '-webkit-text-stroke': ['-webkit-text-stroke-color'], container: ['container-type'],
  border: SIDES.flatMap((side) => LINE_PARTS.map((part) => `border-${side}-${part}`)),
  // Two properties of the page's in one name, and each may be set by itself.
  'text-wrap': ['white-space'], 'text-wrap-mode': ['white-space'], 'text-wrap-style': ['white-space'], 'white-space-collapse': ['white-space'],
  'background-position-x': ['background-position'], 'background-position-y': ['background-position'],
});
for (const side of SIDES) SHORT[`border-${side}`] = LINE_PARTS.map((part) => `border-${side}-${part}`);

/** A name by the way a line runs, and what it is where lines run from the left, one below another. */
export const FLOWED: Record<string, string> = Object.create(null);
for (const [flow, sides] of [['inline', ['left', 'right']], ['block', ['top', 'bottom']]] as const) {
  ['start', 'end'].forEach((end, i) => {
    FLOWED[`margin-${flow}-${end}`] = `margin-${sides[i]}`;
    FLOWED[`padding-${flow}-${end}`] = `padding-${sides[i]}`;
    FLOWED[`inset-${flow}-${end}`] = sides[i];
    FLOWED[`border-${flow}-${end}`] = `border-${sides[i]}`;
    for (const part of LINE_PARTS) FLOWED[`border-${flow}-${end}-${part}`] = `border-${sides[i]}-${part}`;
  });
  SHORT[`margin-${flow}`] = sides.map((side) => `margin-${side}`);
  SHORT[`padding-${flow}`] = sides.map((side) => `padding-${side}`);
  SHORT[`inset-${flow}`] = [...sides];
  SHORT[`border-${flow}`] = sides.flatMap((side) => LINE_PARTS.map((part) => `border-${side}-${part}`));
  for (const part of LINE_PARTS) SHORT[`border-${flow}-${part}`] = sides.map((side) => `border-${side}-${part}`);
}
Object.assign(FLOWED, {
  'inline-size': 'width', 'block-size': 'height', 'min-inline-size': 'min-width', 'min-block-size': 'min-height', 'max-inline-size': 'max-width', 'max-block-size': 'max-height',
  'border-start-start-radius': 'border-top-left-radius', 'border-start-end-radius': 'border-top-right-radius', 'border-end-end-radius': 'border-bottom-right-radius', 'border-end-start-radius': 'border-bottom-left-radius',
  'overflow-inline': 'overflow-x', 'overflow-block': 'overflow-y', 'overscroll-behavior-inline': 'overscroll-behavior-x', 'overscroll-behavior-block': 'overscroll-behavior-y',
});

const SAME: Record<string, string> = {
  'word-wrap': 'overflow-wrap', 'grid-gap': 'gap', 'grid-row-gap': 'row-gap', 'grid-column-gap': 'column-gap',
  '-webkit-margin-start': 'margin-inline-start', '-webkit-margin-end': 'margin-inline-end', '-webkit-padding-start': 'padding-inline-start', '-webkit-padding-end': 'padding-inline-end',
};
/** Names the page knows under `-webkit-` as the plain ones. */
const PREFIXED = /^-webkit-(align-(?:content|items|self)|animation(?:-(?:name|duration|timing-function|delay|iteration-count|direction|fill-mode|play-state))?|appearance|backface-visibility|background-(?:clip|origin|size)|border-(?:radius|(?:top|bottom)-(?:left|right)-radius)|box-(?:shadow|sizing)|clip-path|filter|flex(?:-(?:basis|direction|flow|grow|shrink|wrap))?|justify-content|order|opacity|perspective|transform(?:-style)?|transition(?:-(?:property|duration|timing-function|delay))?|user-select)$/;

/** A property's name as it is kept here: `-webkit-transform` is `transform`. */
export function plainName(name: string): string {
  if (name.startsWith('--')) return name;
  if (SAME[name]) return SAME[name];
  const prefixed = PREFIXED.exec(name);
  return prefixed ? prefixed[1] : name;
}

/** Whether the page has a property of this name: true, false, or undefined where that is not known here. */
export function isProperty(name: string): boolean | undefined {
  const plainOne = plainName(name);
  if (plainOne.startsWith('--') || PROPS[plainOne] || SHORT[plainOne] || FLOWED[plainOne]) return true;
  return /^(?:-moz-|-ms-|-o-|-khtml-|\*|_)/.test(name) ? false : undefined;
}

// ---- Shorthands taken apart ----

const KEYWORD = /^(?:inherit|initial|unset|revert|revert-layer)$/i;

/** The initial value of a property, as a shorthand that does not say it leaves it. */
const left = (name: string): string => PROPS[name].initial ?? notKnown();
const reads = (name: string, text: string, reading: Reading): string | null => {
  try {
    return PROPS[name].read(text, reading, () => '');
  } catch (error) {
    if (error instanceof NotValid) return null;
    throw error;
  }
};

/** What a shorthand gives each of its parts, as text that part is read from. Throws where it is not valid, or not known. */
function parted(short: string, text: string): Record<string, string> {
  const parts = SHORT[short];
  const out: Record<string, string> = {};
  const reading: Reading = { ctx: { em: 16, rem: 16, vw: 10, vh: 10, color: 'rgb(0, 0, 0)', weight: 400, ratio: 1 }, needs: new Set() };
  const must = (name: string, word: string): string => (reads(name, word, reading) === null ? notValid() : word);
  if (/^(?:margin|padding|inset|border-(?:width|style|color))$/.test(short)) {
    const got = splitCss(text, ' ');
    if (got.length < 1 || got.length > 4) return notValid();
    parts.forEach((name, i) => { out[name] = must(name, got[i] ?? got[i - 2] ?? got[0]); });
    return out;
  }
  if (/^(?:margin|padding|inset)-(?:inline|block)$|^border-(?:inline|block)-(?:width|style|color)$|^(?:gap|overflow|overscroll-behavior)$|^place-(?:content|self)$/.test(short)) {
    const got = splitCss(text, ' ');
    if (got.length < 1 || got.length > 2) return short.startsWith('place') ? notKnown() : notValid();
    parts.forEach((name, i) => { out[name] = must(name, got[i] ?? got[0]); });
    return out;
  }
  if (short === 'place-items') {
    const got = splitCss(text, ' ');
    if (got.length > 2) return notKnown();
    out['align-items'] = must('align-items', got[0]);
    return out;
  }
  if (short === 'border-radius') {
    const halves = splitCss(text, '/').map((half) => splitCss(half, ' '));
    if (halves.length > 2 || halves.some((half) => half.length < 1 || half.length > 4)) return notValid();
    const at = (half: string[], i: number) => half[i] ?? half[i - 2] ?? half[0];
    parts.forEach((name, i) => { out[name] = must(name, halves[1] ? `${at(halves[0], i)} ${at(halves[1], i)}` : at(halves[0], i)); });
    return out;
  }
  if (short === 'border' || short === 'outline' || /^border-(?:top|right|bottom|left|inline|block)$/.test(short)) {
    const kinds: Record<string, string> = {};
    const model = short === 'outline' ? 'outline' : 'border-top';
    for (const word of splitCss(text, ' ')) {
      const kind = LINE_PARTS.find((part) => kinds[part] === undefined && reads(`${model}-${part}`, word, reading) !== null);
      if (!kind) return notValid();
      kinds[kind] = word;
    }
    for (const name of parts) { const kind = name.slice(name.lastIndexOf('-') + 1); out[name] = kinds[kind] ?? left(name); }
    return out;
  }
  if (short === 'flex') {
    if (/^none$/i.test(text)) return { 'flex-grow': '0', 'flex-shrink': '0', 'flex-basis': 'auto' };
    const numbers: string[] = [];
    let basis: string | undefined;
    for (const word of splitCss(text, ' ')) {
      if (/^(?:calc|min|max|clamp)\(/i.test(word)) { const got = amount(word, reading); if (got.kind === 'number') numbers.push(word); else if (basis === undefined) basis = word; else return notValid(); }
      else if (NUMBER.test(word) && (numbers.length < 2 || word !== '0')) numbers.push(word);
      else if (basis === undefined) basis = word;
      else return notValid();
    }
    if (numbers.length > 2 || (numbers.length === 0 && basis === undefined)) return notValid();
    out['flex-grow'] = must('flex-grow', numbers[0] ?? '1');
    out['flex-shrink'] = must('flex-shrink', numbers[1] ?? '1');
    out['flex-basis'] = must('flex-basis', basis ?? '0%');
    return out;
  }
  if (short === 'flex-flow') {
    for (const word of splitCss(text, ' ')) {
      const name = parts.find((part) => out[part] === undefined && reads(part, word, reading) !== null);
      if (!name) return notValid();
      out[name] = word;
    }
    for (const name of parts) out[name] ??= left(name);
    return out;
  }
  if (short === 'font') {
    if (/^(?:caption|icon|menu|message-box|small-caption|status-bar)$/i.test(text)) return notKnown();
    const got = splitCss(text.replace(/\s*\/\s*/g, '/'), ' ');
    let i = 0;
    for (; i < got.length; i++) {
      const word = got[i].toLowerCase();
      if (word === 'normal') continue;
      if (out['font-style'] === undefined && word === 'italic') out['font-style'] = word;
      else if (word === 'oblique') return notKnown();
      else if (out['font-weight'] === undefined && /^(?:bold|bolder|lighter)$|^[1-9]\d{0,2}(?:\.\d+)?$|^1000$/.test(word)) out['font-weight'] = word;
      // Properties that are not read here, and a part of what `font` says.
      else if (/^(?:small-caps|(?:(?:ultra|extra|semi)-)?(?:condensed|expanded))$/.test(word)) return notKnown();
      else break;
    }
    if (i > 4 || i >= got.length - 1) return notValid();
    const [size, height, more] = splitCss(got[i], '/');
    if (more !== undefined) return notValid();
    out['font-size'] = must('font-size', size);
    out['line-height'] = height === undefined ? 'normal' : must('line-height', height);
    out['font-family'] = must('font-family', got.slice(i + 1).join(' '));
    out['font-style'] ??= 'normal';
    out['font-weight'] ??= '400';
    return out;
  }
  if (short === 'background') {
    const layers = splitCss(text, ',');
    const lists: Record<string, string[]> = {};
    for (const name of parts) lists[name] = [];
    layers.forEach((layer, at) => {
      const mine: Record<string, string> = {};
      const boxes: string[] = [];
      const where: string[] = [];
      let size: string[] | null = null;
      for (const word of splitCss(layer.replace(/\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\)|\//g, (all) => (all === '/' ? ' / ' : all)), ' ')) {
        if (word === '/') { if (size || !where.length) return void notValid(); size = []; continue; }
        const sizing = size && size.length < 2 && (size.length === 0 || !/^(?:cover|contain)$/i.test(size[0])) && (/^(?:auto|cover|contain)$/i.test(word) || /^[-+.\d]|^(?:calc|min|max|clamp)\(/i.test(word));
        if (sizing) size!.push(word);
        else if (/^(?:left|right|top|bottom|center)$/i.test(word) || /^[-+.\d]|^(?:calc|min|max|clamp)\(/i.test(word)) { if (size) return void notValid(); where.push(word); }
        else if (/^(?:border|padding|content)-box$|^text$/i.test(word)) boxes.push(word);
        else if (/^(?:scroll|fixed|local)$/i.test(word) && !mine['background-attachment']) mine['background-attachment'] = word;
        else if (/^(?:repeat(?:-[xy])?|no-repeat|space|round)$/i.test(word)) mine['background-repeat'] = mine['background-repeat'] ? `${mine['background-repeat']} ${word}` : word;
        else if (!mine['background-image'] && (/^none$/i.test(word) || /^(?:url|[\w-]*gradient|(?:-webkit-)?(?:image-set|cross-fade)|image|element|paint)\(/i.test(word))) mine['background-image'] = word;
        else if (!mine['background-color'] && at === layers.length - 1 && reads('background-color', word, reading) !== null) mine['background-color'] = word;
        else return void notValid();
      }
      if (!Object.keys(mine).length && !where.length && !boxes.length) return void notValid();
      if (size && !size.length) return void notValid();
      if (size) mine['background-size'] = size.join(' ');
      if (where.length) mine['background-position'] = where.join(' ');
      if (boxes.length > 2) return void notValid();
      if (boxes[0]) { mine['background-origin'] = boxes[0]; mine['background-clip'] = boxes[1] ?? boxes[0]; }
      if (boxes.some((box) => /^text$/i.test(box))) return void notKnown();
      for (const name of parts) if (name !== 'background-color' || at === layers.length - 1) lists[name].push(mine[name] ?? left(name));
    });
    for (const name of parts) { out[name] = lists[name].join(', '); if (name !== 'background-image') must(name, out[name]); }
    return out;
  }
  if (short === 'transition' || short === 'animation') {
    const names = parts;
    const lists: Record<string, string[]> = {};
    for (const name of names) lists[name] = [];
    const several = splitCss(text, ',');
    for (const one of several) {
      const mine: Record<string, string> = {};
      const got = splitCss(one, ' ');
      if (!got.length) return notValid();
      const order = short === 'transition'
        ? ['transition-duration', 'transition-delay', 'transition-timing-function', 'transition-property']
        : ['animation-duration', 'animation-delay', 'animation-timing-function', 'animation-iteration-count', 'animation-direction', 'animation-fill-mode', 'animation-play-state', 'animation-name'];
      for (const word of got) {
        if (short === 'transition' && /^(?:normal|allow-discrete)$/i.test(word)) { if (/^allow/i.test(word)) return notKnown(); continue; }
        const name = order.find((candidate) => mine[candidate] === undefined && reads(candidate, word, reading) !== null);
        if (!name) return notValid();
        mine[name] = word;
      }
      if (short === 'transition' && several.length > 1 && /^none$/i.test(mine['transition-property'] ?? '')) return notValid();
      for (const name of names) lists[name].push(mine[name] ?? left(name));
    }
    for (const name of names) out[name] = lists[name].join(', ');
    return out;
  }
  if (short === 'list-style') {
    let nones = 0;
    for (const word of splitCss(text, ' ')) {
      if (/^none$/i.test(word)) { nones++; continue; }
      const name = parts.find((part) => out[part] === undefined && reads(part, word, reading) !== null);
      if (!name) return notValid();
      out[name] = word;
    }
    if (nones && out['list-style-type'] === undefined) out['list-style-type'] = 'none';
    for (const name of parts) out[name] ??= left(name);
    return out;
  }
  if (short === 'text-decoration') {
    const lines: string[] = [];
    for (const word of splitCss(text, ' ')) {
      if (/^(?:none|underline|overline|line-through|blink)$/i.test(word)) lines.push(word);
      else if (/^(?:auto|from-font)$/i.test(word) || /^[-+.\d]|^calc\(/i.test(word)) continue;
      else {
        const name = ['text-decoration-style', 'text-decoration-color'].find((part) => out[part] === undefined && reads(part, word, reading) !== null);
        if (!name) return notValid();
        out[name] = word;
      }
    }
    if (lines.length) out['text-decoration-line'] = must('text-decoration-line', lines.join(' '));
    for (const name of parts) out[name] ??= left(name);
    return out;
  }
  if ((short === 'grid-template' || short === 'grid') && /^none$/i.test(text)) {
    for (const name of parts) out[name] = left(name);
    return out;
  }
  return notKnown();
}

/** Each property a declaration sets, with its text: itself, or a shorthand's parts. Null where it is not valid, undefined where not known. */
export function partsOf(name: string, text: string): Record<string, string> | null | undefined {
  const parts = SHORT[name];
  if (!parts) return { [name]: text };
  if (KEYWORD.test(text)) return Object.fromEntries(parts.map((part) => [part, text]));
  try {
    return parted(name, text);
  } catch (error) {
    if (error instanceof NotValid) return null;
    if (error instanceof NotKnown) return undefined;
    throw error;
  }
}

/** A property's value worked out as far as `ctx` goes. */
export function workOut(name: string, text: string, ctx: ValueContext | null, resolve: ResolveAddress = NOWHERE): Worked {
  const found = PROPS[name];
  if (!found) return undefined;
  if (!balanced(text.replace(/"(?:[^"\\]|\\[\s\S])*"|'(?:[^'\\]|\\[\s\S])*'/g, ''))) return null;
  const reading: Reading = { ctx, needs: new Set() };
  try {
    const value = found.read(text, reading, resolve);
    return reading.needs.size ? { needs: [...reading.needs].sort().join('') } : { value };
  } catch (error) {
    if (error instanceof NotValid) return null;
    if (error instanceof NotKnown) return undefined;
    throw error;
  }
}
