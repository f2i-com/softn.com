/**
 * Bundle CSS sanitization.
 *
 * A `<style>` block in a `.softn` is authored by the bundle, and the result is
 * injected into the host page. Any url() the browser fetches from it is a
 * beacon: it tells the remote host who opened the app and when, without the
 * bundle ever asking for the `net` capability.
 */

import { describe, it, expect } from 'vitest';
import { sanitizeBundleCSS } from '../src/loader/sanitize-bundle-css';
import { cssResourceReferences, isRemoteUrl } from '../src/renderer/sanitize-html';

describe('remote url() references', () => {
  it('are removed when unquoted', () => {
    expect(sanitizeBundleCSS('background: url(https://evil.test/x)')).not.toContain('evil.test');
  });

  it('are removed when quoted', () => {
    expect(sanitizeBundleCSS('background: url("https://evil.test/x")')).not.toContain('evil.test');
    expect(sanitizeBundleCSS("background: url('https://evil.test/x')")).not.toContain('evil.test');
  });

  it('are removed when the URL contains a closing paren', () => {
    // The single pattern used `[^)]*`, which cannot cross a literal `)`. A
    // perfectly ordinary query string put one inside the quotes, the match
    // failed, and the declaration reached the page untouched.
    expect(sanitizeBundleCSS('background: url("https://evil.test/b?a=(b)")')).not.toContain(
      'evil.test'
    );
    expect(sanitizeBundleCSS("background: url('https://evil.test/b?a=(b)')")).not.toContain(
      'evil.test'
    );
  });

  it('are removed for protocol-relative URLs', () => {
    expect(sanitizeBundleCSS('background: url(//evil.test/x)')).not.toContain('evil.test');
    expect(sanitizeBundleCSS('background: url("//evil.test/x")')).not.toContain('evil.test');
  });

  it('are removed for data: and javascript:', () => {
    expect(sanitizeBundleCSS('background: url("data:text/html,<script>")')).not.toContain('data:');
    expect(sanitizeBundleCSS('background: url("javascript:alert(1)")')).not.toContain(
      'javascript:'
    );
  });

  it('survive an @import in any form', () => {
    expect(sanitizeBundleCSS('@import url("https://evil.test/x.css");')).not.toContain('evil.test');
    expect(sanitizeBundleCSS('@import "https://evil.test/x.css";')).not.toContain('evil.test');
  });

  // CSS does not require whitespace after an at-keyword, and a comment separates
  // tokens just as well. Each of these fetched the stylesheet while the two cases
  // above were passing.
  it('survive an @import with no whitespace after the at-keyword', () => {
    expect(sanitizeBundleCSS('@import"https://evil.test/x.css";')).not.toContain('evil.test');
    expect(sanitizeBundleCSS("@import'https://evil.test/x.css';")).not.toContain('evil.test');
    expect(sanitizeBundleCSS('@IMPORT"https://evil.test/x.css";')).not.toContain('evil.test');
  });

  it('survive an @import separated by a comment', () => {
    expect(sanitizeBundleCSS('@import/**/"https://evil.test/x.css";')).not.toContain('evil.test');
    expect(sanitizeBundleCSS('@import/*x*/url("https://evil.test/x.css");')).not.toContain('evil.test');
  });

  // The word boundary that makes the separator optional must not turn a nonsense
  // at-keyword into a matching @import; the url() pass is what neutralises this.
  it('does not leave a remote url() behind when the at-keyword is glued to url(', () => {
    expect(sanitizeBundleCSS('@importurl("https://evil.test/x.css");')).not.toContain('evil.test');
  });
});

