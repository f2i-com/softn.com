/**
 * Opening a bundle's bytes as a tab of the web runtime: identity, the cache
 * record, the consent decision, the XDB seed, the composition and the tab
 * itself. App.tsx owns the tabs and what is on screen; this is handed the
 * pieces of its state it needs (`OpenBundleHost`) and is called once per
 * open, from a file, a link, the cache or Studio and Builder's hand-off.
 */

import type { Dispatch, SetStateAction } from 'react';
import { flushSync } from 'react-dom';
import type { EditMarks, LiveApp, PermissionConfig, PythonProject } from '@softn/core';
import { ManifestError, readManifest, zippEngineForWorker } from '@softn/core/web-host';
import { randomUUID } from '@softn/bundle-format/crypto';
import {
  createAssetResolver,
  createImportResolver,
  extractIconDataUrl,
  extractPermissions,
  firstScreenAssets,
  readZip,
  requestedCapabilities,
  withheldPermissions,
  type AssetResolver,
  type BundleManifest,
  type DisposableImportResolver,
  type ZipResult,
} from '@softn/runtime-shell/bundleFiles';
import { warmFirstScreen, type FirstScreenWarmup } from '@softn/runtime-shell/zipWarmup';
import {
  WEB_CONTAINER_SOURCE_SENTINEL,
  detectWebContainer,
  inferMainEntry,
  unwrapContainerZipEntries,
} from '@softn/runtime-shell/containerBundle';
import { resolveServerConfig } from '@softn/runtime-shell/net';
// The consent rule the desktop loader and the single-app shell share. The
// grant itself is kept on the app's cache record (appCache), by origin, where
// adoption and the secure-context rule already govern it.
import { declarationKey, grantCovers, grantRecord } from '@softn/runtime-shell/consent';
import type { ConsentRequest } from '@softn/runtime-shell/PermissionBar';
import {
  cacheApp,
  computeAppOrigin,
  getCachedAppByOrigin,
  noteVersion,
  getCachedApps,
  isSecureAppOrigin,
  recordPermissionGrant,
  renameCachedApp,
  updateLastOpened,
  type CachedApp,
} from './appCache';
import { usableBackendUrl } from './hostedBackend';
import { findPlaceholder, findRunningTab } from './tabIdentity';
import { bringDataForward, buildToContinueFrom, wentOnFrom, whatWouldCome } from './bringForward';
import { recoverInterruptedCarry } from './carryMark';
import { describePreviousBuild, previousBuildFor, type PreviousBuild } from './consentDiff';
import type { ContinueRequest } from '../components/ContinueFrom';
import { hasDraft } from './editIndex';
import { preloadUiAppSurface } from './uiSurfaceLoader';

export interface OpenTab {
  id: string;
  name: string;
  /** Only this tab's Close returns to its originating site page. */
  backTo?: string | null;
  /**
   * The app's identity: a digest of its bundle. `name` is for the user to read,
   * this is what its stored data and its permission grants belong to. Absent on
   * a skeleton tab, which has no bundle yet.
   */
  appId?: string;
  /** The exact running bundle stays downloadable even when browser caching fails. */
  bundleData?: Uint8Array;
  /** Only a live player tab can present this declaration. Consent is per mount. */
  agentOffer?: { declaration: unknown; publisher?: string; requested: boolean; hosted?: boolean; prepareNormal?: () => Promise<void> };
  /** The manifest's version, to tell two open tabs with one name apart. */
  version?: string;
  source: string; // empty string = skeleton tab (loading)
  icon?: string;
  initialPage?: string;
  permissions?: import('@softn/core').AppPermissions;
  /**
   * What the runtime is actually running with. While consent is pending this
   * is the withheld config, not the declared one — the bundle's own request
   * lives on `consent.config` until the user answers.
   */
  permissionConfig?: PermissionConfig;
  /**
   * Raised by the tab as a bar over the running app. Cleared on Allow.
   */
  consent?: ConsentRequest;
  /** An earlier build kept data: asked in place of the app, which starts once it is answered. */
  continueFrom?: ContinueRequest;
  /** The version whose data this one went on with, still on this device as it was then: what the person can go back to. */
  earlier?: string;
  importResolver?: DisposableImportResolver;
  /** Turns a bundle-relative asset path into a URL the browser can load. */
  assetResolver?: AssetResolver;
  logicBasePath?: string;
  preIncludedLogicPaths?: string[];
  /** The app's Python project, when its logic is Python. */
  python?: PythonProject;
  /** The bundle's text files, for a link to another of its pages (`<a href="about.html">`). */
  textFiles?: ReadonlyMap<string, string>;
  /** Where its page does not parse, from the composer. */
  parseProblem?: string;
  /**
   * The running app as something to hand a newer version of while it is
   * open (core's LiveApp; see lib/liveUpdate.ts). The fields above are what
   * it started with, and what it was last handed.
   */
  live?: LiveApp;
  /** The manifest's `config.execution`: where the bundle asked its script to run. */
  execution?: 'worker' | 'main';
  /**
   * The manifest's `config.theme.mode`, as the bundle has it: the side the
   * project declares. Judged by the theme rule, not here.
   */
  themeMode?: unknown;
  serverUrl?: string;
  serverToken?: string;
  serverCollections?: string[];
  /** The app's slug in the site's directory, when it was opened from there. */
  directorySlug?: string;
  /** The address the bundle was fetched from, when it came from one. */
  bundleUrl?: string;
  /**
   * The person's own: opened from a file, handed over by Studio or the
   * Builder, or a copy they made. Not one from the directory or a link, which
   * the runtime's editor (src/edit/) never changes: a first edit of one makes
   * a copy that is theirs.
   */
  mine?: boolean;
  /** Running with changes the person made in the runtime's editor laid over the bundle's files. */
  edited?: boolean;
  /** Set while the runtime's editor is open on this app: which node drew each element (core's EditMarks). */
  editMarks?: EditMarks;
  /** Another page of the bundle a link has put on screen (AppRunner follows it), where it is not the main one. */
  shownPage?: string;
  /** Whether this tab runs inside the v2 `<softn-app>` Web Container (`@softn/container`). */
  webContainer?: boolean;
  /** Presentation hint for Game Studio's HUD and library card. */
  gameStudio?: boolean;
  /** Runs a compiled program, which Builder cannot show (CachedApp.compiled). */
  compiled?: boolean;
  /** Whether a part of the app stays on its server, as far as is known (CachedApp.withheld). */
  withheld?: boolean;
  /** The app in the directory this one was made from (CachedApp.remixOf). */
  remixOf?: string;
  /** Optional hosted ZIPP safe-sandbox backend URL when running a server-hosted container app. */
  backendUrl?: string;
  /** First-screen binary asset warm-up handle, aborted when the tab closes or reopens. */
  warmup?: FirstScreenWarmup;
  /**
   * The name its address is written with, where that is not `name`: the
   * bundle's own, for an app the person renamed in the runtime's editor to a
   * name another saved app is shown under (appUrl's tabAddress).
   */
  addressName?: string;
}

