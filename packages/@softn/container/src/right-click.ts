import { typedInto } from './person-in-app';

/**
 * Whether a right click (or a long press, or the menu key) opens the browser's own menu.
 *
 * The browser wants to know while the event is out, and the app hears of it a thread away: by
 * the time its `preventDefault()` was heard, the browser's menu was open over the app's menu or
 * its game. So the page answers in its place. An app that listens for `contextmenu` does
 * something of its own with it, and the browser's menu stays shut, but where a person needs it: a
 * field, a link, text they have marked. What the app then says of an element counts for it from
 * there on. An app that has only ever let them be keeps none of them: a framework listens for
 * every kind of event there is, whether its app has a use for it or not.
 */
export class RightClicks {
  /** Whether the app cancelled the last one on an element. */
  private readonly cancelled = new WeakMap<Element, boolean>();
  /** Whether it has cancelled any, once it has answered for one. */
  private takes: boolean | undefined;

  /** A right click the app is about to hear of. Returns what takes the app's answer. */
  heard(e: Event, at: Element | null): (cancelled: boolean) => void {
    const needed = !at || needsMenu(at);
    if (at && e.cancelable && (this.cancelled.get(at) ?? (!needed && this.takes !== false))) e.preventDefault();
    return (cancelled) => {
      if (at) this.cancelled.set(at, cancelled);
      if (cancelled || !needed) this.takes = this.takes || cancelled;
    };
  }
}

function needsMenu(at: Element): boolean {
  if (typedInto(at) || at.closest('a[href]')) return true;
  // Text marked inside a shadow tree is known to that tree alone, in the browsers that say it at all.
  const root = at.getRootNode() as Node & { getSelection?: () => Selection | null };
  const marked = root.getSelection ? root.getSelection() : at.ownerDocument.getSelection();
  return !!marked && !marked.isCollapsed && marked.toString() !== '';
}
