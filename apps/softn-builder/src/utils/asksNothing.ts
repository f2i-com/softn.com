/**
 * Whether a value from a page may be drawn in the editor's own document.
 *
 * The canvas draws a page the moment its file is opened, before anybody has
 * been asked anything, so nothing on it may make the browser send a request:
 * a file that can reach an address of its author's by being looked at says
 * who opened it, and when. In the running app the address would be judged by
 * the app's permissions; here there are none to ask.
 *
 * What is written here is therefore a list of what may be said, and not of
 * what may not. A shape's `fill` was looked through for `url(`, and
 * `u\72l(https://…)`, which is the same to a browser, was let past. A browser
 * reads a call by the name in front of its bracket, and only a backslash lets
 * that name be spelled any other way: so a value with a backslash is not
 * drawn, and each name in front of a bracket has to be one of these.
 */

/** Functions of CSS that measure, pick a colour, move or shape what is there, and load nothing. */
const HARMLESS = new Set(
  [
    'rgb rgba hsl hsla hwb lab lch oklab oklch color color-mix light-dark',
    'var env calc min max clamp round mod rem abs sign sin cos tan asin acos atan atan2 pow sqrt hypot log exp',
    'linear-gradient radial-gradient conic-gradient repeating-linear-gradient repeating-radial-gradient repeating-conic-gradient',
    'matrix matrix3d perspective rotate rotate3d rotatex rotatey rotatez scale scale3d scalex scaley scalez skew skewx skewy translate translate3d translatex translatey translatez',
    'blur brightness contrast drop-shadow grayscale hue-rotate invert opacity saturate sepia',
    'circle ellipse inset polygon path rect xywh',
    'repeat minmax fit-content counter counters cubic-bezier steps linear',
  ]
    .join(' ')
    .split(' ')
);

/** Each bracket that opens, with the name right in front of it, if there is one. */
const CALL = /([-\w\u0080-\uffff]*)\(/g;
/** Something in the same drawing, by its id: how a shape names its gradient. */
const SAME_DRAWING = /^url\(\s*(["']?)#[\w:.-]+\1\s*\)/i;

/**
 * Whether `value`, as CSS or as a shape's attribute, asks for nothing.
 * `ids`: whether it may name something in the same drawing, `url(#gradient)`.
 */
export function asksNothing(value: string, ids = false): boolean {
  if (value.includes('\\')) return false;
  for (const call of value.matchAll(CALL)) {
    const name = call[1].toLowerCase();
    if (name === '' || HARMLESS.has(name)) continue;
    if (!ids || name !== 'url' || !SAME_DRAWING.test(value.slice(call.index))) return false;
  }
  return true;
}

/** What opens over the page, runs or moves; and `cssText`, which is every property at once. */
const NOT_DRAWN = /^(?:cssText$|appearance|viewTransition|behavior|binding|animation|transition)/i;

/** A property as a style object has it: `-webkit-mask-image` is `WebkitMaskImage`. */
const objectName = (name: string): string =>
  name.replace(/^-ms-/, 'ms-').replace(/-([a-z])/g, (_dash, letter: string) => letter.toUpperCase());
const withoutMaker = (name: string): string =>
  name.replace(/^(?:[Ww]ebkit|[Mm]oz|ms|O)(?=[A-Z])/, '').replace(/^[A-Z]/, (letter) => letter.toLowerCase());

/** `gap: 8px; color: red` as its declarations, split outside quotes and brackets. */
function declarations(text: string): Array<[string, string]> {
  const found: Array<[string, string]> = [];
  let depth = 0;
  let quote: string | null = null;
  let start = 0;
  const take = (end: number) => {
    const declaration = text.slice(start, end);
    const colon = declaration.indexOf(':');
    if (colon > 0) {
      const name = declaration.slice(0, colon).trim();
      const value = declaration.slice(colon + 1).replace(/!\s*important\s*$/i, '').trim();
      if (value !== '') found.push([name.startsWith('--') ? name : name.toLowerCase(), value]);
    }
    start = end + 1;
  };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quote) {
      if (ch === '\\') i++;
      else if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '(') depth++;
    else if (ch === ')') depth = Math.max(0, depth - 1);
    else if (ch === ';' && depth === 0) take(i);
  }
  take(text.length);
  return found;
}

/**
 * The style a page wrote for an element, as text or as an object, as the
 * object React takes: every declaration that asks for nothing. `show` may
 * answer for one that does, with what to draw in its place.
 */
export function quietStyle(written: unknown, show: (value: string) => string | undefined = () => undefined): Record<string, string | number> {
  const pairs: Array<[string, unknown]> =
    typeof written === 'string'
      ? declarations(written)
      : written !== null && typeof written === 'object' && !Array.isArray(written)
        ? Object.entries(written)
        : [];
  const style: Record<string, string | number> = {};
  for (const [name, value] of pairs) {
    if (!/^-{0,2}[A-Za-z_][\w-]*$/.test(name)) continue;
    const property = name.startsWith('--') ? name : objectName(name);
    if (!name.startsWith('--') && NOT_DRAWN.test(withoutMaker(property))) continue;
    const drawn = typeof value === 'string' ? (asksNothing(value, true) ? value : show(value)) : typeof value === 'number' && Number.isFinite(value) ? value : undefined;
    if (drawn !== undefined) style[property] = drawn;
  }
  return style;
}