/** What an open needs of the runtime around it. */
export interface OpenBundleHost {
  /** The tabs as last rendered. */
  tabs: () => OpenTab[];
  /** The tab on screen as last rendered; null is Home. */
  activeTabId: () => string | null;
  setOpenTabs: Dispatch<SetStateAction<OpenTab[]>>;
  setActiveTabId: Dispatch<SetStateAction<string | null>>;
  setError: (error: Error | null) => void;
  /** Cover Home with "Opening <name>…" for an open that has no tab in the bar yet. */
  showOpening: (tabId: string, appName: string) => void;
  /** Take that cover away, if it is still this open's. */
  hideOpening: (tabId: string) => void;
  /** The cache's records changed; Home lists them. */
  appsChanged: (apps: CachedApp[]) => void;
  /** Close `tabId`, and open this saved app in its place. */
  openInstead?: (tabId: string, app: CachedApp) => void;
  /** Something to tell the person about an open that went ahead: a line of the runtime's own, over the app in `tabId`. */
  notify?: (text: string, tabId: string) => void;
  /** Make the app openable without a network, in the background. */
  installOffline: (
    tabId: string,
    record: CachedApp,
    source: string,
    execution: 'worker' | 'main' | undefined,
    capabilities: string[],
    python?: PythonProject,
    textFiles?: ReadonlyMap<string, string>,
  ) => void;
  /** The same for a web container, whose needs are read from its archive (lib/containerOfflineInstall.ts). */
  installContainerOffline?: (tabId: string, record: CachedApp, archive: Uint8Array) => void;
}

/**
 * Whether a `.ui` app has code to run: a file of it, or some in its first page. Told by the
 * files' names, since a file is unpacked when it is read and most are not read to open an app.
 */
function hasLogic(textFiles: ReadonlyMap<string, string>, main: string): boolean {
  for (const name of textFiles.keys()) if (/\.(?:logic|py)$/i.test(name)) return true;
  return /<(?:logic|script)[\s>]/i.test(textFiles.get(main) ?? '');
}

/** One open: the bytes, and where they came from. */
export interface OpenBundleRequest {
  data: Uint8Array;
  /** The validated same-origin return path from an external launch. */
  backTo?: string | null;
  /** The file's name, which stands in for the app's if the manifest has none. */
  fileName: string;
  /** The cache record this open came from, whose last-opened time is updated. */
  cachedAppId?: string;
  /** The page of the app to show first. */
  initialPage?: string;
  /** The app's slug in the site's directory, when it came from there. */
  directorySlug?: string;
  /**
   * The hosted ZIPP safe-sandbox backend of a server-hosted container app, as this open found
   * it: `null` when the directory said there is none (or the person asked for the app to run
   * here), nothing when this open did not ask.
   */
  backendUrl?: string | null;
  /** Whether the directory keeps a part of the app on its server; nothing when this open did not ask. */
  withheld?: boolean;
  /** The app in the directory these bytes were made from, where the page that handed them over said. */
  remixOf?: string;
  /**
   * The tab the caller put in the bar while the bytes were on their way; this
   * open adopts that tab and no other. A placeholder used to be found by name
   * — the file's name, which need not match the manifest's — and a running tab
   * by the manifest's name, so an update, or an unrelated bundle with the same
   * name, activated whatever was already open under it.
   */
  placeholderId?: string;
  /** Whether this open is still the person's latest navigation, and so may take the screen. */
  isForeground?: () => boolean;
  /** The bytes came by a link: someone else's app, as one from the directory is. */
  fromLink?: boolean;
  /**
   * Open the bundle as it is, without what the person changed in it with the
   * runtime's editor: what an open that failed with their changes falls back
   * to, so that a change cannot leave an app that no longer opens.
   */
  plain?: boolean;
}

