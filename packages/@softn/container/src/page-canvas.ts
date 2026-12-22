/**
 * What a browser does around an app's `<body>`, for a page whose `html` and `body` are two boxes
 * inside somebody else's page:
 *
 *   - the body's background is the whole page's, unless `html` has one of its own. Without that, a
 *     body with a margin, a `max-width` or a first heading pushed down showed the host's colour
 *     around it;
 *   - the body here is at least as tall as the page (`PAGE_BASE_CSS`), which apps count on. The
 *     margins that push it down come off that height: with them on top, a page that began with a
 *     heading could always be scrolled by the heading's margin.
 *
 * Both are read from the drawn page, so they follow whatever set them: a stylesheet that arrives
 * late, a class on `html`, the dark theme.
 */

/** What makes up a background, each copied as the browser has computed it. */
const BACKGROUND = [
  'background-color',
  'background-image',
  'background-position',
  'background-size',
  'background-repeat',
  'background-origin',
  'background-clip',
] as const;

/** On `html`'s box, which the app's own styles cannot write (`--softn-` is refused there). */
const FILL_PROPERTY = '--softn-page-fill';

const isClear = (color: string): boolean => !color || color === 'transparent' || /^rgba\(.*,\s*0\)$/.test(color);
const isSolid = (color: string): boolean => /^(?:rgb\(|#)/.test(color) || /^(?:color|lab|lch|oklab|oklch)\([^/]*\)$/.test(color);

/** The background the page around the body gets, or none. */
function pageBackground(html: CSSStyleDeclaration, body: CSSStyleDeclaration): CSSStyleDeclaration | null {
  const hasImage = (style: CSSStyleDeclaration) => !!style.backgroundImage && style.backgroundImage !== 'none';
  if (hasImage(html) || !isClear(html.backgroundColor)) return null;
  // The body still draws its own, over this one: a colour that lets some through would be laid on twice.
  return isSolid(body.backgroundColor) || (hasImage(body) && isClear(body.backgroundColor)) ? body : null;
}

/** How far the margins above and below keep the body from filling the page: its own, and a first child's that shows above it. */
function marginsAround(htmlEl: HTMLElement, bodyEl: HTMLElement, body: CSSStyleDeclaration): number {
  if (body.position === 'absolute' || body.position === 'fixed' || (body.cssFloat && body.cssFloat !== 'none')) return 0;
  const moved = body.position === 'relative' ? parseFloat(body.top) || 0 : 0;
  const own = Math.max(0, parseFloat(body.marginBottom) || 0);
  // Safari shows a last child's margin below the body as well. What is below it may also be something
  // that sticks out of the body, so it counts only as far as there is such a margin.
  const below = htmlEl.scrollHeight - (bodyEl.offsetTop + bodyEl.offsetHeight + own);
  let last = 0;
  for (let el = below > 0 ? bodyEl.lastElementChild : null, depth = 0; el && depth < 8; el = el.lastElementChild, depth++) {
    last = Math.max(last, parseFloat(getComputedStyle(el).marginBottom) || 0);
  }
  return Math.max(0, bodyEl.offsetTop - moved) + own + (below <= Math.ceil(last) ? Math.max(0, below) : 0);
}

export interface PageCanvas {
  /** Look again, before the next frame. */
  refresh(): void;
  dispose(): void;
}

/**
 * Keep `boxEl`, which is behind the page, painted as the app's page is, and the body's height right.
 * `styleEls` are where the page's stylesheets are, or will be put.
 */
export function followPage(boxEl: HTMLElement, htmlEl: HTMLElement, bodyEl: HTMLElement, styleEls: Element[]): PageCanvas {
  let frame = 0;
  let disposed = false;
  let painted: string[] = BACKGROUND.map(() => '');

  const look = () => {
    frame = 0;
    if (disposed || !bodyEl.isConnected) return;
    const body = getComputedStyle(bodyEl);
    const from = pageBackground(getComputedStyle(htmlEl), body);
    const margins = marginsAround(htmlEl, bodyEl, body);
    // Everything is read before anything is written: the page is laid out once.
    const values = BACKGROUND.map((name) => (from ? from.getPropertyValue(name) : ''));
    BACKGROUND.forEach((name, i) => {
      if (painted[i] === values[i]) return;
      // Important, as the `all: initial` that keeps the app's styles off the box is.
      if (values[i]) boxEl.style.setProperty(name, values[i], 'important');
      else boxEl.style.removeProperty(name);
    });
    painted = values;
    const fill = margins ? `calc(100% - ${margins}px)` : '';
    if (htmlEl.style.getPropertyValue(FILL_PROPERTY) !== fill) {
      if (fill) htmlEl.style.setProperty(FILL_PROPERTY, fill);
      else htmlEl.style.removeProperty(FILL_PROPERTY);
    }
    // A colour that fades from one theme to the next is followed to its end.
    const fading = bodyEl.getAnimations?.().some((a) => /^background/.test((a as CSSTransition).transitionProperty ?? ''));
    if (fading) refresh();
  };
  const refresh = () => {
    if (!frame && !disposed) frame = requestAnimationFrame(look);
  };

  const changes = new MutationObserver(refresh);
  // Its class and theme, the custom properties the app sets on it, and its size, which is written there too.
  changes.observe(htmlEl, { attributes: true });
  changes.observe(bodyEl, { attributes: true, childList: true });
  for (const el of styleEls) changes.observe(el, { childList: true, characterData: true, subtree: true });
  const dark = window.matchMedia?.('(prefers-color-scheme: dark)');
  dark?.addEventListener?.('change', refresh);
  refresh();

  return {
    refresh,
    dispose() {
      disposed = true;
      for (const name of BACKGROUND) boxEl.style.removeProperty(name);
      if (frame) cancelAnimationFrame(frame);
      changes.disconnect();
      dark?.removeEventListener?.('change', refresh);
    },
  };
}
