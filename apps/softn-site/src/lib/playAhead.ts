/**
 * What an app needs to run, fetched before Play is pressed.
 *
 * The play page itself names all of it: the player, the engines this one app uses, and the app's own file. So the page
 * is read, not opened (nothing runs and no play is counted), and what it names is put in the browser's cache, which is
 * where the page looks when it is opened.
 *
 * An app's own page does it for the player and the engines once it has nothing else to do: they are the same for most
 * apps, and are kept. The app's file is wanted for this app alone, so that waits for a pointer that comes to rest on
 * Play, and only if it is small. (A finger that goes down on it may be scrolling, and one that means it is there a tenth
 * of a second later.) A browser gives up a download that has not ended when
 * the page is left, and the play page starts it again: of a game of twenty megabytes, all of the first would be wasted.
 */
import type React from 'react';
import { PLAY_URL } from './appUrls';

interface Named { href: string; as: string; app: boolean }
/** What a directory's card says of an app. */
interface Listed { slug: string; size: number }

/** The largest app that is fetched ahead, in bytes: it is there in the time between reaching Play and pressing it. */
export const APP_UP_TO = 2 * 1024 * 1024;

const pages = new Map<string, Promise<Named[]>>();
const asked = new Set<string>();

/** For tests: as a page that has fetched nothing yet. */
export function forgetPlayAhead(): void {
  pages.clear();
  asked.clear();
}

/** What a play page names in its head, all of it on this site. A stylesheet that is switched off is in the page (scripts/build/page-styles.mjs). */
export function namedBy(html: string): Named[] {
  const found: Named[] = [];
  for (const el of new DOMParser().parseFromString(html, 'text/html').querySelectorAll('script[type=module][src], link[rel=modulepreload], link[rel=preload], link[rel=stylesheet]:not([disabled])')) {
    const href = el.getAttribute(el.tagName === 'SCRIPT' ? 'src' : 'href') ?? '';
    if (!/^\/(?!\/)/.test(href)) continue;
    const as = el.getAttribute('as') ?? (el.getAttribute('rel') === 'stylesheet' ? 'style' : 'script');
    found.push({ href, as, app: /\/bundle\.softn(?:\?|$)/.test(href) });
  }
  return found;
}

function read(slug: string): Promise<Named[]> {
  let page = pages.get(slug);
  if (!page) {
    page = fetch(`${PLAY_URL}/${encodeURIComponent(slug)}`).then(async (answer) => (answer.ok ? namedBy(await answer.text()) : []));
    // Only a head start: whatever is wrong is said by the page itself when it is opened.
    page = page.catch(() => {
      pages.delete(slug);
      return [];
    });
    pages.set(slug, page);
  }
  return page;
}

function keep({ href, as }: Named): void {
  if (asked.has(href)) return;
  asked.add(href);
  const link = document.createElement('link');
  link.rel = 'prefetch';
  link.setAttribute('as', as);
  link.crossOrigin = 'anonymous';
  link.href = href;
  document.head.appendChild(link);
}

type Line = { saveData?: boolean; effectiveType?: string } | undefined;

/** The player and the engines of an app; `pressing`, when Play is about to be pressed, its own file as well if it is small. */
export async function playAhead({ slug, size }: Listed, pressing = false): Promise<void> {
  const line = (navigator as { connection?: Line }).connection;
  // On a slow line it would be in the way of what the visitor is looking at, unless they are about to press Play.
  if (!PLAY_URL || line?.saveData || (!pressing && line?.effectiveType && line.effectiveType !== '4g')) return;
  for (const named of await read(slug)) if (!named.app || (pressing && size <= APP_UP_TO)) keep(named);
}

/** Has the player and the engines ready once the page is loaded and quiet. Returns how to call it off. */
export function playAheadWhenIdle(app: Listed): () => void {
  let timer = 0;
  // A visitor who only passes through downloads nothing.
  const wait = (): void => {
    timer = window.setTimeout(() => void playAhead(app), 1500);
  };
  if (document.readyState === 'complete') wait();
  else window.addEventListener('load', wait, { once: true });
  return () => {
    window.removeEventListener('load', wait);
    window.clearTimeout(timer);
  };
}

/** How long a mouse stays on Play before it counts as meaning it, in milliseconds. */
const REST = 80;
let resting = 0;

/** For a Play link: what tells that it is about to be pressed. */
export function playAheadProps(app: Listed): Pick<React.DOMAttributes<HTMLElement>, 'onPointerEnter' | 'onPointerLeave' | 'onPointerDown'> {
  return {
    onPointerEnter: (event) => {
      if (event.pointerType !== 'mouse') return;
      window.clearTimeout(resting);
      resting = window.setTimeout(() => void playAhead(app, true), REST);
    },
    onPointerLeave: () => window.clearTimeout(resting),
    onPointerDown: (event) => {
      if (event.pointerType === 'mouse') void playAhead(app, true);
    },
  };
}
