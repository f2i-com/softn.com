/**
 * What a page written as HTML needs from the renderer that React does not
 * do by itself: the SVG elements an icon is drawn with, the attribute names
 * React knows HTML's by, and a field that stays editable when it is given a
 * starting value.
 */

import type { ElementNode, TemplateNode } from '../parser/ast';
import type { SoftNProps } from '../types';
import { cssResourceReferences, rewriteCssResources, SVG_ELEMENT_NAMES } from './sanitize-html';

/**
 * The SVG elements a page may draw inside an `<svg>`, by their lower-case
 * spelling, to the name SVG gives them. SVG is case-sensitive where HTML is
 * not, so `<clippath>` would be an element no browser knows. The list is
 * the sanitiser's for `<Icon svg>`: shapes, text, gradients and filters, and
 * nothing that runs code or loads from another site by itself. `svg` itself
 * is an HTML element of the renderer's, and `title` is the document's.
 */
const SVG_CHILD_ELEMENTS: ReadonlyMap<string, string> = new Map(
  SVG_ELEMENT_NAMES.filter((name) => name !== 'svg' && name !== 'title').map((name) => [
    name.toLowerCase(),
    name,
  ])
);

/**
 * The SVG element a tag names, written as SVG spells it (`clipPath`) or in
 * lower case (`clippath`), or undefined. A capitalised name is a component's
 * even when it is a shape's too: `<Text>` is SoftN's, never SVG's `<text>`.
 */
export function svgChildElement(tag: string): string | undefined {
  const name = SVG_CHILD_ELEMENTS.get(tag.toLowerCase());
  return name !== undefined && (tag === name || tag === name.toLowerCase()) ? name : undefined;
}

/**
 * HTML's attribute names, to the names React gives them. React writes an
 * unknown name through as it is, so `tabindex="0"` worked; but it drops a
 * boolean under an unknown name, so `<input readonly>` was not read-only
 * and `<input autofocus>` took no focus, and a development build complained
 * of every one. Only names that differ are here.
 */
const REACT_ATTRIBUTE_NAMES: Readonly<Record<string, string>> = {
  'accept-charset': 'acceptCharset',
  accesskey: 'accessKey',
  allowfullscreen: 'allowFullScreen',
  autocapitalize: 'autoCapitalize',
  autocomplete: 'autoComplete',
  autofocus: 'autoFocus',
  autoplay: 'autoPlay',
  cellpadding: 'cellPadding',
  cellspacing: 'cellSpacing',
  charset: 'charSet',
  colspan: 'colSpan',
  contenteditable: 'contentEditable',
  crossorigin: 'crossOrigin',
  datetime: 'dateTime',
  enctype: 'encType',
  enterkeyhint: 'enterKeyHint',
  for: 'htmlFor',
  formaction: 'formAction',
  formenctype: 'formEncType',
  formmethod: 'formMethod',
  formnovalidate: 'formNoValidate',
  formtarget: 'formTarget',
  hreflang: 'hrefLang',
  inputmode: 'inputMode',
  maxlength: 'maxLength',
  minlength: 'minLength',
  novalidate: 'noValidate',
  playsinline: 'playsInline',
  readonly: 'readOnly',
  referrerpolicy: 'referrerPolicy',
  rowspan: 'rowSpan',
  spellcheck: 'spellCheck',
  srcset: 'srcSet',
  tabindex: 'tabIndex',
  usemap: 'useMap',
};

/** Rename the HTML attributes of a plain element to React's names for them. */
export function renameToReactAttributes(props: SoftNProps): void {
  for (const name of Object.keys(props)) {
    const react = REACT_ATTRIBUTE_NAMES[name];
    if (!react) continue;
    if (!(react in props)) props[react] = props[name];
    delete props[name];
  }
}

/** The `<input type>`s a person types a value into. */
const TEXT_ENTRY_TYPES: ReadonlySet<string> = new Set([
  'text',
  'email',
  'password',
  'search',
  'tel',
  'url',
  'number',
  'date',
  'time',
  'datetime-local',
  'month',
  'week',
  'color',
  'range',
]);

