/**
 * Whether something of SoftN's own is asking the person a question now: a permission bar, a
 * file about to be saved, a file picker, a licence. The mouse is no app's to hold then
 * (page-input.ts): the person needs it to answer.
 *
 * One list for the page, whichever app a question is about: a page has one mouse.
 */

/** What a host marks its own question with, while it waits for an answer (runtime-shell's PermissionBar, single-shell's bar). */
export const HOST_QUESTION = '[data-softn-consent="asking"]';

/** The bars shown, each a question until it is off the page. */
const bars = new Set<Element>();
/** The questions with no element of ours: a host's own dialog, the browser's file picker. */
let pending = 0;
const listeners = new Set<() => void>();

/** Whether an element is drawn: the bar of an app behind another tab asks nobody. (A page without layout has them all shown.) */
function shown(el: Element): boolean {
  return typeof el.checkVisibility !== 'function' || el.checkVisibility({ checkVisibilityCSS: true });
}

function tell(): void {
  for (const listener of [...listeners]) listener();
}

/** A question put to the person: a bar that is on the page until it is answered, or what settles once it is. */
export function asking<T extends Element | Promise<unknown>>(question: T): T {
  if (question instanceof Element) {
    for (const bar of bars) if (!bar.isConnected) bars.delete(bar);
    bars.add(question);
  } else {
    pending++;
    const over = () => { pending--; };
    question.then(over, over);
  }
  tell();
  return question;
}

/** The app's own page, and each around it that is of the same site: a host that draws an app in a frame asks outside the frame. */
function pagesAround(doc: Document): Document[] {
  const all = [doc];
  for (;;) {
    let frame: Element | null = null;
    try {
      frame = all[all.length - 1].defaultView?.frameElement ?? null;
    } catch {
      // Of another site, as far as some browsers say it.
    }
    if (!frame) return all;
    all.push(frame.ownerDocument);
  }
}

/** Whether the person is being asked something, on the page `doc` is or one around it. */
export function personIsAsked(doc: Document): boolean {
  if (pending > 0) return true;
  for (const bar of bars) {
    if (!bar.isConnected) bars.delete(bar);
    else if (shown(bar)) return true;
  }
  return pagesAround(doc).some((page) => Array.from(page.querySelectorAll(HOST_QUESTION)).some(shown));
}

/**
 * Call `listener` as each question is put, until the function returned is called. A host's own
 * bar is looked for where a host draws one, in the page itself: an app's page is in a closed
 * root of its own, so what a game draws is not looked through.
 */
export function onQuestion(doc: Document, listener: () => void): () => void {
  listeners.add(listener);
  let watch: MutationObserver | undefined;
  if (typeof MutationObserver === 'function') {
    watch = new MutationObserver(() => { if (personIsAsked(doc)) listener(); });
    for (const page of pagesAround(doc)) watch.observe(page, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-softn-consent'] });
  }
  return () => {
    listeners.delete(listener);
    watch?.disconnect();
  };
}