/**
 * Phase boundaries for scripts/bench/measure.mjs, which pairs each
 * `softn:<phase>:start` with the first `:end` after it. Guarded because the
 * runtime is also rendered where the User Timing API is absent or stubbed.
 * Every `:end` below is in a finally: a corrupt archive or a rejected seed
 * used to throw between the two, leaving a `:start` the harness then paired
 * with the NEXT open's `:end` — a phase measured across two opens and a
 * failure, reported as one number.
 */
function mark(name: string): void {
  if (typeof performance !== 'undefined' && typeof performance.mark === 'function') {
    performance.mark(name);
  }
}

/**
 * Open a .softn bundle from raw bytes. Resolves with the app's name, or null
 * if it did not open; a failure is reported through `host.setError` and
 * never thrown.
 */
export async function openBundle(host: OpenBundleHost, request: OpenBundleRequest): Promise<string | null> {
  const { data, fileName, cachedAppId, initialPage, directorySlug, placeholderId } = request;
  const isForeground = request.isForeground ?? (() => true);
  // The backend the app is pointed at, which is not every address this open was
  // handed (lib/hostedBackend.ts): the directory's answer comes through here, and so
  // does the address a record kept from an earlier open, whatever build wrote it. One
  // that is not to be used is "none", so the record this open writes lets go of it too.
  const backendUrl = typeof request.backendUrl === 'string' ? usableBackendUrl(request.backendUrl, directorySlug) : request.backendUrl;

  // The placeholder tab this call adopted, once it has adopted one.
  //
  // Tracked out here so the catch below can remove it — but only failures
  // past the adoption point are its to clean up. Everything that throws
  // before then is the caller's, which is why the two places that create a
  // placeholder retire it themselves.
  let skeletonTabId: string | null = null;
  let loadingOwner: string | null = null;

  // The first-screen warm-up this open started, so a failure after it
  // began stops it rather than leaving a worker inflating for a tab that
  // will never exist.
  let warmup: FirstScreenWarmup | undefined;
  let importResolver: ReturnType<typeof createImportResolver> | undefined;

  // Whether what the person changed in this app with the runtime's editor
  // was laid over its files (below), and what the bundle asked permission
  // for before it was.
  let edited = false;
  let ownAsk: string | undefined;
  /** What to tell the person about this open, said over its tab once there is one. */
  let notice: string | undefined;

  // Whether the placeholder this load was given has since been closed.
  //
  // Asked again after every await below. The caller checks once, after
  // the download, but the steps here — hashing the bytes, seeding the
  // database, writing the cache — take long enough on a large bundle that
  // a tab closed during them used to open anyway: the app the user had
  // just dismissed appeared a moment later. A load with no placeholder
  // has nothing to be closed and never bails.
  const placeholderClosed = (): boolean =>
    placeholderId !== undefined && !host.tabs().some((t) => t.id === placeholderId);

  // The app's identity (below), started beside the archive's read.
  const origin = computeAppOrigin(data);

  try {
    if (isForeground()) host.setError(null);

    // Indexes the archive. A text file is decoded when something reads it
    // (the manifest, the composer, an import); binaries are read when an
    // asset() asks for them, or by the warm-up below.
    let zip: ZipResult;
    mark('softn:zip:start');
    try {
      zip = readZip(data);
    } finally {
      mark('softn:zip:end');
    }
    const { archive } = zip;
    const { textFiles, binaryFiles } = unwrapContainerZipEntries(zip.textFiles, zip.binaryFiles);
    const containerCheck = detectWebContainer(
      textFiles,
      (p) => binaryFiles.has(p),
      fileName,
      binaryFiles.keys()
    );
    // Use indexed names only. A game can arrive from Studio, an archive or
    // the project picker. Don't inflate a large scene just to label the app.
    const hasFile = (path: string) => textFiles.has(path) || binaryFiles.has(path);
    const gameStudio = containerCheck.isWebContainer && (hasFile('studio-render.json') ||
      (hasFile('scene.json') && hasFile('sdk.js') && (hasFile('game.js') || hasFile('game.ts'))));

    // What the person changed in this app with the runtime's editor is laid
    // over its files before anything reads them (edit/drafts.ts): the app
    // keeps its identity, and with it its saved data, and opens as they left
    // it. Only an app that is theirs has any, and only one that has some
    // pays for the look: an app from the directory or a link is opened as it
    // was published, whatever is saved here.
    if (!directorySlug && !request.fromLink && !request.plain) {
      const identity = await origin;
      if (hasDraft(identity)) {
        const saved = await getCachedAppByOrigin(identity);
        if (saved && !saved.directorySlug && !saved.linked) {
          // What the bundle itself asks permission for, before anything is
          // laid over it: an answer recorded before answers were kept with
          // their ask was given to exactly this (see `answered` below).
          let feRootForAsk = '';
          try {
            const parsedAskM = JSON.parse((textFiles.get('manifest.json') ?? '{}').replace(/^\uFEFF/, '')) as Record<string, unknown>;
            if (typeof parsedAskM?.frontendRoot === 'string') {
              feRootForAsk = parsedAskM.frontendRoot.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
            }
          } catch {
            // Invalid JSON surfaces through readManifest below.
          }
          const hasEntryForAsk = (p: string): boolean =>
            textFiles.has(p) ||
            binaryFiles.has(p) ||
            (feRootForAsk !== '' &&
              (textFiles.has(`${feRootForAsk}/${p.replace(/^\/+/, '')}`) ||
                binaryFiles.has(`${feRootForAsk}/${p.replace(/^\/+/, '')}`)));
          try {
            ownAsk = declarationKey(
              extractPermissions(textFiles, readManifest<BundleManifest>(textFiles, { has: hasEntryForAsk })) ?? { permissions: {} }
            );
          } catch {
            ownAsk = undefined; // Not readable: the open below says why.
          }
          // What reads them is fetched now, and may not arrive (no network,
          // or a deployment has replaced it under this page): the app opens
          // all the same, as it was, and the person is told.
          try {
            edited = (await (await import('../edit/drafts')).layDraft(identity, textFiles)).laid;
          } catch (problem) {
            console.warn('[SoftN Web] The changes made to this app in the editor could not be read, and it is opened without them:', problem);
            notice = 'This app is open without the changes you made to it in the editor: they could not be loaded just now. They are still saved; open it again when you are online.';
          }
        }
      }
      if (placeholderClosed()) return null;
    }

    // The one manifest read every host shares (core's readManifest): a
    // manifest without `files` opens, as it always did in core, and what
    // cannot run is refused in the inspector's words.
    let manifest: BundleManifest & { theme?: unknown };
    let agentOffer: OpenTab['agentOffer'];
    if (containerCheck.inferredManifest) {
      manifest = containerCheck.inferredManifest;
    } else {
      let rawFeRoot = '';
      let rawObj: Record<string, unknown> | null = null;
      try {
        const rawText = textFiles.get('manifest.json');
        if (rawText) {
          const parsedRaw = JSON.parse(rawText.replace(/^\uFEFF/, '')) as unknown;
          if (parsedRaw && typeof parsedRaw === 'object' && !Array.isArray(parsedRaw)) {
            rawObj = parsedRaw as Record<string, unknown>;
            if ((import.meta as {env?: Record<string, string>}).env?.VITE_SOFTN_AGENT !== '0' &&
                typeof window !== 'undefined' && window.top === window &&
                (rawObj.agent !== undefined || new URLSearchParams(window.location.search).get('agent') === '1')) {
              agentOffer = {
                declaration: rawObj.agent,
                publisher: typeof rawObj.author === 'string' ? rawObj.author.slice(0, 128) : undefined,
                requested: new URLSearchParams(window.location.search).get('agent') === '1',
              };
            }
            if (typeof rawObj.frontendRoot === 'string') {
              rawFeRoot = rawObj.frontendRoot.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
            }
          }
        }
      } catch {
        // Invalid JSON is reported below by readManifest with its standard ManifestError.
      }
      const hasEntry = (p: string): boolean =>
        textFiles.has(p) ||
        binaryFiles.has(p) ||
        (rawFeRoot !== '' &&
          (textFiles.has(`${rawFeRoot}/${p.replace(/^\/+/, '')}`) ||
            binaryFiles.has(`${rawFeRoot}/${p.replace(/^\/+/, '')}`)));
      let manifestFiles: ReadonlyMap<string, string> = textFiles;
      if (rawObj && (typeof rawObj.main !== 'string' || !rawObj.main.trim())) {
        // The entry detectWebContainer judged it by above.
        const fallbackMain = inferMainEntry(rawObj, hasEntry);
        if (fallbackMain) {
          const patched = new Map(textFiles);
          patched.set('manifest.json', JSON.stringify({ ...rawObj, main: fallbackMain }));
          manifestFiles = patched;
        }
      }
      try {
        manifest = readManifest<BundleManifest>(manifestFiles, { has: hasEntry });
      } catch (err) {
        throw err instanceof ManifestError ? new Error(`Invalid manifest.json: ${err.message}`) : err;
      }
    }
    if (manifest.name.length > 255) {
      throw new Error('Invalid manifest.json: name exceeds 255 characters');
    }

    const appName = manifest.name || fileName.replace(/\.(?:softn|zip)$/i, '');

    // What the app IS, as distinct from what it calls itself. Everything
    // that persists — its database, its granted permissions, its cached
    // copy — hangs off this rather than off manifest.name, which the bundle
    // chooses for itself and could therefore choose to be someone else's.
    const appOrigin = await origin;
    // Data that was being copied into it when the page went, and is not all there (./carryData).
    await recoverInterruptedCarry(appOrigin, async () => (await getCachedAppByOrigin(appOrigin)) !== null).catch((problem) => {
      throw new Error(`Copying your data into this app was cut short, and what had arrived cannot be cleared now. Try again in a moment. (${problem instanceof Error ? problem.message : String(problem)})`);
    });
    // Before the running-tab check as well: a closed placeholder means the
    // user dismissed this load, not that they asked for whatever copy of
    // the app is already open.
    if (placeholderClosed()) return null;

    // These exact bytes already running: the same app, opened again.
    // Identity, not name — two builds of one app, or two unrelated
    // bundles called Notes, are two tabs, and the bar tells them apart.
    const running = findRunningTab(host.tabs(), appOrigin);
    if (running) {
      if (isForeground() && (!placeholderId || host.activeTabId() === placeholderId)) host.setActiveTabId(running.id);
      // The placeholder this load was given has nothing left to become,
      // and would otherwise sit in the tab bar loading forever.
      if (placeholderId) host.setOpenTabs((prev) => prev.filter((t) => t.id !== placeholderId));
      return appName;
    }

    // The placeholder this load was given, if it is still there; else a
    // fresh tab. A tab with no source is waiting for this load, and if the
    // load fails it has to go, or it renders "Loading …" indefinitely.
    const existingTab = findPlaceholder(host.tabs(), placeholderId);
    const tabId = existingTab?.id || randomUUID();
    if (existingTab) skeletonTabId = existingTab.id;

    if (!existingTab && isForeground()) {
      // Fresh open (not from URL) — show loading overlay
      host.showOpening(tabId, appName);
      loadingOwner = tabId;
      host.setActiveTabId(null); // Show loading on Home
    }

    // Extract permission config from permission.json or manifest.permissions.
    //
    // A bundle that ships neither declared nothing, and is run as exactly
    // that: an empty declaration. It used to be run with no config at all,
    // which the script runtime denies but the renderer and the device
    // components read as "no host is enforcing" — the reading a preview
    // outside any bundle needs — so the least-trusted bundles got the
    // camera and remote images unasked while an honest one was refused.
    const permissionConfig: PermissionConfig = extractPermissions(textFiles, manifest) ?? { permissions: {} };

    // Extract icon early (the consent bar's detail dialog shows it).
    //
    // Bounded by the declared size before its bytes exist, as softn-single
    // does: the archive allows an entry of 50 MB, and an icon that size
    // was inflated and base64-encoded whole on the way to a data: URL.
    const icon =
      typeof manifest.icon === 'string' && (binaryFiles.declaredSize(manifest.icon) ?? Infinity) <= 256 * 1024
        ? extractIconDataUrl(binaryFiles, manifest)
        : undefined;

    // Decide what the app runs with. It runs either way — the bundle's UI
    // is on screen from the first frame and the request becomes a bar over
    // it — so this decides whether the runtime is handed the capabilities
    // the bundle declared or an empty set, not whether it starts.
    //
    // The grant has to be compared against what *this* bundle asks for.
    // The old check was a boolean "has this name ever been prompted",
    // and the lookup was by manifest name — so version 2 of an app, or
    // any unrelated .softn calling itself the same thing, could add
    // net + camera + files to a bundle the user had approved for `qr`
    // alone and never see a prompt.
    // By origin, not by name. A grant belongs to the bundle the user
    // actually approved; looking it up by name handed it to anything that
    // later called itself the same thing. This read must stay ahead of the
    // cacheApp below: that call adopts a legacy record on the way past, and
    // reading after it would find the record it had just written.
    const cachedApp = await getCachedAppByOrigin(appOrigin);
    if (placeholderClosed()) return null;
    const requested = requestedCapabilities(permissionConfig);
    const granted = cachedApp?.grantedPermissions ?? {};
    // A bundle that asks for nothing has nothing to consent to, and a bar
    // reading "this app wants to use nothing" trains people to press Allow
    // without reading — which is what the dialog was already doing wrong.
    // `granted[c] === true`, not truthy: the map comes off disk unchecked.
    //
    // And an answer covers what was asked when it was given, no other ask.
    // The app's declaration can change under one identity: the person edits
    // it in the runtime's editor, and their changes are laid over the bundle
    // above (in this tab or another, before the answer or after). So the
    // answer is kept with the declaration it answered, and holds only while
    // that is the declaration being opened. An answer recorded before that
    // was kept answered the bundle's own declaration (there were no changes
    // to lay then): it holds whenever what is being opened asks exactly what
    // the bundle itself asks, changes laid or not. So a changed heading does
    // not ask again, and a change to what is asked does.
    const declaration = declarationKey(permissionConfig);
    const answered = cachedApp?.grantedFor === undefined ? !edited || ownAsk === declaration : cachedApp.grantedFor === declaration;
    const hasGrant =
      requested.length === 0 || (Boolean(cachedApp?.permissionsPromptedAt) && grantCovers(granted, requested) && answered);
    // Theirs to change: not from the directory or a link, now or when it was saved.
    const mine = !directorySlug && !request.fromLink && !cachedApp?.directorySlug && !cachedApp?.linked;

    // Load XDB data (per-app isolation) & compose v1 source unless this is a v2 Web Container
    let source = WEB_CONTAINER_SOURCE_SENTINEL;
    let logicBasePath: string | undefined;
    let preIncludedLogicPaths: string[] | undefined;
    let python: PythonProject | undefined;
    let parseProblem: string | undefined;
    let live: LiveApp | undefined;
    let seedAgain: (() => Promise<void>) | undefined;
    if (!containerCheck.isWebContainer) {
      // The engine beside the files that draw the app, and not after them. A failure is
      // told where the app's logic starts, which asks again.
      if (hasLogic(textFiles, manifest.main)) void zippEngineForWorker().catch(() => {});
      const { createLiveApp, preloadRememberedFirstDraw, loadXDBData, processBundle } = await preloadUiAppSurface();
      if (placeholderClosed()) return null;
      live = existingTab?.live ?? createLiveApp();
      preloadRememberedFirstDraw(appOrigin);
      const seedNormal = async () => {
        mark('softn:xdb-seed:start');
        try {
          await loadXDBData(textFiles, manifest, appOrigin);
        } finally {
          mark('softn:xdb-seed:end');
        }
      };
      seedAgain = seedNormal;
      // Opening an isolated copy must not seed the human player's database.
      // Unsupported links also wait for an explicit switch to ordinary play.
      if (!edited && agentOffer?.requested) {
        let seeded: Promise<void> | undefined;
        agentOffer.prepareNormal = () => seeded ??= seedNormal().catch(error => {
          seeded = undefined;
          throw error;
        });
      } else await seedNormal();
      if (placeholderClosed()) return null;

      let composed: ReturnType<typeof processBundle>;
      mark('softn:compose:start');
      try {
        composed = processBundle(textFiles, manifest);
      } finally {
        mark('softn:compose:end');
      }
      source = composed.source;
      logicBasePath = composed.logicBasePath;
      preIncludedLogicPaths = composed.preIncludedLogicPaths;
      python = composed.python;
      parseProblem = composed.parseProblem;

      warmup = warmFirstScreen(archive, data, firstScreenAssets(source, manifest, binaryFiles));
    }
    // Withheld until the user answers, and withheld here too: a remote
    // `import` is network access just as surely as fetch() in app logic,
    // and it resolves during loadScript — before the bar has been on
    // screen long enough to read, let alone answer.
    //
    // `asking`: the bar is up and can be answered, so what the app asks for
    // meanwhile is kept for the answer (nothing of it happens before) and is
    // done when the person allows it. "Not now" turns that off (`onAsking`).
    const runningConfig = hasGrant ? permissionConfig : withheldPermissions(permissionConfig, { asking: true });
    importResolver = containerCheck.isWebContainer ? undefined : createImportResolver(textFiles, runningConfig);

    // Unconditional, and before any consent: the app is about to run and
    // can already write records into its own database, and removing it from
    // Home is the only thing that deletes those. No record, nothing to
    // remove them with. Origin dedup means opening it again is an update.
    // The record comes back for the offline install below, which is keyed
    // by it and writes its outcome onto it.
    const compiled = Boolean((manifest as { applicationRuntime?: unknown }).applicationRuntime);
    const cachedRecord = await cacheApp(data, {
      name: manifest.name, version: manifest.version, description: manifest.description,
      format: containerCheck.isWebContainer ? 'web' : 'classic',
      ...(gameStudio && { gameStudio: true }),
      ...(compiled && { compiled: true }),
      withheld: request.withheld,
      remixOf: request.remixOf,
    }, icon, directorySlug, requested, request.fromLink, backendUrl);

    if (cachedAppId) {
      await updateLastOpened(cachedAppId);
    }

    // An app the person renamed in the runtime's editor (its manifest's name,
    // in the changes laid over it above) is shown under that name on Home,
    // as its tab is; opened without those changes, under its bundle's own
    // again. Its address is written with its bundle's own name, always: a
    // name typed in the editor may be another app's, now or later, and the
    // address has to go on meaning this app.
    let addressName: string | undefined;
    if (cachedRecord && (edited || cachedRecord.ownName !== undefined)) addressName = (await renameCachedApp(appOrigin, appName))?.ownName;

    // Refresh cached apps list
    const updatedApps = await getCachedApps();
    host.appsChanged(updatedApps);
    // An update that is opened for the first time, at its address in the directory: what the
    // version before it saved is still here, and the app has not started, so nothing of its own
    // is in the way yet (lib/bringForward).
    //
    // One the person went back from is at that address still. It is theirs to choose again, and
    // to open from Home, where they press this version itself.
    const asks = cachedRecord && !edited && !agentOffer?.requested ? cachedRecord : null;
    const wentBackTo = asks?.wentBackTo ? updatedApps.find((app) => app.origin === asks.wentBackTo) : undefined;
    if (wentBackTo && cachedAppId) await noteVersion(cachedAppId, { wentBackTo: undefined });
    const chosen = cachedAppId ? undefined : wentBackTo;
    const earlier = chosen ?? (asks ? await buildToContinueFrom(updatedApps, asks) : null);
    // The record stays — it is the memory of an app that was opened, and
    // Home shows it — but the warm-up and the resolver were minted for a
    // tab that no longer exists, so they go the way the failure path
    // below sends them.
      if (placeholderClosed()) {
        warmup?.abort();
        importResolver?.dispose();
        return null;
      }

    // What this build asks for that the one before it did not, for the
    // consent bar: an update must not add a capability under a request
    // that reads like the one the user already approved.
    let previousBuild: PreviousBuild | undefined;
    if (!hasGrant) {
      const prev = previousBuildFor(updatedApps, appName, appOrigin);
      if (prev) previousBuild = describePreviousBuild(prev, permissionConfig);
    }

    // The sync server the manifest names, as one WebSocket address (the
    // same rule as the other hosts': runtime-shell's resolveServerConfig).
    // Whether it is ever reached is the renderer's: it needs `sync` declared
    // and allowed.
    const server = resolveServerConfig(manifest.config?.server);

    // Granting upgrades the running tab in place. It does not remount it.
    //
    // The bar's whole premise is that people look first and grant after, so
    // by the time Allow is pressed they have typed, played, navigated or
    // started something. A remount threw all of it away with no warning —
    // measured: text typed into WarbleWire reverted to the bundle's default
    // and TheOffice went from LIVE back to PAUSED.
    //
    // Handing the tab a new permissionConfig and a new importResolver is all
    // it takes. The renderer hands the config to the running app, whose
    // every `softn.*` check reads it when asked: what the app asked for
    // while the bar was up goes through now, and nothing is started again
    // (the engine, its timers and what only it held are as they were). It
    // starts the app again, with its variables carried over, in the cases
    // that need it: logic from another site that could not be read until
    // now (the new resolver reads it), and an app that had been refused
    // something and gone on without it.
    const onAllow = (): void => {
      // Recorded from the same list the check above reads, so the two
      // cannot drift. An earlier version enumerated four capabilities by
      // hand and omitted ai, gpu and sync, so a grant for those was never
      // written down.
      const grantedPerms = grantRecord(requested);
      // The tab as it is now, not as it was opened. The runtime's editor
      // changes a tab under its bar: the first change to someone else's app
      // makes the tab the person's own copy, with an identity of its own,
      // and every change gives it newer files. So the answer is the copy's,
      // not the app it was made from, and the app goes on reading the files
      // it has now. (What the bar asks for is this open's: a change to that
      // opens the app again, with a bar of its own.)
      const now = host.tabs().find((t) => t.id === tabId);
      // Not awaited, and its failure does not block the grant. getDB
      // rejects outright in private browsing, and an Allow that does
      // nothing until a write succeeds is a button that looks broken to
      // exactly the users with the most reason to distrust it. The tab is
      // the authority for this run; IndexedDB is only the memory of it.
      // Kept with what was asked, which is all it answers.
      void recordPermissionGrant(now?.appId ?? appOrigin, grantedPerms, declaration);

      const grantedResolver = containerCheck.isWebContainer
        ? undefined
        : createImportResolver((now?.textFiles as Map<string, string> | undefined) ?? textFiles, permissionConfig);
      // The resolver being replaced is read out of the updater's own
      // `prev`, not out of the tabs as last rendered. Those are only
      // refreshed on render, so two activations in one frame both read the
      // pre-grant tab: the second built a resolver that replaced nothing and
      // was never disposed, and the first one's stayed live for the session.
      //
      // Nothing is disposed from inside the updater. A state updater must
      // be pure — React runs it speculatively and, under StrictMode, twice
      // — and it may not run at all for a tab that no longer exists, which
      // is how the granted resolver leaked whole: closing the tab between
      // pressing Allow and the re-render left `prev.map` matching nothing,
      // and the blob URLs it holds stayed alive for the session. The
      // updater only decides; the decision is carried out here, where a
      // tab that was never matched is an outcome instead of a silence.
      let adopted = false;
      let superseded: DisposableImportResolver | undefined;
      // flushSync so the updater has run by the next line. onAllow is only
      // ever reached from a click — the bar's Allow, or the detail
      // dialog's — which is where flushSync is permitted; the alternative
      // is reading the outcome on a later tick, by which time the tab may
      // have been closed and the answer is unrecoverable either way.
      flushSync(() => {
        host.setOpenTabs((prev) => {
          adopted = false;
          superseded = undefined;
          return prev.map((t) => {
            if (t.id !== tabId) return t;
            // Already granted. A second activation has nothing to replace,
            // and must not dispose the resolver the app is running on.
            if (!t.consent) return t;
            adopted = true;
            superseded = t.importResolver;
            return {
              ...t,
              permissionConfig,
              importResolver: grantedResolver,
              consent: undefined,
            };
          });
        });
      });
      // dispose() is idempotent, so a StrictMode-doubled updater reporting
      // the same outcome twice is harmless.
      if (adopted) superseded?.dispose();
      else grantedResolver?.dispose();
    };

    // "Not now" and "Review permissions": the app is told whether there is
    // a bar to answer. Put away, what it asks for is refused at once (and
    // what was being kept for the answer is refused now); brought back, it
    // is kept again. Only while the tab is unanswered: after Allow there is
    // nothing to put away.
    const onAsking = (asking: boolean): void => {
      const config = withheldPermissions(permissionConfig, { asking });
      host.setOpenTabs((prev) => prev.map((t) => (t.id === tabId && t.consent ? { ...t, permissionConfig: config } : t)));
    };

    if (!isSecureAppOrigin(appOrigin)) {
      console.warn(
        `[SoftN Web] "${appName}" is identified without a secure context (no crypto.subtle); its data stays isolated but no grant will be remembered.`
      );
    }

    // Create or update the tab
    const resolvedBackendUrl =
      backendUrl !== undefined
        ? backendUrl
        : cachedApp?.backendUrl
          ? usableBackendUrl(cachedApp.backendUrl, directorySlug)
          : null;
    const continueFrom: ContinueRequest | undefined = earlier && cachedRecord ? {
      version: earlier.version,
      ...(chosen ? { wentBack: true } : { preview: () => whatWouldCome(earlier, cachedRecord) }),
      answer: async (bring, signal) => {
        if (chosen) {
          if (bring) {
            host.openInstead?.(tabId, chosen);
            return undefined;
          }
          await noteVersion(cachedRecord.id, { wentBackTo: undefined });
        } else try {
          if (bring) {
            const result = await bringDataForward(earlier, cachedRecord, signal);
            if (result.code === 'CANCELLED') return 'Stopped. Nothing was changed.';
            if (!result.ok) return `Your data could not be brought along. ${result.error ?? ''} Nothing was changed.`.replace(/ {2,}/g, ' ');
            // The samples this version adds to the ones the person has.
            await seedAgain?.();
          } else {
            await noteVersion(cachedRecord.id, { startedAfresh: true });
          }
        } catch (err) {
          return `Your data could not be brought along (${err instanceof Error ? err.message : String(err)}). Nothing was changed.`;
        }
        const from = bring ? earlier : wentOnFrom(updatedApps, cachedRecord);
        host.setOpenTabs((prev) => prev.map((t) => (t.id === tabId ? { ...t, continueFrom: undefined, earlier: from?.version } : t)));
        return undefined;
      },
    } : undefined;
    const newTab: OpenTab = {
      id: tabId,
      name: appName,
      backTo: request.backTo,
      appId: appOrigin,
      bundleData: data,
      ...(agentOffer && !edited ? { agentOffer: { ...agentOffer, hosted: !!resolvedBackendUrl } } : {}),
      version: typeof manifest.version === 'string' ? manifest.version : undefined,
      source,
      icon: icon || undefined,
      initialPage: initialPage || existingTab?.initialPage,
      permissions: manifest.permissions,
      permissionConfig: runningConfig,
      consent: hasGrant
        ? undefined
        : { config: permissionConfig, capabilities: requested, appName, appIcon: icon || undefined, previous: previousBuild, onAllow, onAsking },
      ...(continueFrom ? { continueFrom } : {}),
      earlier: wentOnFrom(updatedApps, cachedRecord)?.version,
      importResolver,
      assetResolver: containerCheck.isWebContainer ? undefined : createAssetResolver(binaryFiles, textFiles),
      warmup,
      logicBasePath,
      preIncludedLogicPaths,
      python,
      textFiles,
      parseProblem,
      live,
      execution: manifest.config?.execution,
      themeMode: manifest.config?.theme?.mode ?? (containerCheck.isWebContainer ? manifest.theme : undefined),
      ...server,
      directorySlug,
      ...(resolvedBackendUrl ? { backendUrl: resolvedBackendUrl } : {}),
      mine,
      edited,
      webContainer: containerCheck.isWebContainer || undefined,
      gameStudio: gameStudio || undefined,
      compiled: compiled || undefined,
      withheld: request.withheld ?? cachedApp?.withheld,
      remixOf: request.remixOf ?? cachedApp?.remixOf,
      ...(addressName !== undefined ? { addressName } : {}),
    };
    host.setOpenTabs((prev) => {
      const idx = prev.findIndex((t) => t.id === tabId);
      if (idx !== -1) {
        // Update skeleton tab in-place
        return prev.map((t) => (t.id === tabId ? newTab : t));
      }
      return [...prev, newTab];
    });
    // Ownership of importResolver transferred to the mounted tab.
    importResolver = undefined;
    // Home or another app may have been selected while this download was
    // being prepared. Finish its tab in the background without stealing focus.
    if (isForeground() && (!placeholderId || host.activeTabId() === placeholderId)) host.setActiveTabId(tabId);
    if (loadingOwner) host.hideOpening(loadingOwner);
    // Said over this app, and not over whichever app is on screen: it is about this one.
    if (notice) host.notify?.(notice, tabId);

    // Make the app openable without a network, in the background. It is
    // on screen already; nothing waits on this, and the outcome is a word
    // on its card at Home. Not started for a record the cache could not
    // write: there is nothing to record the outcome on.
    if (cachedRecord && containerCheck.isWebContainer) {
      // A web container needs the container's own files, not SoftN's components.
      host.installContainerOffline?.(tabId, cachedRecord, data);
    } else if (cachedRecord) {
      host.installOffline(tabId, cachedRecord, source, manifest.config?.execution, requested, python, textFiles);
    }
    return appName;
  } catch (err) {
    warmup?.abort();
    importResolver?.dispose();
    if (edited && !request.plain) {
      // With the person's changes laid over it the app does not open. It is
      // opened as it was instead; their changes are still in the editor.
      console.warn('[SoftN Web] The app did not open with the changes made in the editor, and is opened without them:', err);
      return openBundle(host, { ...request, plain: true });
    }
    console.error('[SoftN Web] Failed to load bundle:', err);
    if (isForeground()) host.setError(err instanceof Error ? err : new Error(String(err)));
    if (loadingOwner) host.hideOpening(loadingOwner);
    if (skeletonTabId) {
      const failedTab = skeletonTabId;
      host.setOpenTabs((prev) => prev.filter((t) => t.id !== failedTab));
      host.setActiveTabId((current) => (current === failedTab ? null : current));
    }
    return null;
  }
}