/** Whether `type` is an `<input type>` a person types a value into. */
export function isTextEntryType(type: string): boolean {
  return TEXT_ENTRY_TYPES.has(type.toLowerCase());
}

/**
 * A field given a starting value in its markup, `<input value="Ada">` or
 * `<input type="checkbox" checked>`, starts with it and can be changed, as
 * in HTML. React takes `value` and `checked` for the field's whole state,
 * so such a field was frozen on what was written and every keystroke was
 * undone, a handler for its changes or not: `<input value=""
 * oninput="filter(event.target.value)">` could not be typed in. A value
 * written in the page never changes, so it is only ever a start. A field the
 * page keeps in step itself, with `:bind` or an expression for its value, or
 * one marked `readonly`, is left as it is.
 */
export function keepFieldEditable(tag: string, node: ElementNode, props: SoftNProps): void {
  if (tag !== 'input' && tag !== 'textarea' && tag !== 'select') return;
  if (props.readOnly) return;
  if (node.bindings.some((binding) => ['bind', 'value', 'checked'].includes(binding.name))) return;
  const written = (name: string): boolean =>
    name in props && node.props.some((prop) => prop.name === name && prop.value.type !== 'expression');
  const type = typeof props.type === 'string' ? props.type.toLowerCase() : 'text';
  if (tag === 'input' && (type === 'checkbox' || type === 'radio')) {
    if (written('checked') && !('defaultChecked' in props)) {
      props.defaultChecked = props.checked;
      delete props.checked;
    }
    return;
  }
  if (tag === 'input' && !TEXT_ENTRY_TYPES.has(type)) return;
  if (written('value') && !('defaultValue' in props)) {
    props.defaultValue = props.value;
    delete props.value;
  }
}

/**
 * A `<form>` with nowhere to send what it holds keeps its page. A form with
 * no `action` is submitted to the page's own address, which reloads the host
 * page and with it the app, its state and what the person typed. So the way
 * an HTML page most often handles a form, `onsubmit="save(event)"` with
 * `event.preventDefault()` in the code, took the app away: the code runs
 * apart from the page and cannot cancel what the browser does. A form that
 * names an `action` still goes there, and `method="dialog"` still closes
 * its dialog, unless a handler written for a browser says to stay
 * (`onsubmit="event.preventDefault(); …"`): it runs in the page's document,
 * too late to cancel anything, so what it says is done here.
 */
export function keepFormOnPage(props: SoftNProps): void {
  const stays = typeof props.onsubmit === 'string' && /\bpreventDefault\b|\breturn\s+false\b/.test(props.onsubmit);
  if (!stays && typeof props.action === 'string' && props.action.trim() !== '') return;
  if (typeof props.method === 'string' && props.method.trim().toLowerCase() === 'dialog') return;
  const given = props.onSubmit;
  props.onSubmit = (event: unknown, ...rest: unknown[]) => {
    (event as { preventDefault?: () => void } | null | undefined)?.preventDefault?.();
    return typeof given === 'function' ? (given as (...args: unknown[]) => unknown)(event, ...rest) : undefined;
  };
}

/**
 * A path a page names a file of its own by, `images/logo.png` or
 * `../images/logo.png`, as the bundle path it most likely means: from the
 * bundle's root, where an `index.html` stands, with no leading `./` or
 * `../` (nothing climbs out of a bundle). A path from the site's root,
 * `/images/logo.png`, is the same file: a bundle is the site it is an app of,
 * and showBundleFiles leaves as written one it does not carry. Null for
 * anything else: an address on another site, `data:` and `blob:`, a fragment.
 */
