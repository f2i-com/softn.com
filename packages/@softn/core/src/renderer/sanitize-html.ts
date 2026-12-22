/**
 * HTML sanitization for the few places SoftN injects markup directly.
 *
 * The renderer refuses to emit `<script>`, `<iframe>` and friends from `.ui`
 * markup, but two components take a string and hand it straight to the DOM:
 * `<Icon svg={…}>` and `<RichTextEditor value={…}>`. Both accept whatever a
 * bundle passes — typically a value read from XDB or arriving over sync — which
 * routed around the tag denylist entirely.
 *
 * Parsing rather than pattern-matching is deliberate. Every regex-based HTML
 * filter eventually loses to a case the author did not picture; the browser's
 * own parser sees exactly what the browser will later execute.
 */

/**
 * Schemes a URL-bearing attribute may use.
 *
 * Anything with no scheme — `/page`, `./img.png`, `#top`, `?q=1` — is relative
 * to the host document and always allowed. `blob:` is needed because `asset()`
 * hands out object URLs, and `data:` is restricted to media because bundles
 * legitimately inline images and audio while `data:text/html` carries script.
 */
const SAFE_URL_SCHEMES = new Set(['http:', 'https:', 'mailto:', 'tel:', 'sms:', 'blob:']);
const SAFE_DATA_URL = /^data:(?:image|audio|video|font)\//i;
const SVG_DATA_URL = /^data:image\/svg(?:\+xml)?[;,]/i;

/**
 * Characters a browser strips before resolving a scheme. Leaving them in means
 * `java\tscript:` and `  javascript:` slip past a naive prefix check.
 *
 * Matching control characters is the entire purpose here — a NUL or tab inside
 * `java\0script:` is exactly the case this has to catch — so the lint rule that
 * normally flags them as a typo does not apply.
 */
// eslint-disable-next-line no-control-regex
const URL_IGNORED = /[\u0000-\u0020\u00a0\u1680\u2000-\u200f\u2028\u2029\u202f\u205f\u3000\ufeff]/g;

/**
 * Whether a URL is safe to hand to the DOM.
 *
 * What is not text is not a URL, and is not safe: this used to throw for it
 * (`value.replace` of a number), and the callers that guarded with
 * `typeof value === 'string'` let it through unasked, which is worse. React
 * writes a list into an attribute as its entries joined, so a list holding
 * one `javascript:` URL is that URL once it is on the page.
 *
 * `data:image/svg+xml` is rejected by default because `<use href>` and `<a href>`
 * execute/render unsanitized SVG in the host origin; pass `allowSvgData = true`
 * only for scriptless image sinks such as `<img src>`, `srcset` and `<video poster>`.
 */
export function isSafeUrl(value: string, allowSvgData = false): boolean {
  if (typeof value !== 'string') return false;
  const probe = value.replace(URL_IGNORED, '');
  const scheme = /^([a-zA-Z][a-zA-Z0-9+.-]*):/.exec(probe);
  if (!scheme) return true; // relative, fragment, or query — same origin
  if (SAFE_DATA_URL.test(probe)) {
    if (!allowSvgData && SVG_DATA_URL.test(probe)) return false;
    return true;
  }
  return SAFE_URL_SCHEMES.has(scheme[1].toLowerCase() + ':');
}

/** Whether what an attribute (in lower case) of a sanitized element names is drawn as a picture, in which no script runs. */
function drawnAsPicture(tag: string, name: string): boolean {
  if (tag === 'img') return name === 'src' || name === 'srcset';
  return tag === 'image' && (name === 'href' || name === 'xlink:href');
}

export interface ParsedSrcSetCandidate {
  url: string;
  descriptor: string;
}

const ASCII_WS = (code: number): boolean =>
  code === 0x09 || code === 0x0a || code === 0x0c || code === 0x0d || code === 0x20;

/**
 * WHATWG HTML Living Standard §4.8.4.2.1 `srcset` parser.
 * Commas inside a URL (such as `data:image/png;base64,...`, CDN transforms, or
 * attacker-crafted `https://allowed.com,blob:x@127.0.0.1/secret`) stay part of
 * the single URL token rather than splitting into false candidates.
 */
