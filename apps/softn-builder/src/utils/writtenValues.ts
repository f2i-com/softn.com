/**
 * What a page's expressions come to before anything has happened, read and
 * not run.
 *
 * An HTML element on the canvas is drawn as it is in the app, and much of
 * what it looks like is an expression: `className={filter === "all" ? "tab
 * selected" : "tab"}`. The page is not running on the canvas and nothing of
 * it may be: what is here reads the expression's own tree (core's parser)
 * and works out the handful of forms that say what something looks like, a
 * choice between two literals, a comparison, words joined together, over the
 * values the logic starts its names with (`let filter = "all"`). No call is
 * made, no property is read that is not in plain data made here, and
 * anything else is "not known".
 *
 * Where a choice hangs on something not known it is taken as not so, which
 * is what an app that has just started mostly comes to: nothing is busy,
 * nothing is selected, nothing has failed.
 */

import { parse } from '@softn/core/authoring';
import type { Expression } from '@softn/core';
import { parseStringLiteralVariables, type LiteralDialect } from './logicStringLiterals';
import { cachedByText } from './cachedByText';

export type Values = Readonly<Record<string, unknown>>;

export type Reading = { known: true; value: unknown } | { known: false };

const UNKNOWN: Reading = { known: false };
const known = (value: unknown): Reading => ({ known: true, value });

/** Expression text to its tree, or null where it is not one expression. */
const treeOf = cachedByText((text: string): Expression | null => {
  try {
    const doc = parse(`<Probe v={${text}} />`);
    const nodes = doc.template.filter((node) => node.type !== 'Text');
    const node = nodes[0];
    if ((doc.diagnostics ?? []).length > 0 || nodes.length !== 1 || node.type !== 'Element' || node.props.length !== 1) return null;
    const { value } = node.props[0];
    return value.type === 'expression' ? value.value : null;
  } catch {
    return null;
  }
});

function own(record: unknown, key: string): Reading {
  if (typeof record === 'string' || Array.isArray(record)) return key === 'length' ? known(record.length) : UNKNOWN;
  if (record === null || typeof record !== 'object') return UNKNOWN;
  return Object.prototype.hasOwnProperty.call(record, key) ? known((record as Record<string, unknown>)[key]) : UNKNOWN;
}

type Plain = string | number | boolean | null | undefined;
const isPlain = (value: unknown): value is Plain => value === null || value === undefined || ['string', 'number', 'boolean'].includes(typeof value);

function compare(operator: string, a: Plain, b: Plain): Reading {
  switch (operator) {
    case '===':
    case '==':
      return known(a === b);
    case '!==':
    case '!=':
      return known(a !== b);
    case '+':
      return known(typeof a === 'string' || typeof b === 'string' ? `${a}${b}` : Number(a) + Number(b));
    case '-':
      return known(Number(a) - Number(b));
    case '*':
      return known(Number(a) * Number(b));
    case '/':
      return known(Number(a) / Number(b));
    case '%':
      return known(Number(a) % Number(b));
    case '<':
      return known(Number(a) < Number(b));
    case '>':
      return known(Number(a) > Number(b));
    case '<=':
      return known(Number(a) <= Number(b));
    case '>=':
      return known(Number(a) >= Number(b));
    default:
      return UNKNOWN;
  }
}

/** `loose`: what is not known is left out of what is joined, for a list of classes that is worth having in part. */
function read(node: Expression, values: Values, loose: boolean): Reading {
  switch (node.type) {
    case 'Literal':
      return known(node.value);
    case 'Identifier':
      return node.name === 'undefined' ? known(undefined) : own(values, node.name);
    case 'MemberExpression': {
      const of = read(node.object, values, false);
      if (!of.known) return UNKNOWN;
      if (!node.computed) return node.property.type === 'Identifier' ? own(of.value, node.property.name) : UNKNOWN;
      const key = read(node.property, values, false);
      return key.known && (typeof key.value === 'string' || typeof key.value === 'number') ? own(of.value, String(key.value)) : UNKNOWN;
    }
    case 'UnaryExpression': {
      const of = read(node.argument, values, false);
      if (!of.known) return UNKNOWN;
      if (node.operator === '!') return known(!of.value);
      if (typeof of.value !== 'number') return UNKNOWN;
      return node.operator === '-' ? known(-of.value) : node.operator === '+' ? of : UNKNOWN;
    }
    case 'ConditionalExpression': {
      const test = read(node.test, values, false);
      return read(test.known && test.value ? node.consequent : node.alternate, values, loose);
    }
    case 'BinaryExpression': {
      const left = read(node.left, values, loose);
      if (node.operator === '||') return left.known && left.value ? left : read(node.right, values, loose);
      if (node.operator === '&&') return left.known && left.value ? read(node.right, values, loose) : left;
      if (node.operator === '??') return left.known && left.value !== null && left.value !== undefined ? left : read(node.right, values, loose);
      const right = read(node.right, values, loose);
      const a = left.known ? left.value : '';
      const b = right.known ? right.value : '';
      if (!(left.known && right.known) && !(loose && node.operator === '+')) return UNKNOWN;
      return isPlain(a) && isPlain(b) ? compare(node.operator, a, b) : UNKNOWN;
    }
    case 'TemplateLiteral': {
      let text = '';
      for (let i = 0; i < node.quasis.length; i++) {
        text += node.quasis[i].value.cooked;
        if (i >= node.expressions.length) continue;
        const part = read(node.expressions[i], values, loose);
        if (part.known && isPlain(part.value)) text += String(part.value);
        else if (!loose) return UNKNOWN;
      }
      return known(text);
    }
    case 'ArrayExpression': {
      const items: unknown[] = [];
      for (const element of node.elements) {
        const item = read(element, values, loose);
        if (item.known) items.push(item.value);
        else if (!loose) return UNKNOWN;
      }
      return known(items);
    }
    case 'ObjectExpression': {
      const record: Record<string, unknown> = {};
      for (const property of node.properties) {
        if (property.type !== 'ObjectProperty' || property.computedKey || property.key === '__proto__') {
          if (loose) continue;
          return UNKNOWN;
        }
        const value = property.shorthand ? own(values, property.key) : read(property.value, values, loose);
        if (value.known) record[property.key] = value.value;
        else if (!loose) return UNKNOWN;
      }
      return known(record);
    }
    default:
      return UNKNOWN;
  }
}

