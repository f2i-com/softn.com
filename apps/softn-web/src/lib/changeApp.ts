import { sameOriginTarget } from '@softn/bundle-format/url';
import type { ChangeWay } from '@softn/runtime-shell/MenuButton';
import { getCachedAppByOrigin, type CachedApp } from './appCache';
import { hasDraft } from './editIndex';
import type { OpenTab } from './openBundle';
import { productUrls } from './siteUrls';

/** Whether the file here is the whole of the app. Of one with a part that stays on its server it is not, and a copy of it would not work. */
export function wholeHere(app: Pick<CachedApp, 'withheld' | 'backendUrl'>): boolean {
  return !(app.withheld ?? Boolean(app.backendUrl));
}

/**
 * Where a copy of this app can be opened to change it: what the app's page in
 * the directory offers under Remix, asked of the app that is here. None for an
 * app of which a part stays on its server: the file here is not the whole of
 * it. An address of a hosted backend with no word on that (a record an earlier
 * build wrote) is taken for one. A compiled app has nothing Builder can show,
 * and only a game made in Game Studio has a scene to open there.
 */
export function changeWays(app: Pick<CachedApp, 'withheld' | 'backendUrl' | 'compiled' | 'gameStudio'>): ChangeWay[] {
  if (!wholeHere(app)) return [];
  const ways: ChangeWay[] = app.gameStudio ? ['game', 'studio', 'builder'] : ['studio', 'builder'];
  return ways.filter((way) => !(way !== 'studio' && app.compiled) && sameOriginTarget(productUrls[way]));
}

/** "Play" for a game and for everything from the directory, whose own pages say Play; "Run" for the rest. */
export function playWord(app: Pick<CachedApp, 'gameStudio' | 'directorySlug'>): 'Play' | 'Run' {
  return app.gameStudio || app.directorySlug ? 'Play' : 'Run';
}

/** The app in the directory this one is, or was made from: who a copy of it credits. */
export function creditOf(app: Pick<CachedApp, 'directorySlug' | 'remixOf'>): string | undefined {
  return app.directorySlug ?? app.remixOf;
}

/** The file of a running app: the exact bytes that were opened, with the changes the person made to it here. */
export async function runningAppFile(tab: Pick<OpenTab, 'appId' | 'bundleData' | 'edited' | 'textFiles'>): Promise<Uint8Array> {
  const opened = tab.bundleData ?? (tab.appId ? await getCachedAppByOrigin(tab.appId) : null)?.bundleData;
  if (!opened) throw new Error('The bundle is no longer available. Open the original file and try again.');
  return tab.edited && tab.textFiles ? (await import('../edit/bundle')).bundleWith(opened, tab.textFiles) : opened;
}

/** The same for one saved on this device: the file as it opens. */
export async function savedAppFile(app: CachedApp): Promise<Uint8Array> {
  if (!app.origin || app.directorySlug || app.linked || !hasDraft(app.origin)) return app.bundleData;
  const [{ layDraft }, { bundleText, bundleWith }] = await Promise.all([import('../edit/drafts'), import('../edit/bundle')]);
  const files = bundleText(app.bundleData);
  return (await layDraft(app.origin, files)).laid ? bundleWith(app.bundleData, files) : app.bundleData;
}

export type HandOver =
  | { kind: 'opened' }
  /** The browser kept the window from opening. A press on a link to this address opens it. */
  | { kind: 'blocked'; url: string }
  /** Nothing could be staged: no storage, or none left. */
  | { kind: 'failed' };

/**
 * Hand a copy of an app to another page of SoftN, in a window of its own. The
 * runtime never goes there itself: every app open in it would be closed.
 * Nothing leaves this device; the page takes the copy from the browser's own
 * storage (bundle-format's handoff).
 *
 * A browser lets a page open a window while a press is being answered and not
 * after, and reading the app takes longer than that. So the window is opened
 * now, empty, and given its address once the copy is ready. Call this from the
 * press itself. Throws what `file` throws.
 */
export async function handOver(file: () => Promise<Uint8Array | null>, name: string, to: ChangeWay | 'publish', remixOf?: string): Promise<HandOver> {
  let opened: Window | null = null;
  try {
    opened = window.open('', '_blank');
  } catch {
    opened = null;
  }
  try {
    const bytes = await file();
    // Not in what the runtime starts with, nor kept for later: the editors it leads to are of the network too.
    const handoff = await import('@softn/bundle-format/handoff').catch(() => {
      throw new Error('This part of SoftN could not be loaded. Check your connection and try again.');
    });
    const staged = bytes ? await handoff.stageBundleHandoff(bytes, name, 'runtime', to, undefined, remixOf ? { remixOf } : {}) : null;
    if (!staged) {
      opened?.close();
      return { kind: 'failed' };
    }
    const url = handoff.handoffUrl(to === 'publish' ? productUrls.home : productUrls[to], to, staged.id);
    if (!opened || opened.closed) return { kind: 'blocked', url };
    // The page is not handed a way back into the runtime.
    opened.opener = null;
    opened.location.replace(url);
    return { kind: 'opened' };
  } catch (problem) {
    opened?.close();
    throw problem;
  }
}