export function parseSrcSet(value: string): ParsedSrcSetCandidate[] {
  if (typeof value !== 'string') return [];
  const out: ParsedSrcSetCandidate[] = [];
  const len = value.length;
  let i = 0;
  while (i < len) {
    // 1. Collect leading ASCII whitespace and commas
    while (i < len && (ASCII_WS(value.charCodeAt(i)) || value.charCodeAt(i) === 0x2c)) i += 1;
    if (i >= len) break;
    // 2. Collect URL token up to ASCII whitespace
    const urlStart = i;
    while (i < len && !ASCII_WS(value.charCodeAt(i))) i += 1;
    let url = value.slice(urlStart, i);
    // 3. If URL ends with trailing comma(s), strip them and emit candidate with no descriptor
    if (url.endsWith(',')) {
      url = url.replace(/,+$/, '');
      if (url) out.push({ url, descriptor: '' });
      continue;
    }
    // 4. Collect descriptor tokens until an unparenthesized comma or EOF
    while (i < len && ASCII_WS(value.charCodeAt(i))) i += 1;
    const descStart = i;
    let parenDepth = 0;
    while (i < len) {
      const ch = value.charCodeAt(i);
      if (ch === 0x28) parenDepth += 1; // '('
      else if (ch === 0x29 && parenDepth > 0) parenDepth -= 1; // ')'
      else if (ch === 0x2c && parenDepth === 0) break; // ','
      i += 1;
    }
    const descriptor = value.slice(descStart, i).trim();
    if (i < len && value.charCodeAt(i) === 0x2c) i += 1;
    if (url) out.push({ url, descriptor });
  }
  return out;
}

/**
 * Validate every candidate URL in a `srcset` attribute using the HTML5 spec
 * tokenizer so comma-bearing URLs cannot bypass scheme/origin validation.
 */
export function isSafeSrcSet(value: string, allowSvgData = false): boolean {
  if (typeof value !== 'string') return false;
  const candidates = parseSrcSet(value);
  if (candidates.length === 0) return false;
  for (const { url } of candidates) {
    if (!isSafeUrl(url, allowSvgData)) return false;
  }
  return true;
}

/**
 * Whether a URL makes the browser talk to a host other than the one serving
 * the page — the question `isSafeUrl` does not ask.
 *
 * `isSafeUrl` judges the scheme: `https://attacker.example/beacon?secret=1` is
 * a perfectly safe scheme and it is also a GET to somebody else's server, so a
 * bundle's own markup reached the network on first paint with no capability
 * involved. Answering "is this egress" separately is what lets the renderer
 * hold remote sources back while the consent bar is unanswered and let them
 * through once the user allows.
 *
 * Backslashes are folded to slashes before the protocol-relative test. The URL
 * parser does the same for the http(s) base a bundle runs under, so `\\host/x`
 * and `/\host/x` both resolve to `http://host/x` — a protocol-relative URL
 * spelled so that a leading-`//` check misses it.
 *
 * A same-origin absolute URL (`https://this-host/x`) answers true as well.
 * Withholding it costs nothing: it loads the moment the user allows, and the
 * alternative is comparing against an origin this module cannot see.
 */
export function isRemoteUrl(value: string): boolean {
  // What is not text cannot be shown to stay on this origin, so it is held
  // back with what leaves it.
  if (typeof value !== 'string') return true;
  const probe = value.replace(URL_IGNORED, '').replace(/\\/g, '/');
  if (probe.startsWith('//')) return true; // protocol-relative
  const scheme = /^([a-zA-Z][a-zA-Z0-9+.-]*):/.exec(probe);
  if (!scheme) return false; // relative, fragment, or query — this origin
  return REMOTE_URL_SCHEMES.has(scheme[1].toLowerCase());
}

/**
 * Schemes that name a host to connect to. `data:` and `blob:` are excluded on
 * purpose: they carry their bytes with them, and `asset()` hands bundle files
 * out as `blob:` (an SVG as `data:`), so treating them as egress would break
 * every bundle's own sounds and images for no gain.
 */
const REMOTE_URL_SCHEMES = new Set(['http', 'https', 'ftp', 'ftps', 'ws', 'wss']);

/**
 * True if any candidate in a `srcset` is remote.
 *
 * `srcset` is a comma-separated list — `a.png 1x, https://host/b.png 2x` — so
 * asking `isRemoteUrl` about the whole string answers about the first URL and
 * the browser fetches whichever one it prefers.
 */
export function hasRemoteSrcSetCandidate(value: string): boolean {
  if (typeof value !== 'string') return true;
  return parseSrcSet(value).some(({ url }) => isRemoteUrl(url));
}

/**
 * The CSS functions that make the browser fetch something.
 *
 * `url()` is the one everybody checks. `image-set()`, `image()`, `src()` and
 * `cross-fade()` take their targets as plain strings — `image-set("https://…"
 * 1x)` reaches the network with no `url(` anywhere in it — so a check that
 * looks for `url(` alone lets those through. The names are matched on a
 * lowercased copy, because `URL(` is `url(` to the browser, and with no
 * word boundary in front: `@importurl(…)` is nothing to the browser, but
 * a check that let it through would be one guess about the parser away
 * from being wrong, and removing it costs nothing.
 */