/** What the expression `text` comes to over `values`, where that can be read. */
export function readWritten(text: string, values: Values, loose = false): Reading {
  const tree = treeOf(text);
  return tree ? read(tree, values, loose) : UNKNOWN;
}

/** `text` as the words around its `{…}`, and what stands in each. */
const piecesOf = cachedByText((text: string): ReadonlyArray<{ words: string } | { expression: string }> => {
  const pieces: Array<{ words: string } | { expression: string }> = [];
  let words = '';
  for (let i = 0; i < text.length; i++) {
    if (text[i] !== '{') {
      words += text[i];
      continue;
    }
    let depth = 0;
    let quote = '';
    let end = -1;
    for (let j = i; j < text.length; j++) {
      const c = text[j];
      if (quote) {
        if (c === '\\') j++;
        else if (c === quote) quote = '';
      } else if (c === '"' || c === "'" || c === '`') quote = c;
      else if (c === '{') depth++;
      else if (c === '}' && --depth === 0) {
        end = j;
        break;
      }
    }
    // A brace nothing closes is a brace.
    if (end === -1) {
      words += text.slice(i);
      break;
    }
    if (words) pieces.push({ words });
    words = '';
    pieces.push({ expression: text.slice(i + 1, end) });
    i = end;
  }
  if (words) pieces.push({ words });
  return pieces;
});

/** A run of an element's words: said as they are, or an expression that cannot be known here, as written. */
export interface WrittenWords {
  text: string;
  /** Whether `text` is an expression as written, which the app will put a value in the place of. */
  expression: boolean;
}

/**
 * The words of an element as the canvas shows them: `{count}` as the 0 the
 * logic starts it with, `{done ? "Reopen" : "Finish"}` as "Finish", and
 * `{titleOf(task)}` as it is written. An expression that comes to nothing is
 * shown as written too when it is all there is: an element nobody can see is
 * one nobody can pick.
 */
export function wordsWritten(text: string, values: Values): WrittenWords[] {
  if (!text.includes('{')) return text === '' ? [] : [{ text, expression: false }];
  const shown: WrittenWords[] = [];
  let empty: string | null = null;
  for (const piece of piecesOf(text)) {
    if ('words' in piece) {
      shown.push({ text: piece.words, expression: false });
      continue;
    }
    const reading = readWritten(piece.expression, values);
    if (!reading.known || (typeof reading.value === 'object' && reading.value !== null)) {
      shown.push({ text: `{${piece.expression}}`, expression: true });
      continue;
    }
    const value = reading.value;
    const drawn = typeof value === 'string' || typeof value === 'number' ? String(value) : '';
    if (drawn !== '') shown.push({ text: drawn, expression: false });
    else empty ??= `{${piece.expression}}`;
  }
  // A choice that comes to no words is an element that has none now, as an empty tick box has.
  if (empty !== null && shown.every((part) => part.text.trim() === '') && !/[?&|]/.test(empty)) return [{ text: empty, expression: true }];
  return shown;
}

const JS_START = /^\s*(?:export\s+)?(?:let|const|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(true|false|null|-?\d+(?:\.\d+)?)\s*;?\s*(?:\/\/.*)?$/;
const PYTHON_START = /^([A-Za-z_]\w*)\s*=\s*(True|False|None|-?\d+(?:\.\d+)?)\s*(?:#.*)?$/;
const WORDS: Readonly<Record<string, unknown>> = { true: true, false: false, null: null, True: true, False: false, None: null };

/** The lines of a JavaScript file that are inside no brace: what a function declares is not the page's state. */
function outsideBraces(source: string): string {
  const kept: string[] = [];
  let depth = 0;
  for (const line of source.split(/\r?\n/)) {
    if (depth === 0) kept.push(line);
    // Braces in quotes and after // open nothing. Near enough: a line read wrongly costs a drawing one name.
    const code = line.replace(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`(?:[^`\\]|\\.)*`|\/\/.*$/g, '');
    depth = Math.max(0, depth + (code.match(/[{[(]/g)?.length ?? 0) - (code.match(/[}\])]/g)?.length ?? 0));
  }
  return kept.join('\n');
}

/** The names a page's logic starts with a string, a number or a yes or no, and what it starts each with. */
export function startingValues(source: string, dialect: LiteralDialect): Values {
  const top = dialect === 'python' ? source : outsideBraces(source);
  const pattern = dialect === 'python' ? PYTHON_START : JS_START;
  const values: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
  for (const line of top.split(/\r?\n/)) {
    const match = pattern.exec(line);
    if (match) values[match[1]] = match[2] in WORDS ? WORDS[match[2]] : Number(match[2]);
  }
  return Object.assign(values, parseStringLiteralVariables(top, dialect));
}
