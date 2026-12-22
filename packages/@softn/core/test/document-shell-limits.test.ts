/**
 * What a page's code may put on the page (document-shell/host.ts `apply`):
 * the bounds, and what is drawn from a turn's children.
 *
 * - The bounds were 20,000 nodes and 4,096 values waiting to be put on
 *   fields, and nothing said when one was reached. A table of 2,500 rows of
 *   5 cells lost its last rows, and whatever the page did next with them.
 * - A turn's lists of children were read one at a time against the page as
 *   it was before the turn: an element put inside what had been in it was
 *   taken for one inside itself, left out, and let go of for good.
 */
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { DocumentShell, MAX_SHELL_NODES, SHELL_NODE_ATTRIBUTE, type ShellOp } from '../src/document-shell/host';
import type { ElementNode, TemplateNode, TextNode } from '../src/parser/ast';

const BODY = 1;

let warned: MockInstance;
beforeEach(() => {
  warned = vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  warned.mockRestore();
  document.body.innerHTML = '';
});

const emptyShell = () => new DocumentShell([], () => true);

/** What the shell draws, as tags and text: `<ul><li>a</li></ul>`. */
function drawn(shell: DocumentShell, nodes: TemplateNode[] = shell.bodyFor([])): string {
  return nodes
    .map((node) => {
      if (node.type === 'Text') return (node as TextNode).content;
      const id = shell.idOf(node);
      const element = id === undefined ? (node as ElementNode) : shell.elementFor(id);
      return `<${element.tag}>${drawn(shell, element.children)}</${element.tag}>`;
    })
    .join('');
}