const CSS_RESOURCE_FUNCTION =
  /(-webkit-image-set|-webkit-cross-fade|image-set|cross-fade|image|url|src)\s*\(/g;

/**
 * A value the browser fills in from somewhere else when it draws: a custom
 * property, an attribute. Inside a resource function it is a URL nobody
 * reading the CSS can see — `image-set(var(--u))` with `--u: "https://…"`
 * fetched it whatever the bundle was allowed — so the function is treated
 * as one that loads something unknown.
 */
const VALUE_FROM_ELSEWHERE = /(?:var|attr|env)\s*\(/;

/** ASCII-only lowercasing: the same length as its input, so indices carry over. */
function lowerAscii(text: string): string {
  return text.replace(/[A-Z]/g, (c) => c.toLowerCase());
}

/**
 * The index of the `)` that closes the function whose `(` is at `open`,
 * honouring quotes and nesting; -1 if it never closes. A single pattern with
 * `[^)]*` cannot cross a literal `)`, so a URL that contains one inside its
 * quotes — `url("https://evil.test/beacon?a=(b)")`, a perfectly ordinary query
 * string — failed to match and the declaration reached the page untouched.
 */
function closeOfCssFunction(text: string, open: number): number {
  let depth = 0;
  let quote: string | null = null;
  for (let i = open; i < text.length; i++) {
    const ch = text[i];
    if (quote) {
      if (ch === '\\') {
        i += text[i + 1] === '\r' && text[i + 2] === '\n' ? 2 : 1;
      } else if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '(') depth++;
    else if (ch === ')' && --depth === 0) return i;
  }
  return -1;
}

/**
 * `\75rl(` is `url(`: the browser undoes CSS escapes before it reads a
 * function name or a scheme, so anything judging either has to as well.
 */
export function decodeCssEscapes(text: string): string {
  return text
    .replace(/\\(?:\r\n|[\r\n\f])/g, '')
    .replace(
      /\\(?:([0-9a-fA-F]{1,6})[ \t\n\f\r]?|([\s\S]))/g,
    (_match, hex: string | undefined, ch: string | undefined) => {
      if (hex !== undefined) {
        const cp = parseInt(hex, 16);
        return cp === 0 || cp > 0x10ffff ? '�' : String.fromCodePoint(cp);
      }
      return ch ?? '';
    }
  );
}

/** The quoted strings in a run of CSS, unquoted, with their escapes undone. */
function cssStringsIn(text: string): string[] {
  const out: string[] = [];
  const pattern = /"((?:[^"\\]|\\[\s\S])*)"|'((?:[^'\\]|\\[\s\S])*)'/g;
  let m: RegExpExecArray | null;
  while ((m = pattern.exec(text))) out.push(decodeCssEscapes(m[1] ?? m[2] ?? ''));
  return out;
}

/** The target of one `url(...)`: the leading quoted string (ignoring CSS Values 5 modifiers), or the bare token. */
function urlTarget(inner: string): string {
  const trimmed = inner.trim();
  if (trimmed[0] === '"' || trimmed[0] === "'") {
    const end = endOfCssString(trimmed, 0);
    const hasClose = end > 1 && trimmed[end - 1] === trimmed[0];
    return decodeCssEscapes(trimmed.slice(1, hasClose ? end - 1 : end));
  }
  return decodeCssEscapes(trimmed);
}

/** What a run of CSS would make the browser fetch. */
export interface CssResourceScan {
  /** Every target found: `url()` arguments, and the strings inside the image functions. */
  urls: string[];
  /**
   * The CSS carried a resource-bearing form this scan could not read to a
   * URL — an escape sequence, a function that never closes. Nothing an inline
   * style legitimately says needs either, so a caller withholds rather than
   * guesses.
   */
  opaque: boolean;
}

/**
 * Where a CSS string that opens at `at` ends: past its closing quote, or at
 * the newline (or the end) that leaves it unclosed, as CSS reads a string.
 */
function endOfCssString(css: string, at: number): number {
  const quote = css[at];
  let i = at + 1;
  while (i < css.length) {
    const ch = css[i];
    if (ch === quote) return i + 1;
    if (ch === '\n' || ch === '\r' || ch === '\f') return i;
    if (ch === '\\') {
      i += css[i + 1] === '\r' && css[i + 2] === '\n' ? 3 : 2;
      continue;
    }
    i += 1;
  }
  return css.length;
}

/**
 * CSS with its comments taken out, in one pass that reads strings as
 * strings: each comment becomes `replacement` (a space, where it separates
 * tokens), one left open runs to the end as the browser reads it, and a `/*`
 * inside a quoted string stays where it is. Linear in the length: the
 * regular expressions it replaces scanned to the end again from every `/*`
 * that never closed, and a bundle's few kilobytes of them held the page.
 *
 * A comment that opens inside an unquoted `url(` takes the function's `)`
 * with it; the resource passes then see a function that never closes, which
 * they treat as covering the rest of the text, as the browser would.
 */
