/**
 * An app's stylesheet reaches the page as it was written (loader/scope-css.ts
 * `asTheBrowserReadsIt`).
 *
 * The browser reads the scoped sheet once more, to take out any rule that
 * would reach outside the app. What went to the page was always the browser's
 * own writing of what it had read, and that is not the same sheet: every
 * browser writes a shorthand holding a `var()` and one of its longhands after
 * it (`border: 2px solid var(--line); border-top: none`) as longhands with no
 * value, so the card lost its border, its padding and its background. Now it
 * is the browser's writing only where something was taken out.
 *
 * jsdom has no constructed stylesheets, so the browser here is a small one
 * that reads and writes as they do.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { scopeAppCss } from '../src/loader/scope-css';
import { sanitizeBundleCSS } from '../src/loader/sanitize-bundle-css';

/** What the browser reads besides what was written, for a text it and SoftN read differently. */
let alsoRead: string[] = [];

class Declarations {
  constructor(private entries: Array<[string, string]>) {}
  getPropertyValue(name: string): string {
    return this.entries.filter(([property]) => property === name).pop()?.[1] ?? '';
  }
  removeProperty(name: string): void {
    this.entries = this.entries.filter(([property]) => property !== name);
  }
  get cssText(): string {
    return this.entries
      .map(([property, value], at) => {
        const longhandAfter = this.entries.slice(at + 1).some(([later]) => later.startsWith(`${property}-`));
        return longhandAfter && value.includes('var(') ? `${property}-color: ;` : `${property}: ${value};`;
      })
      .join(' ');
  }
}

class StyleRule {
  readonly [Symbol.toStringTag] = 'CSSStyleRule';
  readonly style: Declarations;
  constructor(readonly selectorText: string, body: string) {
    this.style = new Declarations(
      body.split(';').flatMap((text) => {
        const colon = text.indexOf(':');
        return colon < 0 ? [] : [[text.slice(0, colon).trim(), text.slice(colon + 1).trim()] as [string, string]];
      })
    );
  }
  get cssText(): string {
    return `${this.selectorText} { ${this.style.cssText} }`;
  }
}

class BrowserSheet {
  cssRules: StyleRule[] = [];
  replaceSync(text: string): void {
    // A constructed sheet leaves an @import out, and says nothing of it.
    const rules = text.replace(/@import[^;]*;/gi, '');
    this.cssRules = [...rules.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, selector, body]) => new StyleRule(selector.trim(), body));
    for (const rule of alsoRead) this.cssRules.push(new StyleRule(rule, 'color: red'));
  }
  deleteRule(index: number): void {
    this.cssRules.splice(index, 1);
  }
}

beforeEach(() => {
  alsoRead = [];
  vi.stubGlobal('CSSStyleSheet', BrowserSheet);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

const CARD =
  '.card { border: 2px solid var(--line); border-top: none; padding: var(--pad); padding-top: 4px; background: var(--bg); background-size: cover; }';
const scoped = (css: string) => scopeAppCss(sanitizeBundleCSS(css), 'a1').css;

describe('an app’s stylesheet, read once more by the browser', () => {
  it('keeps a shorthand that holds a var(), with a longhand after it', () => {
    const css = scoped(CARD);
    expect(css).toContain('border: 2px solid var(--line); border-top: none; padding: var(--pad); padding-top: 4px; background: var(--bg); background-size: cover;');
    // Scoped, all the same.
    expect(css).toMatch(/\.card:where\(\[data-softn-app="a1"\] \*\)/);
    expect(css).not.toMatch(/^\s*\.card\s*\{/m);
  });

  it('starts with a rule, after which no @import is one', () => {
    // SoftN takes every @import out itself; one the browser alone read as one
    // would be left out of the sheet it was asked about without a word, and
    // then be there in the text.
    expect(scoped(`@layer base; ${CARD}`)).toMatch(/^@media not all \{\s*\}/);
  });

  it('is the browser’s own writing without the rule that would reach outside the app', () => {
    alsoRead = ['body', '.card:where([data-softn-app="a1"] *)'];
    const css = scoped('.a { color: blue }');
    expect(css).toContain('color: blue');
    expect(css).toContain('.card:where([data-softn-app="a1"] *) { color: red; }');
    expect(css).not.toMatch(/(^|\n)body\b/);
  });

  it('is the browser’s own writing without a declaration that opens the top layer', () => {
    // Written so that SoftN's own pass over the text does not see it: the browser does.
    const read = vi.spyOn(BrowserSheet.prototype, 'replaceSync').mockImplementation(function (this: BrowserSheet) {
      this.cssRules = [new StyleRule('select:where([data-softn-app="a1"] *)', 'appearance: base-select; view-transition-name: x; color: blue')];
    });
    const css = scoped('select { color: blue }');
    expect(read).toHaveBeenCalled();
    expect(css).toBe('select:where([data-softn-app="a1"] *) { color: blue; }');
  });
});
