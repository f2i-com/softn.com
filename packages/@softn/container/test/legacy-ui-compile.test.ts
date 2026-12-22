// @vitest-environment node
/**
 * What the shipped kernel (`wasm-kernel/`) makes of a `.ui` page. How a page's words are read is
 * written once, in `crates/softn-core/tests/ui-text-cases.json`, and held against both of SoftN's
 * parsers here and against the compiler's own source in `legacy_ui.rs`.
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { Parser } from '../../core/src/parser/parser';
import type { Expression, TemplateNode } from '../../core/src/parser/ast';
import { ContainerArchive } from '../src/archive';
import { compileLegacyUiArchive } from '../src/wasm-kernel';

interface TextCase {
  what: string;
  source: string;
  draws: string;
  passedOver?: string[];
}

const { cases } = JSON.parse(
  readFileSync(fileURLToPath(new URL('../../../../crates/softn-core/tests/ui-text-cases.json', import.meta.url)), 'utf8')
) as { cases: TextCase[] };

const VALUES: Record<string, unknown> = { yes: true, no: false, two: [1, 2], none: [], n: 'N' };

const tidy = (drawn: string) => drawn.replace(/\s+/g, ' ').replace(/ ?([()]) ?/g, '$1').trim();

const passedOver = (word: string) =>
  `"${word}" belongs to no #if or #each open here, so it was passed over and is not drawn. To show the words, write \\${word}`;

const expected = (textCase: TextCase) => ({
  draws: textCase.draws,
  says: (textCase.passedOver ?? []).map((entry) => {
    const [at, word] = entry.split(' ');
    return `${at} ${passedOver(word)}`;
  }),
});

function readByClassicParser(source: string) {
  const doc = new Parser(source).parse();
  const value = (expression: Expression) =>
    expression.type === 'Identifier' ? VALUES[expression.name] : `{${expression.type}}`;
  const list = (nodes: TemplateNode[] = []): string => nodes.map(draw).join('');
  const draw = (node: TemplateNode): string => {
    switch (node.type) {
      case 'Text': return node.content;
      case 'Expression': return String(value(node.expression));
      case 'Element': return ` ${node.tag}(${list(node.children)}) `;
      case 'IfBlock':
        if (value(node.condition)) return list(node.consequent);
        return Array.isArray(node.alternate) ? list(node.alternate) : node.alternate ? draw(node.alternate) : '';
      case 'EachBlock': {
        const items = value(node.iterable) as unknown[];
        return items.length > 0 ? items.map(() => list(node.body)).join('') : list(node.emptyFallback);
      }
      default: return `{${node.type}}`;
    }
  };
  return {
    draws: tidy(list(doc.template)),
    says: (doc.diagnostics ?? [])
      .filter((diagnostic) => diagnostic.message.includes('belongs to no #if'))
      .map((diagnostic) => `${diagnostic.loc.line}:${diagnostic.loc.column} ${diagnostic.message}`),
  };
}

async function compile(page: string) {
  const archive = await ContainerArchive.open({
    'manifest.json': JSON.stringify({ name: 'Page', version: '1.0.0', main: 'ui/main.ui' }),
    'ui/main.ui': page,
  });
  try {
    return await compileLegacyUiArchive(archive);
  } finally {
    archive.dispose();
  }
}

/** The compiled page as a function: it throws where the module would not load. */
const load = (entryJs: string) => new Function(entryJs.replace(/^import .*$/m, 'const __softnDb = {};'));

async function readByCompiler(source: string) {
  const { entryJs, diagnostics } = await compile(source);
  const tree = /const __tree = ([\s\S]*);\n {4}__vRender\(__tree/.exec(entryJs)![1];
  const show = (child: unknown): string =>
    Array.isArray(child) ? child.map(show).join('') : child === null || child === undefined ? '' : String(child);
  const h = (tag: string, _props: unknown, ...children: unknown[]) => ` ${tag}(${show(children)}) `;
  const drawn = new Function('__h', ...Object.keys(VALUES), `return ${tree};`)(h, ...Object.values(VALUES));
  return {
    draws: tidy(show(drawn)),
    says: (diagnostics ?? []).map((line) => line.replace(/^ui\/main\.ui, line (\d+), column (\d+): /, '$1:$2 ')),
  };
}

describe('the words of a .ui page', () => {
  it.each(cases.map((textCase) => [textCase.what, textCase] as const))('%s: the same in both parsers', async (_what, textCase) => {
    expect(readByClassicParser(textCase.source)).toEqual(expected(textCase));
    expect(await readByCompiler(textCase.source)).toEqual(expected(textCase));
  });
});

describe('the compiled module of a .ui page', () => {
  it.each([
    ["let quotes = /'/g; let notes = [];", "/'/g"],
    ['const open = /[{]/;\nlet notes = [];', '/[{]/'],
    ['function quoted(s) { return /"/.test(s) }\nlet notes = [];', '/"/'],
  ])('declares nothing twice after %s', async (logic, regex) => {
    const { entryJs } = await compile(
      `<logic>${logic}</logic><data><collection name="notes" as="notes" /></data><App>{notes.length}</App>`
    );
    expect(entryJs).toContain(regex);
    expect(entryJs.match(/let notes = \[\];/g)).toHaveLength(1);
    expect(() => load(entryJs)).not.toThrow();
  });

  it('keeps a regex literal that holds // or a quote', async () => {
    const { entryJs, diagnostics } = await compile(
      "<App><Text>{url.replace(/^https?:\\/\\//, '')}</Text><Text>{s.split(/'/).length}</Text></App>"
    );
    expect(diagnostics).toEqual([]);
    expect(entryJs).toContain("(url.replace(/^https?:\\/\\//, ''))");
    expect(() => load(entryJs)).not.toThrow();
  });

  it('is made in a moment from a page built to be slow', async () => {
    const rows = Array.from({ length: 4000 }, (_, i) => i);
    const pages = [
      `<data>${rows.map((i) => `<collection name="c${i}" as="c${i}" />`).join('')}</data><logic>${rows.map((i) => `let v${i} = ${i};\n`).join('')}</logic><App/>`,
      `<logic>let a${' x=/['.repeat(16_000)}</logic><App/>`,
      `<App>${'</p>\n#end\n'.repeat(20_000)}</App>`,
    ];
    for (const page of pages) {
      const started = performance.now();
      await compile(page);
      // A tenth of a second or less each on the machine it was written on, and 3 to 9 seconds before.
      expect(performance.now() - started).toBeLessThan(2500);
    }
  });

  it('says that an app has more source than is compiled', async () => {
    await expect(compile(`// ${'x'.repeat(8 * 1024 * 1024)}`)).rejects.toMatch(/more than 8 MB/);
    // The kernel is still good for the next app.
    expect((await compile('<App><Text>one</Text></App>')).entryJs).toContain('"one"');
  });
});
