/**
 * An app's own stylesheet, on the canvas.
 *
 * An HTML page is mostly its style block, and Design drew it without: every
 * element was a box that named its tag. The page's rules are applied to the
 * artboard now, through the same three steps the runtime takes before it
 * applies them (core, SoftNRenderer): `sanitizeBundleCSS` takes out
 * everything that would load from another address, `showBundleFilesInStyles`
 * puts the project's own pictures and fonts in, and `scopeAppCss` holds every
 * rule to the element the page is drawn in. What is done here comes after the
 * first and before the other two, so theirs is the last word on what is loaded
 * and on what a rule can reach.
 *
 * What is added is what an artboard is that a browser window is not:
 *
 *  - It has a width and a height of its own. `@media (max-width: 700px)` asks
 *    about the editor's window, so a query about size is answered here, for
 *    the size the page is laid out at; `100vh` and `5vw` are measured on that
 *    size too. (Other questions, a printer or less motion, are the browser's.)
 *  - Nothing on it is pointed at or typed in. Its elements receive the
 *    pointer to be picked up, and a card that lifts under the pointer would
 *    move out from under it, so `:hover` and its like match nothing.
 *  - A control that is off still has to be picked. A browser sends no click to
 *    a `disabled` one, so it carries a mark instead (nativeDrawing.ts), and
 *    `:disabled` is a question about the mark.
 *
 * `position: fixed` is held by the artboard itself, which is a containing
 * block (components/canvas/htmlPage.css).
 */

import { scopeAppCss, type ScopedCss } from '../../../../packages/@softn/core/src/loader/scope-css';
import { showBundleFilesInStyles } from '../../../../packages/@softn/core/src/renderer/html-elements';
import { rewriteCssResources } from '../../../../packages/@softn/core/src/renderer/sanitize-html';
import { sanitizeBundleCSS } from '../../../../packages/@softn/core/src/loader/sanitize-bundle-css';

/** The size a page is laid out at on the canvas, in its own pixels. */
export interface PageSize {
  width: number;
  height: number;
}

/** The name the artboard goes by in `data-softn-app`, which every rule of the page is held to. */
export const ARTBOARD = 'artboard';
/** The mark a control that is off carries in place of `disabled`. */
export const OFF = 'data-canvas-off';

/** Past a string, a `url(`, or one character: what is inside either is not looked at. */
function past(css: string, i: number): number {
  const c = css[i];
  if (c === '"' || c === "'") {
    for (let j = i + 1; j < css.length; j++) {
      if (css[j] === '\\') j++;
      else if (css[j] === c || css[j] === '\n') return j + 1;
    }
    return css.length;
  }
  if ((c === 'u' || c === 'U') && /^url\(/i.test(css.slice(i, i + 4))) {
    let j = i + 4;
    while (/\s/.test(css[j] ?? '')) j++;
    if (css[j] === '"' || css[j] === "'") return past(css, j);
    const close = css.indexOf(')', j);
    return close === -1 ? css.length : close + 1;
  }
  return i + 1;
}

/** Where the block opened at `open` ends: just past its `}`. */
function blockEnd(css: string, open: number): number {
  let depth = 0;
  for (let i = open; i < css.length; i = past(css, i)) {
    if (css[i] === '{') depth++;
    else if (css[i] === '}' && --depth === 0) return i + 1;
  }
  return css.length;
}

/** `text` cut where `cut` matches outside every bracket and string. */
function splitOutside(text: string, cut: RegExp): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < text.length; i = past(text, i)) {
    if (text[i] === '(') depth++;
    else if (text[i] === ')') depth--;
    else if (depth === 0) {
      const match = cut.exec(text.slice(i));
      if (!match) continue;
      parts.push(text.slice(start, i));
      start = i + match[0].length;
      i = start - 1;
    }
  }
  parts.push(text.slice(start));
  return parts.map((part) => part.trim());
}

function pixels(text: string): number | null {
  const match = /^([+-]?(?:\d+\.?\d*|\.\d+))(px|r?em)?$/i.exec(text.trim());
  if (!match) return null;
  // In a media query an em is the browser's own 16 pixels, whatever the page sets.
  return Number(match[1]) * (match[2] && match[2].toLowerCase() !== 'px' ? 16 : 1);
}

const holds = (a: number, operator: string, b: number): boolean =>
  operator === '<' ? a < b : operator === '<=' ? a <= b : operator === '>' ? a > b : operator === '>=' ? a >= b : a === b;

/** The answer to one `(…)` of a media query that asks about size, or null for one that asks about something else. */
function askSize(condition: string, size: PageSize): boolean | null {
  const asked = condition.replace(/^\(\s*|\s*\)$/g, '').toLowerCase();
  const ratio = (text: string): number | null => {
    const match = /^([\d.]+)\s*(?:\/\s*([\d.]+))?$/.exec(text.trim());
    return match ? Number(match[1]) / Number(match[2] ?? 1) : null;
  };
  const measured: Record<string, number> = { width: size.width, height: size.height, 'aspect-ratio': size.width / size.height };
  const valueFor = (name: string, text: string) => (name === 'aspect-ratio' ? ratio(text) : pixels(text));

  const orientation = /^orientation\s*:\s*(portrait|landscape)$/.exec(asked);
  if (orientation) return (orientation[1] === 'portrait') === size.height >= size.width;
  const named = /^(min-|max-)?(?:device-)?(width|height|aspect-ratio)\s*:\s*(.+)$/.exec(asked);
  if (named) {
    const value = valueFor(named[2], named[3]);
    return value === null ? null : holds(measured[named[2]], named[1] === 'min-' ? '>=' : named[1] === 'max-' ? '<=' : '=', value);
  }
  const between = /^(.+?)\s*(<=?|>=?|=)\s*(width|height|aspect-ratio)(?:\s*(<=?|>=?)\s*(.+))?$/.exec(asked);
  if (between) {
    const low = valueFor(between[3], between[1]);
    const high = between[5] === undefined ? undefined : valueFor(between[3], between[5]);
    if (low === null || high === null) return null;
    return holds(low, between[2], measured[between[3]]) && (high === undefined || holds(measured[between[3]], between[4], high));
  }
  const after = /^(width|height|aspect-ratio)\s*(<=?|>=?|=)\s*(.+)$/.exec(asked);
  if (after) {
    const value = valueFor(after[1], after[3]);
    return value === null ? null : holds(measured[after[1]], after[2], value);
  }
  return null;
}

