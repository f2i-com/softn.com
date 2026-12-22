import {
  isRemoteUrl,
  removeCssFunction,
  removeCssImports,
  rewriteCssResources,
  stripCssComments,
} from '../renderer/sanitize-html';

/**
 * Sanitize CSS from bundle style blocks before injection.
 * Strips patterns that could load external resources or exfiltrate data:
 * - @import rules (external stylesheet loads)
 * - url() values pointing to http/https/data/javascript/blob URIs
 * - Protocol-relative URLs (//attacker.test/...)
 * - Encoded protocol schemes (\68ttp, \6a avascript, etc.)
 * - expression() / -moz-binding (legacy IE/Firefox code execution)
 * - behavior: (IE HTC component loading)
 * Leaves relative url() intact (e.g. fonts/images bundled with the app).
 *
 * A file of its own: the Builder's canvas applies the same rules, and needs no script engine.
 */
export function sanitizeBundleCSS(css: string): string {
  // Collapse CSS string line continuations (`\` + CRLF/LF/CR/FF) first so a
  // scheme or quote cannot be split across lines (`"ht\\\ntps://..."`).
  let sanitized = css.replace(/\\(?:\r\n|[\r\n\f])/g, '');
  // Strip CSS escape sequences that could bypass protocol detection
  // (e.g. \6a avascript:, \68 ttp:, \75rl)
  sanitized = sanitized.replace(/\\[0-9a-fA-F]{1,6}\s?/g, '_');
  // A backslash before anything that is not a hex digit is an escape too: the
  // browser reads `u\rl(` as `url(`, `h\ttps:` as `https:` and `@im\port` as
  // `@import`, and the passes below match on the text as written, so each of
  // those reached the network. An escaped backslash is folded to a slash
  // rather than kept, because the URL parser treats `\` as `/` under an
  // http(s) base — `/\host/x` is `//host/x` — and the target test below asks
  // about slashes. Preserve `\"`/`\'` ONLY inside matching string literals so
  // quote parity stays intact, and fold escaped quotes outside strings to `_`
  // so `\"` cannot desync string scanning in downstream passes.
  let unescaped = '';
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < sanitized.length; i++) {
    const ch = sanitized[i];
    if (ch === '\\' && i + 1 < sanitized.length) {
      const next = sanitized[i + 1];
      if (!/[0-9a-fA-F\r\n\f]/.test(next)) {
        if (next === '\\') {
          unescaped += '/';
        } else if (next === '"' || next === "'") {
          unescaped += quote === next ? `\\${next}` : quote !== null ? next : '_';
        } else {
          unescaped += next;
        }
        i++;
        continue;
      }
    }
    if (quote !== null) {
      if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    }
    unescaped += ch;
  }
  sanitized = unescaped;
  // Comments out, each a space as it separates tokens, in one pass that reads
  // strings as strings. The passes below matched "whitespace or a comment"
  // between tokens with a pattern that backtracked: twenty-eight empty
  // comments in a row took a third of a second, forty would have held the
  // page for minutes, and the style block is the bundle author's to write.
  sanitized = stripCssComments(sanitized);
  // Remove @import rules, whatever follows the keyword, to the rule's `;`.
  // CSS needs no whitespace between an at-keyword and the token after it, so
  // `@import"…";` and `@import'…';` are imports too; `@importurl(` is not
  // (that is one at-keyword), and its url() is judged below like any other.
  sanitized = removeCssImports(sanitized, '/* @import removed */');
  // Remove url() values that reference external or dangerous protocols, and
  // the image functions that take their targets as plain strings —
  // `image-set("https://…" 1x)` loads exactly what `url(https://…)` does and
  // used to pass because it contains no `url(`.
  //
  // The matching lives in `rewriteCssResources` because the inline `style={{…}}`
  // path judges the same forms with a different verdict: a style block never
  // gets a remote resource, while an inline one is held to the bundle's
  // network permission.
  //
  // `isRemoteUrl` is the judge the other sinks use: it drops the characters a
  // browser ignores before reading a scheme and folds backslashes, so a
  // target the escape pass above did not fully flatten is still seen for what
  // it is. The pattern beside it keeps the schemes a style block has never
  // been allowed — `data:`, `blob:` and `javascript:` carry no host, so the
  // remote test does not speak to them.
  sanitized = rewriteCssResources(
    sanitized,
    (target) =>
      isRemoteUrl(target) ||
      /^\s*(?:https?:|data:|javascript:|blob:|ftp:|\/\/|\\)/i.test(target)
  );
  // Remove expression() (IE) — a code execution vector. Replace with whitespace
  // (never a CSS comment) so downstream declaration sanitizers cannot be evaded.
  sanitized = removeCssFunction(sanitized, 'expression', ' ');
  // Match legacy properties at declaration boundaries, not the suffix of
  // scroll-behavior / overscroll-behavior. Preserve rule braces and separators:
  // a final declaration need not have a semicolon, even inside a media query,
  // and tolerate an intervening `/* @import removed */` marker.
  sanitized = sanitized.replace(
    /((?:^|[;{])(?:\s|\/\*[^*]*\*\/)*)(-moz-binding|behavior)\s*:[^;{}]*/gi,
    '$1 '
  );
  return sanitized;
}