describe('how much a page’s code may put on the page', () => {
  it('draws a table of 2,500 rows of 5 cells, and what the page adds after it', () => {
    const shell = emptyShell();
    let next = 2;
    const ops: ShellOp[] = [['e', next, 'table', {}]];
    const table = next++;
    const rows: number[] = [];
    for (let r = 0; r < 2500; r++) {
      const row = next++;
      rows.push(row);
      ops.push(['e', row, 'tr', {}]);
      const cells: number[] = [];
      for (let c = 0; c < 5; c++) {
        const cell = next++;
        const text = next++;
        ops.push(['e', cell, 'td', {}], ['x', text, `r${r}c${c}`], ['c', cell, [text]]);
        cells.push(cell);
      }
      ops.push(['c', row, cells]);
    }
    const total = next++;
    const totalText = next++;
    ops.push(['e', total, 'strong', {}], ['x', totalText, 'Total'], ['c', total, [totalText]]);
    ops.push(['c', table, rows], ['c', BODY, [table, total]]);
    shell.apply(ops);

    expect(shell.elementFor(table).children).toHaveLength(2500);
    const html = drawn(shell);
    expect(html).toContain('<tr><td>r2499c0</td><td>r2499c1</td><td>r2499c2</td><td>r2499c3</td><td>r2499c4</td></tr></table>');
    expect(html.endsWith('<strong>Total</strong>')).toBe(true);
    expect(warned).not.toHaveBeenCalled();
  });

  it('stops at its bound, says so once by name, and goes on changing what is there', () => {
    const shell = emptyShell();
    const ops: ShellOp[] = [];
    const kids: number[] = [];
    for (let i = 0; i < MAX_SHELL_NODES + 50; i++) {
      ops.push(['x', i + 2, 'a']);
      kids.push(i + 2);
    }
    ops.push(['c', BODY, kids]);
    shell.apply(ops);
    // The page's own html and body are two of them.
    expect(shell.bodyFor([])).toHaveLength(MAX_SHELL_NODES - 2);
    expect(warned).toHaveBeenCalledTimes(1);
    expect(String(warned.mock.calls[0][0])).toContain(MAX_SHELL_NODES.toLocaleString('en-US'));

    // A node already there is changed as before; a new one is not added, and is not told of again.
    shell.apply([['x', 2, 'changed'], ['x', 9_000_000, 'new'], ['c', BODY, [...kids.slice(0, MAX_SHELL_NODES - 2), 9_000_000]]]);
    expect(shell.bodyFor([])).toHaveLength(MAX_SHELL_NODES - 2);
    expect(drawn(shell)).toMatch(/^changeda+$/);
    expect(warned).toHaveBeenCalledTimes(1);

    // What is taken off makes room at once, for a page that replaces the whole of a long list.
    const others = kids.map((id) => id + 10_000_000);
    shell.apply([...others.map((id): ShellOp => ['x', id, 'b']), ['c', BODY, others]]);
    expect(drawn(shell)).toBe('b'.repeat(MAX_SHELL_NODES - 2));
  });

  it('keeps no hold on what was put on the page and taken off in one turn', () => {
    const shell = emptyShell();
    shell.apply([['x', 2, 'kept'], ['c', BODY, [2]]]);
    // A page that measures text in an element it adds and removes, for as long as it is open.
    for (let turn = 0; turn < 3; turn++) {
      const ops: ShellOp[] = [];
      for (let i = 0; i < MAX_SHELL_NODES / 2; i++) ops.push(['x', 10 + turn * MAX_SHELL_NODES + i, 'probe']);
      ops.push(['c', BODY, [2]]);
      shell.apply(ops);
    }
    shell.apply([['x', 3, ', and more'], ['c', BODY, [2, 3]]]);
    expect(drawn(shell)).toBe('kept, and more');
    expect(warned).not.toHaveBeenCalled();
  });

  it('puts a value on every field, however many there are', () => {
    const shell = emptyShell();
    const container = document.createElement('div');
    document.body.append(container);
    const ops: ShellOp[] = [];
    const ids: number[] = [];
    for (let i = 0; i < 4200; i++) {
      const id = i + 2;
      ids.push(id);
      ops.push(['e', id, 'input', {}], ['p', id, 'value', `first ${i}`], ['p', id, 'value', `v${i}`]);
    }
    ops.push(['c', BODY, ids]);
    shell.apply(ops);
    container.innerHTML = ids.slice(-3).map((id) => `<input ${SHELL_NODE_ATTRIBUTE}="${shell.key}:${id}">`).join('');
    for (const id of ids.slice(-3)) shell.settle(id);
    // Drawn already: put on by `settle`, as the renderer calls it once an element is there.
    shell.connect(container);
    for (const id of ids.slice(-3)) shell.settle(id);
    expect([...container.querySelectorAll('input')].map((input) => input.value)).toEqual(['v4197', 'v4198', 'v4199']);
    expect(warned).not.toHaveBeenCalled();
  });

  it('hears an event of every kind a framework listens for', () => {
    const shell = emptyShell();
    const container = document.createElement('div');
    document.body.append(container);
    const heard: string[] = [];
    shell.attach((_id, type) => (heard.push(type), 0), () => {});
    shell.connect(container);
    // React's root listens for some ninety kinds, `click` anywhere among them.
    const ops: ShellOp[] = [];
    for (let i = 0; i < 90; i++) ops.push(['l', `kind-${i}`]);
    ops.push(['l', 'click']);
    shell.apply(ops);
    container.click();
    expect(heard).toEqual(['click']);

    // Bounded all the same, and said once.
    const more: ShellOp[] = [];
    for (let i = 0; i < 1000; i++) more.push(['l', `more-${i}`]);
    shell.apply(more);
    container.dispatchEvent(new Event('more-999'));
    expect(heard).toEqual(['click']);
    expect(warned).toHaveBeenCalledTimes(1);
    expect(String(warned.mock.calls[0][0])).toContain('256');
    shell.disconnect();
  });
});