describe('url() references a bundle legitimately uses', () => {
  it('keeps relative paths', () => {
    expect(sanitizeBundleCSS('background: url(fonts/a.woff2)')).toContain('fonts/a.woff2');
    expect(sanitizeBundleCSS('background: url("./img/logo.png")')).toContain('./img/logo.png');
    expect(sanitizeBundleCSS("background: url('/assets/bg.png')")).toContain('/assets/bg.png');
  });

  it('leaves unrelated declarations alone', () => {
    const css = '.a { color: red; display: flex; }';
    expect(sanitizeBundleCSS(css)).toBe(css);
  });

  it('preserves modern behavior properties and media-query boundaries', () => {
    const css =
      '.app{scroll-behavior:smooth;overscroll-behavior:contain;transition-behavior:allow-discrete}' +
      '@media(prefers-reduced-motion:reduce){.app{scroll-behavior:auto}}' +
      '.heading{display:block}.card{height:auto;white-space:normal}';
    expect(sanitizeBundleCSS(css)).toBe(css);
    const style = document.createElement('style');
    style.textContent = sanitizeBundleCSS(css);
    document.head.appendChild(style);
    try {
      const rules = Array.from(style.sheet!.cssRules);
      expect(rules).toHaveLength(4);
      expect((rules[1] as CSSMediaRule).cssRules).toHaveLength(1);
      expect((rules[2] as CSSStyleRule).selectorText).toBe('.heading');
      expect((rules[3] as CSSStyleRule).selectorText).toBe('.card');
    } finally {
      style.remove();
    }
  });

  it.each(['behavior', '-moz-binding'])('removes %s without consuming closing braces', (property) => {
    const css = `@media(min-width:1px){.a{${property}:url(local.xml)}}.b{display:flex}`;
    const out = sanitizeBundleCSS(css);
    expect(out).not.toContain(`${property}:`);
    expect(out).toContain('}}.b{display:flex}');
    expect(sanitizeBundleCSS(`.a{${property}:url(a);${property}:url(b);color:red}`)).not.toContain(
      `${property}:`
    );
    expect(
      sanitizeBundleCSS(`.a{ /* local component */ ${property.toUpperCase()}:url(a);color:red}`)
    ).not.toContain('url(a)');
  });

  it('still strips the legacy execution vectors', () => {
    expect(sanitizeBundleCSS('width: expression(alert(1))')).not.toContain('alert');
    expect(sanitizeBundleCSS('-moz-binding: url(x.xml#y);')).not.toContain('-moz-binding:');
    expect(sanitizeBundleCSS('behavior: url(x.htc);')).not.toContain('behavior:');
  });
});

describe('a style block written to take the page down', () => {
  // Each of these held the main thread for seconds to minutes in every host,
  // before the app was asked for consent: the separators between tokens were
  // "whitespace or a comment" in a pattern that backtracked on runs of
  // comments, and the passes after it scanned to the end from every opener
  // that never closed. Read in one pass now, each takes a moment.
  const within = (css: string, ms = 1500) => {
    const started = performance.now();
    sanitizeBundleCSS(css);
    return performance.now() - started < ms;
  };

  it('is read in time that grows with its length', () => {
    expect(within(';' + '/**/'.repeat(40) + 'x')).toBe(true);
    expect(within('@import' + '/**/'.repeat(40) + 'x')).toBe(true);
    expect(within(';/*'.repeat(80_000))).toBe(true);
    expect(within('@import url('.repeat(40_000))).toBe(true);
    expect(within('expression('.repeat(40_000))).toBe(true);
    expect(within('/* '.repeat(80_000))).toBe(true);
  });

  it('still drops what the comments separated', () => {
    expect(sanitizeBundleCSS('.a{' + '/**/'.repeat(40) + 'behavior:url(x.htc)}')).not.toContain('behavior:');
    expect(sanitizeBundleCSS('@import' + '/**/'.repeat(40) + '"https://evil.test/x.css"; .a{color:red}')).toBe(
      '/* @import removed */ .a{color:red}'
    );
  });

  it('keeps a "/*" inside a string, and what follows it', () => {
    const out = sanitizeBundleCSS('.a::before{content:"/* not a comment"}.b{color:red}');
    expect(out).toContain('content:"/* not a comment"');
    expect(out).toContain('.b{color:red}');
  });

  it('leaves nothing fetchable after a comment that opens inside a url() and never closes', () => {
    const out = sanitizeBundleCSS('.a{background:url(https://evil.test/a/*b)}');
    expect(out).not.toContain('evil.test');
  });
});

describe('an inline style written to take the page down', () => {
  it('is read in time that grows with its length', () => {
    const started = performance.now();
    cssResourceReferences('/* '.repeat(80_000));
    expect(performance.now() - started).toBeLessThan(1500);
  });

  it('does not let a "/*" in a string hide a fetch after it', () => {
    expect(remoteTargets('content:"/*"; background:url(https://evil.test/x)')).toEqual(['https://evil.test/x']);
  });
});

