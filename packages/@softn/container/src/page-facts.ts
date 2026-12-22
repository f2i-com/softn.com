/**
 * What the page knows of itself that a stylesheet goes by: the window's size, its media
 * features, what the app's page inherits from the site's, and what the pointer is over.
 *
 * The app's getComputedStyle is worked out on its own side (style-reader.ts), a thread away
 * from the page. It is told these when it asks for them (`page-style-wanted`), and again as
 * they change; an app that does not read its elements' style never asks, and nothing is
 * listened for.
 */
import { NODE_ID_ATTR } from './sanitize';
import type { PageFacts } from './types';

const FEATURES: Record<string, string> = {
  'prefers-color-scheme': 'light dark',
  'prefers-reduced-motion': 'no-preference reduce',
  'prefers-contrast': 'no-preference more less custom',
  'prefers-reduced-transparency': 'no-preference reduce',
  'prefers-reduced-data': 'no-preference reduce',
  'forced-colors': 'none active',
  'inverted-colors': 'none inverted',
  hover: 'none hover',
  'any-hover': 'none hover',
  pointer: 'none coarse fine',
  'any-pointer': 'none coarse fine',
  'display-mode': 'browser standalone minimal-ui fullscreen window-controls-overlay picture-in-picture',
  'color-gamut': 'srgb p3 rec2020',
  'dynamic-range': 'standard high',
  scripting: 'none initial-only enabled',
  update: 'none slow fast',
  grid: '0 1',
};

/** Every property of style-values.ts that is inherited: what the app's page begins with is the site's. */
export const INHERITED_FACTS = (
  'visibility color caret-color accent-color fill-opacity stroke-opacity font-size font-weight font-style font-family line-height ' +
  'letter-spacing word-spacing text-align text-transform text-indent text-shadow white-space word-break overflow-wrap hyphens direction ' +
  'writing-mode list-style-type list-style-position list-style-image border-collapse caption-side empty-cells border-spacing cursor ' +
  'pointer-events tab-size fill stroke stroke-width stroke-linecap stroke-linejoin stroke-dasharray fill-rule clip-rule text-anchor ' +
  'color-scheme -webkit-font-smoothing text-rendering image-rendering -webkit-text-fill-color -webkit-text-stroke-color'
).split(' ');

export function followFacts(box: HTMLElement, docRoot: HTMLElement, tell: (facts: PageFacts) => void): { now: PageFacts; stop: () => void } {
  const queries: MediaQueryList[] = [];
  const holding = new Map<string, Array<[string, MediaQueryList]>>();
  if (typeof matchMedia === 'function') {
    for (const [name, values] of Object.entries(FEATURES)) {
      const all = values.split(' ').map((value): [string, MediaQueryList] => [value, matchMedia(`(${name}: ${value})`)]);
      holding.set(name, all);
      queries.push(...all.map(([, query]) => query));
    }
  }
  let over: number[] = [];
  let down = false;
  const pathOf = (node: Element | null | undefined): number[] => {
    const path: number[] = [];
    for (let el = node; el; el = el.parentElement ?? ((el.getRootNode() as ShadowRoot).host as Element | undefined)) {
      const id = Number(el.getAttribute(NODE_ID_ATTR));
      if (id > 0) path.push(id);
      if (el === docRoot) break;
    }
    return path;
  };
  const read = (): PageFacts => {
    const style = getComputedStyle(box);
    const base: Record<string, string> = {};
    // One the browser does not know has no value here.
    for (const name of INHERITED_FACTS) { const value = style.getPropertyValue(name); if (value) base[name] = value; }
    const media: Record<string, string> = {};
    for (const [name, all] of holding) {
      const now = all.filter(([, query]) => query.matches).map(([value]) => value);
      if (now.length) media[name] = now.join(' ');
    }
    return {
      window: [window.innerWidth, window.innerHeight],
      box: [box.clientWidth, box.clientHeight],
      ratio: window.devicePixelRatio || 1,
      media,
      rem: parseFloat(getComputedStyle(document.documentElement).fontSize) || 16,
      base,
      over,
      down,
    };
  };
  // Under the pointer already, before it has moved.
  const hovered = docRoot.matches(':hover') ? docRoot.querySelectorAll(':hover') : [];
  if (hovered.length) over = pathOf(hovered[hovered.length - 1]);
  let now = read();
  let told = JSON.stringify(now);
  let due = false;
  let ended = false;
  const changed = () => {
    if (due || ended) return;
    due = true;
    queueMicrotask(() => {
      due = false;
      if (ended) return;
      now = read();
      const text = JSON.stringify(now);
      if (text !== told) { told = text; tell(now); }
    });
  };
  /** The pointer alone, which moves often: nothing else is read again for it. */
  const pointed = (path: number[], held: boolean) => {
    if (held === down && path.length === over.length && path.every((id, i) => id === over[i])) return;
    over = path;
    down = held;
    now = { ...now, over, down };
    told = JSON.stringify(now);
    tell(now);
  };
  const stops: Array<() => void> = [];
  const on = (target: EventTarget, type: string, run: (event: Event) => void) => {
    target.addEventListener(type, run, { capture: true, passive: true });
    stops.push(() => target.removeEventListener(type, run, { capture: true }));
  };
  on(docRoot, 'mouseover', (event) => pointed(pathOf(event.composedPath()[0] as Element), down));
  on(docRoot, 'mouseout', (event) => { const to = (event as MouseEvent).relatedTarget; if (!(to instanceof Node) || !docRoot.contains(to)) { if (!docRoot.matches(':hover')) pointed([], down); } });
  on(docRoot, 'pointerdown', () => pointed(over, true));
  on(docRoot, 'keydown', (event) => { if (/^(?: |Enter)$/.test((event as KeyboardEvent).key)) pointed(over, true); });
  for (const type of ['pointerup', 'pointercancel', 'dragend', 'keyup', 'blur']) on(window, type, () => pointed(over, false));
  on(window, 'resize', changed);
  for (const query of queries) {
    query.addEventListener?.('change', changed);
    stops.push(() => query.removeEventListener?.('change', changed));
  }
  if (typeof ResizeObserver === 'function') {
    const sizes = new ResizeObserver(changed);
    sizes.observe(box);
    stops.push(() => sizes.disconnect());
  }
  // The site's own look, changed under the app: a theme by an attribute or a class.
  if (typeof MutationObserver === 'function') {
    const looks = new MutationObserver(changed);
    looks.observe(document.documentElement, { attributes: true });
    looks.observe(document.body, { attributes: true });
    stops.push(() => looks.disconnect());
  }
  return { now, stop: () => { ended = true; for (const stop of stops) stop(); } };
}
