/**
 * The colour an icon or a chart's series is given (utils/svgPaint.ts).
 *
 * It is written where a `url(…)` would be fetched, so only a colour is taken.
 * Colours made of other colours were not among them: `hsl(var(--primary))`, a
 * theme's usual way to say its accent, drew the icon in the text's colour and
 * the bars in the chart's own, and nothing said why.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { mount } from './dom';
import { safeSvgPaint } from '../src/utils/svgPaint';
import { Icon } from '../src/display/Icon';
import { BarChart } from '../src/charts/BarChart';

beforeEach(() => {
  document.body.innerHTML = '';
});

const COLOURS = [
  '#f00',
  '#ff000080',
  'rebeccapurple',
  'currentColor',
  'none',
  'rgb(255, 0, 0)',
  'rgb(255 0 0 / 50%)',
  'hsl(120deg 50% 50%)',
  'oklch(0.7 0.1 200)',
  'var(--accent)',
  'var(--accent, #f00)',
  'var( --accent , rgba(0,0,0,.5) )',
  // Made of others.
  'hsl(var(--primary))',
  'hsl(var(--primary) / 0.5)',
  'rgba(var(--accent-rgb), 0.5)',
  'var(--accent, var(--brand, #f00))',
  'var(--accent, oklch(0.7 0.1 200))',
  'color-mix(in srgb, var(--accent) 60%, white)',
  'color-mix(in oklab, hsl(var(--a)), color-mix(in srgb, red, blue 20%) 10%)',
  'light-dark(#111, #eee)',
  'color(display-p3 1 0 0)',
  'rgb(from var(--accent) r g b / 50%)',
  'hsl(calc(var(--hue) * 1deg + 10deg) 50% 50%)',
];

const NOT_COLOURS = [
  '',
  'red; background: blue',
  'red}',
  '"red"',
  '(red)',
  'rgb(1, 2, 3',
  'rgb(1, 2, 3))',
  'url(#a)',
  'url(https://evil.test/#x)',
  'URL( "https://evil.test/#x" )',
  'url (https://evil.test/#x)',
  'red url(//evil.test/x)',
  'u\\rl(https://evil.test/#x)',
  '\\75rl(https://evil.test/#x)',
  'u/**/rl(https://evil.test/#x)',
  'url/**/(https://evil.test/#x)',
  'rgb(1, 2, 3 /* x */)',
  'var(--a, url(https://evil.test/#x))',
  'var(--a, url(//evil.test/x) red)',
  'var(--a, var(--b, UrL(//evil.test/x)))',
  'var(--a, u\\72l(//evil.test/x))',
  'var(--a, u/**/rl(//evil.test/x))',
  'color-mix(in srgb, url(//evil.test/x), red)',
  'color-mix(in srgb, rgb(1 2 3)url(//evil.test/x), red)',
  'light-dark(url(//evil.test/a), src(//evil.test/b))',
  'src(//evil.test/x)',
  'image-set(//evil.test/x 1x)',
  '-webkit-image-set(//evil.test/x 1x)',
  'hsl(image(//evil.test/x))',
  'image(//evil.test/x)',
  'cross-fade(//evil.test/x, red)',
  'element(#x)',
  'paint(x)',
  'attr(data-x)',
  'env(x)',
  'my-rgb(1, 2, 3)',
  'rgb(var(--a), if(style(--x): url(//evil.test)))',
  'expression(alert(1))',
  'javascript:alert(1)',
  `rgb(${'1'.repeat(200)})`,
  // The mark the check itself puts in a colour's place.
  '$',
  'rgb($)',
];

describe('a colour an icon or a series is given', () => {
  it('is taken however it is made, of other colours included', () => {
    for (const colour of COLOURS) expect(safeSvgPaint(colour, 'refused'), colour).toBe(colour);
    expect(safeSvgPaint('  hsl(var(--primary))  ', 'refused')).toBe('hsl(var(--primary))');
  });

  it('is nothing that names something to load, in any spelling and at any depth', () => {
    for (const other of NOT_COLOURS) expect(safeSvgPaint(other, 'refused'), other).toBe('refused');
    for (const other of [undefined, null, 5, {}, ['red']]) expect(safeSvgPaint(other, 'refused')).toBe('refused');
  });

  it('is what the icon and the bars are drawn in', () => {
    const icon = mount(<Icon name="check" color="hsl(var(--primary))" />).container;
    expect(icon.querySelector('svg')!.outerHTML).toContain('hsl(var(--primary))');
    const chart = mount(
      <BarChart series={[{ name: 'a', color: 'color-mix(in srgb, var(--accent) 60%, white)', data: [{ label: 'Q1', value: 3 }] }]} />
    ).container;
    expect(chart.querySelector('svg')!.outerHTML).toContain('color-mix(in srgb, var(--accent) 60%, white)');
  });
});
