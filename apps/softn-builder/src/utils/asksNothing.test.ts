// @vitest-environment jsdom
/** What a page may say in the editor's own document: only what makes the browser ask nobody for anything. */
import { describe, expect, it } from 'vitest';
import type { CanvasElement } from '../types/builder';
import { asksNothing, quietStyle } from './asksNothing';
import { drawnAttributes, type Surroundings } from './nativeDrawing';
import { drawnProps } from './drawnProps';
import { getComponentMeta } from './componentRegistry';

const HOST = 'https://a.test/x.svg';
/** The same call to a browser, in the ways its name can be spelled, and the other functions that load. */
const CALLS = [
  `url(${HOST})`, `url("${HOST}#a")`, `URL('${HOST}')`, `url( ${HOST} )`, `url(//a.test/x)`, `u\\72l(${HOST})`, `\\75rl(${HOST})`, `u\\000072l(${HOST})`,
  `u\\72 l(${HOST})`, `ur\\l(${HOST})`, `\\75\\72\\6c(${HOST})`, `var(--none, u\\72l(${HOST}))`, `var(--none, url(${HOST}))`, `if(else: u\\72l(${HOST}))`, `if(else: url(${HOST}))`,
  `image-set("${HOST}" 1x)`, `-webkit-image-set("${HOST}" 1x)`, `image("${HOST}")`, `cross-fade("${HOST}", red)`, `src("${HOST}")`, `attr(data-x type(<url>))`,
  `url(#a) url(${HOST})`, `url(#a), u\\72l(${HOST})`, `url(\\23 a)`, `url("#a" , "${HOST}")`, `rgb(0 0 0 / url(${HOST}))`, `url(data:image/svg+xml,<svg/>)`, `url(blob:https://a.test/1)`,
];
const PLAIN = ['red', '#ff000080', 'rgb(1 2 3 / 50%)', 'RGBA(1, 2, 3, .5)', 'currentColor', 'none', 'M0 0L10 10z', 'translate(1 2) rotate(45 5 5)', 'var(--color-text, rgb(1, 2, 3))', 'calc((1px + 2px) * 3)', 'linear-gradient(90deg, #000, rgba(0,0,0,.5))', '"My Font", serif'];

const around: Surroundings = { size: { width: 1000, height: 800 }, fileUrl: (path) => (path === 'assets/paper.png' ? 'blob:here' : '') };
const element = (componentType: string, props: Record<string, unknown>, expressionProps: string[] = []): CanvasElement =>
  ({ id: 'e', componentType, props, expressionProps, children: [], parentId: null }) as CanvasElement;

describe('a value that asks for nothing', () => {
  it.each(CALLS)('is not %s', (value) => {
    expect(asksNothing(value)).toBe(false);
    expect(asksNothing(value, true)).toBe(false);
  });
  it.each(PLAIN)('is %s', (value) => expect(asksNothing(value)).toBe(true));
  it('may name something in the same drawing where a shape does', () => {
    for (const value of ['url(#sky)', 'url( "#sky" )', "url('#a.b:c') none"]) expect([asksNothing(value, true), asksNothing(value)]).toEqual([true, false]);
  });
});

describe('a shape', () => {
  const NAMES = ['fill', 'stroke', 'clip-path', 'clipPath', 'mask', 'marker-start', 'markerMid', 'marker-end', 'filter', 'cursor', 'font-family'];
  it.each(CALLS)('is drawn without %s in any attribute', (value) => {
    for (const type of ['rect', 'path', 'svg', 'g', 'text']) {
      const drawn = drawnAttributes(element(type, { ...Object.fromEntries(NAMES.map((name) => [name, value])), width: 4 }), {}, around);
      expect(drawn).toEqual({ width: 4, ...(type === 'svg' ? { tabIndex: -1 } : {}) });
    }
  });
  it('keeps its colours, its place and its gradient', () => {
    const given = { fill: 'url(#sky)', stroke: 'rgb(1, 2, 3)', d: 'M0 0L10 10z', transform: 'rotate(45)', 'stroke-width': '2' };
    expect(drawnAttributes(element('path', given), {}, around)).toEqual(given);
  });
});

describe('an inline style', () => {
  it.each(CALLS)('has no %s, written as text or as an object', (value) => {
    for (const style of [`color: red; background: ${value}; --own: ${value}`, { color: 'red', background: value, '--own': value }]) {
      // Something in the same drawing alone is let by, and is asked of nobody; none of these is that.
      expect(quietStyle(style)).toEqual({ color: 'red' });
      expect(drawnAttributes(element('div', { style }), {}, around).style).toEqual({ color: 'red' });
    }
  });
  it('is no way round by its names: every property at once, one that moves, one that runs', () => {
    const style = { cssText: `background: url(${HOST})`, CssText: 'x', animation: 'a 1s', WebkitAnimation: 'a 1s', '-webkit-transition': 'all 1s', MozBinding: 'x', behavior: 'x', 'a:b': 'c', color: 'red' };
    expect(quietStyle(style)).toEqual({ color: 'red' });
    expect(quietStyle(`cssText: x; animation: a 1s; -webkit-appearance: none; -webkit-mask-size: 4px; FONT-SIZE: 3px !important; --Own: 1`)).toEqual({ WebkitMaskSize: '4px', fontSize: '3px', '--Own': '1' });
  });
  it('shows a picture of the project’s own', () => {
    const drawn = (style: string) => drawnAttributes(element('div', { style }), {}, around).style;
    expect(drawn('background: url(assets/paper.png) center / cover')).toEqual({ background: 'url("blob:here") center / cover' });
    expect(drawn('background: url(assets/other.png)')).toEqual({});
  });
});

it('an attribute every object has by birth is not one of a tag’s looks', () => {
  const drawn = drawnAttributes(element('div', { constructor: 'x', toString: 'x', valueOf: 'x', title: 'T' }), {}, around);
  expect(Object.keys(drawn).sort()).toEqual(['tabIndex', 'title']);
});

describe('a component', () => {
  const meta = getComponentMeta('Badge')!;
  it.each(CALLS.filter((value) => !/^(?:attr|if|url\((?:#|\\23))/.test(value)))('is not handed %s for a colour, at any depth', (value) => {
    const drawn = drawnProps(element('Badge', { color: value, size: 'small', items: [{ color: value, name: 'One' }], style: { background: value, color: 'red' } }), meta);
    expect(JSON.stringify(drawn)).not.toMatch(/a\.test|72l|blob:|data:/);
    expect(drawn).toMatchObject({ size: 'small', style: { color: 'red' } });
  });
  it('keeps words that only look like a call', () => {
    expect(drawnProps(element('Badge', { title: 'Pictures (3): image(s)', ariaLabel: 'The url (optional)' }), meta)).toMatchObject({ title: 'Pictures (3): image(s)', ariaLabel: 'The url (optional)' });
  });
});
