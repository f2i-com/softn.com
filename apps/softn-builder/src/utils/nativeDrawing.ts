/**
 * What an HTML element of a page is given when the canvas draws it as
 * itself.
 *
 * An element the runtime draws with everything its author wrote is drawn
 * here inside the editor's own document, so it is given what says how it
 * looks and nothing that acts: no handler, no address the browser would
 * fetch or follow, no name a form would send, nothing that takes the focus.
 * It is a list of what is allowed; what is not on it is left out.
 */

import type { CanvasElement } from '../types/builder';
import { getNativeHtmlMeta } from './nativeHtmlMetadata';
import { assetCallPath } from './assetSource';
import { asksNothing, quietStyle } from './asksNothing';
import { measureViewport, OFF, type PageSize } from './pageStyles';
import { readWritten, type Values } from './writtenValues';

/** Elements the runtime draws that Properties has no entry of its own for. */
const MORE = new Set('hgroup search menu bdi bdo cite data dfn kbd q rp rt ruby s samp var meter dialog ins svg'.split(' '));

/** Whether `type` is an HTML element the canvas draws as itself. */
export function isDrawnTag(type: string): boolean {
  return MORE.has(type) || getNativeHtmlMeta(type) !== undefined;
}

/** What may be drawn inside an `svg`: shapes, and nothing that loads, links, moves or holds HTML. */
const SHAPES = new Set(
  'g path circle ellipse rect line polyline polygon text tspan defs linearGradient radialGradient stop clipPath mask pattern marker symbol title desc'.split(' ')
);
export const isShape = (type: string): boolean => SHAPES.has(type);

/** Elements that hold nothing. */
const HOLDS_NOTHING = new Set('br col hr img input source track wbr'.split(' '));
/** Elements the browser draws by itself, whose words are not typed on the page. */
export const CONTROLS: ReadonlySet<string> = new Set(['input', 'select', 'textarea', 'optgroup', 'option', 'meter', 'progress', 'img', 'canvas', 'video', 'audio', 'svg']);
/** Elements that may hold only certain others: words in them stay plain text, or the browser draws them elsewhere. */
export const PLAIN_TEXT_IN: ReadonlySet<string> = new Set(['select', 'optgroup', 'option', 'textarea', 'table', 'thead', 'tbody', 'tfoot', 'tr', 'colgroup', 'svg']);
export const holdsNothing = (type: string): boolean => HOLDS_NOTHING.has(type);

const CAN_BE_OFF = new Set(['button', 'input', 'select', 'textarea', 'fieldset', 'option', 'optgroup']);

/** Attributes that say how an element looks, by the name React takes and the ones a page may write them as. */
const LOOKS: Readonly<Record<string, string>> = {
  title: 'title', lang: 'lang', dir: 'dir', hidden: 'hidden',
  placeholder: 'placeholder', type: 'type', rows: 'rows', cols: 'cols', size: 'size', min: 'min', max: 'max', step: 'step', low: 'low', high: 'high', optimum: 'optimum',
  multiple: 'multiple', label: 'label', span: 'span', scope: 'scope', start: 'start', reversed: 'reversed',
  colspan: 'colSpan', colSpan: 'colSpan', rowspan: 'rowSpan', rowSpan: 'rowSpan', width: 'width', height: 'height', align: 'align', valign: 'vAlign', open: 'open',
};
const YES_OR_NO = new Set(['hidden', 'multiple', 'reversed', 'open']);
const INPUT_TYPES = new Set('text search email url tel password number date time datetime-local month week checkbox radio range color file button submit reset hidden'.split(' '));

/** A shape's own: numbers, colours and where its points are. What each may say is asksNothing's to answer. */
const SHAPE_ATTRIBUTE = /^(?:viewBox|mask|preserveAspectRatio|xmlns|d|points|x|y|x1|x2|y1|y2|cx|cy|r|rx|ry|dx|dy|width|height|offset|transform|opacity|color|fill|stroke|id|gradientUnits|gradientTransform|spreadMethod|patternUnits|patternTransform|clipPathUnits|maskUnits|marker(?:Width|Height|Units)|refX|refY|orient|text-?[aA]nchor|dominant-?[bB]aseline|(?:fill|stroke|stop|clip|font|marker|letter|vector|paint|shape)-?[a-zA-Z-]+)$/;