export function stripCssComments(css: string, replacement = ' '): string {
  let out = '';
  let kept = 0;
  let i = 0;
  while (i < css.length) {
    const c = css.charCodeAt(i);
    if (c === 92 /* \ */) {
      i = Math.min(css.length, i + 2);
    } else if (c === 47 /* / */ && css.charCodeAt(i + 1) === 42 /* * */) {
      out += css.slice(kept, i) + replacement;
      const end = css.indexOf('*/', i + 2);
      i = end === -1 ? css.length : end + 2;
      kept = i;
    } else if (c === 34 /* " */ || c === 39 /* ' */) {
      i = endOfCssString(css, i);
    } else {
      i++;
    }
  }
  return out + css.slice(kept);
}

/**
 * CSS with each `@import` rule replaced by `note`: from the at-keyword to its
 * `;` outside a string, or to the end. One pass, so a run of `@import url(`
 * that never closes costs no more than its length. Comments are expected to
 * be gone already (stripCssComments).
 */
export function removeCssImports(css: string, note: string): string {
  let out = '';
  let kept = 0;
  let i = 0;
  while (i < css.length) {
    const c = css.charCodeAt(i);
    if (c === 92 /* \ */) {
      i = Math.min(css.length, i + 2);
      continue;
    }
    if (c === 34 || c === 39) {
      i = endOfCssString(css, i);
      continue;
    }
    if (c === 64 /* @ */ && css.slice(i + 1, i + 7).toLowerCase() === 'import' && !/[\w-]/.test(css[i + 7] ?? '')) {
      out += css.slice(kept, i) + note;
      let j = i + 7;
      while (j < css.length && css[j] !== ';') {
        const d = css.charCodeAt(j);
        j = d === 92 ? Math.min(css.length, j + 2) : d === 34 || d === 39 ? endOfCssString(css, j) : j + 1;
      }
      i = Math.min(css.length, j + 1);
      kept = i;
      continue;
    }
    i++;
  }
  return out + css.slice(kept);
}

/**
 * CSS with each call of `name` (matched without regard to case), with its
 * arguments to the first `)` or to the end, replaced by `note`. One pass.
 */
export function removeCssFunction(css: string, name: string, note: string): string {
  const opener = new RegExp(String.raw`${name}\s*\(`, 'gi');
  let out = '';
  let kept = 0;
  let m: RegExpExecArray | null;
  while ((m = opener.exec(css))) {
    const close = css.indexOf(')', opener.lastIndex);
    out += css.slice(kept, m.index) + note;
    kept = close === -1 ? css.length : close + 1;
    if (close === -1) break;
    opener.lastIndex = kept;
  }
  return out + css.slice(kept);
}

/**
 * Every resource a declaration or an inline style would load.
 *
 * Comments are dropped and escapes undone first, because both are ways of
 * spelling `url(https://…)` so that a search for that text does not find it:
 * an empty comment in the middle of the name and `\75rl(` are both `url(`
 * once the browser has read them.
 */
export function cssResourceReferences(value: string): CssResourceScan {
  // Every form below is a function, whose `(` is written or escaped: a value
  // with neither, which is nearly every inline style value (`8px`, `#fff`,
  // `flex`), loads nothing, and is asked about on every drawing.
  if (!value.includes('(') && !value.includes('\\')) return { urls: [], opaque: false };
  const stripped = stripCssComments(value, '');
  const decoded = decodeCssEscapes(stripped);
  // An escape next to a function call could be hiding the function's name;
  // an escape in a value with no call at all — `content: "\201C"` — cannot,
  // and is left to mean what it says.
  const scan: CssResourceScan = {
    urls: [],
    opaque: decoded !== stripped && decoded.includes('('),
  };
  const lower = lowerAscii(decoded);
  const pattern = new RegExp(CSS_RESOURCE_FUNCTION.source, 'g');
  let m: RegExpExecArray | null;
  while ((m = pattern.exec(lower))) {
    const name = m[1];
    const open = m.index + m[0].length - 1;
    const close = closeOfCssFunction(lower, open);
    if (close < 0) {
      scan.opaque = true;
      break;
    }
    const inner = decoded.slice(open + 1, close);
    // `image-set(var(--u))` loads whatever `--u` says, which is not here to read.
    if (VALUE_FROM_ELSEWHERE.test(lower.slice(open + 1, close))) scan.opaque = true;
    if (name === 'url') scan.urls.push(urlTarget(inner));
    else scan.urls.push(...cssStringsIn(inner));
    // Carry on inside the function: `image-set(url(…) 1x)` nests one.
    pattern.lastIndex = open + 1;
  }
  return scan;
}

