/**
 * The colours of a text that is being typed in, kept from key to key.
 *
 * Reading a whole file into tokens takes a few milliseconds for a few thousand
 * lines, which is too much to do on every key once the file is long. So a key
 * changes only the lines it touched: what was typed takes the kind of the
 * token it was typed into, and the whole file is read again when the typing
 * pauses. A word inside a comment stays a comment while it is typed, and a new
 * keyword takes its colour a moment later. Short files are read whole on every
 * key and are never behind.
 */

import { tokenizeLines, type CodeLanguage, type Token } from '@softn/components/highlight';

/** A whole reading that took less than this (ms) is done again on every key. */
const READ_EVERY_KEY = 3;
/** Past this many characters the text is not coloured at all. */
export const COLOUR_LIMIT = 400_000;
/** A line longer than this (minified code, a data file on one line) is not coloured either. */
export const LONG_LINE = 20_000;
/** A whole reading that takes longer than this (ms) would be felt by whoever types next. */
const READ_LIMIT = 60;

const now = (): number => (typeof performance === 'undefined' ? Date.now() : performance.now());

/** Whether two lines of tokens draw the same. */
export function sameTokens(a: readonly Token[], b: readonly Token[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i].kind !== b[i].kind || a[i].text !== b[i].text) return false;
  return true;
}

/** The characters from `from` to `to` of a run of tokens. */
function cut(tokens: readonly Token[], from: number, to: number): Token[] {
  const out: Token[] = [];
  let at = 0;
  for (const token of tokens) {
    const end = at + token.text.length;
    if (end > from && at < to) out.push({ kind: token.kind, text: token.text.slice(Math.max(0, from - at), to - at) });
    at = end;
    if (at >= to) break;
  }
  return out;
}

/** The kind of the character before `at`, which is what a letter typed there goes on with. */
function kindAt(tokens: readonly Token[], at: number): Token['kind'] {
  let end = 0;
  let kind: Token['kind'] = 'plain';
  for (const token of tokens) {
    if (end >= at) return end === 0 ? token.kind : kind;
    kind = token.kind;
    end += token.text.length;
  }
  return kind;
}

/** A run of tokens as lines: cut at each newline, which belongs to no line. */
function toLines(tokens: readonly Token[]): Token[][] {
  const lines: Token[][] = [[]];
  for (const token of tokens) {
    token.text.split('\n').forEach((text, index) => {
      if (index > 0) lines.push([]);
      if (text) lines[lines.length - 1].push({ kind: token.kind, text });
    });
  }
  return lines;
}

/** The lines `before` with the edit that made `after` of them, in the colours they had. */
export function patchLines(before: readonly string[], colours: readonly Token[][], after: readonly string[]): Token[][] {
  const most = Math.min(before.length, after.length);
  let head = 0;
  while (head < most && before[head] === after[head]) head++;
  let tail = 0;
  while (tail < most - head && before[before.length - 1 - tail] === after[after.length - 1 - tail]) tail++;

  const old = before.slice(head, before.length - tail).join('\n');
  const next = after.slice(head, after.length - tail).join('\n');
  const tokens: Token[] = [];
  for (let line = head; line < before.length - tail; line++) {
    if (line > head) tokens.push({ kind: 'plain', text: '\n' });
    tokens.push(...colours[line]);
  }
  const shorter = Math.min(old.length, next.length);
  let start = 0;
  while (start < shorter && old.charCodeAt(start) === next.charCodeAt(start)) start++;
  let end = 0;
  while (end < shorter - start && old.charCodeAt(old.length - 1 - end) === next.charCodeAt(next.length - 1 - end)) end++;

  const typed = next.slice(start, next.length - end);
  const changed = [
    ...cut(tokens, 0, start),
    ...(typed ? [{ kind: kindAt(tokens, start), text: typed }] : []),
    ...cut(tokens, old.length - end, old.length),
  ];
  // No line of the old text changed: lines were only added or taken away between them.
  const middle = after.length - tail > head ? toLines(changed) : [];
  return [...colours.slice(0, head), ...middle, ...colours.slice(colours.length - tail)];
}

/** Whether a text can be coloured: not one that is very long, nor one with a very long line. */
export function canColour(lines: readonly string[], length: number): boolean {
  return length <= COLOUR_LIMIT && !lines.some((line) => line.length > LONG_LINE);
}

export class CodeColours {
  private lines: readonly string[] | null = null;
  private colours: Token[][] = [];
  private language: CodeLanguage | null = null;
  private lastReading = 0;
  /** The colours are the last reading's with what was typed since put in: `settle` is owed. */
  behind = false;

  /** The colours of `lines`, cheaply when they are what was asked for last with an edit in them. */
  of(lines: readonly string[], language: CodeLanguage): Token[][] {
    if (lines === this.lines && language === this.language) return this.colours;
    if (this.lines && language === this.language && this.lastReading > READ_EVERY_KEY) {
      this.colours = patchLines(this.lines, this.colours, lines);
      this.behind = true;
    } else {
      this.language = language;
      this.colours = this.read(lines);
    }
    this.lines = lines;
    return this.colours;
  }

  /** Read the whole text again, once typing has paused. */
  settle(): void {
    if (!this.lines) return;
    this.colours = this.read(this.lines);
  }

  /** Whether a whole reading of this text is too slow to do between keys. */
  get tooSlow(): boolean {
    return this.lastReading > READ_LIMIT;
  }

  private read(lines: readonly string[]): Token[][] {
    const started = now();
    const colours = tokenizeLines(lines.join('\n'), this.language ?? 'plain');
    this.lastReading = now() - started;
    this.behind = false;
    return colours;
  }
}