export interface Surroundings {
  size: PageSize;
  /** The address of a file of the project, or '' for one it has not got. Never an address outside it. */
  fileUrl: (path: string) => string;
  /** The names the page's stylesheet gave its fonts and animations here (pageStyles.ts). */
  names?: (style: Record<string, unknown>) => Record<string, unknown>;
}

/** What stands in for a picture that is not in the project: a frame of its own size, asked of nobody. */
export const NO_PICTURE =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='160' height='100' viewBox='0 0 160 100' fill='none' stroke='%23808080' stroke-width='2'%3E%3Crect x='1' y='1' width='158' height='98' rx='4' stroke-dasharray='5 5'/%3E%3Cpath d='M58 66l16-20 12 14 8-9 10 15z'/%3E%3Ccircle cx='94' cy='40' r='4'/%3E%3C/svg%3E";

/** One picture of the project's own, written the one way everybody writes it: `url(paper.png) center / cover`. Anything cleverer is not drawn. */
const ONE_FILE = /^([^()]*)url\(\s*(["']?)([^"'()\\]+)\2\s*\)([^()]*)$/i;
/** An inline style with nothing in it that loads, leaves the artboard or moves. */
function drawnInline(written: unknown, { size, fileUrl, names }: Surroundings): Record<string, unknown> | undefined {
  if (typeof written !== 'string' && (written === null || typeof written !== 'object' || Array.isArray(written))) return undefined;
  const style: Record<string, unknown> = quietStyle(written, (value) => {
    const only = ONE_FILE.exec(value);
    const address = only && asksNothing(only[1] + only[4]) && fileUrl(only[3].trim());
    return address ? `${only[1]}url("${address}")${only[4]}` : undefined;
  });
  for (const [name, value] of Object.entries(style)) if (typeof value === 'string') style[name] = measureViewport(value, size);
  return names ? names(style) : style;
}

/** Whether an id may be the element's own here: one the editor uses is the editor's, and some names are a window's. */
function mayHaveId(id: string): boolean {
  if (!/^[A-Za-z][\w:.-]*$/.test(id) || id === 'root') return false;
  const held = document.getElementById(id);
  return held === null || held.closest('[data-html-page], [data-softn-app]') !== null;
}

/** What a picture's `src` names: the project's file, or the frame that says there is a picture. */
function pictureAddress(element: CanvasElement, values: Values, fileUrl: Surroundings['fileUrl']): string {
  const written = String(element.props.src ?? '').trim();
  let path = written;
  if (element.expressionProps?.includes('src')) {
    const called = assetCallPath(written);
    const read = called === null ? readWritten(written, values) : null;
    path = called ?? (read?.known && typeof read.value === 'string' ? read.value : '');
  }
  // `data:` is the picture itself; as an <img> it runs nothing.
  if (/^data:image\//i.test(path)) return path;
  return (path && !/^[a-z][a-z\d+.-]*:|^\/\//i.test(path) && fileUrl(path.replace(/^\//, ''))) || NO_PICTURE;
}

/**
 * What `element` is drawn with. `mark` is the canvas's own name for it, by
 * which a press on the drawing finds the element.
 */
export function drawnAttributes(element: CanvasElement, values: Values, around: Surroundings): Record<string, unknown> {
  const type = element.componentType;
  const shape = isShape(type);
  const given: Record<string, unknown> = {};
  const isWritten = (name: string) => !(element.expressionProps ?? []).includes(name);

  for (const [name, written] of Object.entries(element.props)) {
    if (name === 'children' || /^on/i.test(name)) continue;
    let value: unknown = written;
    if (!isWritten(name)) {
      const read = readWritten(String(written), values, name === 'className' || name === 'class' || name === 'style');
      if (!read.known) continue;
      value = read.value;
    }
    if (name === 'class' || name === 'className') {
      const list = Array.isArray(value) ? value.filter((part) => typeof part === 'string').join(' ') : value;
      if (typeof list === 'string') given.className = list.trim();
    } else if (name === 'style') {
      const style = drawnInline(value, around);
      if (style) given.style = style;
    } else if (shape || type === 'svg') {
      if (SHAPE_ATTRIBUTE.test(name) && (typeof value === 'number' || (typeof value === 'string' && asksNothing(value, true)))) {
        if (name !== 'id' || mayHaveId(String(value))) given[name] = value;
      }
    } else if (name === 'id') {
      if (mayHaveId(String(value))) given.id = value;
    } else if (/^(?:aria|data)-[\w-]+$/.test(name)) {
      // For the page's rules that ask about them (`[aria-pressed="true"]`). The canvas's own marks are its own.
      if (!/^data-(?:canvas|softn|builder|html)/.test(name) && ['string', 'number', 'boolean'].includes(typeof value)) given[name] = String(value);
    } else if (name === 'role') {
      if (typeof value === 'string') given.role = value;
    } else if (Object.hasOwn(LOOKS, name)) {
      if (YES_OR_NO.has(name)) given[LOOKS[name]] = value !== false && value !== 'false';
      else if (typeof value === 'string' || typeof value === 'number') given[LOOKS[name]] = value;
    } else if (name === 'disabled' && CAN_BE_OFF.has(type)) {
      if (value !== false && value !== 'false') given[OFF] = '';
    }
  }

  // The browser would reach these with Tab: the canvas's own rows are what the keyboard reaches (HtmlRows.tsx).
  if (!shape) given.tabIndex = -1;
  if (type === 'a') given.href = '#';
  if (type === 'img') {
    given.src = pictureAddress(element, values, around.fileUrl);
    given.alt = typeof element.props.alt === 'string' && isWritten('alt') ? element.props.alt : '';
    given.draggable = false;
  }
  if (type === 'audio') given.controls = true;
  if (type === 'input' && !INPUT_TYPES.has(String(given.type ?? 'text').toLowerCase())) delete given.type;
  Object.assign(given, drawnValue(element, values, String(given.type ?? 'text').toLowerCase()));
  return given;
}

/** What a control holds as the page starts: its `value`, or what the name it is bound to starts with. */
function drawnValue(element: CanvasElement, values: Values, type: string): Record<string, unknown> {
  const tag = element.componentType;
  if (!['input', 'select', 'textarea', 'progress', 'meter', 'option'].includes(tag)) return {};
  const read = (name: string): unknown => {
    const bound = element.bindings?.[name === 'value' ? 'bind' : `bind:${name}`] ?? element.bindings?.[name];
    const written = element.props[name];
    if (written === undefined && typeof bound !== 'string') return undefined;
    if (written !== undefined && !element.expressionProps?.includes(name)) return written;
    const value = readWritten(String(written ?? bound), values);
    return value.known ? value.value : undefined;
  };
  if (tag === 'input' && (type === 'checkbox' || type === 'radio')) return { checked: read('checked') === true || read('value') === true || read('checked') === '', readOnly: true };
  // A file input's value cannot be set, and a password is not for showing.
  if (tag === 'input' && type === 'file') return {};
  const value = read('value');
  const plain = typeof value === 'string' || typeof value === 'number' ? value : undefined;
  if (tag === 'input') return { value: plain ?? '', readOnly: true };
  if (tag === 'textarea') return { value: plain ?? (typeof element.props.children === 'string' ? element.props.children : ''), readOnly: true };
  if (tag === 'select') return plain === undefined ? {} : { value: plain, onChange: keep };
  return plain === undefined ? {} : { value: plain };
}

/** React asks for a handler beside a `value`; nothing changes on the canvas. */
const keep = (): void => {};
