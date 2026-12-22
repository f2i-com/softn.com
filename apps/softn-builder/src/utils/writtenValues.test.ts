/** What an expression comes to before the page runs: read, and never run. */
import { describe, expect, it } from 'vitest';
import { readWritten, startingValues, wordsWritten } from './writtenValues';

const values = { filter: 'all', count: 0, ready: false, task: { data: { title: 'Sketch', done: false } }, list: ['a', 'b'] };
const value = (text: string, loose = false) => {
  const read = readWritten(text, values, loose);
  return read.known ? read.value : '(not known)';
};

describe('an expression', () => {
  it.each([
    ['filter === "all" ? "tab selected" : "tab"', 'tab selected'],
    ['busy ? "wait" : "go"', 'go'],
    ['!ready && "loading"', 'loading'],
    ['`w-${count + 1}`', 'w-1'],
    ['task.data.done ? "done" : task.data.title', 'Sketch'],
    ['list.length', 2],
    ['{ padding: count, color: "red" }', { padding: 0, color: 'red' }],
    ['unknown', '(not known)'],
    ['title()', '(not known)'],
    ['list.map((x) => x)', '(not known)'],
    ['filter.constructor', '(not known)'],
    ['task["__proto__"]', '(not known)'],
  ])('%s', (text, expected) => expect(value(text)).toEqual(expected));

  it('gives the classes it can read of a list it cannot read all of', () => {
    expect(value('`card ${kind}`')).toBe('(not known)');
    expect(value('`card ${kind}`', true)).toBe('card ');
  });
});

describe('the words of an element', () => {
  it('shows what is known and the code of what is not', () => {
    expect(wordsWritten('Hi {task.data.title}, {name}!', values)).toEqual([
      { text: 'Hi ', expression: false },
      { text: 'Sketch', expression: false },
      { text: ', ', expression: false },
      { text: '{name}', expression: true },
      { text: '!', expression: false },
    ]);
  });
  it('leaves an element that starts out empty empty', () => expect(wordsWritten('{task.data.done ? "✓" : ""}', values)).toEqual([]));
});

it('reads what the page starts with, and not what a function declares', () => {
  const js = 'let filter = "all";\nlet count = 0; // so far\nexport const on = true\nlet rows = [];\nfunction f() {\n  let count = 9;\nlet on = false;\n}\nlet last = null;';
  expect({ ...startingValues(js, 'javascript') }).toEqual({ filter: 'all', count: 0, on: true, last: null });
  expect({ ...startingValues('name = "Ann"\nopen = False\ndef f():\n    open = True\n', 'python') }).toEqual({ name: 'Ann', open: false });
});