/** The remote targets a browser would still fetch from a run of CSS: none, once sanitized. */
function remoteTargets(css: string): string[] {
  return cssResourceReferences(css).urls.filter(isRemoteUrl);
}

describe('the other spellings of a fetch', () => {
  it('removes the image functions that take their target as a string', () => {
    const out = sanitizeBundleCSS(
      '.a { background-image: image-set("https://evil.test/a.png" 1x, "https://evil.test/b.png" 2x); }'
    );
    expect(out).not.toContain('evil.test');
    expect(out).toContain('background-image: none');
    expect(sanitizeBundleCSS('@font-face { src: src("https://evil.test/f.woff2"); }')).not.toContain(
      'evil.test'
    );
    expect(
      sanitizeBundleCSS(
        '.a { background: cross-fade(url(https://evil.test/a.png) 50%, "https://evil.test/b.png"); }'
      )
    ).not.toContain('evil.test');
  });

  it('keeps the same functions when they point at the bundle', () => {
    expect(
      sanitizeBundleCSS('.a { background-image: image-set("img/a.png" 1x, "img/a@2x.png" 2x); }')
    ).toContain('img/a@2x.png');
  });

  it('matches a function name whatever its case', () => {
    expect(sanitizeBundleCSS('.a { background: URL(https://evil.test/a.png) }')).not.toContain(
      'evil.test'
    );
    expect(
      sanitizeBundleCSS('.a { background: Image-Set("https://evil.test/a.png" 1x) }')
    ).not.toContain('evil.test');
  });

  it('leaves nothing fetchable behind an escaped function name or scheme', () => {
    expect(remoteTargets(sanitizeBundleCSS('.a { background: \\75rl(https://evil.test/a.png) }'))).toEqual([]);
    expect(remoteTargets(sanitizeBundleCSS('.a { background: url(\\68ttps://evil.test/a.png) }'))).toEqual([]);
    expect(
      remoteTargets(sanitizeBundleCSS('.a { background: image-set("\\68ttps://evil.test/a.png" 1x) }'))
    ).toEqual([]);
  });
});

describe('non-hex escapes and backslash slashes', () => {
  // The browser undoes `\r` to `r` and `\t` to `t` before it reads a name or
  // a scheme, and resolves `/\host` as `//host`, so each of these was a fetch
  // the sanitizer could not see. A style block gets no remote resource at all,
  // whatever the bundle's capabilities.
  it('blocks a function name split by a non-hex escape', () => {
    expect(remoteTargets(sanitizeBundleCSS('.a { background: u\\rl(https://evil.test/x) }'))).toEqual([]);
    expect(sanitizeBundleCSS('.a { background: u\\rl(https://evil.test/x) }')).not.toContain('evil.test');
  });

  it('blocks a scheme split by a non-hex escape', () => {
    const out = sanitizeBundleCSS('.a { background: url("h\\ttps://evil.test/x") }');
    expect(remoteTargets(out)).toEqual([]);
    expect(out).not.toContain('evil.test');
  });

  it('blocks a protocol-relative URL spelled with escaped backslashes', () => {
    for (const css of [
      '.a { background: url("/\\/evil.test/x") }',
      '.a { background: url("\\\\\\\\evil.test/x") }',
      '.a { background: url(/\\\\evil.test/x) }',
    ]) {
      const out = sanitizeBundleCSS(css);
      expect(remoteTargets(out)).toEqual([]);
      expect(out).not.toContain('evil.test');
    }
  });

  it('removes an @import whose keyword carries a non-hex escape', () => {
    const out = sanitizeBundleCSS('@im\\port "https://evil.test/x.css"; .a { color: red }');
    expect(out).not.toContain('evil.test');
    expect(out).toBe('/* @import removed */ .a { color: red }');
  });

  it('still keeps a plain relative url()', () => {
    const css = '.a { background: url(images/bg.png) } .b { background: url("./fonts/x.woff2") }';
    expect(sanitizeBundleCSS(css)).toBe(css);
  });
});