/**
 * Rewrite the resource functions whose target a predicate rejects, leaving
 * the rest of the CSS alone. A rejected `url()` becomes a `url()` of a
 * "removed" comment, as it always did; a rejected `image-set()`, `image()`, `src()` or
 * `cross-fade()` becomes `none`, which every property that takes them accepts.
 *
 * This works on the text as given — a caller that wants escapes judged
 * decodes or neuters them first, as `sanitizeBundleCSS` does — and matches
 * function names regardless of case.
 */
export function rewriteCssResources(css: string, isBlocked: (target: string) => boolean): string {
  const lower = lowerAscii(css);
  const pattern = new RegExp(CSS_RESOURCE_FUNCTION.source, 'g');
  let out = '';
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = pattern.exec(lower))) {
    const name = m[1];
    const start = m.index;
    const open = m.index + m[0].length - 1;
    const removed = name === 'url' ? 'url(/* removed */)' : 'none';
    const close = closeOfCssFunction(lower, open);
    if (close < 0) {
      // Never closes: whatever follows was meant as its argument.
      out += css.slice(last, start) + removed;
      last = css.length;
      break;
    }
    const inner = css.slice(open + 1, close);
    const targets = name === 'url' ? [urlTarget(inner)] : cssStringsIn(inner);
    if (VALUE_FROM_ELSEWHERE.test(lower.slice(open + 1, close)) || targets.some(isBlocked)) {
      out += css.slice(last, start) + removed;
      last = close + 1;
      pattern.lastIndex = close + 1;
    } else {
      pattern.lastIndex = open + 1;
    }
  }
  return out + css.slice(last);
}

/** The earlier name of {@link rewriteCssResources}, kept for callers that have it. */
export const rewriteCssUrls = rewriteCssResources;

/**
 * A caller's verdict on a URL the markup would fetch or follow: true keeps
 * it, false removes it. `attribute` is the lowercased attribute name and
 * `tag` the element's, so a judge can treat a link the user chooses to follow
 * (`href` on an `<a>`) differently from a fetch the render performs (`src`,
 * `srcset`, or `href` on an SVG `<use>`). Without a judge the only test is
 * the scheme; `markupUrlJudge` in egress-policy.ts is the one that applies
 * the bundle's network permission.
 */
export type MarkupUrlJudge = (url: string, attribute: string, tag: string) => boolean;

/** Attributes whose value the browser will fetch or navigate to. (`ping` never reaches the page: see dropsFromMarkup.) */
export const URL_ATTRIBUTES = new Set([
  'href',
  'src',
  'srcset',
  'action',
  'formaction',
  'poster',
  'cite',
  'data',
  'background',
  'xlink:href',
]);

/**
 * Whether the attribute `name` (in lower case), with `value`, never reaches
 * the page from an app's markup, drawn by the renderer or sanitized from HTML
 * (a rich-text value, an icon's SVG): one rule for both, so neither lets
 * through what the other takes off.
 *
 * - `is` makes any element a custom one, whose `on…` text React writes and
 *   the browser runs.
 * - Requests the browser makes on its own, past the network permission:
 *   `ping` beacons each URL in its list on a click (judged as one URL,
 *   `ping="/a https://…"` reached any host), `attributionsrc` reports to its
 *   URL, and SVG's `xml:base` moves where every relative reference below it
 *   resolves.
 * - An `id` or `name` starting `__`: an element answers to its `id` as a
 *   global of the page's window, and the host's own globals are `__` names
 *   (`<div id="__TAURI__">` took the page for the desktop runtime).
 */
export function dropsFromMarkup(name: string, value: unknown): boolean {
  if (name === 'is' || name === 'ping' || name === 'attributionsrc' || name === 'xml:base' || name === 'xmlbase') return true;
  if (name === 'id' || name === 'name') {
    if (value === undefined || value === null) return false;
    const str =
      typeof value === 'string'
        ? value
        : typeof value === 'number' && Number.isFinite(value)
          ? String(value)
          : null;
    return str === null || str.trimStart().startsWith('__');
  }
  return false;
}

/** Elements that open what they link to in a window their `target` names. */
export const OPENING_TAGS = new Set(['a', 'area', 'form']);

/**
 * The `rel` a link or form is given: what was written, less `opener`, and
 * with `noopener` where it may open another window. A page opened from a
 * window it was named into, or with `rel="opener"`, holds that window as
 * `window.opener` and can send it anywhere: SoftN Web's tab, under the app,
 * swapped for a look-alike while the person reads the new one. Browsers leave
 * out the opener for `_blank` alone. Which window a `target` names is not
 * judged: browsers do not read it as a check would (`" _self"` is a new
 * window named so), so any target at all gets `noopener`, which does nothing
 * to a navigation that stays in this window; and a form always does, as a
 * button of its own may name a window (`formtarget`). A link with no target
 * keeps the `rel` it was written with, so markup the rich-text editor reads
 * back is unchanged by this. Null for no `rel`.
 */
