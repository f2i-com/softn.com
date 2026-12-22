// @vitest-environment jsdom
/** The page's stylesheet on the canvas: held to the artboard, measured on it, and loading nothing. */
import { describe, expect, it } from 'vitest';
import { answerSize, artboardCss, measureViewport, stylesAtRest } from './pageStyles';

const DESKTOP = { width: 1000, height: 800 };
const PHONE = { width: 390, height: 844 };
const none = () => '';

describe('what a page rule can reach and load', () => {
  it('every rule is held to the artboard, whatever it names', () => {
    const { css } = artboardCss('* { color: red } body { margin: 0 } .bl-preview-header, [data-builder-canvas] { display: none } @media print { p { color: blue } }', DESKTOP, none);
    for (const rule of css.match(/[^{}]+(?=\{[^{}]*\})/g)!) expect(rule).toContain('data-softn-app="artboard"');
  });

  it('nothing is loaded from outside, and a file of the project is shown', () => {
    const { css } = artboardCss(
      '@import "https://a.test/x.css"; .a { background: url(https://a.test/x.png) } .b { background: url("assets/b.png") } .c { background: url(assets/missing.png) } @font-face { font-family: F; src: url(//a.test/f.woff2) }',
      DESKTOP,
      (path) => (path === 'assets/b.png' ? 'blob:here' : '')
    );
    expect(css).not.toContain('a.test');
    expect(css).not.toContain('missing.png');
    expect(css).toContain('blob:here');
  });
});

describe('the size of the artboard, and not of the window', () => {
  it.each([
    ['(max-width: 700px)', DESKTOP, null],
    ['(max-width: 700px)', PHONE, ''],
    ['screen and (min-width: 40em) and (max-width: 1200px)', DESKTOP, ''],
    ['(width >= 600px)', PHONE, null],
    ['(400px < width <= 1000px)', DESKTOP, ''],
    ['(orientation: portrait)', PHONE, ''],
    ['(max-width: 700px), print', DESKTOP, 'print'],
    ['(max-width: 700px) and (prefers-reduced-motion: reduce)', PHONE, '(prefers-reduced-motion: reduce)'],
    ['(prefers-color-scheme: dark)', DESKTOP, '(prefers-color-scheme: dark)'],
    ['not all and (max-width: 700px)', DESKTOP, 'not all and (max-width: 700px)'],
  ])('%s at %o is %o', (query, size, left) => expect(answerSize(query, size)).toBe(left));

  it('keeps the rules of a query that holds and leaves out those of one that does not', () => {
    const css = '.a { color: red } @media (max-width: 700px) { .a { color: green } .b { content: "}" } } .c { color: blue }';
    expect(stylesAtRest(css, DESKTOP)).not.toContain('green');
    expect(stylesAtRest(css, PHONE)).toContain('.a { color: green }');
    for (const size of [DESKTOP, PHONE]) expect(stylesAtRest(css, size)).toContain('.c { color: blue }');
  });

  it('measures viewport units, and leaves names, files and words alone', () => {
    expect(measureViewport('calc(100vh - 2.5vw)', DESKTOP)).toBe('calc(800px - 25px)');
    expect(measureViewport('50vmin 10dvh', DESKTOP)).toBe('400px 80px');
    expect(measureViewport('url(assets/5vw.png)', DESKTOP)).toBe('url(assets/5vw.png)');
    expect(stylesAtRest('.h-100vh { height: 100vh } .a::after { content: "10vw" }', DESKTOP)).toBe('.h-100vh { height: 800px } .a::after { content: "10vw" }');
  });
});

it('nothing on it is pointed at, and a control that is off is asked of its mark', () => {
  const css = stylesAtRest('.a:hover, .b:focus-visible { color: red } button:disabled { opacity: .5 } .hover:not(:disabled) { color: blue }', DESKTOP);
  expect(css).not.toMatch(/:hover|:focus|:disabled/);
  expect(css).toContain('.a:not(*)');
  expect(css).toContain('button[data-canvas-off]');
  expect(css).toContain('.hover:not([data-canvas-off])');
});