describe('what a page’s code moves about the page', () => {
  /** `<section>` holding `<article>inner</article>`. */
  function nested() {
    const shell = emptyShell();
    shell.apply([
      ['e', 2, 'section', {}],
      ['e', 3, 'article', {}],
      ['x', 4, 'inner'],
      ['c', 3, [4]],
      ['c', 2, [3]],
      ['c', BODY, [2]],
    ]);
    expect(drawn(shell)).toBe('<section><article>inner</article></section>');
    return shell;
  }

  it('puts an element inside what was in it, in whatever order the lists are told', () => {
    const lists: ShellOp[] = [
      ['c', 2, [5]],
      ['c', 3, [4, 2]],
      ['c', BODY, [3]],
    ];
    const orders = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]];
    for (const order of orders) {
      const shell = nested();
      shell.apply([['e', 5, 'hr', {}], ...order.map((i) => lists[i])]);
      expect(drawn(shell)).toBe('<article>inner<section><hr></hr></section></article>');
    }
  });

  it('turns a longer branch about, and back', () => {
    const shell = emptyShell();
    const chain = (ids: number[]): ShellOp[] => [
      ['c', BODY, [ids[0]]],
      ...ids.map((id, i): ShellOp => ['c', id, i + 1 < ids.length ? [ids[i + 1]] : []]),
    ];
    const tags = ['a', 'b', 'i', 'u', 's'];
    shell.apply([...tags.map((tag, i): ShellOp => ['e', i + 2, tag, {}]), ...chain([2, 3, 4, 5, 6])]);
    expect(drawn(shell)).toBe('<a><b><i><u><s></s></u></i></b></a>');
    shell.apply(chain([6, 5, 4, 3, 2]));
    expect(drawn(shell)).toBe('<s><u><i><b><a></a></b></i></u></s>');
    shell.apply(chain([2, 3, 4, 5, 6]));
    expect(drawn(shell)).toBe('<a><b><i><u><s></s></u></i></b></a>');
  });

  it('keeps what is taken out of an element that has gone, whose own list nobody tells', () => {
    const shell = nested();
    // The section is taken off, and then its article put on the page by itself.
    shell.apply([['e', 3, 'article', {}], ['x', 4, 'inner'], ['c', BODY, [3]], ['c', 3, [4]]]);
    expect(drawn(shell)).toBe('<article>inner</article>');
    shell.apply([['x', 4, 'still here']]);
    expect(drawn(shell)).toBe('<article>still here</article>');
  });

  it('draws no element inside itself, nor one in two places', () => {
    const shell = nested();
    shell.apply([['c', 2, [3]], ['c', 3, [2]]]);
    expect(drawn(shell).length).toBeLessThan(100);
    const twice = nested();
    twice.apply([['e', 5, 'div', {}], ['e', 6, 'div', {}], ['c', 5, [2]], ['c', 6, [2]], ['c', BODY, [5, 6]]]);
    expect(drawn(twice).match(/inner/g)).toHaveLength(1);
    // Nor the body inside the page.
    const rooted = nested();
    rooted.apply([['c', 3, [4, BODY]]]);
    expect(drawn(rooted)).toBe('<section><article>inner</article></section>');
  });

  it('gives no node the id of another kind of node, which has its place', () => {
    const shell = nested();
    shell.apply([['x', BODY, 'no body'], ['x', 3, 'no article'], ['e', 4, 'b', {}], ['m', 4], ['c', BODY, [2]]]);
    expect(drawn(shell)).toBe('<section><article>inner</article></section>');
  });

  it('says so when a page nests deeper than the page is drawn', () => {
    const shell = emptyShell();
    const ops: ShellOp[] = [];
    for (let id = 2; id < 702; id++) ops.push(['e', id, 'div', {}]);
    ops.push(['c', BODY, [2]]);
    for (let id = 2; id < 701; id++) ops.push(['c', id, [id + 1]]);
    shell.apply(ops);
    expect(drawn(shell).split('<div>').length - 1).toBe(512);
    expect(warned).toHaveBeenCalledTimes(1);
    expect(String(warned.mock.calls[0][0])).toContain('512');
  });
});
