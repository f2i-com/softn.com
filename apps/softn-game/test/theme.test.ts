import { readdirSync, readFileSync } from 'node:fs';
import postcss from 'postcss';
import { expect, it } from 'vitest';

const read = (path: string) => readFileSync(new URL('../' + path, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const styles = readdirSync(new URL('../src/', import.meta.url)).filter(name => name.endsWith('.css'));

// That the page has its theme before it is painted is in packages/@softn/brand/test/prePaint.test.ts, for every page with the bar.
it('has a ground in both themes before its styles are there', () => {
  const html = read('index.html');
  expect(html).toMatch(/body \{[^}]*background: var\(--ink, #101317\)/);
  expect(html).toMatch(/html\[data-theme='light'\] body \{[^}]*background: var\(--ink, #f4f6f9\)/);
  expect(html.slice(html.indexOf('<body'))).not.toMatch(/style=/);
});

it('has every colour in theme.css, where both themes have it', () => {
  const found: string[] = [];
  for (const name of styles.filter(name => name !== 'theme.css')) {
    postcss.parse(read('src/' + name)).walkDecls(({ prop, value, source }) => {
      if (/#[\da-f]{3,8}\b|\b(rgb|hsl|hwb|lab|lch|oklab|oklch)a?\(|\b(white|black|gr[ae]y|red|green|blue|yellow|orange)\b(?!-)/i.test(value.replace(/var\(--[\w-]+\)|url\([^)]*\)/g, ''))) {
        found.push(`${name}:${source!.start!.line} ${prop}: ${value}`);
      }
    });
  }
  expect(styles.length).toBeGreaterThan(25);
  expect(found).toEqual([]);
});

/** The tokens of a block, and what they come to in the end. */
const blocks = (text: string) => {
  const all = new Map<string, Record<string, string>>();
  postcss.parse(text).walkRules(rule => {
    for (const selector of rule.selectors) rule.walkDecls(/^--/, ({ prop, value }) => { all.set(selector, { ...all.get(selector), [prop]: value }); });
  });
  return all;
};
const own = blocks(read('src/theme.css')), brand = blocks(readFileSync(new URL('../../../packages/@softn/brand/src/tokens.css', import.meta.url), 'utf8'));
const light = ":root[data-theme='light']";
const themes = {
  dark: { ...brand.get(':root'), ...own.get(':root') },
  light: { ...brand.get(':root'), ...own.get(':root'), ...brand.get(light), ...own.get(light) },
};
const hex = (theme: Record<string, string>, name: string): string => {
  const value = theme[name];
  const token = value?.match(/^var\((--[\w-]+)\)$/);
  return token ? hex(theme, token[1]) : value;
};
const bright = (colour: string) => {
  const [r, g, b] = [1, 3, 5].map(at => parseInt(colour.slice(at, at + 2), 16) / 255).map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4);
  return .2126 * r + .7152 * g + .0722 * b;
};
const contrast = (a: string, b: string) => {
  const [high, low] = [bright(a), bright(b)].sort((x, y) => y - x);
  return (high + .05) / (low + .05);
};

it('keeps what shows a scene or a picture dark in the light theme', () => {
  const dark = own.get('.canvas-frame')!;
  expect(Object.keys(own.get(light)!).filter(token => !(token in dark))).toEqual([]);
  // Nothing is forgotten in light that is different in dark: what has one value for both says so in a block of its own.
  expect(Object.keys(dark).filter(token => !(token in own.get(light)!))).toEqual([]);
  for (const place of ['.play-view', '.logic-live', '.dialog-view', '.shader-preview', '.mat-preview', '.model-view', '.sprite-area']) expect(own.get(place)).toEqual(dark);
});

it.each(['dark', 'light'] as const)('can be read in the %s theme', name => {
  const theme = themes[name], low: string[] = [];
  const pairs = [
    ...['--text', '--soft', '--muted', '--faint', '--accent', '--bad', '--caution', '--red', '--orange', '--green', '--blue', '--violet']
      .flatMap(text => ['--well', '--chrome', '--shell', '--raised', '--field'].map(ground => [text, ground])),
    ...['--tint', '--tint-high'].flatMap(ground => [['--accent', ground], ['--text', ground]]),
    ['--soft', '--button'], ['--bright', '--button'], ['--on-accent', '--accent'], ['--on-accent', '--accent-high'], ['--on-stop', '--stop'], ['--bad', '--bad-ground'], ['--caution', '--caution-ground'],
  ];
  for (const [text, ground] of pairs) {
    const ratio = contrast(hex(theme, text), hex(theme, ground));
    if (!(ratio >= 4.5)) low.push(`${text} on ${ground}: ${ratio.toFixed(2)}`);
  }
  expect(low).toEqual([]);
});