/**
 * A media query list with what it asks about size answered: `null` where it
 * cannot match, `''` where nothing is left to ask, and what is left for the
 * browser otherwise. A query put in a way not read here is left whole.
 */
export function answerSize(list: string, size: PageSize): string | null {
  const left: string[] = [];
  for (const query of splitOutside(list, /^,/)) {
    if (/^not\b/i.test(query) || splitOutside(query, /^\s+or\s+/i).length > 1) {
      left.push(query);
      continue;
    }
    const kept: string[] = [];
    let matches = true;
    for (const part of splitOutside(query, /^\s+and\s+/i)) {
      const answer = part.startsWith('(') ? askSize(part, size) : null;
      if (answer === false) matches = false;
      else if (answer === null) kept.push(part);
    }
    if (!matches) continue;
    if (kept.length === 0 || (kept.length === 1 && /^(?:only\s+)?(?:screen|all)$/i.test(kept[0]))) return '';
    left.push(kept.join(' and '));
  }
  return left.length > 0 ? left.join(', ') : null;
}

const VIEWPORT_UNIT = /(?<![\w.#-])([+-]?(?:\d+\.?\d*|\.\d+))[sld]?v(w|h|i|b|min|max)(?![\w-])/gi;

/** `value` with its viewport units measured on `size`: `100vh` as `720px`. For an inline style too. */
export function measureViewport(value: string, size: PageSize): string {
  const measured = (text: string) =>
    text.replace(VIEWPORT_UNIT, (_whole, amount: string, axis: string) => {
      const way = axis.toLowerCase();
      const side = way === 'w' || way === 'i' ? size.width : way === 'h' || way === 'b' ? size.height : Math[way as 'min' | 'max'](size.width, size.height);
      return `${Math.round(Number(amount) * side * 100) / 10000}px`;
    });
  let out = '';
  let start = 0;
  // A file called 5vw.png and a word in quotes are neither of them measured.
  for (let i = 0; i < value.length; ) {
    const next = past(value, i);
    if (next > i + 1) {
      out += measured(value.slice(start, i)) + value.slice(i, next);
      start = next;
    }
    i = next;
  }
  return out + measured(value.slice(start));
}

/** What a page's pointer and focus do to it, none of which happens on the canvas, and a control that is off. */
function stillSelector(selector: string): string {
  return selector
    .replace(/:(?:hover|active|focus(?:-within|-visible)?|target)(?![\w-])/gi, ':not(*)')
    .replace(/:disabled(?![\w-])/gi, `[${OFF}]`)
    .replace(/:enabled(?![\w-])/gi, `:not([${OFF}])`)
    .replace(/\[\s*disabled\s*\]/gi, `[${OFF}]`);
}

/** `css` as it applies to a page of this size that nobody is pointing at. */
export function stylesAtRest(css: string, size: PageSize): string {
  let out = '';
  let start = 0;
  for (let i = 0; i < css.length; ) {
    const c = css[i];
    if (c === ';' || c === '}') {
      out += measureViewport(css.slice(start, i + 1), size);
      start = ++i;
      continue;
    }
    if (c !== '{') {
      i = past(css, i);
      continue;
    }
    const prelude = css.slice(start, i);
    const media = /^\s*@media\b/i.exec(prelude);
    if (media) {
      const end = blockEnd(css, i);
      const asks = answerSize(prelude.slice(media[0].length), size);
      if (asks !== null) {
        const inside = stylesAtRest(css.slice(i + 1, css[end - 1] === '}' ? end - 1 : end), size);
        out += asks === '' ? `${inside}\n` : `@media ${asks} {${inside}}\n`;
      }
      start = i = end;
      continue;
    }
    out += `${/^\s*@/.test(prelude) ? prelude : stillSelector(prelude)}{`;
    start = ++i;
  }
  return out + measureViewport(css.slice(start), size);
}

/**
 * The style block of a page as the canvas applies it, inside the element
 * marked `data-softn-app="artboard"`. `fileUrl` answers a path of the project
 * with an address of the file's own bytes, and '' for a file it has not got:
 * that one, like any address outside the project, is left out.
 */
export function artboardCss(css: string, size: PageSize, fileUrl: (path: string) => string): ScopedCss {
  const still = stylesAtRest(sanitizeBundleCSS(css), size);
  const given = new Set<string>();
  const shown = showBundleFilesInStyles(still, (path) => {
    const address = fileUrl(path);
    if (address) given.add(address);
    return address;
  }, true);
  // By what may stay, once more: an address given here a moment ago, or something on the page itself. Whatever
  // else a browser would load, in a way none of the steps above has heard of, is not one of these.
  const held = rewriteCssResources(shown, (target) => !given.has(target) && !target.trim().startsWith('#'));
  return scopeAppCss(held, ARTBOARD);
}