export function bundlePathOf(written: string): string | null {
  const path = written.trim();
  if (path === '' || /^[a-z][a-z0-9+.-]*:/i.test(path) || path.startsWith('//') || path.startsWith('#')) return null;
  const file = path.replace(/^(?:\.{0,2}\/)+/, '').split(/[?#]/)[0];
  return file === '' ? null : file;
}

/** The attributes a page names one of its files in, to be shown or played. */
const FILE_ATTRIBUTES = ['src', 'poster', 'background'] as const;

/**
 * Whether `written` is a relative or root-relative URL (no scheme, not protocol-relative,
 * not a `#fragment`) that would resolve against the embedding host origin if left untouched.
 */
export function isRelativeOrRootUrl(written: string): boolean {
  const t = written.trim();
  return t !== '' && !/^[a-z][a-z0-9+.-]*:/i.test(t) && !t.startsWith('//') && !t.startsWith('#');
}

export function showBundleFiles(
  node: ElementNode,
  props: SoftNProps,
  asset: unknown,
  stripUnresolved = false,
  svgElement = false
): void {
  if (typeof asset !== 'function') return;

  const resolveOrStrip = (key: string): void => {
    const value = props[key];
    if (typeof value !== 'string') return;
    const path = bundlePathOf(value);
    if (path === null) {
      if (stripUnresolved && isRelativeOrRootUrl(value)) {
        delete props[key];
      }
      return;
    }
    let url: unknown;
    try {
      url = (asset as (path: string) => unknown)(path);
    } catch {
      if (stripUnresolved) delete props[key];
      return;
    }
    if (typeof url === 'string' && url !== '') {
      props[key] = url;
    } else if (stripUnresolved) {
      delete props[key];
    }
  };

  for (const name of FILE_ATTRIBUTES) {
    const value = props[name];
    if (typeof value !== 'string') continue;
    if (!stripUnresolved && !node.props.some((prop) => prop.name === name && prop.value.type === 'static')) {
      continue;
    }
    resolveOrStrip(name);
  }

  if (stripUnresolved && svgElement) {
    for (const key of Object.keys(props)) {
      const lower = key.toLowerCase();
      if (lower === 'href' || lower === 'xlinkhref' || lower === 'xlink:href') {
        resolveOrStrip(key);
      }
    }
  }

  if (stripUnresolved) {
    for (const key of Object.keys(props)) {
      if (key.toLowerCase() !== 'srcset') continue;
      const value = props[key];
      if (typeof value !== 'string') continue;
      const kept: string[] = [];
      let changed = false;
      for (const rawCandidate of value.split(',')) {
        const trimmed = rawCandidate.trim();
        if (!trimmed) continue;
        const spaceIdx = trimmed.search(/\s/);
        const urlPart = spaceIdx < 0 ? trimmed : trimmed.slice(0, spaceIdx);
        const descriptor = spaceIdx < 0 ? '' : trimmed.slice(spaceIdx);
        if (!isRelativeOrRootUrl(urlPart)) {
          kept.push(trimmed);
          continue;
        }
        changed = true;
        const bPath = bundlePathOf(urlPart);
        if (bPath !== null) {
          try {
            const resolved = (asset as (path: string) => unknown)(bPath);
            if (typeof resolved === 'string' && resolved !== '') {
              kept.push(`${resolved}${descriptor}`);
            }
          } catch {
            // drop unresolved candidate
          }
        }
      }
      if (changed) {
        if (kept.length > 0) props[key] = kept.join(', ');
        else delete props[key];
      }
    }
  }
}

/**
 * The same for a stylesheet: `background: url(images/paper.png)` in a page's
 * `<style>` or in a stylesheet it links shows the bundle's file. Run on the
 * rules after they are sanitised, which removes every address that leaves
 * the bundle, so what is left that names a file is relative. When `stripUnresolved`
 * is enabled (sandboxed bundle with egress enforcement), any relative or root-relative
 * URL not present in the bundle (including inside `image-set()`, `image()`, `cross-fade()`,
 * or quoted `url()` with spaces) is replaced with `none` / `url(/* removed *\/)` so it
 * cannot trigger a credentialed same-origin GET against the embedding host.
 */
export function showBundleFilesInStyles(
  css: string,
  resolve: ((path: string) => string) | undefined,
  stripUnresolved = false
): string {
  if (!resolve) {
    return stripUnresolved ? rewriteCssResources(css, (target) => isRelativeOrRootUrl(target)) : css;
  }
  let out = css;
  if (/url\(/i.test(out)) {
    out = out.replace(
      /url\(\s*(?:"([^"]*)"|'([^']*)'|([^"')\s]+))\s*\)/gi,
      (whole, dq: string | undefined, sq: string | undefined, bare: string | undefined) => {
        const written = dq ?? sq ?? bare ?? '';
        const path = bundlePathOf(written);
        if (path === null) {
          return stripUnresolved && isRelativeOrRootUrl(written) ? 'none' : whole;
        }
        let url = '';
        try {
          url = resolve(path);
        } catch {
          return stripUnresolved ? 'none' : whole;
        }
        if (typeof url === 'string' && url !== '') return `url("${url}")`;
        return stripUnresolved ? 'none' : whole;
      }
    );
  }
  if (stripUnresolved) {
    out = rewriteCssResources(out, (target) => isRelativeOrRootUrl(target));
  }
  return out;
}

/**
 * `<a href="about.html">`: a link to another page of the app goes to that
 * page in the app, when the host says it can (`followLink`), rather than
 * sending the browser to an address the host page has no such file at. A
 * link the person opens elsewhere (a new tab, a modified or middle click,
 * `target`, `download`), a fragment, or an address with a scheme is the
 * browser's, as is one a handler on the link has already cancelled.
 */
export function followPageLinks(props: SoftNProps, follow: ((href: string) => boolean) | undefined): void {
  if (!follow) return;
  const href = props.href;
  if (typeof href !== 'string' || href.trim() === '' || href.startsWith('#')) return;
  if (/^[a-z][a-z0-9+.-]*:|^\/\//i.test(href.trim())) return;
  if ((typeof props.target === 'string' && props.target !== '' && props.target !== '_self') || 'download' in props) return;
  const given = props.onClick;
  props.onClick = (event: unknown, ...rest: unknown[]) => {
    const result = typeof given === 'function' ? (given as (...args: unknown[]) => unknown)(event, ...rest) : undefined;
    const click = event as {
      defaultPrevented?: boolean;
      button?: number;
      metaKey?: boolean;
      ctrlKey?: boolean;
      shiftKey?: boolean;
      altKey?: boolean;
      preventDefault?: () => void;
    } | null;
    if (!click || click.defaultPrevented || (click.button ?? 0) !== 0) return result;
    if (click.metaKey || click.ctrlKey || click.shiftKey || click.altKey) return result;
    if (follow(href)) click.preventDefault?.();
    return result;
  };
}

/**
 * Where a page's code may send the window with `location.href = …`: a web
 * address on the site the app is on, or nowhere (null). Never another site,
 * and never a `blob:` or `data:` address, though one of those can have this
 * site's origin: the code cannot send the person somewhere a link they did
 * not click would not take them.
 */
export function sameSiteAddress(href: string, base: string, origin: string): string | null {
  let target: URL;
  try {
    target = new URL(href, base);
  } catch {
    return null;
  }
  if (target.protocol !== 'http:' && target.protocol !== 'https:') return null;
  return target.origin === origin ? target.href : null;
}

/**
 * The text a `<textarea>` holds, written between its tags: words and `{…}`
 * values, joined. Undefined when it holds anything else. React takes a
 * textarea's text as its value only, and drew the content it was given as
 * children as "[object Object]".
 */
export function textareaText(
  children: readonly TemplateNode[],
  evaluate: (node: TemplateNode & { type: 'Expression' }) => unknown
): string | undefined {
  let text = '';
  for (const child of children) {
    if (child.type === 'Text') {
      text += child.content;
    } else if (child.type === 'Expression') {
      const value = evaluate(child);
      text += value === undefined || value === null || value === false ? '' : String(value);
    } else {
      return undefined;
    }
  }
  return text;
}

/**
 * Whether a value names something an SVG element would load from outside
 * the app: `fill="url(https://…#paint)"`, `filter="url(other.svg#blur)"`.
 * A reference to something in the page, `url(#gradient)`, is how a shape
 * names its gradient, and stays. The `<svg>` root was always allowed, and
 * these are fetches no `src` names, so no URL check ever saw them.
 */
export function loadsFromOutside(value: unknown): boolean {
  if (typeof value !== 'string' || !/\(/.test(value)) return false;
  const scan = cssResourceReferences(value);
  return scan.opaque || scan.urls.some((url) => !url.trim().startsWith('#'));
}