export function relWithoutOpener(rel: unknown, target: unknown, tag: string): string | null {
  const kept = (typeof rel === 'string' ? rel.split(/\s+/) : []).filter((token) => token !== '' && token.toLowerCase() !== 'opener');
  const opensElsewhere = tag === 'form' || (target !== undefined && target !== null && target !== '');
  if (opensElsewhere && !kept.some((token) => /^no(?:opener|referrer)$/i.test(token))) kept.push('noopener');
  return kept.length > 0 ? kept.join(' ') : null;
}

/**
 * Attributes that put an element in the browser's top layer without a script.
 *
 * The host contains an app's paint to its own box (AppRunner in softn-web),
 * so a `position: fixed` overlay stops at the app's edge and cannot cover the
 * consent bar. The top layer is the one thing no containment clips — it is
 * drawn above the whole document — and markup alone reaches it:
 * `<button popovertarget="x">` shows `<div id="x" popover>` there,
 * `<a interestfor="x">` does on hover, and `<button commandfor="d"
 * command="show-modal">` opens a `<dialog>` modally. A bundle has no use
 * for them that its components do not already serve, so they never reach the
 * DOM, from markup or from sanitized HTML. CSS reaches it too, with no
 * attribute: a `<select>` styled `appearance: base-select` opens its picker
 * there. That value is dropped from inline styles (prop-safety.ts
 * `dropTopLayerStyle`) and from the app's stylesheet (scope-css.ts).
 */
export const TOP_LAYER_ATTRIBUTES = new Set([
  'popover',
  'popovertarget',
  'popovertargetaction',
  'interestfor',
  'commandfor',
  'command',
]);

/**
 * Elements a document answers to by name.
 *
 * `<img name="createElement">` makes `document.createElement` that image for
 * as long as it is on the page, and `document`'s own members give way to it:
 * React draws with `createElement`, so the next thing drawn threw and the page
 * went blank, the host's own interface with it. Any name does it (`body`,
 * `querySelector`, a feature a library tests for), so no list of bad names
 * holds; these elements carry no `name` at all, from markup or from sanitized
 * HTML. A field keeps its `name`: the document does not answer to those.
 * (`iframe`, `embed` and `object` are answered to as well and are not let
 * through in the first place.)
 */
export const DOCUMENT_NAMED_TAGS = new Set(['img', 'form', 'iframe', 'embed', 'object']);

/**
 * SVG elements that only describe shapes — no scripting, no external loads —
 * by the names SVG gives them. SVG is case-sensitive where HTML is not: the
 * renderer creates them by these names (see `SVG_CHILD_ELEMENTS`), and the
 * sanitiser below compares them lower-cased, as the DOM parser reports them.
 */
export const SVG_ELEMENT_NAMES: readonly string[] = [
  'svg',
  'g',
  'defs',
  'symbol',
  'use',
  'title',
  'desc',
  'path',
  'rect',
  'circle',
  'ellipse',
  'line',
  'polyline',
  'polygon',
  'text',
  'tspan',
  'textPath',
  'marker',
  'mask',
  'clipPath',
  'pattern',
  'linearGradient',
  'radialGradient',
  'stop',
  'filter',
  'feGaussianBlur',
  'feOffset',
  'feBlend',
  'feMerge',
  'feMergeNode',
  'feColorMatrix',
  'feDropShadow',
  'feComposite',
  'feFlood',
];

const SVG_TAGS = new Set(SVG_ELEMENT_NAMES.map((name) => name.toLowerCase()));

/** Inline formatting a rich-text value may contain. */
const RICH_TEXT_TAGS = new Set([
  'p',
  'br',
  'div',
  'span',
  'b',
  'strong',
  'i',
  'em',
  'u',
  's',
  'strike',
  'del',
  'ins',
  'sub',
  'sup',
  'mark',
  'small',
  'code',
  'pre',
  'blockquote',
  'ul',
  'ol',
  'li',
  'dl',
  'dt',
  'dd',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'a',
  'img',
  'hr',
  'table',
  'thead',
  'tbody',
  'tfoot',
  'tr',
  'th',
  'td',
  'caption',
  'font',
]);

/**
 * Where a URL the judge withheld waits: `data-softn-withheld-src` for a
 * `src`, and so on. Prefixed with `data-` so the browser fetches nothing from
 * it, and named so a later pass can put it back.
 */
const WITHHELD_PREFIX = 'data-softn-withheld-';

