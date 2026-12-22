/**
 * The colours of a text being typed in: a key changes the lines it touched and
 * leaves the others the very same objects, the words it added go on in the
 * colour they were typed into, and a pause reads the whole text again.
 */

import { tokenizeLines, type Token } from '@softn/components/highlight';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { canColour, CodeColours, LONG_LINE, patchLines } from '../src/codeColours';

const SOURCE = [
  '// a note',
  'export function total(items) {',
  "  const name = 'all of them';",
  '  /* two lines',
  '     of it */',
  '  return items.length;',
  '}',
];
const joined = (line: readonly Token[]) => line.map((token) => token.text).join('');
const kindOf = (line: readonly Token[], text: string) => line.find((token) => token.text.includes(text))?.kind;

function patched(change: (lines: string[]) => string[]) {
  const colours = tokenizeLines(SOURCE.join('\n'), 'javascript');
  const after = change([...SOURCE]);
  return { colours, after, result: patchLines(SOURCE, colours, after) };
}

afterEach(() => vi.restoreAllMocks());

describe('patchLines', () => {
  it('has the text of every line exactly, whatever the edit', () => {
    const edits: Array<(lines: string[]) => string[]> = [
      (l) => { l[1] = l[1].replace('total', 'sum'); return l; },
      (l) => { l.splice(2, 0, '', '  let x = 1;'); return l; },
      (l) => { l.splice(1, 3); return l; },
      (l) => { l.splice(2, 1, "  const name = 'all", " of them';"); return l; },
      (l) => [...l, ''],
      (l) => ['', ...l],
      () => [''],
      (l) => l.slice(1),
      (l) => { l[6] = ''; return l; },
      (l) => l.map((line) => `  ${line}`),
      (l) => [...l, ...l],
      (l) => l,
    ];
    for (const edit of edits) {
      const { after, result } = patched(edit);
      expect(result.map(joined)).toEqual(after);
    }
  });

  it('leaves the lines the edit did not touch as they were, the same objects', () => {
    const { colours, result } = patched((lines) => { lines[2] = "  const name = 'all of them, twice';"; return lines; });
    expect(result[1]).toBe(colours[1]);
    expect(result[3]).toBe(colours[3]);
    expect(result[6]).toBe(colours[6]);
    expect(result[2]).not.toBe(colours[2]);
  });

  it('goes on in the colour of what the letters were typed into', () => {
    // A line of its own, read alone, would be code: the comment began on the line before.
    const comment = patched((lines) => { lines[4] = '     of it, and const more */'; return lines; });
    expect(kindOf(comment.result[4], 'const more')).toBe('comment');
    const string = patched((lines) => { lines[2] = "  const name = 'all of them, twice';"; return lines; });
    expect(kindOf(string.result[2], 'twice')).toBe('string');
  });
});

describe('CodeColours', () => {
  /** Every reading of the whole text takes `ms`. */
  function takes(ms: number): void {
    let time = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => (time += ms));
  }

  it('reads a short text whole on every key, and is never behind', () => {
    takes(1);
    const colours = new CodeColours();
    colours.of(['let a = 1;'], 'javascript');
    const next = colours.of(['let a = 1; const b'], 'javascript');
    expect(kindOf(next[0], 'const')).toBe('keyword');
    expect(colours.behind).toBe(false);
  });

  it('patches a long text on a key, and has it right after the pause', () => {
    takes(5);
    const colours = new CodeColours();
    colours.of(['let a = 1;', '// note'], 'javascript');
    const next = colours.of(['let a = 1;const', '// note'], 'javascript');
    expect(colours.behind).toBe(true);
    expect(kindOf(next[0], 'const')).toBe('punct');
    colours.settle();
    expect(colours.behind).toBe(false);
    expect(kindOf(colours.of(['let a = 1;const', '// note'], 'javascript')[0], 'const')).toBe('keyword');
    expect(colours.tooSlow).toBe(false);
  });

  it('says when a whole reading is too slow to do between keys', () => {
    takes(100);
    const colours = new CodeColours();
    colours.of(['let a = 1;'], 'javascript');
    expect(colours.tooSlow).toBe(true);
  });
});

it('does not colour a very long line, or a very long text', () => {
  expect(canColour(['a'.repeat(LONG_LINE + 1)], LONG_LINE + 1)).toBe(false);
  expect(canColour(['a'], 400_001)).toBe(false);
  expect(canColour(['a'], 1)).toBe(true);
});
