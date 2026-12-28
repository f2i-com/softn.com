/**
 * Printing an app: its page by itself, all of it.
 *
 * An app is drawn in a box of the embedding page's, which clips it and scrolls it. Printed as
 * it stands, that is the embedding page with as much of the app as was in sight. So for as
 * long as the browser prints, everything beside the app's page is left out, and what is around
 * it gives up its height, its clipping and its place, up to the document. The app's own
 * `@media print` rules decide the rest.
 */

/** What an element around the app's page is while it is printed: no size, place or edge of its own. */
const OPENED: ReadonlyArray<readonly [string, string]> = [
  ['display', 'block'],
  ['position', 'static'],
  ['float', 'none'],
  ['width', 'auto'],
  ['min-width', '0'],
  ['max-width', 'none'],
  ['height', 'auto'],
  ['min-height', '0'],
  ['max-height', 'none'],
  ['margin', '0'],
  ['padding', '0'],
  ['border', '0'],
  ['overflow', 'visible'],
  ['contain', 'none'],
  ['transform', 'none'],
  ['filter', 'none'],
  ['clip-path', 'none'],
  ['box-shadow', 'none'],
];

/** How long a browser has to begin once it is asked: some begin after `print()` has returned. */
const BEGIN_MS = 1000;

type Styled = Element & ElementCSSInlineStyle;
const styled = (node: Element): node is Styled => 'style' in node && !/^(?:style|script|link|template)$/i.test(node.localName);

/** Leave out everything beside `page` and open everything around it. Gives back what undoes it. */
export function showAlone(page: HTMLElement): () => void {
  const undo: Array<() => void> = [];
  const set = (el: Styled, styles: ReadonlyArray<readonly [string, string]>): void => {
    const was = el.getAttribute('style');
    undo.push(() => (was === null ? el.removeAttribute('style') : el.setAttribute('style', was)));
    for (const [name, value] of styles) el.style.setProperty(name, value, 'important');
  };
  for (let at: Element = page; ; ) {
    // What the app places absolutely is placed from its page.
    if (styled(at)) set(at, at === page ? [...OPENED, ['position', 'relative']] : OPENED);
    const parent: Node | null = at.parentNode;
    if (!parent) break;
    for (const beside of Array.from((parent as ParentNode).children)) if (beside !== at && styled(beside)) set(beside, [['display', 'none']]);
    if (parent instanceof ShadowRoot) at = parent.host;
    else if (parent instanceof Element) at = parent;
    else break;
  }
  return () => {
    for (const back of undo.splice(0).reverse()) back();
  };
}

/**
 * Ask the browser to print `page` by itself. False when it does not begin to, as in a frame
 * whose sandbox has no `allow-modals`: there `print()` returns and nothing has happened.
 */
export function printAlone(page: HTMLElement, onChange: (printing: boolean) => void = () => undefined): Promise<boolean> {
  const view = page.ownerDocument.defaultView;
  if (!view || typeof view.print !== 'function') return Promise.resolve(false);
  return new Promise<boolean>((resolve) => {
    let undo: (() => void) | null = null;
    const end = (): void => {
      view.removeEventListener('beforeprint', begin);
      view.removeEventListener('afterprint', end);
      view.removeEventListener('pointerdown', end, true);
      clearTimeout(waiting);
      if (undo) {
        undo();
        undo = null;
        onChange(false);
      }
      resolve(false); // which changes nothing where it had begun
    };
    const begin = (): void => {
      if (undo) return;
      clearTimeout(waiting);
      onChange(true);
      undo = showAlone(page);
      // A browser that does not say it is done: the person is back in the page.
      view.addEventListener('pointerdown', end, true);
      resolve(true);
    };
    const waiting = setTimeout(end, BEGIN_MS);
    view.addEventListener('beforeprint', begin);
    view.addEventListener('afterprint', end);
    try {
      view.print();
    } catch {
      end();
    }
  });
}