/** `element` made again in its place, with its attributes but `is`, and its children. */
function remadeWithoutIs(element: Element): Element {
  const plain = element.ownerDocument.createElementNS(element.namespaceURI, element.localName);
  for (const attr of Array.from(element.attributes)) {
    if (attr.name.toLowerCase() !== 'is') plain.setAttributeNS(attr.namespaceURI, attr.name, attr.value);
  }
  while (element.firstChild) plain.appendChild(element.firstChild);
  element.replaceWith(plain);
  return plain;
}

/**
 * Strip everything outside `allowed` from a fragment of markup.
 *
 * A disallowed element is unwrapped rather than deleted — its text survives, so
 * a stray `<div>` in an icon does not silently swallow the label inside it —
 * except for elements that carry executable content, which are removed whole.
 */
function sanitizeFragment(markup: string, allowed: Set<string>, judge?: MarkupUrlJudge): string {
  // No DOM (server render, worker). Refusing is the safe answer: the value is
  // untrusted and there is nothing here to check it with.
  if (typeof DOMParser === 'undefined') return '';

  const doc = new DOMParser().parseFromString(`<body>${markup}</body>`, 'text/html');
  const body = doc.body;

  // Elements whose *content* is code or data rather than text, so unwrapping
  // them would paste that content into the document as markup.
  const DROP_WHOLE = new Set(['script', 'style', 'iframe', 'object', 'embed', 'template', 'link']);

  const walk = (node: Element): void => {
    // An element made with `is` is written back out with it whatever its
    // attributes say (HTML serializes an element's `is` value), so taking the
    // attribute off kept it: one that has it is made again without it.
    if (node.hasAttribute('is')) node = remadeWithoutIs(node);

    // Snapshot first: the loop reparents and removes nodes as it goes.
    for (const child of Array.from(node.children)) walk(child);

    const tag = node.tagName.toLowerCase();

    if (DROP_WHOLE.has(tag)) {
      node.remove();
      return;
    }

    if (!allowed.has(tag)) {
      // Unwrap: keep the children, drop the element itself.
      const parent = node.parentNode;
      if (parent) {
        while (node.firstChild) parent.insertBefore(node.firstChild, node);
        parent.removeChild(node);
      }
      return;
    }

    for (const attr of Array.from(node.attributes)) {
      const name = attr.name.toLowerCase();

      // Event handlers, in any spelling the parser accepts.
      if (name.startsWith('on')) {
        node.removeAttribute(attr.name);
        continue;
      }
      if (TOP_LAYER_ATTRIBUTES.has(name) || dropsFromMarkup(name, attr.value)) {
        node.removeAttribute(attr.name);
        continue;
      }
      if (name === 'name' && DOCUMENT_NAMED_TAGS.has(tag)) {
        node.removeAttribute(attr.name);
        continue;
      }
      // `<svg>` accepts a nested browsing context through these.
      if (name === 'xmlns:xlink' && attr.value.includes('script')) {
        node.removeAttribute(attr.name);
        continue;
      }
      // A scheme that executes is never kept. A scheme that is safe — https,
      // most of all — is still a fetch of somebody else's server, and whether
      // the app may make it is the judge's question, the same one the
      // renderer asks of a `src` prop: an XSS filter and an egress policy
      // solve different problems, and this used to apply only the first.
      if (URL_ATTRIBUTES.has(name)) {
        // `<use href>` clones an arbitrary SVG subtree into the host DOM: allow strictly
        // in-document `#id` fragment references (never `data:image/svg+xml` or external URLs).
        if (tag === 'use' && (name === 'href' || name === 'xlink:href')) {
          if (!attr.value.trim().startsWith('#')) {
            node.removeAttribute(attr.name);
          }
          continue;
        }
        const allowSvgData = drawnAsPicture(tag, name);
        const safeUrl = name === 'srcset' ? isSafeSrcSet(attr.value, allowSvgData) : isSafeUrl(attr.value, allowSvgData);
        if (!safeUrl) {
          node.removeAttribute(attr.name);
          continue;
        }
        if (judge && !judge(attr.value, name, tag)) {
          // Withheld, not forgotten. A rich-text editor reads its value back
          // out of this DOM, so a URL simply removed here would be gone from
          // what the app saves the moment the person typed — and would not
          // come back when they pressed Allow. It waits on a data attribute
          // the browser does not fetch, and is put back below once the judge
          // lets it through.
          node.setAttribute(WITHHELD_PREFIX + name, attr.value);
          node.removeAttribute(attr.name);
          continue;
        }
      }
      // `style` can load remote resources, which is a beacon — through
      // `url()`, through `image-set("…")`, or through either spelled with
      // escapes. Rich text has no legitimate use for any of them.
      if (name === 'style') {
        const scan = cssResourceReferences(attr.value);
        if (scan.opaque || scan.urls.length > 0) node.removeAttribute(attr.name);
        continue;
      }
      // SVG presentation attributes (`filter`, `fill`, `stroke`, `mask`,
      // `clip-path`, `marker`, `marker-*`, `cursor`) accept `url(...)` references; allow
      // only in-document `#id` references and strip external loads.
      if (
        (name === 'filter' ||
          name === 'fill' ||
          name === 'stroke' ||
          name === 'mask' ||
          name === 'clip-path' ||
          name === 'marker' ||
          name === 'marker-start' ||
          name === 'marker-mid' ||
          name === 'marker-end' ||
          name === 'cursor') &&
        attr.value.includes('(')
      ) {
        const scan = cssResourceReferences(attr.value);
        if (scan.opaque || scan.urls.some((u) => !u.trim().startsWith('#'))) {
          node.removeAttribute(attr.name);
        }
      }
    }

    if (OPENING_TAGS.has(tag)) {
      const written = node.getAttribute('rel');
      const rel = relWithoutOpener(written, node.getAttribute('target'), tag);
      // Only where it changes: the editor rewrites its content, and loses
      // the caret, whenever what it reads back differs from what it holds.
      if (rel === null) {
        if (written !== null) node.removeAttribute('rel');
      } else if (rel !== written) {
        node.setAttribute('rel', rel);
      }
    }

    // A URL withheld earlier — by this pass, or by an earlier sanitization
    // whose output is now the value — goes back on its attribute once the
    // judge allows it, and stays waiting while it does not. Nothing on a
    // withheld attribute is trusted further than the attribute it came from:
    // it is judged exactly as if it had arrived there.
    for (const attr of Array.from(node.attributes)) {
      const name = attr.name.toLowerCase();
      if (!name.startsWith(WITHHELD_PREFIX)) continue;
      const original = name.slice(WITHHELD_PREFIX.length);
      const allowSvgData = drawnAsPicture(tag, original);
      const safeWithheld =
        original === 'srcset' ? isSafeSrcSet(attr.value, allowSvgData) : isSafeUrl(attr.value, allowSvgData);
      if (
        !URL_ATTRIBUTES.has(original) ||
        (tag === 'use' && (original === 'href' || original === 'xlink:href')) ||
        !safeWithheld
      ) {
        node.removeAttribute(attr.name);
        continue;
      }
      if (node.hasAttribute(original)) {
        // The element has a live value for this attribute already; the
        // stash is stale and must not write over it.
        node.removeAttribute(attr.name);
        continue;
      }
      if (!judge || judge(attr.value, original, tag)) {
        node.setAttribute(original, attr.value);
        node.removeAttribute(attr.name);
      }
    }
  };

  for (const child of Array.from(body.children)) walk(child);
  return body.innerHTML;
}

/**
 * Restrict markup to inert SVG.
 *
 * `<Icon svg={record.body} />` used to inject its argument verbatim, so a
 * record containing `<img src=x onerror=…>` executed on the host origin.
 * With a judge, a `<use href>` or `xlink:href` that points off the page is
 * held to the bundle's network permission as well.
 */
export function sanitizeSvg(markup: string, judge?: MarkupUrlJudge): string {
  return sanitizedToRest(markup, SVG_TAGS, judge);
}

/**
 * sanitizeFragment again on its own output, until the output reads back as
 * itself (at most a few passes). Unwrapping an element can leave what was in
 * it where the parser reads it otherwise: a `<title>` that held elements in
 * a `<math>` is text once the `<math>` is gone, and table parts left without
 * their table are moved. The browser that is given the output reads it the
 * second way, so the second way is what is checked and returned. Such a
 * difference between the tree checked and the tree drawn is how mutation XSS
 * works; nothing was found to run through these, and nothing can now.
 */
function sanitizedToRest(markup: string, allowed: Set<string>, judge?: MarkupUrlJudge): string {
  let out = sanitizeFragment(markup, allowed, judge);
  for (let pass = 0; pass < 4; pass++) {
    const again = sanitizeFragment(out, allowed, judge);
    if (again === out) return out;
    out = again;
  }
  // Still read otherwise each time it is read: what the browser would be
  // given has not been checked as the browser will read it. The last pass's
  // output was returned here, which is the shape mutation XSS needs.
  return '';
}

/**
 * Restrict markup to inert rich text.
 *
 * With a judge, an `<img src>`, `srcset`, `poster` or the like that points
 * off the page is held to the bundle's network permission — withheld while
 * the consent bar is unanswered, and refused outright by a bundle that
 * declares no `net` or one that scopes itself to other hosts. A link's `href`
 * is navigation the user chooses, and is only withheld while consent is
 * pending, as in the renderer.
 */
export function sanitizeRichText(markup: string, judge?: MarkupUrlJudge): string {
  return sanitizedToRest(markup, RICH_TEXT_TAGS, judge);
}
