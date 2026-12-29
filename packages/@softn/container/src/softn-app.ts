/**
 * `<softn-app>` Web Component & `mountSoftNContainer` Runtime Kernel.
 *
 * A complete, React-free Web App Container ("Docker for Web Apps"):
 * - Mounts a closed `ShadowRoot` viewport with strict HTML/CSS egress sanitization
 * - Runs all guest JS/TS/Python inside a Worker-isolated ZIPP WASM VM (`lite` by default)
 * - Supports unmodified compiled web apps (`dist/` zipped into `.softn`), zero-build
 *   HTML/JS/TS apps, hosted `/runtime/vendor/` libraries (`three`, `preact`, `htm`, `marked`),
 *   on-demand `<softn-*>` Custom Elements, and multi-page HTML navigation!
 */

import { personsLanguages } from './app-intl';
import { agentChannels } from './agent-channel';
import { agentBackendRoute, assertAgentBackend } from './agent-backend';
import { inspectDeclaration, type Capability } from '@softn/bundle-format/capabilities';
import { MAX_ZIP_INPUT_BYTES, openBundleArchive, sha256Hex, validateBundleBytes } from '@softn/bundle-format';
import { base64ToBytes, bytesToBase64, ContainerArchive, VIRTUAL_ORIGIN } from './archive';
import { openStudioLevel, type StudioPage } from './studio-levels';
import { bytesWithin } from './capped-body';
import type { WebAppWasm } from './wasm-apps';
import type { HostAudioController, AudioPlayOptions, AudioStreamBlock, AudioStreamOpenOptions, AudioStreamUpdateOptions } from './audio-host';
import { buildBackendRoutingConfig, matchBackendTarget, RemoteBackendTransport } from './backend-transport';
import { ARTIFACT_SCHEME, ContainerArtifactRegistry, summarizeBundleArtifact } from './bundle-service';
import { renderConsentBar, renderSaveBar, renderStoppedBar } from './consent-bar';
import type { ContainerDeviceBridge } from './device-bridge';
import { HostDomPatcher } from './dom-patcher';
import { asking } from './person-asked';
import { AppPlace } from './person-in-app';
import { databaseOfPart, holdByLease, indexedDbBacking, localStorageBacking, partBytes, partPrefixes, type IdbBacking, type LeaseFence } from './idb-backing';
import {
  DIRECT_EXTENSION_BINARY_RE,
  MAX_NESTED_APPS,
  MAX_NESTING_DEPTH,
  MAX_TREE_NESTED_APPS,
  hostFileName,
  hostLabel,
  hostTitle,
  isNestedAppFile,
  newEmbedBudget,
  slotsAreContained,
  type EmbedAllowance,
  type EmbedBudget,
  type FontScopeContext,
  withholdSavedLoginsIn,
} from './host-policy';
import type { LocalBackendTransport } from './local-backend-transport';
import {
  PLATFORM_MAX_PERSISTED_SQLITE_DBS,
  PLATFORM_MAX_SINGLE_SQLITE_BYTES,
  PLATFORM_MAX_TOTAL_PERSISTED_SQLITE_BYTES,
} from './sqlite-limits';
import { isSafeVirtualRoute, loadContainerSession, saveContainerSession, type PersistedContainerSession } from './session-store';
import { extractSanitizedFontFaces, isExternalUrlAllowed, isPrivateOrLocalHost, prepareHtmlDocument, targetsEmbeddingHost } from './sanitize';
import { printAlone } from './print-page';
import { followPage, type PageCanvas } from './page-canvas';
import { followFacts } from './page-facts';
import { FRAME_BASE_CSS, PAGE_BASE_CSS } from './ui-css';
import { ensureUiExtension } from './ui-extensions/registry';
import type {
  ExtensionHostKind,
  ExtensionHostOptions,
  ExtensionLicenseAcceptanceRecord,
  ExtensionLicensePromptRequest,
  ExtensionUsageMode,
} from './runtimes/types';
import type { VirtualNavBarController } from './virtual-nav-bar';
import { ENGINE_FILENAMES, engineCovers, selectEngineTier } from './engine-tier';
import { getSharedCompiledEngine, wholeRuntimeUrl } from './shared-engine';
import {
  SoftNContainerError,
  type AppDeploymentOffer,
  type BackendTransport,
  type BackendWsHandle,
  type ContainerBootStatus,
  type ContainerLimits,
  type ContainerManifest,
  type ContainerPermissions,
  type DatabaseConfig,
  type HostPickedFile,
  type HostToWorkerMsg,
  type RuntimeCapabilitiesInfo,
  type SaveRequest,
  type SoftNContainerOptions,
  type SqliteOpName,
  type DatabaseVersions, SqlitePersistenceStatus,
  type ThreeSceneOp,
  type VirtualDirEntry,
  type WorkerToHostMsg,
  type ZippEngineSource,
  type ZippEngineTier,
} from './types';
import { containerDiagnostics, type ContainerDiagnostics } from './diagnostics';
import type { ExtensionSessionHandle } from './runtimes/manager';
import type { SplitRealmSceneHost } from './vendor/webgl-scene-host';
import { startModuleWorker } from './worker-start';

declare const __SOFTN_INLINE_WORKER__: boolean | undefined;

const RUNTIME_VERSION = '0.0.67';
const PLATFORM_MAX_BUNDLE_BYTES = 128 * 1024 * 1024;
const PLATFORM_MAX_WORKSPACE_DBS = 32;
/** The files of an app's picks it may hold open at once, and so the most one pick may give it. */
const MAX_PICKED_FILES = 128;
/** Code that asks how large something is: such an app is told the size of what the page drew before its first line runs. */
const READS_SIZES = /\b(?:offset(?:Width|Height|Top|Left)|(?:client|scroll)(?:Width|Height)|getBoundingClientRect|getClientRects)\b/;

const WORKSPACE_SQLITE_OP_SET = new Set<string>([
  'workspace_create',
  'workspace_create_db',
  'workspace_import_bytes',
  'workspace_cancel',
  'workspace_dispose',
  'import_bytes',
]);

const DEFAULT_LIMITS: Required<ContainerLimits> = {
  instructionsPerTurn: 100_000_000,
  turnTimeoutMs: 15_000,
  // What an app may keep, of the roughly 10 MB a browser gives the embedding page for
  // everything it stores this way: its own keys and every other app's. The default was the
  // whole of it, so one app could leave the page, and the apps beside it, unable to save.
  storageQuotaBytes: 5 * 1024 * 1024,
  // Its IndexedDB databases, kept in the page's own IndexedDB, where a browser gives a site
  // far more (and, where there is none, counted in the localStorage quota above instead).
  idbQuotaBytes: 64 * 1024 * 1024,
  sqliteMaxDatabases: 8,
  sqliteMaxDatabaseBytes: 64 * 1024 * 1024,
  sqliteMaxTotalBytes: 64 * 1024 * 1024,
  maxBundleBytes: 64 * 1024 * 1024,
  maxWorkspaceDatabases: 8,
};

export interface SoftNContainerHandle {
  readonly manifest: ContainerManifest;
  readonly engineTier: ZippEngineTier;
  readonly appId: string;
  /**
   * The root the app's page is drawn in, for host tooling and tests: the app's elements and
   * its stylesheets, and nothing of the container's own. It is the same root for every page
   * the app shows.
   */
  readonly shadowRoot: ShadowRoot;
  /**
   * The root the container's own frame is in: the bars it draws above the app (what the app
   * asks to be allowed, a file it asks to save) and the box the app's page is in. No
   * stylesheet of the app's is in this root or reaches it.
   */
  readonly frameRoot: ShadowRoot;
  /** Current virtual URL path shown inside the container (e.g. `'/'`, `'/signin'`, `'/modules/sign.php'`). */
  readonly currentPath: string;
  /** Active backend transport (local WASM Backend Worker or host-injected FormLogic remote transport). */
  readonly backendTransport?: BackendTransport;
  /** Active sibling runtime extension session when `manifest.mode === 'extension'`. */
  readonly extensionSession?: ExtensionSessionHandle;
  /** Navigate to another HTML page, SSR route, or virtual folder script inside the same container. */
  navigate(path: string, options?: { pushHistory?: boolean }): Promise<void>;
  /** List virtual folders & files inside the container `.zip` archive. */
  listVirtualDirectory(virtualPath?: string): VirtualDirEntry[];
  /** Apply declarative JSON seed data to a named XDB SQLite database inside this container. */
  seedDatabase(dbName: string, seedJson: string | Record<string, unknown>): Promise<Record<string, unknown>>;
  /** Export a named XDB SQLite database as standalone `.db` binary bytes. */
  exportDatabase(dbName: string): Promise<Uint8Array | null>;
  /**
   * Save a database, by its name or its file, or all of them, and wait until the browser's
   * storage has it. Rejects when one of them is not kept, and for a name that is no database.
   * An app that keeps nothing answers `temporary: true`.
   */
  flushDatabase(dbName?: string): Promise<SqlitePersistenceStatus | null>;
  /**
   * Saves all the app has now: its databases, its IndexedDB and where it was. Resolves once the
   * browser has it, and rejects when any of it cannot be kept. For who copies what it saved.
   */
  saveNow(): Promise<void>;
  /** Read current SQLite persistence state (`saved` / `saving` / `unsaved-changes` / `storage-limit-reached`). */
  getDatabaseStatus(dbName?: string): SqlitePersistenceStatus | Record<string, SqlitePersistenceStatus> | null;
  /** The saved copies of the app's databases, for one that was saved under two names. Only with a local SQLite engine. */
  databaseVersions?: DatabaseVersions;
  /** The app as somebody who builds it looks at it: what runs it, its requests, its databases. Not for an agent's session. */
  diagnostics?: ContainerDiagnostics;
  /** Grant or revoke capabilities dynamically. */
  setGrantedCapabilities(caps: Capability[]): void;
  /** Update the container's active light/dark theme dynamically (applied to `softn:ui.css` viewports and future navigations). */
  setTheme?(theme: 'light' | 'dark' | 'auto'): void;
  /**
   * Whether the app is on screen. While it is not (a tab behind another, a preview that is
   * covered) it is asked for no frames and its timers wait, so an animation or a poll that
   * nobody is looking at costs nothing; what came due runs when it is shown again. A request
   * already under way finishes. An app is active until told otherwise.
   */
  setActive(active: boolean): void;
  /** Tear down the Worker, revoke `blob:` URLs, and clean up DOM listeners. */
  dispose(): void;
}

interface WorkerTransport {
  post(msg: HostToWorkerMsg, transfer?: Transferable[]): void;
  terminate(): void;
}

const shadowRootRegistry = new WeakMap<HTMLElement, ShadowRoot>();
let fontScopeSeq = 0;

/**
 * What a mount is told when it is an app nested in another (`<softn-app>` in an app's page):
 * how deep it is, and what the app around it declared. Kept by the options object the
 * container itself made for it, so that no host and no app can say it of a mount.
 */
interface NestedMount {
  depth: number;
  outer: ContainerPermissions;
  /** What the pages of the app the person opened, and of every app nested in it, hold between them. */
  budget: EmbedBudget;
  /**
   * Whether the app around it has stopped it (its box is gone or names another archive, or
   * that app has itself ended), asked while it starts: a start takes as long as an archive
   * takes to open and a script to answer, and one not wanted any more is not carried through.
   */
  stopped: () => boolean;
  /**
   * Called once the mount can be told things, before its script starts: from then on the app
   * around it says what it is allowed, whether it is on screen and when it ends. Until its
   * start had finished it could be told none of that, so an app that took its time starting
   * kept what the person had since taken back, and ran on behind an app that had closed.
   */
  /** True when mounted from a dynamic `softn-artifact:` host preview (disallows launching binary extension runtimes). */
  isDynamicArtifact?: boolean;
  /** SHA-256 digests of enclosing container archives to reject self-embedding loops before max depth. */
  ancestorDigests?: ReadonlySet<string>;
  attach: (controls: NestedControls) => void;
}
/** What the app around a nested app says of it, from before its script starts. */
interface NestedControls {
  setGrantedCapabilities(caps: Capability[]): void;
  setActive(active: boolean): void;
  dispose(): void | Promise<void>;
}
const nestedMounts = new WeakMap<SoftNContainerOptions, NestedMount>();
const mountAbortSignals = new WeakMap<SoftNContainerOptions, AbortSignal>();
let nestedAppSeq = 0;

/**
 * What an app nested in another may keep while it runs: a share of what an app keeps. It is
 * kept in memory and goes with the page (see `persistStorage` in the mount): every archive an
 * app carries would otherwise be a store of its own beside the app's, each to the app's full
 * quota, and the bound on what one app keeps in the embedding page would be no bound.
 */
function nestedLimits(limits: Required<ContainerLimits>): ContainerLimits {
  return {
    ...limits,
    storageQuotaBytes: Math.min(limits.storageQuotaBytes, 1024 * 1024),
    idbQuotaBytes: Math.min(limits.idbQuotaBytes, 8 * 1024 * 1024),
    sqliteMaxDatabases: Math.min(limits.sqliteMaxDatabases, 4),
    sqliteMaxDatabaseBytes: Math.min(limits.sqliteMaxDatabaseBytes, 16 * 1024 * 1024),
    sqliteMaxTotalBytes: Math.min(limits.sqliteMaxTotalBytes, 16 * 1024 * 1024),
    maxBundleBytes: Math.min(limits.maxBundleBytes, 16 * 1024 * 1024),
    maxWorkspaceDatabases: Math.min(limits.maxWorkspaceDatabases, 4),
  };
}

/** The largest archive an app nests: what an app's page is given of its own files at once. */
const MAX_NESTED_ARCHIVE_BYTES = 64 * 1024 * 1024;

/** What the start of a nested app ends with when the app around it stopped it first. */
const NESTED_STOPPED = 'The nested app was stopped before it had started.';

/**
 * What a nested app declares, as far as the app it is nested in declared it too: for each
 * capability both ask for, the outer app's own terms (its hosts for `net`, not the nested
 * app's). The person was asked about the app they opened and what it named; an app inside it
 * is part of it, and is allowed nothing that was not in that question. Deployment privileges
 * (`app-deploy`) are never delegated to nested or previewed apps.
 */
function isRestrictedExactHost(rule: string): boolean {
  if (!rule || rule === '*' || rule.startsWith('*.')) return false;
  if (isPrivateOrLocalHost(rule)) return true;
  if (targetsEmbeddingHost(`https://${rule}/`)) return true;
  return false;
}

function intersectHostAllowlists(outerHosts?: string[], innerHosts?: string[]): string[] | undefined | null {
  const clean = (list?: string[]): string[] =>
    Array.isArray(list) ? list.map((h) => h.trim().toLowerCase().replace(/\.+$/, '')).filter(Boolean) : [];
  const outer = clean(outerHosts);
  const inner = clean(innerHosts);
  const outerWildAll = outer.length === 0 || outer.includes('*');
  const innerWildAll = inner.length === 0 || inner.includes('*');
  if (outerWildAll && innerWildAll) return outer.length > 0 ? [...outer] : undefined;
  const hostCoveredBy = (candidate: string, rules: string[], allowRestrictedFromWildcard: boolean): boolean =>
    rules.some((rule) => {
      if (rule === candidate) return true;
      if (!allowRestrictedFromWildcard && isRestrictedExactHost(candidate)) return false;
      if (rule === '*') return true;
      if (rule.startsWith('*.')) {
        const suffix = rule.slice(2);
        if (!suffix.includes('.')) return false;
        if (candidate.startsWith('*.')) {
          const candSuffix = candidate.slice(2);
          return candSuffix === suffix || candSuffix.endsWith(`.${suffix}`);
        }
        return candidate === suffix || candidate.endsWith(`.${suffix}`);
      }
      return false;
    });
  if (outerWildAll) {
    // Outer's wildcard `*` / omitted allowlist does NOT grant private/loopback/LAN/embedding hosts;
    // never promote an inner exact rule for a restricted host unless outer explicitly named it.
    const filtered = inner.filter((h) => outer.includes(h) || !isRestrictedExactHost(h));
    return filtered.length > 0 ? filtered : null;
  }
  if (innerWildAll) {
    // Inner wildcard `*` / omitted allowlist does not automatically inherit outer's explicit
    // private/loopback/LAN/embedding host entries unless inner explicitly names them.
    const filtered = outer.filter((h) => inner.includes(h) || !isRestrictedExactHost(h));
    return filtered.length > 0 ? filtered : null;
  }
  const result = new Set<string>();
  for (const h of inner) {
    if (hostCoveredBy(h, outer, false)) result.add(h);
  }
  for (const h of outer) {
    if (hostCoveredBy(h, inner, true)) result.add(h);
  }
  return result.size > 0 ? [...result] : null;
}

export function nestedPermissions(declared: ContainerPermissions, outer: ContainerPermissions): ContainerPermissions {
  const asked = declared.permissions ?? {};
  const had = outer.permissions ?? {};
  const enabled = (entry: unknown): entry is { enabled: true } =>
    typeof entry === 'object' && entry !== null && (entry as { enabled?: unknown }).enabled === true;
  const permissions: NonNullable<ContainerPermissions['permissions']> = {};
  for (const name of Object.keys(asked)) {
    if (BLOCKED_SESSION_KEYS.has(name) || name === 'app-deploy' || name === 'app-preview') continue;
    const childEntry = asked[name];
    if (!enabled(childEntry) || !Object.prototype.hasOwnProperty.call(had, name)) continue;
    const outerEntry = had[name];
    if (!enabled(outerEntry)) continue;
    if (name === 'net') {
      const oNet = outerEntry as { enabled: true; allowed_hosts?: string[]; allow_http?: boolean };
      const cNet = childEntry as { enabled: true; allowed_hosts?: string[]; allow_http?: boolean };
      const intersectedHosts = intersectHostAllowlists(oNet.allowed_hosts, cNet.allowed_hosts);
      if (intersectedHosts === null) continue;
      const merged: { enabled: true; allowed_hosts?: string[]; allow_http?: boolean } = { enabled: true };
      if (intersectedHosts !== undefined) merged.allowed_hosts = intersectedHosts;
      if (oNet.allow_http === true && cNet.allow_http === true) merged.allow_http = true;
      permissions.net = merged;
    } else if (name === 'bluetooth') {
      const oBle = outerEntry as { enabled: true; services?: unknown };
      const cBle = childEntry as { enabled: true; services?: unknown };
      const oSvc = Array.isArray(oBle.services) ? oBle.services.filter((s): s is string => typeof s === 'string' && s.trim().length > 0) : [];
      const cSvc = Array.isArray(cBle.services) ? cBle.services.filter((s): s is string => typeof s === 'string' && s.trim().length > 0) : [];
      if (oSvc.length > 0 && cSvc.length > 0) {
        const oSet = new Set(oSvc.map((s) => s.trim().toLowerCase()));
        const inter = cSvc.filter((s) => oSet.has(s.trim().toLowerCase()));
        if (inter.length === 0) continue;
        permissions.bluetooth = { enabled: true, services: inter };
      } else if (oSvc.length > 0 || cSvc.length > 0) {
        permissions.bluetooth = { enabled: true, services: oSvc.length > 0 ? [...oSvc] : [...cSvc] };
      } else {
        permissions.bluetooth = { enabled: true };
      }
    } else if (name === 'storage') {
      const oSt = outerEntry as { enabled: true; collections?: Record<string, string> };
      const cSt = childEntry as { enabled: true; collections?: Record<string, string> };
      const toSafeMap = (raw: unknown): Record<string, string> | null => {
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
        const out: Record<string, string> = {};
        for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
          if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
          if (typeof v === 'string' && v.trim().length > 0) out[k] = v.trim();
        }
        return Object.keys(out).length > 0 ? out : null;
      };
      const oMap = toSafeMap(oSt.collections);
      const cMap = toSafeMap(cSt.collections);
      const policyRank = (p: string): number => {
        const n = p.toLowerCase();
        if (n === 'read' || n === 'read-only') return 1;
        if (n === 'append' || n === 'append-only') return 2;
        if (n === 'write' || n === 'read-write' || n === 'readwrite') return 3;
        return 0;
      };
      if (oMap && cMap) {
        const inter: Record<string, string> = {};
        for (const [k, cv] of Object.entries(cMap)) {
          if (!Object.prototype.hasOwnProperty.call(oMap, k)) continue;
          const ov = oMap[k];
          if (ov === cv) {
            inter[k] = ov;
          } else {
            const or = policyRank(ov);
            const cr = policyRank(cv);
            if (or > 0 && cr > 0) {
              inter[k] = or <= cr ? ov : cv;
            }
          }
        }
        if (Object.keys(inter).length === 0) continue;
        permissions.storage = { enabled: true, collections: inter };
      } else if (oMap || cMap) {
        permissions.storage = { enabled: true, collections: { ...(oMap ?? cMap)! } };
      } else {
        permissions.storage = { enabled: true };
      }
    } else if (name === 'sync') {
      const oSy = outerEntry as { enabled: true; roomCollections?: unknown };
      const cSy = childEntry as { enabled: true; roomCollections?: unknown };
      const oCols = Array.isArray(oSy.roomCollections) ? oSy.roomCollections.filter((s): s is string => typeof s === 'string' && s.trim().length > 0) : [];
      const cCols = Array.isArray(cSy.roomCollections) ? cSy.roomCollections.filter((s): s is string => typeof s === 'string' && s.trim().length > 0) : [];
      if (oCols.length > 0 && cCols.length > 0) {
        const oSet = new Set(oCols);
        const inter = cCols.filter((s) => oSet.has(s));
        if (inter.length === 0) continue;
        permissions.sync = { enabled: true, roomCollections: inter };
      } else if (oCols.length > 0 || cCols.length > 0) {
        permissions.sync = { enabled: true, roomCollections: oCols.length > 0 ? [...oCols] : [...cCols] };
      } else {
        permissions.sync = { enabled: true };
      }
    } else if (name === 'location') {
      const oLoc = outerEntry as { enabled: true; precision?: 'coarse' | 'fine' };
      const cLoc = childEntry as { enabled: true; precision?: 'coarse' | 'fine' };
      const precision =
        oLoc.precision === 'coarse' || cLoc.precision === 'coarse'
          ? 'coarse'
          : oLoc.precision ?? cLoc.precision;
      permissions.location = precision ? { enabled: true, precision } : { enabled: true };
    } else {
      permissions[name] = { enabled: true };
    }
  }
  return { permissions };
}
const MAX_BACKEND_SOCKETS = 8;
const MAX_BACKEND_FETCH_BODY_B64 = 64 * 1024 * 1024;
const MAX_BACKEND_WS_TEXT_CHARS = 16 * 1024 * 1024;
const MAX_BACKEND_WS_B64_CHARS = Math.ceil((16 * 1024 * 1024 * 4) / 3) + 4;
const BLOCKED_SESSION_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function safeStorageAppId(id: string): string {
  // Preserve canonical `sha256:<64-hex>` keys while escaping `%` and `:` in arbitrary
  // host/URL appIds so an appId containing `:ls:` / `:db` / `:idb:` can never collide
  // with another app's `softn-v2:<appId>:` storage prefix.
  if (/^sha256:[0-9a-f]{64}$/.test(id)) return id;
  return id.replace(/%/g, '%25').replace(/:/g, '%3A');
}

function recordBytes(map: Record<string, string>): number {
  let total = 0;
  for (const [k, v] of Object.entries(map)) {
    total += (k.length + v.length) * 2;
  }
  return total;
}

/**
 * What one event tells of the page for two merged into it: what each carried (where an element
 * is scrolled to, a field's value, the focus), the later of each. A waiting event's changes
 * went with it when a later one took its place, and the app went on reading where its list was
 * before the person scrolled it.
 */
function mergeSyncChanges(older: unknown[], newer: unknown[]): unknown[] {
  if (older.length === 0) return newer;
  const keyed = new Map<string, unknown>();
  const rest: unknown[] = [];
  for (const change of older.concat(newer)) {
    const key = Array.isArray(change) && typeof change[0] === 'string' && typeof change[1] === 'number'
      ? change[0] === 'f' ? 'f' : `${change[0]}:${change[1]}`
      : null;
    if (key === null) {
      rest.push(change);
      continue;
    }
    keyed.delete(key);
    keyed.set(key, change);
  }
  return rest.concat([...keyed.values()]);
}

/**
 * The text of a page a backend rendered, read as a browser reads it: in the character set a
 * byte order mark says, else the one its Content-Type names (`charset=`), else UTF-8. Read as
 * UTF-8 whatever it said, a page sent as Latin-1 showed each é as �.
 */
function decodeDocument(body: Uint8Array, contentType: string): string {
  const bom =
    body[0] === 0xef && body[1] === 0xbb && body[2] === 0xbf
      ? 'utf-8'
      : body[0] === 0xfe && body[1] === 0xff
        ? 'utf-16be'
        : body[0] === 0xff && body[1] === 0xfe
          ? 'utf-16le'
          : null;
  const named = bom ?? /;\s*charset\s*=\s*["']?([^"';\s]+)/i.exec(contentType)?.[1];
  if (named) {
    try {
      return new TextDecoder(named).decode(body);
    } catch {
      // A name no browser knows: read as UTF-8, as a browser would.
    }
  }
  return new TextDecoder().decode(body);
}

/**
 * A move standing for the moves before it: where the pointer is now, and how far it went since
 * the last one the script heard (`movementX`/`movementY`, what a mouse look reads), all of it.
 */
function withMovementOf(older: Record<string, unknown>, newer: Record<string, unknown>): Record<string, unknown> {
  if (typeof older.movementX !== 'number' && typeof older.movementY !== 'number') return newer;
  const merged = { ...newer };
  for (const axis of ['movementX', 'movementY']) {
    const before = older[axis];
    const now = newer[axis];
    if (typeof before === 'number' && typeof now === 'number') merged[axis] = before + now;
  }
  return merged;
}

/**
 * Which mount an element's shadow root belongs to: the latest. An element is mounted into
 * again whenever its host re-renders (a preview on every keystroke), and the mount before is
 * disposed afterwards, or is still starting. Only the owner writes to the root or empties it:
 * a superseded mount that emptied "its" root on dispose blanked the live one.
 */
const rootOwners = new WeakMap<ShadowRoot, object>();

/**
 * Inline, important, and after `all: initial`: what no stylesheet can change. The frame and
 * the bars are in a root no sheet of the app's is in; the app's page is in a root of its own
 * inside the box (attachPageRoot), and of the container's elements only the page's scroller
 * is in there with it. A declaration on the element itself outranks any in a sheet of the
 * same importance, and `all` leaves it no property to reach for.
 */
const PINNED = 'all:initial!important;box-sizing:border-box!important;font:inherit!important;color:inherit!important;';

/** The column the consent bar and the app's box are laid out in. */
const FRAME_STYLE = `${PINNED}display:flex!important;flex-direction:column!important;position:relative!important;width:100%!important;height:100%!important;`;

/**
 * The app's box: everything the app draws is inside it. It is the containing block of the
 * app's `position: fixed` elements and clips what they draw, and is a stacking context of
 * its own below the consent bar: whatever `z-index` the app picks, it draws under the bar
 * and never over the embedding page.
 *
 * It does not scroll: the app's page does, inside it (DOCROOT_STYLE). One element was both,
 * and what an app fixed in place then scrolled away with its page: a dialog opened further
 * down was drawn at the top of the page, out of sight, and a bar fixed to the top left with
 * the first scroll.
 *
 * Its height is what the consent bar leaves of the frame (all of it, then shrunk), and is not
 * asked of the app's page: with a basis of `auto` the browser laid the page out twice at every
 * change in it, once with no height to scroll in, to learn how tall it is, and once in the
 * box's. That was 300 ms for a key typed over a grid of 5,000 rows.
 */
const BOX_STYLE = `${PINNED}display:block!important;flex:1 1 100%!important;min-height:0!important;width:100%!important;position:relative!important;overflow:hidden!important;contain:layout paint!important;isolation:isolate!important;z-index:0!important;`;

/**
 * The app's page, which scrolls inside the box. It is where the app's absolutely placed
 * elements are placed from (they scroll with it), and nothing here makes it the containing
 * block of a fixed one (no containment, no transform): that is the box around it.
 */
const DOCROOT_STYLE =
  'box-sizing:border-box!important;display:block!important;position:relative!important;inset:auto!important;width:100%!important;height:100%!important;min-width:0!important;min-height:0!important;max-width:none!important;max-height:none!important;margin:0!important;padding:0!important;border:0!important;overflow:auto!important;transform:none!important;filter:none!important;contain:none!important;perspective:none!important;clip-path:none!important;';

/**
 * The root the app's page is drawn in, on the box. The app's stylesheets are in it with the
 * page, and a stylesheet matches only what is in its own root: not the frame, not the bars
 * above the box, not anything of theirs that only a stylesheet can make (`::before`,
 * `::after`). They were all in one root, where the app's sheet drew over the bar that asks
 * the person something, with words of its own. Whatever the app's sheet does make is drawn
 * inside the box, which clips it. The box has no children of its own, so a `<slot>` in the
 * app's page has nothing to show.
 */
function attachPageRoot(boxEl: HTMLElement): ShadowRoot {
  try {
    return boxEl.attachShadow({ mode: 'closed', slotAssignment: 'manual' });
  } catch {
    return boxEl.attachShadow({ mode: 'closed' });
  }
}

/** The consent bar's place: above the app's box, in a shadow root of its own. */
const CONSENT_STYLE = `${PINNED}display:block!important;flex:none!important;position:relative!important;z-index:1!important;`;

/**
 * Save a file an app made to the person's disk, at their word: as a download of the
 * embedding page, under the name given and as bytes of no kind (never as a document the
 * browser would open instead).
 */
function saveToDisk(file: SaveRequest): void {
  if (typeof URL.createObjectURL !== 'function') return;
  const copy = new Uint8Array(file.bytes.byteLength);
  copy.set(file.bytes);
  const url = URL.createObjectURL(new Blob([copy], { type: 'application/octet-stream' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = file.name;
  link.rel = 'noopener';
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  link.remove();
  // Let go once the browser has had time to start reading it.
  setTimeout(() => {
    try {
      URL.revokeObjectURL(url);
    } catch {
      // Already gone
    }
  }, 60_000);
}

function getOrAttachClosedShadow(hostEl: HTMLElement): ShadowRoot {
  const existing = shadowRootRegistry.get(hostEl);
  if (existing) return existing;
  // Slots assigned by hand, and none assigned: a <slot> in the app's page shows nothing of
  // the embedding page's children of this element (host-policy.ts, slotsAreContained).
  const root = hostEl.attachShadow(slotsAreContained() ? { mode: 'closed', slotAssignment: 'manual' } : { mode: 'closed' });
  shadowRootRegistry.set(hostEl, root);
  return root;
}

async function loadArchiveSource(
  source: SoftNContainerOptions['source'],
  signal?: AbortSignal
): Promise<Uint8Array | Record<string, string | Uint8Array>> {
  if (typeof source === 'string') {
    const resp = await fetch(source, signal ? { signal } : undefined);
    if (!resp.ok) {
      throw new Error(`Failed to fetch .softn container (${source}): HTTP ${resp.status}`);
    }
    return bytesWithin(resp, MAX_ZIP_INPUT_BYTES);
  }
  if (source instanceof ArrayBuffer) return new Uint8Array(source);
  return source;
}

function browserStorage(): Storage | undefined {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
}

/**
 * Where an app's kept data goes in the embedding page's localStorage: `<base>ls:<key>` for
 * what its script keeps through localStorage, `<base>db` for its records. The base is the
 * host's (`storagePrefix`), or `softn-v2:<appId>:`.
 */
function loadPersistedStorage(base: string, storage: Storage | undefined = browserStorage()): Record<string, string> {
  // No prototype: a key of the app's may be `__proto__`, which a plain object does not keep
  // as its own, so it was not counted against the quota and the app could keep it twice over.
  const out: Record<string, string> = Object.create(null) as Record<string, string>;
  if (!storage) return out;
  const prefix = `${base}ls:`;
  try {
    for (let i = 0; i < storage.length; i++) {
      const k = storage.key(i);
      if (k && k.startsWith(prefix)) {
        const val = storage.getItem(k);
        if (val !== null) out[k.slice(prefix.length)] = val;
      }
    }
  } catch {
    // Ignore storage access errors in restricted frames
  }
  return out;
}

/** The most databases one session of an app holds, or asks to hold, across tabs at once. */
const MAX_IDB_HOLDS = 64;

/**
 * The apps mounted in this page, by where each keeps what it stores. The browser tells a
 * write to the page's storage to the site's other pages (another tab), never to the page
 * that made it: two of the same app in one page did not hear each other, and each wrote
 * the other's records away. A write is told to the others here, by the key it changed.
 */
const mountedByStorage = new Map<string, Set<(key: string) => void>>();

function tellNeighbours(base: string, self: (key: string) => void, keys: readonly string[]): void {
  const mounted = mountedByStorage.get(base);
  if (!mounted || mounted.size < 2 || keys.length === 0) return;
  for (const heard of [...mounted]) if (heard !== self) for (const key of keys) heard(key);
}

/** The keys the app's localStorage holds in the page's, as they are named there. */
// An undefined store belongs to a temporary mount. Clearing it must not
// enumerate keys in the embedding page's own storage.
function persistedStorageKeys(base: string, storage: Storage | undefined): string[] {
  const keys: string[] = [];
  if (!storage) return keys;
  try {
    for (let i = 0; i < storage.length; i++) {
      const k = storage.key(i);
      if (k && k.startsWith(`${base}ls:`)) keys.push(k);
    }
  } catch {
    // Storage closed to this page: nothing to tell.
  }
  return keys;
}

/** Keep, drop or clear what the app's script kept. False when the page's storage refused. */
function applyPersistedStorageOp(
  base: string,
  op: 'set' | 'remove' | 'clear',
  key: string | undefined,
  value: string | undefined,
  storage: Storage | undefined
): boolean {
  if (!storage) return false;
  const prefix = `${base}ls:`;
  try {
    if (op === 'set' && key !== undefined && value !== undefined) {
      storage.setItem(prefix + key, value);
    } else if (op === 'remove' && key !== undefined) {
      storage.removeItem(prefix + key);
    } else if (op === 'clear') {
      const toRemove: string[] = [];
      for (let i = 0; i < storage.length; i++) {
        const k = storage.key(i);
        if (k && k.startsWith(prefix)) toRemove.push(k);
      }
      for (const k of toRemove) storage.removeItem(k);
    }
    return true;
  } catch {
    // The page's storage is full or closed to this page: the caller says so.
    return false;
  }
}

function loadPersistedDb(base: string, storage: Storage | undefined): Record<string, unknown[]> {
  if (!storage) return {};
  try {
    const raw = storage.getItem(`${base}db`);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown[]>)
      : {};
  } catch {
    return {};
  }
}

/** What this page's Worker holds of a collection, by id: when each was last changed, null for one removed elsewhere. */
type SeenRecords = Map<string, string | null>;

function recordId(record: unknown): string | null {
  const id = record && typeof record === 'object' ? (record as { id?: unknown }).id : undefined;
  return id === undefined || id === null ? null : String(id);
}

/** When a record was last changed, as the Worker writes it (an ISO time, which sorts as text). */
function recordStamp(record: unknown): string {
  const at = (record as { updated_at?: unknown }).updated_at;
  return typeof at === 'string' ? at : '';
}

/**
 * A collection as this tab's Worker has it, put together with what is kept of it: another tab
 * may have kept records this one has not been told of yet. The record the write is about is
 * this tab's; of the others the later is kept. `records` itself when they agree.
 */
function mergeRecords(kept: unknown[], records: unknown[], changed: string, seen: SeenRecords | undefined): unknown[] {
  const theirs = new Map<string, unknown>();
  for (const record of kept) {
    const id = recordId(record);
    if (id !== null) theirs.set(id, record);
  }
  let same = true;
  const merged: unknown[] = [];
  for (const record of records) {
    const id = recordId(record);
    const other = id === null ? undefined : theirs.get(id);
    if (id !== null) theirs.delete(id);
    if (id !== null && id !== changed) {
      // Kept once, and not there now: another tab removed it.
      if (other === undefined && seen?.has(id)) {
        same = false;
        continue;
      }
      if (other !== undefined && recordStamp(other) > recordStamp(record)) {
        same = false;
        merged.push(other);
        continue;
      }
    }
    merged.push(record);
  }
  theirs.delete(changed);
  if (same && theirs.size === 0) return records;
  return [...merged, ...theirs.values()];
}

/**
 * Keep a collection of the app's records, as `merge` puts it together with what is kept of it
 * now (without one, in its place). Refused past `quotaBytes` for all of them together:
 * the Worker counts too, but what is written to the embedding page's storage is decided
 * here, where the app's script has no say.
 */
export function savePersistedDbCollection(base: string, collection: string, records: unknown[], quotaBytes: number, storage = browserStorage(), merge?: (kept: unknown[]) => unknown[]): boolean {
  if (!storage) return false;
  // The name is the app's word, and a key of an object here: not one that is the object's own
  // machinery (`__proto__` would replace what the records are kept in).
  if (typeof collection !== 'string' || !collection || collection === '__proto__' || collection === 'constructor' || collection === 'prototype') return true;
  if (!Array.isArray(records)) return true;
  try {
    const current = loadPersistedDb(base, storage);
    const kept = Object.hasOwn(current, collection) ? current[collection] : undefined;
    current[collection] = merge && Array.isArray(kept) ? merge(kept) : records;
    const text = JSON.stringify(current);
    if (text.length * 2 > quotaBytes) return false;
    storage.setItem(`${base}db`, text);
    return true;
  } catch {
    // The page's storage is full or closed to this page: the caller says so.
    return false;
  }
}

/** Total UTF-16 bytes kept for `base` across localStorage, DB, and IDB fallback in one zero-alloc scan. */
function persistedTotalBytes(base: string, storage: Storage | undefined): number {
  if (!storage) return 0;
  const lsPrefix = `${base}ls:`;
  const idbPrefix = `${base}idb:`;
  const dbKey = `${base}db`;
  let bytes = 0;
  try {
    for (let i = 0; i < storage.length; i++) {
      const k = storage.key(i);
      if (!k || !k.startsWith(base)) continue;
      const v = storage.getItem(k);
      if (v === null) continue;
      if (k.startsWith(lsPrefix)) {
        bytes += (k.length - lsPrefix.length + v.length) * 2;
      } else if (k.startsWith(idbPrefix)) {
        bytes += (k.length - idbPrefix.length + v.length) * 2;
      } else if (k === dbKey) {
        bytes += v.length * 2;
      }
    }
  } catch {
    return 0;
  }
  return bytes;
}

/** The bytes they take, as the Worker counts them. */
function persistedIdbBytes(base: string, storage: Storage | undefined = browserStorage()): number {
  if (!storage) return 0;
  const prefix = `${base}idb:`;
  let bytes = 0;
  try {
    for (let i = 0; i < storage.length; i++) {
      const k = storage.key(i);
      if (!k || !k.startsWith(prefix)) continue;
      const v = storage.getItem(k);
      if (v !== null) bytes += (k.length - prefix.length + v.length) * 2;
    }
  } catch {
    return 0;
  }
  return bytes;
}

/**
 * Keep a part of one of the app's IndexedDB databases, or let go of it. Refused past
 * `quotaBytes` for everything the app keeps: the Worker counts too, but what is written to
 * the embedding page's storage is decided here.
 */
export function savePersistedIdb(base: string, name: string, value: string | null, quotaBytes: number, storage: Storage | undefined = browserStorage()): boolean {
  if (!storage) return false;
  if (typeof name !== 'string' || name.length > 1024) return true;
  const key = `${base}idb:${name}`;
  try {
    if (value === null) {
      storage.removeItem(key);
      return true;
    }
    if (typeof value !== 'string') return true;
    const old = storage.getItem(key);
    const others = persistedTotalBytes(base, storage) - (old === null ? 0 : (name.length + old.length) * 2);
    if (others + (name.length + value.length) * 2 > quotaBytes) return false;
    storage.setItem(key, value);
    return true;
  } catch {
    // The page's storage is full or closed to this page: the caller says so.
    return false;
  }
}

/** The bytes the app's kept localStorage takes in the embedding page's, as the Worker counts them. */
function persistedStorageBytes(base: string, storage: Storage | undefined): number {
  if (!storage) return 0;
  const prefix = `${base}ls:`;
  let bytes = 0;
  try {
    for (let i = 0; i < storage.length; i++) {
      const k = storage.key(i);
      if (!k || !k.startsWith(prefix)) continue;
      const v = storage.getItem(k);
      if (v !== null) bytes += (k.length - prefix.length + v.length) * 2;
    }
  } catch {
    return 0;
  }
  return bytes;
}

/**
 * Whether keeping `value` under `key` leaves the app within its quota: what it keeps through
 * localStorage and its records together, since both are kept in the embedding page's one
 * storage. The two were each held to the whole quota and never added up, so an app kept twice
 * its quota; and a value written over was counted as if the old one stayed.
 */
export function storageWriteFits(base: string, key: string, value: string, quotaBytes: number, storage = browserStorage()): boolean {
  let replaced = 0;
  try {
    const old = !storage ? null : storage.getItem(`${base}ls:${key}`);
    if (old !== null) replaced = (key.length + old.length) * 2;
  } catch {
    replaced = 0;
  }
  return persistedTotalBytes(base, storage) - replaced + (key.length + value.length) * 2 <= quotaBytes;
}

/**
 * Mount a `.softn` container inside `hostEl`.
 */
export async function mountSoftNContainer(
  hostEl: HTMLElement,
  options: SoftNContainerOptions
): Promise<SoftNContainerHandle> {
  try {
    return await mountContainer(hostEl, options);
  } finally {
    // What was started ahead and the app had no use for (its Workers, once taken, are its own).
    options.headStart?.dispose();
  }
}

async function mountContainer(
  hostEl: HTMLElement,
  options: SoftNContainerOptions
): Promise<SoftNContainerHandle> {
  const shadowRoot = getOrAttachClosedShadow(hostEl);
  const owner = {};
  rootOwners.set(shadowRoot, owner);
  const externalMountSignal = options.signal ?? mountAbortSignals.get(options);
  let mountCompleted = false;
  const mountAborted = (): boolean => !mountCompleted && Boolean(externalMountSignal?.aborted);
  /** Whether this mount is still the one the element shows. */
  const owns = (): boolean => rootOwners.get(shadowRoot) === owner && !mountAborted();
  shadowRoot.replaceChildren();

  const runtimeUrl = wholeRuntimeUrl(options.runtimeUrl);
  const rawLimits: Required<ContainerLimits> = {
    ...DEFAULT_LIMITS,
    ...(options.limits ?? {}),
  };
  const limits: Required<ContainerLimits> = {
    ...rawLimits,
    sqliteMaxDatabases: Math.max(1, Math.min(rawLimits.sqliteMaxDatabases, PLATFORM_MAX_PERSISTED_SQLITE_DBS)),
    sqliteMaxDatabaseBytes: Math.max(1024 * 1024, Math.min(rawLimits.sqliteMaxDatabaseBytes, PLATFORM_MAX_SINGLE_SQLITE_BYTES)),
    sqliteMaxTotalBytes: Math.max(
      1024 * 1024,
      Math.min(
        options.limits?.sqliteMaxTotalBytes ?? Math.max(rawLimits.sqliteMaxTotalBytes, rawLimits.idbQuotaBytes),
        PLATFORM_MAX_TOTAL_PERSISTED_SQLITE_BYTES
      )
    ),
    maxBundleBytes: Math.max(1024 * 1024, Math.min(rawLimits.maxBundleBytes, PLATFORM_MAX_BUNDLE_BYTES)),
    maxWorkspaceDatabases: Math.max(1, Math.min(rawLimits.maxWorkspaceDatabases, PLATFORM_MAX_WORKSPACE_DBS)),
  };

  const emitStatus = (status: ContainerBootStatus) => {
    options.onStatus?.(status);
  };
  emitStatus({
    phase: 'opening',
    message: 'Opening application archive…',
    percent: 10,
  });

  if (externalMountSignal?.aborted) {
    throw new Error('Container mount was aborted before opening archive.');
  }
  const rawSource = await loadArchiveSource(options.source, externalMountSignal);
  let archive = await ContainerArchive.open(rawSource, undefined, options.precomputedDigest);
  const agent = agentChannels.get(options);
  if (agent) {
    try {
      agent.open(archive.manifest, archive.digest);
      assertAgentBackend(archive);
      if (options.backendTransport || options.backendUrl || options.databaseSeeds || options.isolation !== 'worker') throw new Error('DENIED');
    } catch (error) {
      archive.dispose();
      throw error;
    }
  }
  let compiledLegacyManifest: ContainerManifest | null = null;
  emitStatus({
    phase: 'opening',
    message: `Preparing ${archive.manifest.name}…`,
    percent: 18,
    detail: archive.manifest.backend ? `${archive.manifest.backend.runtime.toUpperCase()} backend + web app` : undefined,
  });
  // Where the app's saved data is kept in the embedding page's storage. The host's word when
  // it gives one; otherwise the address the archive was loaded from, or the digest of its
  // bytes. Never the `id` the app's own manifest claims: an app that claimed another's id
  // was handed the other's saved data, and wrote over it.
  const appId =
    options.appId ??
    (typeof options.source === 'string'
      ? `src:${typeof document !== 'undefined' ? new URL(options.source, document.baseURI).href : options.source}`
      : `sha256:${archive.digest}`);
  // The keys the app's kept data goes under: the host's own place for it, when it has one
  // (a host that lists, moves and removes each app's data keeps the container's with it).
  // Always terminate with a delimiter so prefix "app1" can never collide with "app10".
  const rawStorageBase =
    typeof options.storagePrefix === 'string' && options.storagePrefix.length > 0
      ? options.storagePrefix
      : `softn-v2:${safeStorageAppId(appId)}:`;
  const storageBase = rawStorageBase.endsWith(':') || rawStorageBase.endsWith('/') ? rawStorageBase : `${rawStorageBase}:`;
  // Said once: the page's storage refused (it is full, or a private window keeps none).
  let storageRefused = false;
  const storageKept = (kept: boolean): void => {
    if (kept || storageRefused) return;
    storageRefused = true;
    options.onError?.(new Error('This app’s data could not be kept: the browser’s storage for this page is full or unavailable.'));
  };
  let databaseConflictTold = false;
  const databaseSaved = (status: SqlitePersistenceStatus): void => {
    // Not saved again until the page is loaded again: the person is told, once, as of any data
    // that is not kept. (It was a line in the console, and a day's work was gone at the next visit.)
    if (status.code === 'revision-conflict' && !databaseConflictTold && !disposed) {
      databaseConflictTold = true;
      options.onError?.(new Error('This app’s data was changed somewhere else since it was opened here. What is changed here is not kept: reload the page to go on from what was saved.'));
    }
    options.onPersistenceChange?.(status);
  };
  // An app nested in another (`<softn-app>` in an app's page): a web app, as the app around it is.
  const nested = nestedMounts.get(options);
  if (nested && archive.manifest.mode === 'legacy-ui') {
    archive.dispose();
    throw new Error('An app nested in another is a web app (an HTML page), not a .ui bundle.');
  }
  if (nested?.isDynamicArtifact && archive.manifest.mode === 'extension') {
    archive.dispose();
    throw new Error('A dynamic artifact preview cannot launch a sibling runtime extension.');
  }
  if (nested?.ancestorDigests?.has(archive.digest)) {
    archive.dispose();
    throw new Error('A nested app cannot recursively embed an identical ancestor archive.');
  }
  if (nested?.stopped() || externalMountSignal?.aborted) {
    archive.dispose();
    throw new Error(nested?.stopped() ? NESTED_STOPPED : 'Container mount was aborted.');
  }
  const ancestorDigests = new Set<string>(nested?.ancestorDigests);
  ancestorDigests.add(archive.digest);
  const declaredPermissions = options.permissionsOverride ?? archive.permissions;
  // Nested, it is allowed what the app around it declared, of what it declares itself.
  const permissions = nested ? nestedPermissions(declaredPermissions, nested.outer) : declaredPermissions;
  const requestedCaps = options.permissionsOverride || nested
    ? inspectDeclaration(permissions).requested
    : archive.requestedCapabilities;
  const allowedCaps = new Set<Capability>(requestedCaps);
  // What of another document the app's page may hold (host-policy.ts): a frame of a site it
  // was allowed, only for an app that declares the network at all; and an app of its own,
  // down to the depth apps nest.
  const nestingDepth = nested?.depth ?? 0;
  const embeds: EmbedAllowance = {
    // Frames only where the host said so: a frame is a document of another site's in the
    // host's page, which a host that mounts an app as it did before is not given unasked.
    frames: options.frames === 'allow' && permissions.permissions?.net?.enabled === true,
    apps: options.nestedApps !== 'deny' && nestingDepth < MAX_NESTING_DEPTH,
  };
  /** Whether a login saved for the site may be filled into the app's own fields (host-policy.ts withholdSavedLogins). */
  const savedLogins = options.savedLogins === 'allow' && !nested;
  /** What this app's page and those of the apps nested in it hold between them: the tree's, made by the app the person opened. */
  const embedBudget: EmbedBudget = nested?.budget ?? newEmbedBudget();
  /** The apps nested in this one's page, from before each one's script starts. */
  const nestedControls = new Set<NestedControls>();
  /** The crypto.subtle of an app whose Worker has none of its own (subtle-calls.ts), with the page it was made for. */
  let pageSubtle: { patcher: HostDomPatcher; calls: Promise<import('./subtle-calls').SubtleCalls> } | null = null;
  const endPageSubtle = () => {
    void pageSubtle?.calls.then((calls) => calls.dispose(), () => undefined);
    pageSubtle = null;
  };
  let deviceBridge: ContainerDeviceBridge | null = options.deviceBridge ?? null;
  let deviceBridgeModPromise: Promise<typeof import('./device-bridge')> | null = null;
  const loadDeviceBridge = () => {
    if (!deviceBridgeModPromise) {
      deviceBridgeModPromise = import('./device-bridge').catch((err) => {
        deviceBridgeModPromise = null;
        throw err;
      });
    }
    return deviceBridgeModPromise;
  };

  // What is granted before the first script runs: everything the archive (or host override)
  // permits when preapproved, else only declared capabilities from initialGrantedCapabilities.
  let grantedCaps = new Set<Capability>(
    options.permissionMode === 'preapproved'
      ? requestedCaps
      : (options.initialGrantedCapabilities ?? []).filter((cap) => allowedCaps.has(cap))
  );
  let consentDenied = false;

  // Sibling proprietary ZIPP runtime extension path (lazy dynamic import: 0 bytes & 0 network
  // requests for normal Apache-2.0 `web` and `legacy-ui` containers).
  if (archive.manifest.mode === 'extension' && archive.manifest.applicationRuntime) {
    const extConfig = archive.manifest.applicationRuntime;
    const guestBytes = archive.readBytes(extConfig.entry);
    if (!guestBytes) {
      archive.dispose();
      throw new Error(`Extension runtime entry file "${extConfig.entry}" is missing from the archive.`);
    }
    const extFrameStyle = document.createElement('style');
    extFrameStyle.textContent = FRAME_BASE_CSS;
    const extFrameEl = document.createElement('div');
    extFrameEl.setAttribute('data-softn-frame', '');
    extFrameEl.style.cssText = 'display:flex!important;flex-direction:column!important;width:100%!important;height:100%!important;overflow:hidden!important';
    const extBoxEl = document.createElement('div');
    extBoxEl.setAttribute('data-softn-box', '');
    const extFrameless = options.extensionRuntime?.frameless === true;
    const extBoxOverflow =
      extFrameless && (extConfig.id === 'zipp-android' || extConfig.id === 'zipp-ios')
        ? 'hidden'
        : 'auto';
    extBoxEl.style.cssText = `position:relative!important;flex:1 1 auto!important;width:100%!important;height:100%!important;overflow:${extBoxOverflow}!important`;
    const extPageRoot = attachPageRoot(extBoxEl);
    if (extConfig.id === 'zipp-dotnet' || extFrameless) {
      const extHostStyle = document.createElement('style');
      extHostStyle.setAttribute('data-softn-extension-host-style', extConfig.id);
      const rules: string[] = [];
      if (extConfig.id === 'zipp-dotnet') {
        // Mirror zipp-dotnet's :root custom properties onto the Shadow DOM viewport host
        // because :root inside an adopted/linked stylesheet does not match inside ShadowRoot.
        rules.push(
          `[data-softn-extension-viewport="zipp-dotnet"] {` +
            `--bg:#0f172a;--surface:#1e293b;--border:#334155;--text:#f1f5f9;--muted:#94a3b8;` +
            `--accent:#3b82f6;--accent-hover:#2563eb;--warn:#d97706;--danger:#dc2626;` +
            `--wf-bg:#f0f2f5;--wf-text:#111827;--wf-border:#94a3b8;` +
            `}`
        );
      }
      if (extFrameless) {
        if (extConfig.id === 'zipp-dotnet') {
          rules.push(
            `[data-softn-extension-viewport="zipp-dotnet"] .winforms-stage {` +
              `background:transparent!important;border:none!important;border-radius:0!important;` +
              `padding:6px 4px 20px!important;min-height:0!important;box-shadow:none!important;` +
              `}` +
              `[data-softn-extension-viewport="zipp-dotnet"] .wf-window {` +
              `box-shadow:0 24px 56px rgba(0,0,0,0.34),0 0 0 1px rgba(148,163,184,0.28)!important;` +
              `}`
          );
        } else if (extConfig.id === 'zipp-android') {
          rules.push(
            `[data-softn-extension-viewport="zipp-android"] > div {` +
              `background:transparent!important;overflow:hidden!important;padding:0!important;` +
              `}` +
              `[data-softn-extension-viewport="zipp-android"] canvas {` +
              `width:100%!important;height:100%!important;border-radius:0!important;box-shadow:none!important;` +
              `}`
          );
        } else if (extConfig.id === 'zipp-ios') {
          rules.push(
            `[data-softn-extension-viewport="zipp-ios"] > div {` +
              `background:transparent!important;overflow:hidden!important;padding:0!important;` +
              `}` +
              `[data-softn-extension-viewport="zipp-ios"] zipp-ios {` +
              `display:block!important;width:100%!important;height:100%!important;` +
              `}`
          );
        }
      }
      extHostStyle.textContent = rules.join('\n');
      extPageRoot.appendChild(extHostStyle);
    }
    const extViewportEl = document.createElement('div');
    extViewportEl.setAttribute('data-softn-extension-viewport', extConfig.id);
    extViewportEl.style.cssText = 'width:100%;height:100%;position:relative';
    if (!savedLogins) withholdSavedLoginsIn(extViewportEl);
    extPageRoot.appendChild(extViewportEl);
    extFrameEl.appendChild(extBoxEl);
    const extBootAbort = new AbortController();
    const onExternalMountAbort = (): void => extBootAbort.abort();
    if (externalMountSignal) {
      if (externalMountSignal.aborted) extBootAbort.abort();
      else externalMountSignal.addEventListener('abort', onExternalMountAbort, { once: true });
    }
    const stillOwned = (): boolean => owns() && !extBootAbort.signal.aborted && !nested?.stopped();
    if (!stillOwned()) {
      externalMountSignal?.removeEventListener('abort', onExternalMountAbort);
      archive.dispose();
      throw new Error(nested?.stopped() ? NESTED_STOPPED : 'Container unmounted before extension runtime could start.');
    }
    shadowRoot.replaceChildren(extFrameStyle, extFrameEl);

    const [{ mountExtensionRuntimeSession }, { ExtensionRuntimeError }] = await Promise.all([
      import('./runtimes/manager'),
      import('./runtimes/types'),
    ]);
    if (!stillOwned()) {
      externalMountSignal?.removeEventListener('abort', onExternalMountAbort);
      archive.dispose();
      if (owns()) shadowRoot.replaceChildren();
      throw new Error(nested?.stopped() ? NESTED_STOPPED : 'Container unmounted while loading extension manager.');
    }

    const loadGuestFiles = (maxTotalBytes: number): Map<string, Uint8Array> => {
      const files = new Map<string, Uint8Array>();
      let total = 0;
      for (const fileName of archive.names()) {
        if (fileName === 'manifest.json' || fileName === 'permission.json') continue;
        if (/^(?:__softn_generated__\/)?private\//i.test(fileName)) continue;
        const b = archive.readBytes(fileName);
        if (!b) continue;
        total += b.byteLength;
        if (total > maxTotalBytes) {
          throw new ExtensionRuntimeError(
            'budget',
            `Extension bundle contents exceed maxGuestPackageBytes (${maxTotalBytes}).`,
            { runtimeId: extConfig.id }
          );
        }
        files.set(fileName, b);
      }
      return files;
    };

    let activeSession: ExtensionSessionHandle | null = null;
    let extBootPromise: Promise<ExtensionSessionHandle> | null = null;
    let extDisposed = false;
    let extDisposePromise: Promise<void> | null = null;
    const bootGrantedSnapshot = [...grantedCaps];
    const disposeExtension = (): Promise<void> => {
      if (extDisposePromise) return extDisposePromise;
      extDisposed = true;
      extBootAbort.abort();
      externalMountSignal?.removeEventListener('abort', onExternalMountAbort);
      extDisposePromise = (async () => {
        // Wait for any in-flight mountExtensionRuntimeSession() cleanup/settlement so Worker &
        // concurrency slots are truly released before disposeExtension() resolves.
        const inflight = extBootPromise;
        if (inflight) {
          const settled = await inflight.catch(() => null);
          if (settled && settled !== activeSession) {
            await settled.dispose().catch(() => undefined);
          }
        }
        if (activeSession) {
          await activeSession.dispose().catch(() => undefined);
          activeSession = null;
        }
        archive.dispose();
        if (owns()) shadowRoot.replaceChildren();
      })();
      return extDisposePromise;
    };
    const updateExtensionCaps = (caps: Capability[]): void => {
      const nextSet = new Set<string>(caps);
      grantedCaps = new Set(caps.filter((cap) => allowedCaps.has(cap)));
      if (activeSession) {
        if (activeSession.effectiveCapabilities.some((cap) => !nextSet.has(cap))) {
          void disposeExtension();
        }
      } else if (bootGrantedSnapshot.some((cap) => !nextSet.has(cap))) {
        extBootAbort.abort();
      }
    };
    // Adapters start active. Flash, Android and iOS implement lifecycle input in
    // adapter API v1. WinForms treats arbitrary inputs as control events.
    let requestedActive = true;
    let appliedActive = true;
    const setExtensionActive = (active: boolean): void => {
      requestedActive = active;
      if (!activeSession || extDisposed || active === appliedActive) return;
      if (!['zipp-flash', 'zipp-android', 'zipp-ios'].includes(activeSession.runtimeId)) return;
      appliedActive = active;
      void activeSession.dispatch({ type: active ? 'resume' : 'pause' }).catch(() => undefined);
    };
    nested?.attach({
      setGrantedCapabilities: updateExtensionCaps,
      setActive: setExtensionActive,
      dispose: disposeExtension,
    });

    let session: ExtensionSessionHandle;
    try {
      const pendingMount = mountExtensionRuntimeSession({
        appId,
        runtimeUrl,
        config: extConfig,
        guestBytes,
        loadGuestFiles,
        permissions,
        requestedCapabilities: requestedCaps,
        grantedCapabilities: bootGrantedSnapshot,
        persistStorage: options.persistStorage !== false && !nested,
        storagePrefix: options.storagePrefix,
        frameEl: extFrameEl,
        viewportEl: extViewportEl,
        hostOptions: options.extensionRuntime,
        signal: extBootAbort.signal,
        onStatus: options.onStatus,
        onConsole: options.onConsole,
        onError: options.onError,
        isStillOwned: stillOwned,
      });
      extBootPromise = pendingMount;
      session = await pendingMount;
    } catch (err) {
      extBootPromise = null;
      await disposeExtension();
      throw err;
    }
    extBootPromise = null;

    const capsRevokedDuringBoot = session.effectiveCapabilities.some(
      (cap) => !grantedCaps.has(cap as Capability)
    );
    if (!stillOwned() || extDisposed || capsRevokedDuringBoot) {
      await session.dispose().catch(() => undefined);
      await disposeExtension();
      throw new Error(
        capsRevokedDuringBoot
          ? 'Extension runtime capabilities were revoked during startup.'
          : nested?.stopped()
            ? NESTED_STOPPED
            : 'Container unmounted while extension runtime was starting.'
      );
    }
    activeSession = session;
    mountCompleted = true;
    externalMountSignal?.removeEventListener('abort', onExternalMountAbort);
    setExtensionActive(requestedActive);

    options.onStatus?.({
      phase: 'ready',
      message: `${session.entry.displayName || session.runtimeId} ready`,
      percent: 100,
      detail: `${session.runtimeId}@${session.runtimeVersion}`,
    });
    options.onReady?.({
      manifest: archive.manifest,
      engineTier: 'lite',
      capabilitiesRequested: requestedCaps,
    });

    return {
      manifest: archive.manifest,
      engineTier: 'lite',
      appId,
      shadowRoot: extPageRoot,
      frameRoot: shadowRoot,
      currentPath: `/${extConfig.entry}`,
      extensionSession: session,
      navigate: async () => undefined,
      listVirtualDirectory: (dir) => archive.listVirtualDirectory(dir),
      seedDatabase: async () => { throw new Error('Container SQLite bridge is not directly addressable in extension runtime mode'); },
      exportDatabase: async () => null,
      flushDatabase: async () => null,
      saveNow: async () => undefined,
      getDatabaseStatus: () => ({}),
      setGrantedCapabilities: updateExtensionCaps,
      setTheme: () => undefined,
      setActive: setExtensionActive,
      dispose() {
        void disposeExtension();
      },
    };
  }

  // Legacy v1 `.ui` path (0 bytes loaded unless `.ui` entry detected):
  // - If a host supplies an explicit `legacyUiBridge`, honor it verbatim.
  // - Otherwise compile `.ui` + `.logic` + `.xdb` natively in Rust/WASM (`crates/softn-wasm`)
  //   into standard HTML + CSS + ES modules and run directly inside the zero-React container!
  let legacyUiDiagnostics: string[] = [];
  if (archive.manifest.mode === 'legacy-ui') {
    if (options.legacyUiBridge) {
      const mountDiv = document.createElement('div');
      mountDiv.style.cssText = 'width:100%;height:100%';
      if (owns()) shadowRoot.appendChild(mountDiv);
      const { mountLegacyUiBundle } = await import('./compat/legacy-ui');
      if (mountAborted() || !owns()) {
        archive.dispose();
        if (rootOwners.get(shadowRoot) === owner) shadowRoot.replaceChildren();
        if (mountAborted()) throw new Error('Container mount was aborted.');
        return {
          manifest: archive.manifest,
          engineTier: 'lite',
          appId,
          shadowRoot,
          frameRoot: shadowRoot,
          currentPath: `/${archive.manifest.main}`,
          navigate: async () => undefined,
          listVirtualDirectory: () => [],
          seedDatabase: async () => { throw new Error('SQLite is unavailable in legacy-ui mode'); },
          exportDatabase: async () => null,
          flushDatabase: async () => null,
          saveNow: async () => undefined,
          getDatabaseStatus: () => ({}),
          setGrantedCapabilities: () => undefined,
          setTheme: () => undefined,
          setActive: () => undefined,
          dispose: () => undefined,
        };
      }
      const legacyHandle = await mountLegacyUiBundle(mountDiv, archive, runtimeUrl, options.legacyUiBridge);
      if (mountAborted() || !owns()) {
        legacyHandle.dispose();
        archive.dispose();
        if (rootOwners.get(shadowRoot) === owner) shadowRoot.replaceChildren();
        if (mountAborted()) throw new Error('Container mount was aborted.');
      }
      mountCompleted = true;
      if (owns()) {
        options.onReady?.({
          manifest: archive.manifest,
          engineTier: 'lite',
          capabilitiesRequested: requestedCaps,
        });
      }
      return {
        manifest: archive.manifest,
        engineTier: 'lite',
        appId,
        shadowRoot,
        frameRoot: shadowRoot,
        currentPath: `/${archive.manifest.main}`,
        navigate: async () => undefined,
        listVirtualDirectory: (dir) => archive.listVirtualDirectory(dir),
        seedDatabase: async () => { throw new Error('SQLite is unavailable in legacy-ui mode'); },
        exportDatabase: async () => null,
        flushDatabase: async () => null,
        saveNow: async () => undefined,
        getDatabaseStatus: () => ({}),
        setGrantedCapabilities: () => undefined,
        setTheme: () => undefined,
        setActive: () => undefined,
        dispose() {
          legacyHandle.dispose();
          archive.dispose();
          if (owns()) shadowRoot.replaceChildren();
        },
      };
    }
    const { compileLegacyUiToContainerSource } = await import('./compat/legacy-ui');
    const originalManifest = { ...archive.manifest };
    const originalDigest = archive.digest;
    let compiled;
    try {
      compiled = await compileLegacyUiToContainerSource(archive, runtimeUrl, options.initialPage);
    } catch (err) {
      archive.dispose();
      throw err;
    }
    archive.dispose();
    if (mountAborted()) {
      throw new Error('Container mount was aborted.');
    }
    archive = await ContainerArchive.open(compiled.source, undefined, originalDigest);
    if (mountAborted()) {
      archive.dispose();
      throw new Error('Container mount was aborted.');
    }
    compiledLegacyManifest = originalManifest;
    legacyUiDiagnostics = compiled.diagnostics;
  }

  // The frame, once for the mount: the bars above, the app's box below, and in the box the
  // root every page of the app is drawn in.
  const frameStyle = document.createElement('style');
  frameStyle.textContent = FRAME_BASE_CSS;
  const frameEl = document.createElement('div');
  frameEl.setAttribute('data-softn-frame', '');
  frameEl.style.cssText = FRAME_STYLE;
  const boxEl = document.createElement('div');
  boxEl.setAttribute('data-softn-box', '');
  boxEl.style.cssText = BOX_STYLE;
  const pageRoot = attachPageRoot(boxEl);
  frameEl.appendChild(boxEl);
  /** The bar asking whether to save a file the app made, while one is unanswered. */
  let saveEl: HTMLElement | null = null;
  /** What answers the app nested in this one whose file the bar is about, while it is unanswered. */
  let answerNestedSave: ((save: boolean) => void) | null = null;
  /** Dismisses whichever save confirmation bar (nested, download link, or `files.save_bytes`) is currently open. */
  let cancelActiveSave: (() => void) | null = null;
  /** Current active viewport and theme state for live `handle.setTheme(mode)` updates. */
  let currentViewportEl: HTMLElement | null = null;
  let currentUsesSoftnUiCss = false;
  let themeOverride: 'light' | 'dark' | 'auto' | undefined;
  let endMount: () => void = () => undefined;
  const mountEnded = new Promise<void>((resolve) => { endMount = resolve; });
  /** A question the host asks the person for this mount: open until it is answered, or the mount ends. */
  const askHost = <T>(answer: Promise<T>): Promise<T> => {
    void asking(Promise.race([answer, mountEnded]));
    return answer;
  };

  /**
   * A file an app nested in this one asks to save. The person is asked where this app's own
   * question is put: by the host, or in this mount's own frame, which for the app the person
   * opened is outside every app's box. Asked in the nested app's own frame, the bar sat in a
   * box this app styles and covers: made see-through under a button of this app's, a press on
   * the button was a yes to the file.
   */
  const askForNested = (request: SaveRequest): Promise<boolean> => {
    if (disposed || options.downloads === 'deny') return Promise.resolve(false);
    if (options.onSaveRequest) {
      const ask = options.onSaveRequest;
      return askHost(Promise.resolve().then(() => ask(request)))
        .then((yes) => yes === true && !disposed, () => false);
    }
    // One question at a time, this app's own among them.
    if (saveEl) return Promise.resolve(false);
    return new Promise<boolean>((resolve) => {
      const holder = document.createElement('div');
      holder.setAttribute('data-softn-container-save', '');
      holder.style.cssText = CONSENT_STYLE;
      const answer = (save: boolean): void => {
        if (answerNestedSave !== answer) return;
        answerNestedSave = null;
        holder.remove();
        if (saveEl === holder) saveEl = null;
        resolve(save && !disposed);
      };
      holder.attachShadow({ mode: 'closed' }).appendChild(
        renderSaveBar(hostLabel(archive.manifest.name) || 'This app', hostFileName(request.name), request.size, (save) => answer(save === true))
      );
      frameEl.insertBefore(holder, boxEl);
      asking(holder);
      saveEl = holder;
      answerNestedSave = answer;
    });
  };

  // Shared per-container lazy ExtensionRuntimeRegistry & hoisted Licence v1.0 prompt for
  // embedded extension apps (e.g. a SoftN web app arcade embedding `.swf`, `.exe`, `.apk`, `.ipa`,
  // or nested `.softn` extension archives). Zero code/network runs unless an extension is mounted.
  let sharedExtRegistryPromise: Promise<NonNullable<ExtensionHostOptions['registry']>> | null = null;
  const getSharedExtensionRegistry = (): Promise<NonNullable<ExtensionHostOptions['registry']>> => {
    if (options.extensionRuntime?.registry) return Promise.resolve(options.extensionRuntime.registry);
    if (!sharedExtRegistryPromise) {
      sharedExtRegistryPromise = import('./runtimes/registry').then(
        ({ ExtensionRuntimeRegistry }) =>
          new ExtensionRuntimeRegistry({
            runtimeUrl,
            catalogueUrl: options.extensionRuntime?.catalogueUrl,
            allowedOrigin: options.extensionRuntime?.allowedOrigin,
          })
      );
    }
    return sharedExtRegistryPromise;
  };
  const lazySharedExtensionRegistry: NonNullable<ExtensionHostOptions['registry']> = {
    async resolve(id, requestedVersion) {
      return (await getSharedExtensionRegistry()).resolve(id, requestedVersion);
    },
    async loadAdapter(id) {
      return (await getSharedExtensionRegistry()).loadAdapter(id);
    },
    async loadAdapterFromResolved(resolved) {
      const reg = await getSharedExtensionRegistry();
      return reg.loadAdapterFromResolved
        ? reg.loadAdapterFromResolved(resolved)
        : reg.loadAdapter(resolved.entry.runtimeId);
    },
  };
  interface PendingNestedPrompt {
    promise: Promise<ExtensionLicenseAcceptanceRecord | boolean | null>;
    waiters: number;
    abort: () => void;
    isAborted: () => boolean;
  }
  const pendingNestedLicensePrompts = new Map<string, PendingNestedPrompt>();
  let nestedLicenseAbort = new AbortController();
  let nestedLicenseQueue: Promise<void> = Promise.resolve();
  const resetNestedLicensePrompts = (): void => {
    nestedLicenseAbort.abort();
    nestedLicenseAbort = new AbortController();
    for (const entry of pendingNestedLicensePrompts.values()) {
      entry.abort();
    }
    pendingNestedLicensePrompts.clear();
  };
  const notifiedNestedAcceptances = new WeakSet<ExtensionLicenseAcceptanceRecord>();
  const notifyNestedLicenseAccepted = (rec: ExtensionLicenseAcceptanceRecord): void => {
    if (notifiedNestedAcceptances.has(rec)) return;
    notifiedNestedAcceptances.add(rec);
    options.extensionRuntime?.onLicenseAccepted?.(rec);
  };
  const askLicenseForNested = (
    request: ExtensionLicensePromptRequest
  ): Promise<ExtensionLicenseAcceptanceRecord | boolean | null> => {
    if (disposed || !owns() || request.signal?.aborted) return Promise.resolve(null);
    const key = `${request.runtimeId}@${request.licenseVersion}:${request.licenseSha256 ?? ''}:${request.hostKind}:${request.usageMode}`;
    let shared = pendingNestedLicensePrompts.get(key);
    if (shared && shared.isAborted()) {
      pendingNestedLicensePrompts.delete(key);
      shared = undefined;
    }
    if (!shared) {
      const batchSignal = nestedLicenseAbort.signal;
      const itemAbort = new AbortController();
      const onBatchAbort = (): void => itemAbort.abort();
      if (batchSignal.aborted) itemAbort.abort();
      else batchSignal.addEventListener('abort', onBatchAbort, { once: true });

      const prevQueue = nestedLicenseQueue;
      let releaseQueue!: () => void;
      nestedLicenseQueue = new Promise<void>((resolve) => {
        releaseQueue = resolve;
      });

      const entryRef: PendingNestedPrompt = {
        promise: Promise.resolve(null),
        waiters: 0,
        abort: () => itemAbort.abort(),
        isAborted: () => itemAbort.signal.aborted,
      };
      entryRef.promise = (async () => {
        try {
          await prevQueue;
          if (disposed || !owns() || batchSignal.aborted || itemAbort.signal.aborted) return null;
          const hostAsk = options.extensionRuntime?.onRequestLicenseAcceptance;
          if (hostAsk) {
            const res = await askHost(Promise.resolve(hostAsk({ ...request, signal: itemAbort.signal })));
            if (res === true) {
              const { createExtensionLicenseAcceptanceRecord } = await import('./runtimes/licensing');
              return createExtensionLicenseAcceptanceRecord({
                runtimeId: request.runtimeId,
                runtimeVersion: request.runtimeVersion,
                hostKind: request.hostKind,
                licenseVersion: request.licenseVersion,
                licenseSha256: request.licenseSha256,
                usageMode: request.usageMode,
              });
            }
            return res;
          }
          const { promptExtensionLicenseAcceptance } = await import('./runtimes/licensing');
          if (disposed || !owns() || batchSignal.aborted || itemAbort.signal.aborted) return null;
          return await askHost(promptExtensionLicenseAcceptance(document, frameEl, {
            request,
            signal: itemAbort.signal,
          }));
        } catch {
          return null;
        } finally {
          batchSignal.removeEventListener('abort', onBatchAbort);
          if (pendingNestedLicensePrompts.get(key) === entryRef) {
            pendingNestedLicensePrompts.delete(key);
          }
          releaseQueue();
        }
      })();
      shared = entryRef;
      pendingNestedLicensePrompts.set(key, shared);
    }
    const active = shared;
    active.waiters += 1;
    const waiterSignal = request.signal;
    return new Promise<ExtensionLicenseAcceptanceRecord | boolean | null>((resolve) => {
      let done = false;
      const onWaiterAbort = (): void => {
        if (done) return;
        done = true;
        active.waiters = Math.max(0, active.waiters - 1);
        if (active.waiters === 0) {
          if (pendingNestedLicensePrompts.get(key) === active) {
            pendingNestedLicensePrompts.delete(key);
          }
          active.abort();
        }
        resolve(null);
      };
      waiterSignal?.addEventListener('abort', onWaiterAbort, { once: true });
      active.promise.then(
        (res) => {
          if (done) return;
          done = true;
          waiterSignal?.removeEventListener('abort', onWaiterAbort);
          resolve(res);
        },
        () => {
          if (done) return;
          done = true;
          waiterSignal?.removeEventListener('abort', onWaiterAbort);
          resolve(null);
        }
      );
    });
  };

  let disposed = false;
  let currentPatcher: HostDomPatcher | null = null;
  /** Where the app's pages are shown, one after another, under the same hands. */
  const place = new AppPlace(options.wholePage === true && !nested);
  let currentTransport: WorkerTransport | null = null;
  let threeHost: SplitRealmSceneHost | null = null;
  let threeHostPromise: Promise<SplitRealmSceneHost | null> | null = null;
  // An app nested in another keeps nothing between visits: what it stores lasts as long as
  // the page does (nestedLimits).
  const persistStorage = !agent && options.persistStorage !== false && !nested;
  const storage = persistStorage ? options.storage ?? browserStorage() : undefined;
  let cachedPersistedBytes: number | null = null;
  /** The app's records (`softn:db`) its Worker has been handed or has kept, by collection. */
  const seenRecords = new Map<string, SeenRecords>();
  const noteSeenRecords = (collection: string, records: unknown[]): void => {
    if (!Array.isArray(records)) return;
    const seen = seenRecords.get(collection) ?? new Map<string, string | null>();
    for (const record of records) {
      const id = recordId(record);
      if (id !== null) seen.set(id, recordStamp(record));
    }
    seenRecords.set(collection, seen);
  };
  /** Tell the Worker what is kept of the app's records that it does not have, and what is no longer kept. */
  const hearRecords = (): void => {
    let kept: Record<string, unknown>;
    try {
      const raw = storage?.getItem(`${storageBase}db`);
      kept = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
    } catch {
      return;
    }
    if (!kept || typeof kept !== 'object' || Array.isArray(kept)) return;
    const collections: Record<string, { records: unknown[]; removed: Array<[string, string]> }> = Object.create(null);
    for (const name of new Set([...seenRecords.keys(), ...Object.keys(kept)])) {
      const rows = Object.hasOwn(kept, name) && Array.isArray(kept[name]) ? (kept[name] as unknown[]) : [];
      const seen = seenRecords.get(name);
      const records = rows.filter((row) => recordId(row) !== null && seen?.get(recordId(row)!) !== recordStamp(row));
      const here = new Set(rows.map(recordId));
      const removed = [...(seen ?? [])].filter((entry): entry is [string, string] => entry[1] !== null && !here.has(entry[0]));
      if (records.length === 0 && removed.length === 0) continue;
      noteSeenRecords(name, records);
      for (const [id] of removed) seen!.set(id, null);
      collections[name] = { records, removed };
    }
    if (Object.keys(collections).length > 0) currentTransport?.post({ type: 'db-changed', collections });
  };
  /** Keep what the Worker wrote to a collection: `changed` is the record it created, changed or removed. */
  const keepRecords = (collection: string, records: unknown[], changed: string): boolean => {
    let others = false;
    const kept = savePersistedDbCollection(
      storageBase,
      collection,
      records,
      limits.storageQuotaBytes - persistedStorageBytes(storageBase, storage) - persistedIdbBytes(storageBase, storage),
      storage,
      (there) => {
        const merged = mergeRecords(there, records, changed, seenRecords.get(collection));
        others = merged !== records;
        return merged;
      }
    );
    if (!kept) return false;
    noteSeenRecords(collection, records);
    if (Array.isArray(records) && !records.some((record) => recordId(record) === changed)) seenRecords.get(collection)?.delete(changed);
    if (others) hearRecords();
    tellNeighbours(storageBase, heard, [`${storageBase}db`]);
    return true;
  };
  // What another tab keeps for the same app, told to its Worker as it happens: each tab reads
  // what the other kept before it writes over it. (Each kept the stores it had read when it
  // started, so the same app open in two tabs wrote the other's records away.)
  // A key of the app's that another tab, or another of the same app in this page, changed.
  const heard = (key: string) => {
    if (disposed || !key.startsWith(storageBase) || !storage) return;
    cachedPersistedBytes = null;
    const rest = key.slice(storageBase.length);
    if (rest === 'db') {
      hearRecords();
      return;
    }
    // What is kept there now: the event's own value may be older than what this tab kept
    // since, and handed on, this tab's view went back to it.
    let value: string | null;
    try {
      value = storage.getItem(key);
    } catch {
      return;
    }
    if (rest.startsWith('ls:')) {
      const k = rest.slice(3);
      const prevVal = Object.prototype.hasOwnProperty.call(liveSession.localStorage, k) ? liveSession.localStorage[k] : null;
      if (prevVal !== null) liveLocalStorageBytes -= (k.length + prevVal.length) * 2;
      if (value === null) delete liveSession.localStorage[k];
      else {
        liveSession.localStorage[k] = value;
        liveLocalStorageBytes += (k.length + value.length) * 2;
      }
      currentTransport?.post({ type: 'storage-changed', area: 'ls', key: k, value });
    } else if (rest.startsWith('idb:')) {
      currentTransport?.post({ type: 'storage-changed', area: 'idb', key: rest.slice(4), value });
    }
  };
  const onStorage = (event: StorageEvent) => {
    if (disposed || !storage) return;
    try {
      if (event.storageArea !== storage) return;
    } catch {
      return;
    }
    if (event.key === null) {
      // The whole of it cleared (another tab's localStorage.clear()): every key the app had is
      // read again, and told as gone. Not heard, the app went on with what was there before,
      // and wrote it back.
      for (const key of Object.keys(liveSession.localStorage)) heard(`${storageBase}ls:${key}`);
      heard(`${storageBase}db`);
      return;
    }
    if (typeof event.key !== 'string') return;
    heard(event.key);
  };
  if (persistStorage && typeof window !== 'undefined') window.addEventListener('storage', onStorage);
  if (persistStorage) {
    const mounted = mountedByStorage.get(storageBase) ?? new Set<(key: string) => void>();
    mounted.add(heard);
    mountedByStorage.set(storageBase, mounted);
  }
  // The app's IndexedDB databases (idb-backing.ts): kept in the page's IndexedDB, or without
  // one in its localStorage; read when a session starts.
  let idbBacking: IdbBacking | null = null;
  /** What is kept of them, as this page last read or wrote it. */
  const idbParts = new Map<string, string>();
  /** Incremental UTF-16 byte count of `idbParts` so quota checks stay O(changes.size). */
  let idbPartsBytes = 0;
  /** How often each part was written here or read again: a part told by another tab is not taken in over a newer one of this tab's. */
  const idbPartTurns = new Map<string, number>();
  const turnOfPart = (name: string) => idbPartTurns.get(name) ?? 0;
  const setIdbPart = (name: string, value: string | null) => {
    const prev = idbParts.get(name);
    if (prev !== undefined) idbPartsBytes -= partBytes(name, prev);
    if (value === null) idbParts.delete(name);
    else {
      idbParts.set(name, value);
      idbPartsBytes += partBytes(name, value);
    }
    idbPartTurns.set(name, turnOfPart(name) + 1);
  };
  /** The databases this tab holds for the app's side (a lock across the site's tabs), each let go of by its function. */
  const idbHolds = new Map<string, () => void>();
  /** Waiters coalesced onto an already in-flight `navigator.locks.request` / `holdByLease` for the same DB name. */
  const idbHoldWaiters = new Map<string, Array<() => Promise<boolean>>>();
  /** Those held by a lease (no locks in this browser): what a write under it checks is still this tab's. */
  const idbFences = new Map<string, LeaseFence>();
  /** Holds asked for and not given yet (scoped per page session via `idbHoldEpoch`). */
  let idbHoldsAsked = 0;
  let idbHoldEpoch = 0;
  /** What is being kept, in order: a database is let go of once what was written while it was held is kept. */
  let idbWriting: Promise<unknown> = Promise.resolve();
  /** Tells the same app in other tabs, and elsewhere in this page, which parts were kept. */
  let idbChannel: BroadcastChannel | null = null;
  let idbInitPromise: Promise<IdbBacking | null> | null = null;
  const ensureIdbBacking = (): Promise<IdbBacking | null> => {
    if (!persistStorage || disposed) return Promise.resolve(null);
    if (idbBacking) return Promise.resolve(idbBacking);
    if (!idbInitPromise) {
      idbInitPromise = (async () => {
        const backing = (await indexedDbBacking(storageBase)) ?? localStorageBacking(storageBase, storage);
        if (disposed) return null;
        idbBacking = backing;
        try {
          const kept = await backing.loadAll();
          if (disposed) return null;
          idbParts.clear();
          idbPartsBytes = 0;
          for (const [name, value] of kept) setIdbPart(name, value);
        } catch {
          // Not read: start with empty cache.
        }
        if (disposed) return null;
        if (backing.kind === 'indexeddb' && !idbChannel && typeof BroadcastChannel === 'function') {
          idbChannel = new BroadcastChannel(`softn-idb:${storageBase}`);
          idbChannel.onmessage = (event: MessageEvent) => idbToldElsewhere((event.data as { names?: unknown } | null)?.names);
        }
        return backing;
      })();
    }
    return idbInitPromise;
  };
  /** Keep a batch of parts; true once kept, false when the page's storage refused (its answers come in the batches' order). */
  const writeLocalStorageParts = (changes: Map<string, string | null>): boolean => {
    cachedPersistedBytes = null;
    // Held to the one quota with the rest the app keeps, all of it or none: a part refused
    // puts back what the others were (kept a part at a time, half a transaction could be).
    // Told to the same app elsewhere in this page.
    const before = new Map<string, string | null>();
    for (const name of changes.keys()) {
      try {
        before.set(name, storage ? storage.getItem(`${storageBase}idb:${name}`) : null);
      } catch {
        before.set(name, null);
      }
    }
    let refused = false;
    for (const [name, value] of changes) {
      if (!savePersistedIdb(storageBase, name, value, limits.storageQuotaBytes, storage)) {
        refused = true;
        break;
      }
    }
    if (refused) {
      for (const [name, value] of before) {
        try {
          if (!storage) break;
          if (value === null) storage.removeItem(`${storageBase}idb:${name}`);
          else storage.setItem(`${storageBase}idb:${name}`, value);
        } catch {
          // What was there fitted before; nothing more to do.
        }
      }
      storageKept(false);
      return false;
    }
    for (const [name, value] of changes) setIdbPart(name, value);
    tellNeighbours(storageBase, heard, [...changes.keys()].map((name) => `${storageBase}idb:${name}`));
    return true;
  };
  const writeIndexedDbParts = async (backing: IdbBacking, changes: Map<string, string | null>): Promise<boolean> => {
    let bytes = idbPartsBytes;
    for (const [name, value] of changes) {
      const prev = idbParts.get(name);
      if (prev !== undefined) bytes -= partBytes(name, prev);
      if (value !== null) bytes += partBytes(name, value);
    }
    if (bytes > limits.idbQuotaBytes) {
      storageKept(false);
      return false;
    }
    const previous = new Map<string, string | null>();
    for (const name of changes.keys()) previous.set(name, idbParts.get(name) ?? null);
    for (const [name, value] of changes) setIdbPart(name, value);
    // Under a lease, the write checks the lease is this tab's still, in its own transaction.
    const fences: LeaseFence[] = [];
    for (const database of new Set([...changes.keys()].map((name) => databaseOfPart(name) ?? ''))) {
      const fence = idbFences.get(database);
      if (fence) fences.push(fence);
    }
    const kept = await backing.write(changes, fences);
    if (!kept) for (const [name, value] of previous) setIdbPart(name, value);
    storageKept(kept);
    if (kept) idbChannel?.postMessage({ names: [...changes.keys()] });
    return kept;
  };
  const keepIdbParts = (parts: Record<string, string | null>): Promise<boolean> => {
    if (!parts || typeof parts !== 'object') return Promise.resolve(true);
    const changes = new Map<string, string | null>();
    for (const [name, value] of Object.entries(parts)) {
      if (name.length > 1024 || (value !== null && typeof value !== 'string')) continue;
      changes.set(name, value);
    }
    if (changes.size === 0) return Promise.resolve(true);
    if (idbBacking?.kind === 'localStorage') {
      return Promise.resolve(writeLocalStorageParts(changes));
    }
    if (!persistStorage) {
      // Kept here for as long as the mount, for the app's next page (loadInitialIdb), held to the
      // same quota, whole or not at all. (Kept nowhere, each page of a preview or a nested app
      // found its databases gone.)
      let bytes = idbPartsBytes;
      for (const [name, value] of changes) {
        const prev = idbParts.get(name);
        if (prev !== undefined) bytes -= partBytes(name, prev);
        if (value !== null) bytes += partBytes(name, value);
      }
      if (bytes > limits.idbQuotaBytes) return Promise.resolve(false);
      for (const [name, value] of changes) setIdbPart(name, value);
      return Promise.resolve(true);
    }
    // Held to the app's IndexedDB quota as a whole, and kept together (a transaction whole or
    // not at all), after what is being kept before it.
    const done = idbWriting.then(async () => {
      const backing = idbBacking ?? (await ensureIdbBacking());
      if (!backing) return true;
      if (disposed) return false;
      if (backing.kind === 'localStorage') return writeLocalStorageParts(changes);
      return writeIndexedDbParts(backing, changes);
    });
    idbWriting = done.catch(() => false);
    return done.catch(() => false);
  };
  // The app's side is to write to a database: this tab holds it (across the site's tabs, where
  // the browser can say so), and tells the app's side what other tabs kept in it first.
  const holdIdb = (id: number, name: string) => {
    const backing = idbBacking;
    // The session that asked: a session started again since asks with ids of its own.
    const asker = currentTransport;
    const give = async (): Promise<boolean> => {
      const parts: Record<string, string | null> = {};
      if (backing && typeof name === 'string') {
        try {
          // What this page wrote is kept first: read before, a part would be read as it was.
          await idbWriting.catch(() => undefined);
          const prefixes = partPrefixes(name);
          const fresh = await backing.read(prefixes);
          for (const [part, value] of fresh) if (idbParts.get(part) !== value) parts[part] = value;
          for (const part of idbParts.keys()) if (prefixes.some((p) => part.startsWith(p)) && !fresh.has(part)) parts[part] = null;
          for (const [part, value] of Object.entries(parts)) setIdbPart(part, value);
        } catch {
          // Not read: the app's side goes on from what it has.
        }
      }
      if (disposed || !asker || currentTransport !== asker) return false;
      asker.post({ type: 'idb-held', id, parts });
      return true;
    };
    const locks = typeof navigator !== 'undefined' ? (navigator as Navigator & { locks?: LockManager }).locks : undefined;
    // A name of a database's length, and as many as an app has use for: past either (the app's
    // code may ask for anything), given without holding anything across tabs.
    if (!backing || backing.kind !== 'indexeddb' || typeof name !== 'string' || name.length > 1024 || idbHolds.size + idbHoldsAsked >= MAX_IDB_HOLDS) {
      void give();
      return;
    }
    // If this container already holds an exclusive cross-tab lock/lease for `name`, do NOT
    // re-enter `navigator.locks.request` for the same exclusive lock name (which would deadlock
    // permanently waiting on itself); simply reuse the active hold and refresh parts.
    if (idbHolds.has(name)) {
      void give();
      return;
    }
    // If another `idb-hold` for `name` is already awaiting `navigator.locks.request` / `holdByLease`,
    // coalesce onto that single exclusive lock acquisition to prevent self-deadlock.
    const inflightWaiters = idbHoldWaiters.get(name);
    if (inflightWaiters) {
      inflightWaiters.push(give);
      return;
    }
    const waiters: Array<() => Promise<boolean>> = [give];
    idbHoldWaiters.set(name, waiters);
    const flushWaiters = async (): Promise<boolean> => {
      if (idbHoldWaiters.get(name) === waiters) idbHoldWaiters.delete(name);
      let anyTold = false;
      for (const w of waiters.splice(0)) {
        try {
          if (await w()) anyTold = true;
        } catch {
          // Ignore stale waiter
        }
      }
      return anyTold;
    };
    const holdEpoch = idbHoldEpoch;
    idbHoldsAsked++;
    let asking = true;
    const answered = () => {
      if (!asking) return;
      asking = false;
      if (idbHoldEpoch === holdEpoch && idbHoldsAsked > 0) idbHoldsAsked--;
    };
    const registerHold = (release: () => void) => {
      const existing = idbHolds.get(name);
      if (existing && existing !== release) {
        idbHolds.delete(name);
        void idbWriting.then(existing, existing);
      }
      idbHolds.set(name, release);
    };
    if (!locks || typeof locks.request !== 'function') {
      // No locks in this browser: a lease in the page's IndexedDB holds it instead.
      void holdByLease(storageBase, name, () => disposed || currentTransport !== asker)
        .then((lease) => {
          answered();
          if (!lease) {
            if (idbHoldWaiters.get(name) === waiters) idbHoldWaiters.delete(name);
            return;
          }
          const release = () => {
            if (idbFences.get(name) === lease.fence) idbFences.delete(name);
            lease.release();
          };
          registerHold(release);
          idbFences.set(name, lease.fence);
          return flushWaiters().then((told) => {
            if (!told && idbHolds.get(name) === release) releaseIdb(name);
          });
        })
        .catch(() => {
          answered();
          void flushWaiters();
        });
      return;
    }
    let given = false;
    locks
      .request(
        `softn-idb:${JSON.stringify([storageBase, name])}`,
        () =>
          new Promise<void>((release) => {
            given = true;
            answered();
            if (disposed || currentTransport !== asker) {
              if (idbHoldWaiters.get(name) === waiters) idbHoldWaiters.delete(name);
              release();
              return;
            }
            registerHold(release);
            void flushWaiters().then((told) => {
              // Asked for by a session that is gone: let go of at once.
              if (!told && idbHolds.get(name) === release) releaseIdb(name);
            });
          })
      )
      .catch(() => {
        answered();
        // The browser would not hold it: the app's side goes on without.
        if (!given) void flushWaiters();
      });
  };
  const releaseIdb = (name: string) => {
    const release = idbHolds.get(name);
    if (!release) return;
    idbHolds.delete(name);
    // Once what was written while it was held is kept.
    void idbWriting.then(release, release);
  };
  // Parts another tab (or the same app elsewhere in this page) kept: read, and told to the
  // app's side. Not those of a database this tab holds, which it read when it was given it.
  // One read at a time, and what is told meanwhile in the one after it. (Two reads at once: the
  // first one's answer counted as newer than the second's, which was not taken in, and this tab
  // went on without the last thing the other had written.)
  let idbTold: Set<string> | null = null;
  let idbToldAll = false;
  let idbReadingTold: Promise<void> = Promise.resolve();
  const idbToldElsewhere = (names: unknown) => {
    const backing = idbBacking;
    if (!backing || disposed || !Array.isArray(names)) return;
    const told = names.length > 4096
      ? null
      : names.filter((n): n is string => typeof n === 'string' && n.length <= 1024 && !idbHolds.has(databaseOfPart(n) ?? ''));
    if (told?.length === 0) return;
    const next = idbTold ?? new Set<string>();
    if (told) for (const name of told) next.add(name);
    if (!told || next.size > 4096) idbToldAll = true;
    if (idbTold) return;
    idbTold = next;
    let overCap = false;
    let asked: string[] = [];
    let turns = new Map<string, number>();
    idbReadingTold = idbReadingTold
      // After what this page is writing: read before, a part it wrote would be read as it was.
      .then(() => idbWriting.catch(() => undefined))
      .then(() => {
        overCap = idbToldAll;
        asked = overCap ? [] : [...next];
        idbTold = null;
        idbToldAll = false;
        turns = new Map((overCap ? [...idbParts.keys()] : asked).map((n) => [n, turnOfPart(n)]));
        return overCap ? backing.loadAll() : backing.read(asked);
      })
      .then((fresh) => {
        if (disposed) return;
        // Told together, taken in together: a commit of the other tab's is never seen half done
        // (one part a turn, a read between two of them read a page with a list of pages before it).
        const parts: Record<string, string | null> = {};
        let any = false;
        const keysToCheck = overCap
          ? new Set<string>([...idbParts.keys(), ...fresh.keys()])
          : asked;
        for (const name of keysToCheck) {
          // Written or read again here since it was asked for: what is here is newer.
          const expectedTurn = turns.get(name) ?? 0;
          if (turnOfPart(name) !== expectedTurn || idbHolds.has(databaseOfPart(name) ?? '')) continue;
          const value = fresh.get(name) ?? null;
          if ((idbParts.get(name) ?? null) === value) continue;
          setIdbPart(name, value);
          parts[name] = value;
          any = true;
        }
        if (any) currentTransport?.post({ type: 'idb-changed', parts });
      })
      .catch(() => {
        // Not read: told again by the next write.
      });
  };
  let rafHandle: number | ReturnType<typeof setTimeout> | null = null;
  let rafInFlight = false;
  let rafWantedWhileInFlight = false;
  // The person's moves, merged while the script answers one: each pointer's latest waits. What
  // a pointer does as it crosses an element (over, out, enter, leave) is that element's own, as
  // a press is, and is told as it happens: merged by kind alone, one element's mouseleave took
  // the place of another's, which then stayed hovered for good.
  const COALESCE_MOVE_EVENTS = new Set(['pointermove', 'mousemove', 'touchmove']);
  interface PendingCoalescedEvent {
    nodeId: number;
    eventType: string;
    props: Record<string, unknown>;
    syncChanges: unknown[];
  }
  /** By kind and pointer: one finger's moves never stand in for another's. */
  const inFlightCoalesced = new Map<string, number>();
  /** In the order of their latest move: told in that order, before anything that came after them. */
  const pendingCoalesced = new Map<string, PendingCoalescedEvent>();
  let wheelInFlightTurnId: number | null = null;
  let pendingWheel: PendingCoalescedEvent | null = null;
  let activeTier: ZippEngineTier = 'lite';
  let turnSeq = 1;
  const pendingWatchdogs = new Map<number, ReturnType<typeof setTimeout>>();
  let rafWatchdog: ReturnType<typeof setTimeout> | null = null;
  let initWatchdog: ReturnType<typeof setTimeout> | null = null;
  let onSessionStopped: ((reason: string) => void) | null = null;
  /** What waits for the script's answer to an event it was handed, by the event's turn. */
  const pendingAnswers = new Map<number, (eventBits: number) => void>();

  const clearRafWatchdog = () => {
    if (rafWatchdog !== null) {
      clearTimeout(rafWatchdog);
      rafWatchdog = null;
    }
  };
  const clearInitWatchdog = () => {
    if (initWatchdog !== null) {
      clearTimeout(initWatchdog);
      initWatchdog = null;
    }
  };

  const clearRaf = () => {
    rafInFlight = false;
    rafWantedWhileInFlight = false;
    clearRafWatchdog();
    if (rafHandle !== null) {
      if (typeof cancelAnimationFrame === 'function' && typeof rafHandle === 'number') {
        cancelAnimationFrame(rafHandle);
      } else {
        clearTimeout(rafHandle as ReturnType<typeof setTimeout>);
      }
      rafHandle = null;
    }
  };

  // The host says the app is not on screen (`setActive(false)`: a tab behind another): no
  // frame is asked for and the Worker holds the app's timers until it is shown again. A
  // frame the app wanted meanwhile is remembered and asked for then.
  let paused = false;
  let frameOwed = false;

  const scheduleNextRaf = () => {
    if (agent?.mode === 'headless') return;
    if (paused) {
      frameOwed = true;
      return;
    }
    if (rafInFlight) {
      rafWantedWhileInFlight = true;
      return;
    }
    if (rafHandle !== null || disposed) return;
    const step = (ts: number) => {
      rafHandle = null;
      if (!disposed) {
        rafInFlight = true;
        rafWantedWhileInFlight = false;
        clearRafWatchdog();
        if (useWorkerIsolation) {
          rafWatchdog = setTimeout(() => {
            rafWatchdog = null;
            currentTransport?.terminate();
            options.onError?.(
              new Error(`Container terminated: animation frame exceeded ${limits.turnTimeoutMs}ms time limit`)
            );
            onSessionStopped?.(
              `its script took more than ${Math.round(limits.turnTimeoutMs / 1000)} seconds to finish an animation frame.`
            );
          }, limits.turnTimeoutMs);
        }
        currentPatcher?.measureNow();
        currentTransport?.post({ type: 'raf', timestamp: ts });
      }
    };
    if (typeof requestAnimationFrame === 'function') {
      rafHandle = requestAnimationFrame(step);
    } else {
      rafHandle = setTimeout(() => step(performance.now()), 16);
    }
  };

  const backendSockets = new Map<string, BackendWsHandle>();
  const artifactRegistry = new ContainerArtifactRegistry({ maxArtifactBytes: limits.maxBundleBytes });
  const activePreviews = new Map<
    string,
    {
      handle: SoftNContainerHandle;
      artifactId: string;
      box: HTMLElement;
      target: HTMLElement;
      dispose: () => void;
    }
  >();
  let previewSeq = 1;
  let pendingPreviews = 0;
  let offerAsked = false;
  const pendingPreviewByTarget = new WeakMap<HTMLElement, { cancel: () => void }>();
  const pickedFiles = new Map<string, HostPickedFile>();
  let pickedFileSeq = 1;
  const fileWriters = new Map<
    string,
    { name: string; type: string; chunks: Uint8Array[]; totalBytes: number; maxBytes: number }
  >();
  let fileWriterSeq = 1;
  const workspaceSqliteHandles = new Set<number>();
  /** The SQLite workspaces (by name) and temporary databases (by handle) the page made, and where. */
  const pageSqlite = new Map<string | number, LocalBackendTransport>();
  /** They end with the page that made them: left open, an app was refused one some pages later. */
  const endSqlite = (id: string | number, transport: LocalBackendTransport) =>
    void transport.sqliteOp(typeof id === 'string' ? 'workspace_dispose' : 'dispose', [id]).catch(() => undefined);
  const endPageSqlite = () => {
    for (const [id, transport] of pageSqlite) endSqlite(id, transport);
    pageSqlite.clear();
    workspaceSqliteHandles.clear();
  };
  let viewportResizeObserver: ResizeObserver | null = null;
  /** Ends what an app that reads its elements' computed style is told of the page (page-facts.ts). */
  let stopFacts: (() => void) | null = null;
  let pageCanvas: PageCanvas | null = null;
  let hostFontStyleEl: HTMLStyleElement | null = null;
  const dynamicFontSheets = new Map<Element, string>();
  /** Reads the shown page's own stylesheets again once the network is allowed (loadPage). */
  let restylePageForNet: (() => void) | null = null;

  const disposeAllPreviews = () => {
    for (const preview of [...activePreviews.values()]) {
      try {
        preview.dispose();
      } catch {
        // Ignore
      }
    }
    activePreviews.clear();
  };

  let currentPageEntryPath = archive.manifest.main;
  // What plays the app's sounds: fetched once the app is on screen, or with the first sound before that.
  let audioHost: HostAudioController | null = null;
  let audioLoading: Promise<HostAudioController> | null = null;
  // The app's WebAssembly modules (softn.wasm), of the page on screen: another page starts with none.
  let wasmHost: WebAppWasm | null = null;
  let wasmStops = 0;
  const loadWasm = async (): Promise<WebAppWasm> => {
    if (wasmHost) return wasmHost;
    const stops = wasmStops;
    const mod = await import('./wasm-apps');
    if (disposed || stops !== wasmStops) throw new Error('The app has closed');
    // A level of a game has files of its own, and those of the game around it.
    return (wasmHost ??= new mod.WebAppWasm((path) => levelArchive?.readFrontendBytes(path) ?? archive.readFrontendBytes(path), embedBudget.wasm));
  };
  const stopWasm = (): void => {
    wasmStops++;
    wasmHost?.dispose();
    wasmHost = null;
  };
  const loadAudio = (): Promise<HostAudioController> =>
    (audioLoading ??= import('./audio-host').then(
      ({ HostAudioController: Player }) => {
        audioHost = new Player({
          resolveVfsBlobUrl: (relPath: string) =>
            archive.getBlobUrl(relPath, currentPageEntryPath) ?? archive.getBlobUrl(relPath),
          resolveRuntimeBlobUrl: (blobId: string) => archive.getRuntimeBlobUrl(blobId),
          checkExternalUrl: (rawUrl: string) => {
            if (targetsEmbeddingHost(rawUrl)) {
              return { allowed: false, reason: 'Host-origin audio URL is not permitted' };
            }
            if (!isExternalUrlAllowed(rawUrl, permissions.permissions?.net, grantedCaps.has('net'))) {
              return { allowed: false, reason: 'Remote audio blocked by sandbox policy' };
            }
            return { allowed: true, normalizedUrl: rawUrl };
          },
          graph: {
            tell: (news) => currentPatcher?.tellApp('softn:sound', news),
            keep: (id, channels) => currentTransport?.post({ type: 'sound-samples', id, channels }, channels.map((one) => one.buffer)),
            warn: (text) => options.onConsole?.('warn', text),
            // Nobody is there to hear an app that an agent tries by itself.
            silent: agent?.mode === 'headless',
          },
        });
        if (disposed) audioHost.dispose();
        else if (paused) audioHost.setPaused(true);
        return audioHost;
      },
      (err) => {
        audioLoading = null;
        throw new Error(`Sound could not be loaded: ${err instanceof Error ? err.message : String(err)}`);
      }
    ));

  const studioRoot=archive;
  let levelArchive:ContainerArchive|undefined;
  let pendingLevel:{controller:AbortController;remote:boolean}|undefined;
  const teardownPage = () => {
    pendingLevel?.controller.abort();
    pendingLevel=undefined;
    audioHost?.silence();
    stopWasm();
    clearRaf();
    clearInitWatchdog();
    onSessionStopped = null;
    if (answerNestedSave) {
      const dismissNested = answerNestedSave;
      answerNestedSave = null;
      dismissNested(false);
    }
    if (cancelActiveSave) {
      const dismissSave = cancelActiveSave;
      cancelActiveSave = null;
      dismissSave();
    }
    if (saveEl) {
      saveEl.remove();
      saveEl = null;
    }
    currentViewportEl = null;
    currentUsesSoftnUiCss = false;
    resetNestedLicensePrompts();
    disposeAllPreviews();
    artifactRegistry.clear();
    pickedFiles.clear();
    fileWriters.clear();
    endPageSqlite();
    // Databases the session held are let go of, once what it wrote is kept: started again, it holds none.
    idbHoldEpoch++;
    idbHoldsAsked = 0;
    idbHoldWaiters.clear();
    for (const release of idbHolds.values()) void idbWriting.then(release, release);
    idbHolds.clear();
    for (const wd of pendingWatchdogs.values()) clearTimeout(wd);
    pendingWatchdogs.clear();
    pendingAnswers.clear();
    inFlightCoalesced.clear();
    pendingCoalesced.clear();
    wheelInFlightTurnId = null;
    pendingWheel = null;
    for (const ws of backendSockets.values()) {
      try { ws.close(1001, 'page navigated'); } catch { /* ignore */ }
    }
    backendSockets.clear();
    currentTransport?.terminate();
    currentTransport = null;
    currentPatcher?.dispose();
    endPageSubtle();
    currentPatcher = null;
    threeHost?.dispose();
    threeHost = null;
    threeHostPromise = null;
    archive.clearRuntimeBlobs();
    levelArchive?.dispose();
    levelArchive=undefined;
    viewportResizeObserver?.disconnect();
    viewportResizeObserver = null;
    stopFacts?.();
    stopFacts = null;
    pageCanvas?.dispose();
    pageCanvas = null;
    hostFontStyleEl?.remove();
    hostFontStyleEl = null;
    dynamicFontSheets.clear();
    restylePageForNet = null;
  };

  const useWorkerIsolation =
    options.isolation === 'worker' ||
    (options.isolation !== 'inline' && typeof Worker === 'function');

  // Build effective SQLite database configs (manifest + auto-discovered + host-provided JSON seed overrides)
  const effectiveDatabases: DatabaseConfig[] = (archive.manifest.databases ?? []).map((d) =>
    agent ? { ...d, persist: false } : { ...d });
  if (options.databaseSeeds) {
    for (const [dbName, seedJson] of Object.entries(options.databaseSeeds)) {
      const existing = effectiveDatabases.find((d) => d.name === dbName || d.file === dbName);
      if (existing) {
        existing.seedJson = seedJson;
      } else {
        effectiveDatabases.push({
          name: dbName,
          engine: 'sqlite',
          file: dbName.endsWith('.db') ? dbName : `${dbName}.db`,
          seedJson,
          persist: true,
        });
      }
    }
  }

  let localBackendTransport: LocalBackendTransport | null = null;
  let workspaceSqliteTransport: LocalBackendTransport | null = null;
  let lazyWorkspaceSqliteBoot: Promise<LocalBackendTransport> | null = null;
  let ownedRemoteTransport: RemoteBackendTransport | null = null;
  let backendTransport: BackendTransport | undefined = options.backendTransport;
  if (!backendTransport && options.backendUrl) {
    ownedRemoteTransport = new RemoteBackendTransport({
      baseUrl: options.backendUrl,
      headers: options.backendHeaders,
    });
    backendTransport = ownedRemoteTransport;
  }

  const backendRouting =
    buildBackendRoutingConfig(archive.manifest.backend) ??
    (backendTransport
      ? archive.manifest.backendRouting
        ? {
            enabled: true,
            mode: archive.manifest.backendRouting.mode ?? ('api' as const),
            routes:
              archive.manifest.backendRouting.routes && archive.manifest.backendRouting.routes.length > 0
                ? archive.manifest.backendRouting.routes
                : archive.manifest.backendRouting.mode === 'ssr'
                  ? ['/']
                  : ['/api/', '/ws'],
            interceptOrigins: archive.manifest.backendRouting.interceptOrigins ?? [],
          }
        : { enabled: true, mode: 'api' as const, routes: ['/api/', '/ws'], interceptOrigins: [] }
      : undefined);

  // In an isolated run an external URL is never an alias for a local route.
  if (agent && backendRouting) backendRouting.interceptOrigins = [];

  const resolveXdbSource = async (): Promise<ZippEngineSource | undefined> => {
    if (options.xdbWasm) {
      const resolvedXdb = typeof options.xdbWasm === 'function' ? await options.xdbWasm() : options.xdbWasm;
      if (resolvedXdb instanceof WebAssembly.Module) return resolvedXdb;
      if (typeof resolvedXdb === 'string') {
        return useWorkerIsolation ? await getSharedCompiledEngine(resolvedXdb) : resolvedXdb;
      }
      if (resolvedXdb) {
        return resolvedXdb instanceof ArrayBuffer
          ? new Uint8Array(resolvedXdb)
          : new Uint8Array(resolvedXdb.buffer, resolvedXdb.byteOffset, resolvedXdb.byteLength);
      }
      return undefined;
    }
    return useWorkerIsolation ? await getSharedCompiledEngine(`${runtimeUrl}engines/xdb-wasm.wasm`) : undefined;
  };

  let lazySqliteBoot: Promise<LocalBackendTransport> | null = null;
  const ensureLocalSqliteTransport = async (): Promise<LocalBackendTransport> => {
    if (localBackendTransport) return localBackendTransport;
    if (lazySqliteBoot) return lazySqliteBoot;
    lazySqliteBoot = (async () => {
      const [{ LocalBackendTransport: LocalTransportCtor }, xdbSource] = await Promise.all([
        import('./local-backend-transport'),
        resolveXdbSource(),
        archive.readAhead('backend'),
      ]);
      const backendVfs = archive.exportBackendVfs();
      const transport = new LocalTransportCtor({
        appId,
        storagePrefix: storageBase,
        persistStorage,
        storage: options.storage,
        databases: effectiveDatabases,
        textFiles: backendVfs.textFiles,
        binaryFiles: backendVfs.binaryFiles,
        runtimeUrl,
        ...(options.backendWorkerUrl ? { workerUrl: options.backendWorkerUrl } : {}),
        isolation: useWorkerIsolation ? 'worker' : 'inline',
        xdbModule: xdbSource,
        xdbGlueUrl: options.xdbGlueUrl,
        instructionBudget: limits.instructionsPerTurn,
        maxPersistedSqliteDbs: limits.sqliteMaxDatabases,
        maxSingleSqliteBytes: limits.sqliteMaxDatabaseBytes,
        maxTotalSqliteBytes: limits.sqliteMaxTotalBytes,
        maxWorkspaceDbs: limits.maxWorkspaceDatabases,
        maxImportBytes: limits.sqliteMaxDatabaseBytes,
        onPersistenceChange: databaseSaved,
        onConsole: options.onConsole,
        onStatus: emitStatus,
      });
      try {
        await transport.ready;
      } catch (err) {
        transport.dispose();
        throw err;
      }
      if (disposed || !owns()) {
        transport.dispose();
        throw new Error('Container disposed while initializing SQLite');
      }
      localBackendTransport = transport;
      return transport;
    })();
    try {
      return await lazySqliteBoot;
    } catch (err) {
      lazySqliteBoot = null;
      throw err;
    }
  };

  /**
   * Isolated, strictly ephemeral SQLite workspace transport with zero access to backend
   * databases or backend VFS files. Used whenever a container with a configured backend
   * creates temporary SQLite workspaces (`sqlite-workspace` capability).
   */
  const ensureWorkspaceSqliteTransport = async (): Promise<LocalBackendTransport> => {
    if (workspaceSqliteTransport) return workspaceSqliteTransport;
    if (lazyWorkspaceSqliteBoot) return lazyWorkspaceSqliteBoot;
    lazyWorkspaceSqliteBoot = (async () => {
      const [{ LocalBackendTransport: LocalTransportCtor }, xdbSource] = await Promise.all([
        import('./local-backend-transport'),
        resolveXdbSource(),
      ]);
      const transport = new LocalTransportCtor({
        appId: `${appId}:workspace`,
        storagePrefix: `${storageBase}ws:`,
        persistStorage: false,
        databases: [],
        textFiles: {},
        binaryFiles: {},
        runtimeUrl,
        ...(options.backendWorkerUrl ? { workerUrl: options.backendWorkerUrl } : {}),
        isolation: useWorkerIsolation ? 'worker' : 'inline',
        xdbModule: xdbSource,
        xdbGlueUrl: options.xdbGlueUrl,
        instructionBudget: limits.instructionsPerTurn,
        maxWorkspaceDbs: limits.maxWorkspaceDatabases,
        maxImportBytes: limits.sqliteMaxDatabaseBytes,
        onConsole: options.onConsole,
      });
      try {
        await transport.ready;
      } catch (err) {
        transport.dispose();
        throw err;
      }
      if (disposed || !owns()) {
        transport.dispose();
        throw new Error('Container disposed while initializing SQLite workspace');
      }
      workspaceSqliteTransport = transport;
      return transport;
    })();
    try {
      return await lazyWorkspaceSqliteBoot;
    } catch (err) {
      lazyWorkspaceSqliteBoot = null;
      throw err;
    }
  };

  let cleanupSessionListeners: (() => void) | null = null;
  let onExternalMountAbort: (() => void) | null = null;
  const detachExternalMountAbort = () => {
    if (externalMountSignal && onExternalMountAbort) {
      externalMountSignal.removeEventListener('abort', onExternalMountAbort);
      onExternalMountAbort = null;
    }
  };
  const cleanupBootFailure = () => {
    detachExternalMountAbort();
    if (disposed) return;
    disposed = true;
    if (typeof window !== 'undefined') {
      window.removeEventListener('storage', onStorage);
    }
    cleanupSessionListeners?.();
    const mounted = mountedByStorage.get(storageBase);
    if (mounted) {
      mounted.delete(heard);
      if (mounted.size === 0) mountedByStorage.delete(storageBase);
    }
    for (const release of idbHolds.values()) void idbWriting.then(release, release);
    idbHolds.clear();
    idbChannel?.close();
    idbChannel = null;
    teardownPage();
    place.dispose();
    artifactRegistry.dispose();
    audioHost?.dispose();
    if (deviceBridge && !options.deviceBridge) {
      try { deviceBridge.dispose?.(); } catch { /* ignore */ }
      deviceBridge = null;
    }
    localBackendTransport?.dispose();
    localBackendTransport = null;
    workspaceSqliteTransport?.dispose();
    workspaceSqliteTransport = null;
    ownedRemoteTransport?.dispose();
    ownedRemoteTransport = null;
    archive.dispose();
    // What the next page would have started from: the app's files, its databases and the
    // engine. The host may hold the handle long after (its state still names it), and through
    // the handle's methods all of this was held with it.
    cachedWorkerVfs = null;
    sharedLocalBackendEngine = null;
    idbParts.clear();
    idbPartTurns.clear();
    idbPartsBytes = 0;
    pageRoot.replaceChildren();
    if (rootOwners.get(shadowRoot) === owner) shadowRoot.replaceChildren();
  };
  let abortHook: () => void = cleanupBootFailure;
  if (externalMountSignal) {
    onExternalMountAbort = () => {
      abortHook();
    };
    if (externalMountSignal.aborted) {
      abortHook();
      throw new Error('Container mount was aborted.');
    }
    externalMountSignal.addEventListener('abort', onExternalMountAbort, { once: true });
  }

  // When a local backend engine is loaded (e.g. zipp-php.wasm or zipp-rust.wasm), reuse that
  // already-compiled WebAssembly.Module for the frontend worker whenever it satisfies the frontend
  // JS tier (saves ~7.6 MB download + a second full WASM compile on every full-stack app!).
  let sharedLocalBackendEngine: { tier: ZippEngineTier; source: ZippEngineSource } | null = null;
  let cachedWorkerVfs: { textFiles: Record<string, string>; binaryFiles: Record<string, Uint8Array> } | null = null;

  const savedSessionPromise: Promise<PersistedContainerSession | null> = persistStorage
    ? loadContainerSession(storageBase).catch(() => null)
    : Promise.resolve(null);

  try {
    if (!backendTransport && (archive.manifest.backend || effectiveDatabases.length > 0)) {
      const bTier: ZippEngineTier | null = archive.manifest.backend
        ? (() => {
            const bRt = archive.manifest.backend.runtime;
            return bRt === 'rust'
              ? 'rust'
              : bRt === 'php'
                ? 'php'
                : bRt === 'typescript'
                  ? 'typescript'
                  : bRt === 'python'
                    ? 'python'
                    : 'javascript';
          })()
        : null;

      const resolveBackendEngine = async (): Promise<ZippEngineSource | undefined> => {
        if (!bTier) return undefined;
        const suppliedBackend = options.engineWasm?.[bTier];
        const resolvedBackend = typeof suppliedBackend === 'function' ? await suppliedBackend() : suppliedBackend;
        if (resolvedBackend instanceof WebAssembly.Module) return resolvedBackend;
        if (typeof resolvedBackend === 'string') {
          return useWorkerIsolation ? await getSharedCompiledEngine(resolvedBackend) : resolvedBackend;
        }
        if (resolvedBackend) {
          return resolvedBackend instanceof ArrayBuffer
            ? new Uint8Array(resolvedBackend)
            : new Uint8Array(resolvedBackend.buffer, resolvedBackend.byteOffset, resolvedBackend.byteLength);
        }
        if (useWorkerIsolation) {
          return await getSharedCompiledEngine(`${runtimeUrl}engines/${ENGINE_FILENAMES[bTier]}`);
        }
        return undefined;
      };

      // Fetch/compile backend WASM, XDB SQLite WASM, and local-backend-transport in parallel!
      const [backendEngineSource, { LocalBackendTransport: LocalTransportCtor }, xdbSource] = await Promise.all([
        resolveBackendEngine(),
        import('./local-backend-transport'),
        resolveXdbSource(),
        archive.readAhead('backend'),
      ]);

      // If another mount superseded this container while WASM/chunks were loading, bail before
      // spawning a zombie backend Worker.
      if (disposed || !owns()) {
        cleanupBootFailure();
      } else {
        if (bTier && backendEngineSource) {
          sharedLocalBackendEngine = { tier: bTier, source: backendEngineSource };
        }

        const backendVfs = archive.exportBackendVfs();
        localBackendTransport = new LocalTransportCtor({
          appId,
          storagePrefix: storageBase,
          persistStorage,
          storage: agent ? undefined : options.storage,
          seedOnly: !!agent,
          backend: archive.manifest.backend,
          databases: effectiveDatabases,
          textFiles: backendVfs.textFiles,
          binaryFiles: backendVfs.binaryFiles,
          runtimeUrl,
          ...(options.backendWorkerUrl ? { workerUrl: options.backendWorkerUrl } : {}),
          takeWorker: options.headStart?.takeBackendWorker,
          isolation: useWorkerIsolation ? 'worker' : 'inline',
          engineModule: backendEngineSource,
          xdbModule: xdbSource,
          xdbGlueUrl: options.xdbGlueUrl,
          instructionBudget: limits.instructionsPerTurn,
          maxPersistedSqliteDbs: limits.sqliteMaxDatabases,
          maxSingleSqliteBytes: limits.sqliteMaxDatabaseBytes,
          maxTotalSqliteBytes: limits.sqliteMaxTotalBytes,
          maxWorkspaceDbs: limits.maxWorkspaceDatabases,
          maxImportBytes: limits.sqliteMaxDatabaseBytes,
          onPersistenceChange: databaseSaved,
          onConsole: options.onConsole,
          onStatus: emitStatus,
        });
        backendTransport = localBackendTransport;
        // SSR needs the first document. An isolated session also waits for its fresh
        // database before the guest can report readiness. Otherwise boot in parallel.
        if (agent || archive.manifest.ssrEntry || archive.manifest.backend?.mode === 'ssr') {
          await backendTransport.ready;
          if (disposed || !owns()) {
            cleanupBootFailure();
          }
        } else {
          void backendTransport.ready.catch(() => undefined);
        }
      }
    } else if (backendTransport) {
      emitStatus({
        phase: 'booting-backend',
        message: 'Connecting to backend…',
        percent: 60,
      });
      await backendTransport.ready;
      if (disposed || !owns()) {
        cleanupBootFailure();
      } else {
        emitStatus({
          phase: 'backend-ready',
          message: 'Backend ready',
          percent: 82,
        });
      }
    }
  } catch (err) {
    cleanupBootFailure();
    throw err;
  }

  if (mountAborted()) {
    cleanupBootFailure();
    throw new Error('Container mount was aborted.');
  }

  let currentUrlPath = options.initialPath ?? (archive.manifest.ssrEntry ? '/' : `/${archive.manifest.main}`);
  const savedSession: PersistedContainerSession | null = disposed || !owns() ? null : await savedSessionPromise;
  if (mountAborted()) {
    cleanupBootFailure();
    throw new Error('Container mount was aborted.');
  }
  const liveSession: PersistedContainerSession = {
    urlPath: savedSession?.urlPath,
    sessionStorage: Object.assign(Object.create(null) as Record<string, string>, savedSession?.sessionStorage ?? {}),
    localStorage: Object.assign(
      Object.create(null) as Record<string, string>,
      // When `storage` is available, it is the source of truth so deleted keys are never resurrected
      // from an older IndexedDB session mirror; fall back to `savedSession.localStorage` only in
      // opaque/storage-less frames.
      persistStorage && storage ? loadPersistedStorage(storageBase, storage) : (savedSession?.localStorage ?? {})
    ),
    updatedAt: Date.now(),
  };
  let liveSessionStorageBytes = recordBytes(liveSession.sessionStorage);
  let liveLocalStorageBytes = recordBytes(liveSession.localStorage);
  /**
   * The app's records (`softn:db`) where the mount keeps nothing between visits: kept here for
   * as long as the mount, for its next page, within what its localStorage leaves of the quota.
   */
  const mountRecords: Record<string, unknown[]> = Object.create(null) as Record<string, unknown[]>;
  const keepRecordsForMount = (collection: unknown, records: unknown): void => {
    if (typeof collection !== 'string' || !collection || BLOCKED_SESSION_KEYS.has(collection) || !Array.isArray(records)) return;
    try {
      if (JSON.stringify({ ...mountRecords, [collection]: records }).length * 2 > limits.storageQuotaBytes - liveLocalStorageBytes) return;
    } catch {
      return;
    }
    mountRecords[collection] = records;
  };
  let sessionSaveTimer: ReturnType<typeof setTimeout> | null = null;
  let sessionDirty = false;
  /** Whether the browser has the session as it was last written. */
  let sessionWriting: Promise<boolean> = Promise.resolve(true);
  const flushSessionNow = () => {
    if (!persistStorage) return;
    if (sessionSaveTimer !== null) {
      clearTimeout(sessionSaveTimer);
      sessionSaveTimer = null;
    }
    if (!sessionDirty) return;
    sessionDirty = false;
    liveSession.updatedAt = Date.now();
    // With the page's storage, that is where the app's localStorage is kept and read from (the
    // session's copy is read only without it): the copy is not written again. It was, all of
    // it, a few milliseconds after every key the app kept, to be read by nothing.
    sessionWriting = saveContainerSession(storageBase, storage ? { ...liveSession, localStorage: Object.create(null) as Record<string, string> } : liveSession);
  };
  const persistSessionSoon = () => {
    if (!persistStorage || disposed) return;
    sessionDirty = true;
    if (sessionSaveTimer !== null) return;
    sessionSaveTimer = setTimeout(() => {
      sessionSaveTimer = null;
      flushSessionNow();
    }, 60);
  };
  const onPageHideFlush = () => {
    flushSessionNow();
    localBackendTransport?.flush();
  };
  const onVisibilityFlush = () => {
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
      flushSessionNow();
      localBackendTransport?.flush();
    }
  };
  // Not for a mount already ended (another took its element while its backend started): it
  // ends once, and listeners added after that were the page's for good.
  if (persistStorage && typeof window !== 'undefined' && !disposed) {
    window.addEventListener('pagehide', onPageHideFlush);
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisibilityFlush);
    }
  }
  cleanupSessionListeners = () => {
    if (typeof window !== 'undefined') {
      window.removeEventListener('pagehide', onPageHideFlush);
    }
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', onVisibilityFlush);
    }
    flushSessionNow();
  };
  const navHistory: string[] = [];
  let navHistoryIndex = -1;
  let navEl: HTMLElement | null = null;
  let navController: VirtualNavBarController | null = null;

  const updateNavUi = () => {
    if (!navController) return;
    navController.setPath(currentUrlPath);
    navController.setHistoryState(navHistoryIndex > 0, navHistoryIndex >= 0 && navHistoryIndex < navHistory.length - 1);
  };

  if (!disposed && owns() && options.virtualNav && typeof document !== 'undefined') {
    const { renderVirtualNavBar } = await import('./virtual-nav-bar');
    if (!disposed && owns()) {
      navEl = document.createElement('div');
      navEl.setAttribute('data-softn-virtual-nav', '');
      navEl.style.cssText = CONSENT_STYLE;
      navController = renderVirtualNavBar({
        appName: hostLabel(archive.manifest.name) || 'SoftN App',
        initialPath: currentUrlPath,
        listDirectory: (dir) => archive.listVirtualDirectory(dir, { includePrivate: false }),
        onNavigate: (target) => {
          void navigateTo(target, true).catch((err) => options.onError?.(err instanceof Error ? err : new Error(String(err))));
        },
        onBack: () => {
          if (navHistoryIndex > 0) {
            navHistoryIndex--;
            void navigateTo(navHistory[navHistoryIndex], false).catch((err) => options.onError?.(err instanceof Error ? err : new Error(String(err))));
          }
        },
        onForward: () => {
          if (navHistoryIndex + 1 < navHistory.length) {
            navHistoryIndex++;
            void navigateTo(navHistory[navHistoryIndex], false).catch((err) => options.onError?.(err instanceof Error ? err : new Error(String(err))));
          }
        },
        onReload: () => {
          void navigateTo(currentUrlPath, false).catch((err) => options.onError?.(err instanceof Error ? err : new Error(String(err))));
        },
      });
      navEl.attachShadow({ mode: 'closed' }).appendChild(navController.element);
      frameEl.insertBefore(navEl, boxEl);
    }
  }

  const fetchSsrDocument = async (
    method: string,
    rawUrlPath: string,
    encodedBody?: string
  ): Promise<{ finalUrlPath: string; html: string }> => {
    if (!backendTransport) {
      throw new Error(`No backend available to handle ${rawUrlPath}`);
    }
    let curMethod = method.toUpperCase();
    let curUrl = new URL(rawUrlPath, `${VIRTUAL_ORIGIN}${currentUrlPath.startsWith('/') ? currentUrlPath : `/${currentUrlPath}`}`);
    let curBody = curMethod !== 'GET' && curMethod !== 'HEAD' ? encodedBody : undefined;

    for (let hops = 0; hops < 10; hops++) {
      const path = curUrl.pathname || '/';
      const query = curUrl.search.startsWith('?') ? curUrl.search.slice(1) : curUrl.search;
      const headers: Record<string, string> = { accept: 'text/html,application/xhtml+xml,*/*' };
      if (curBody !== undefined) {
        headers['content-type'] = 'application/x-www-form-urlencoded';
      }
      const resp = await backendTransport.fetch({
        method: curMethod,
        path,
        query,
        headers,
        body: curBody,
      });

      if ([301, 302, 303, 307, 308].includes(resp.status)) {
        const locPair = resp.headers.find(([k]) => k.toLowerCase() === 'location');
        if (locPair && locPair[1]) {
          let nextUrl: URL;
          try {
            nextUrl = new URL(locPair[1], curUrl);
          } catch {
            throw new Error('Invalid redirect location from backend');
          }
          if (nextUrl.origin !== VIRTUAL_ORIGIN) {
            throw new Error('Blocked cross-origin redirect from backend');
          }
          curUrl = nextUrl;
          if (resp.status === 301 || resp.status === 302 || resp.status === 303) {
            curMethod = 'GET';
            curBody = undefined;
          }
          continue;
        }
      }

      const ctPair = resp.headers.find(([k]) => k.toLowerCase() === 'content-type');
      const ct = (ctPair?.[1] ?? 'text/html').toLowerCase();
      const decoded = decodeDocument(resp.body, ct);
      const escapeHtmlText = (s: string) =>
        s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
      const html = ct.includes('html')
        ? decoded
        : `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${escapeHtmlText(path)}</title></head><body><pre>${escapeHtmlText(decoded)}</pre></body></html>`;
      return {
        finalUrlPath: `${curUrl.pathname}${curUrl.search}`,
        html,
      };
    }
    throw new Error('Too many redirects from backend');
  };

  const recordHistory = (urlPath: string, pushHistory: boolean) => {
    currentUrlPath = urlPath;
    if (pushHistory) {
      if (navHistoryIndex + 1 < navHistory.length) {
        navHistory.splice(navHistoryIndex + 1);
      }
      if (navHistory[navHistoryIndex] !== urlPath) {
        navHistory.push(urlPath);
        navHistoryIndex = navHistory.length - 1;
      }
    }
    updateNavUi();
    if (urlPath.startsWith('/')) {
      liveSession.urlPath = urlPath;
      persistSessionSoon();
      options.onRouteChange?.(urlPath, pushHistory);
    }
  };

  let navSeq = 0;

  const navigateTo = async (rawTarget: string, pushHistory = true, fromRoot = false): Promise<void> => {
    // Agent sessions can change levels only through the validated Studio router.
    if (agent) return;
    const seq = ++navSeq;
    const base = fromRoot
      ? `${VIRTUAL_ORIGIN}/`
      : `${VIRTUAL_ORIGIN}${currentUrlPath.startsWith('/') ? currentUrlPath : `/${currentUrlPath}`}`;
    const parsed = new URL(rawTarget || '/', base);
    if (parsed.origin !== VIRTUAL_ORIGIN) {
      return;
    }
    const urlPath = `${parsed.pathname}${parsed.search}${parsed.hash}`;
    const pathname = parsed.pathname;

    // 1. If a backend is present and this route belongs to SSR/PHP/virtual folder scripts, render via BackendTransport
    const isStaticFrontendHtml = (() => {
      const candidate = archive.resolveFrontendPath(pathname, archive.manifest.main);
      return Boolean(candidate && /\.html?$/i.test(candidate) && archive.has(candidate));
    })();

    const wantsBackend =
      Boolean(backendTransport) &&
      (Boolean(archive.manifest.ssrEntry) ||
        /\.(?:php|phtml)$/i.test(pathname) ||
        (!isStaticFrontendHtml &&
          Boolean(
            matchBackendTarget(parsed.href, backendRouting, {
              baseUrl: base,
              method: 'GET',
              isStaticVfsFile: (p) => archive.has(p),
            })
          )));

    if (wantsBackend && backendTransport) {
      const { finalUrlPath, html } = await fetchSsrDocument('GET', `${parsed.pathname}${parsed.search}`);
      if (disposed || !owns() || seq !== navSeq) return;
      const fullFinalUrl = parsed.hash && !finalUrlPath.includes('#') ? `${finalUrlPath}${parsed.hash}` : finalUrlPath;
      recordHistory(fullFinalUrl, pushHistory);
      const basePathForAssets = fullFinalUrl.split(/[?#]/)[0].replace(/^\/+/, '') || 'index.html';
      await mountPage(basePathForAssets, html, fullFinalUrl);
      return;
    }

    // 2. Static HTML page inside the archive (strictly frontend HTML, never backend/config/JS)
    let resolved = archive.resolveFrontendPath(pathname, archive.manifest.main);
    if (!resolved || !/\.html?$/i.test(resolved) || !archive.isFrontendPath(resolved) || !archive.has(resolved)) {
      const trimmedPath = pathname.replace(/\/+$/, '');
      const lastSeg = trimmedPath.slice(trimmedPath.lastIndexOf('/') + 1);
      if (trimmedPath && lastSeg && !lastSeg.includes('.')) {
        const htmlCand = archive.resolveFrontendPath(`${trimmedPath}.html`, archive.manifest.main);
        const htmCand = archive.resolveFrontendPath(`${trimmedPath}.htm`, archive.manifest.main);
        const alt =
          htmlCand && archive.isFrontendPath(htmlCand) && archive.has(htmlCand)
            ? htmlCand
            : htmCand && archive.isFrontendPath(htmCand) && archive.has(htmCand)
              ? htmCand
              : null;
        if (alt) resolved = alt;
      }
    }
    if (!resolved || !/\.html?$/i.test(resolved) || !archive.isFrontendPath(resolved) || !archive.has(resolved)) {
      throw new Error(`Cannot navigate to missing container page: ${rawTarget}`);
    }
    if (disposed || !owns() || seq !== navSeq) return;
    // Canonicalize directory-index routes (`/docs` -> `/docs/`) without mutating explicit
    // HTML filenames (`/index.html` or `/docs/index.html` must stay as files, not `/index.html/`).
    const effectiveUrlPath =
      /(^|\/)index\.html?$/i.test(resolved) && !parsed.pathname.endsWith('/') && !/\.html?$/i.test(parsed.pathname)
        ? `${parsed.pathname}/${parsed.search}${parsed.hash}`
        : urlPath;
    recordHistory(effectiveUrlPath, pushHistory);
    await mountPage(resolved, undefined, effectiveUrlPath);
  };

  const submitForm = async (req: { action: string; method: string; encoded: string }): Promise<void> => {
    if (!backendTransport) return;
    const seq = ++navSeq;
    const base = `${VIRTUAL_ORIGIN}${currentUrlPath.startsWith('/') ? currentUrlPath : `/${currentUrlPath}`}`;
    const actionUrl = new URL(req.action || currentUrlPath, base);
    if (actionUrl.origin !== VIRTUAL_ORIGIN) return;
    // A form's method as a browser reads it: post, dialog (which closes its dialog and sends
    // nothing), and get for any other word. A form with method="put" was sent as a PUT.
    const method = req.method.toUpperCase() === 'POST' ? 'POST' : req.method.toUpperCase() === 'DIALOG' ? null : 'GET';
    if (method === null) return;
    if (method === 'GET') {
      // The form's fields are the query, in place of any the action had, as a browser sends it
      // (`action="/search?page=2"` asks for `/search?q=…`). Added to it, the old query went too.
      actionUrl.search = req.encoded ? `?${req.encoded}` : '';
      await navigateTo(`${actionUrl.pathname}${actionUrl.search}${actionUrl.hash}`, true);
      return;
    }
    const { finalUrlPath, html } = await fetchSsrDocument(method, `${actionUrl.pathname}${actionUrl.search}`, req.encoded);
    if (disposed || !owns() || seq !== navSeq) return;
    recordHistory(finalUrlPath, true);
    const basePathForAssets = finalUrlPath.split(/[?#]/)[0].replace(/^\/+/, '') || 'index.html';
    await mountPage(basePathForAssets, html, finalUrlPath);
  };

  // An app can follow a link while its first worker is still starting. Its caller
  // should wait for the replacement page, even when the original worker never replies.
  let pendingPage: ((replacement?: Promise<void>) => void) | undefined;
  const mountPage = (pagePath: string, overrideHtml?: string, virtualUrlPath?: string, level?:StudioPage): Promise<void> => {
    const previous = pendingPage;
    pendingPage = undefined;
    const next = loadPage(pagePath, overrideHtml, virtualUrlPath,level);
    previous?.(next);
    return next;
  };

  const loadPage = async (pagePath: string, overrideHtml?: string, virtualUrlPath?: string, level?:StudioPage): Promise<void> => {
    // A mount the element no longer shows draws nothing: the root is the newer mount's.
    if (disposed || !owns()) return;
    currentPageEntryPath = pagePath;
    teardownPage();
    const archive=level?.archive ?? studioRoot;
    if(archive!==studioRoot)levelArchive=archive;
    // The page before, and the bars that were about it (preserving persistent virtual-nav bar).
    pageRoot.replaceChildren();
    for (const bar of Array.from(frameEl.children)) if (bar !== boxEl && bar !== navEl) bar.remove();
    saveEl = null;
    answerNestedSave?.(false);
    if (frameEl.parentNode !== shadowRoot) shadowRoot.replaceChildren(frameStyle, frameEl);

    if (overrideHtml === undefined && !archive.isFrontendPath(pagePath)) {
      throw new Error(`Page "${pagePath}" is outside the frontend sandbox`);
    }
    const html = overrideHtml !== undefined ? overrideHtml : archive.readText(pagePath);
    if (html === null) {
      throw new Error(`Page "${pagePath}" not found in .softn container`);
    }

    /**
     * The app stopped after it had started: said on the page, above its box, with a way to
     * start this page of it again. Once, however many ways the stop is heard of.
     */
    const showStopped = (reason: string) => {
      if (agent) { agent.stop(); return; }
      // The session is over: what it held across tabs is let go of (once what it wrote is
      // kept), and what comes for it goes nowhere. (A stopped app kept its databases held, and
      // the same app in every other tab waited for them for good.)
      clearRaf();
      clearInitWatchdog();
      audioHost?.silence();
      currentPatcher?.media.dispose();
      stopWasm();
      if (answerNestedSave) {
        const dismissNested = answerNestedSave;
        answerNestedSave = null;
        dismissNested(false);
      }
      if (cancelActiveSave) {
        const dismissSave = cancelActiveSave;
        cancelActiveSave = null;
        dismissSave();
      }
      if (saveEl) {
        saveEl.remove();
        saveEl = null;
      }
      resetNestedLicensePrompts();
      for (const nc of Array.from(nestedControls)) {
        nestedControls.delete(nc);
        try {
          void nc.dispose();
        } catch {
          // ignore
        }
      }
      disposeAllPreviews();
      pickedFiles.clear();
      fileWriters.clear();
      endPageSqlite();
      threeHost?.dispose();
      threeHost = null;
      threeHostPromise = null;
      idbHoldEpoch++;
      idbHoldsAsked = 0;
      for (const release of idbHolds.values()) void idbWriting.then(release, release);
      idbHolds.clear();
      for (const wd of pendingWatchdogs.values()) clearTimeout(wd);
      pendingWatchdogs.clear();
      pendingAnswers.clear();
      inFlightCoalesced.clear();
      pendingCoalesced.clear();
      wheelInFlightTurnId = null;
      pendingWheel = null;
      for (const ws of backendSockets.values()) {
        try { ws.close(1001, 'container stopped'); } catch { /* ignore */ }
      }
      backendSockets.clear();
      currentTransport?.terminate();
      currentTransport = null;
      // Nothing is left to hear the mouse or a gamepad: started again, it has a page of its own.
      currentPatcher?.input.setActive(false);
      if (disposed || !owns() || Array.from(frameEl.children).some((el) => el.hasAttribute('data-softn-container-stopped'))) return;
      const holder = document.createElement('div');
      holder.setAttribute('data-softn-container-stopped', '');
      holder.style.cssText = CONSENT_STYLE;
      holder.attachShadow({ mode: 'closed' }).appendChild(
        renderStoppedBar(hostLabel(archive.manifest.name) || 'This app', reason, () => {
          holder.remove();
          const restart = overrideHtml !== undefined
            ? navigateTo(currentUrlPath, false)
            : mountPage(pagePath, undefined, virtualUrlPath);
          void restart.catch((err) => {
            const error = err instanceof Error ? err : new Error(String(err));
            options.onError?.(error);
            showStopped(error.message || reason);
          });
        })
      );
      frameEl.insertBefore(holder, boxEl);
    };
    onSessionStopped = showStopped;

    const fontScope: FontScopeContext = {
      prefix: `softn-f-${++fontScopeSeq}-`,
      families: new Set<string>(),
    };
    const prepared = prepareHtmlDocument(
      html,
      pagePath,
      archive,
      permissions,
      grantedCaps.has('net'),
      fontScope,
      embeds,
      savedLogins
    );
    if (virtualUrlPath !== undefined) {
      const cleanVirtual = virtualUrlPath.startsWith('/') ? virtualUrlPath : `/${virtualUrlPath}`;
      prepared.seed.url = `${VIRTUAL_ORIGIN}${cleanVirtual}`;
    }
    if (prepared.seed.title) {
      options.onTitleChange?.(hostTitle(prepared.seed.title));
    }
    options.onPageMetaChange?.({
      ...prepared.meta,
      title: prepared.meta.title ? hostTitle(prepared.meta.title) : undefined,
    });

    // Resolve theme (`themeOverride` -> `options.theme` -> `manifest.theme` -> system)
    const requestedTheme = themeOverride ?? options.theme;
    const effectiveTheme =
      requestedTheme && requestedTheme !== 'auto'
        ? requestedTheme
        : archive.manifest.theme && archive.manifest.theme !== 'auto'
          ? archive.manifest.theme
          : typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches
            ? 'dark'
            : 'light';

    // The page's styles, in the page's root.
    const styleEl = document.createElement('style');
    styleEl.textContent = [PAGE_BASE_CSS, ...prepared.styles].join('\n');
    pageRoot.appendChild(styleEl);

    // Non-blocking consent bar when capabilities are requested in `'prompt'` mode. It is
    // above the app's box, in the frame's root and in a shadow root of its own.
    const permissionMode = options.permissionMode ?? 'prompt';
    if (permissionMode === 'prompt' && !consentDenied && requestedCaps.some((cap) => !grantedCaps.has(cap))) {
      const bar = renderConsentBar(requestedCaps, hostLabel(archive.manifest.name) || 'This app', (allowed) => {
        if (allowed) {
          grantedCaps = new Set(requestedCaps);
          currentPatcher?.updatePermissions(permissions, grantedCaps.has('net'), grantedCaps.has('files'));
          currentTransport?.post({
            type: 'permissions-updated',
            grantedCapabilities: [...grantedCaps],
          });
          // The apps nested in this one are allowed what it now is (each of what it asks for itself).
          for (const child of nestedControls) {
      child.setGrantedCapabilities([...grantedCaps].filter((cap) => cap !== 'app-deploy' && cap !== 'app-preview'));
    }
          restylePageForNet?.();
        } else {
          consentDenied = true;
        }
      }, permissions);
      const consentEl = document.createElement('div');
      consentEl.setAttribute('data-softn-container-consent', '');
      consentEl.style.cssText = CONSENT_STYLE;
      consentEl.attachShadow({ mode: 'closed' }).appendChild(bar);
      frameEl.insertBefore(consentEl, boxEl);
      asking(bar);
    }

    const docRootEl = document.createElement('div');
    docRootEl.setAttribute('data-softn-docroot', '');
    docRootEl.style.cssText = DOCROOT_STYLE;

    // What the app's script puts in its <head>: its stylesheets apply from here, and nothing
    // in it is drawn, as nothing in a document's head is.
    const headEl = document.createElement('div');
    headEl.setAttribute('data-softn-head', '');
    headEl.hidden = true;
    headEl.style.cssText = 'display:none !important';
    docRootEl.appendChild(headEl);

    const viewportEl = document.createElement('div');
    viewportEl.setAttribute('data-softn-viewport', '');
    if (prepared.usesSoftnUiCss) {
      viewportEl.setAttribute('data-theme', effectiveTheme);
    }
    currentViewportEl = viewportEl;
    currentUsesSoftnUiCss = prepared.usesSoftnUiCss;
    docRootEl.appendChild(viewportEl);
    pageRoot.appendChild(docRootEl);

    let lastBoxW = -1;
    let lastBoxH = -1;
    let printing = false;
    const syncViewportCssVars = () => {
      // Printed, the box is as tall as the page: vh stays what it was on the screen.
      if (printing) return;
      const w = boxEl.clientWidth;
      const h = boxEl.clientHeight;
      if (Math.abs(w - lastBoxW) < 0.5 && Math.abs(h - lastBoxH) < 0.5) return;
      lastBoxW = w;
      lastBoxH = h;
      if (w > 0) docRootEl.style.setProperty('--softn-vw', `${w / 100}px`);
      else docRootEl.style.removeProperty('--softn-vw');
      if (h > 0) docRootEl.style.setProperty('--softn-vh', `${h / 100}px`);
      else docRootEl.style.removeProperty('--softn-vh');
    };
    syncViewportCssVars();
    if (agent?.mode !== 'headless' && typeof ResizeObserver === 'function') {
      viewportResizeObserver = new ResizeObserver(syncViewportCssVars);
      viewportResizeObserver.observe(boxEl);
      pageCanvas = followPage(boxEl, docRootEl, viewportEl, [styleEl, headEl]);
    }
    if (prepared.seed.v) {
      if (boxEl.clientWidth > 0) prepared.seed.v[0] = boxEl.clientWidth;
      if (boxEl.clientHeight > 0) prepared.seed.v[1] = boxEl.clientHeight;
    }

    let staticFontFaces = prepared.styles.map((s) => extractSanitizedFontFaces(s, fontScope.prefix)).filter(Boolean).join('\n');
    const syncHostFonts = () => {
      // The page the app stands in, which is not this script's when a host shows it in a frame (Builder's preview).
      const page = boxEl.ownerDocument;
      if (disposed || !page?.head) return;
      const parts: string[] = [];
      if (staticFontFaces) parts.push(staticFontFaces);
      for (const css of dynamicFontSheets.values()) {
        if (css) parts.push(css);
      }
      const combined = parts.join('\n');
      if (!combined) {
        hostFontStyleEl?.remove();
        hostFontStyleEl = null;
        return;
      }
      if (!hostFontStyleEl) {
        hostFontStyleEl = page.createElement('style');
        hostFontStyleEl.setAttribute('data-softn-fonts', appId);
        page.head.appendChild(hostFontStyleEl);
      }
      if (hostFontStyleEl.textContent !== combined) {
        hostFontStyleEl.textContent = combined;
      }
    };
    syncHostFonts();

    const handleThreeOps = async (
      canvas: HTMLCanvasElement,
      canvasId: number,
      ops: ThreeSceneOp[]
    ) => {
      if (agent?.mode === 'headless') return;
      let host = threeHost;
      if (!host) {
        if (!threeHostPromise) {
          threeHostPromise = import('./vendor/webgl-scene-host')
            .then(({ SplitRealmSceneHost: HostCtor }) => {
              if (disposed || !owns() || currentPatcher !== patcher) return null;
              threeHost = new HostCtor(archive, runtimeUrl, options.hostThree, options.hostGltfLoader);
              return threeHost;
            })
            .catch((err) => {
              threeHostPromise = null;
              throw err;
            });
        }
        host = await threeHostPromise;
      }
      if (!host || disposed || !owns() || currentPatcher !== patcher) return;
      host.enqueue(canvas, canvasId, ops);
    };

    /** A file the app asked to save is before the person (or the host), unanswered. */
    let saveAsked = false;
    /** What waits for the operations of the turn under way. */
    const afterOps: Array<() => void> = [];

    /** What is to be done to the app's sounds, in the order it was asked: at once where the player is here. */
    const whenAudio = (run: (audio: HostAudioController) => void, failed?: (err: Error) => void): void => {
      if (audioHost) run(audioHost);
      else loadAudio().then((audio) => { if (!disposed && owns() && currentPatcher === patcher) run(audio); }, failed ?? (() => undefined));
    };

    const patcher = new HostDomPatcher({
      viewportEl,
      docRootEl,
      headEl,
      archive,
      entryPath: pagePath,
      permissions,
      netGranted: grantedCaps.has('net'),
      filesGranted: grantedCaps.has('files'),
      fontScope,
      embeds,
      embedBudget,
      hasArtifact: (id) => artifactRegistry.has(id),
      runtimeUrl,
      savedLogins,
      attended: agent?.mode !== 'headless',
      place,
      callbacks: {
        onRequestCapability: (cap: string) => {
          if (cap === 'files') return grantedCaps.has('files');
          if (cap === 'mic' || cap === 'microphone') return grantedCaps.has('mic');
          return false;
        },
        onRegisterPickedFile: (file: File) => {
          if (!grantedCaps.has('files')) return null;
          if ([...pickedFiles.keys()].filter((id) => id.startsWith('picked_')).length >= MAX_PICKED_FILES) return null;
          const id = `picked_${pickedFileSeq++}`;
          pickedFiles.set(id, {
            name: file.name,
            size: file.size,
            type: file.type,
            lastModified: file.lastModified,
            slice: async (start: number, end: number) =>
              new Uint8Array(await file.slice(start, end).arrayBuffer()),
          });
          return id;
        },
        // An app of the app's own (`<softn-app src>`), run in the box the page has for it: a
        // container like this one, made here with what this one was given. Nothing of how it
        // runs is the app's to say: not where its engine comes from, not what it is allowed,
        // not where its data is kept.
        onNestedApp: (box, source, initialPath) => {
          if (disposed || !owns() || currentPatcher !== patcher) return null;
          let bytes: Uint8Array | null = null;
          let isDynamicArtifact = false;
          let fileRel = '';
          if (source.startsWith(ARTIFACT_SCHEME)) {
            if (options.dynamicPreviews === 'deny' || !grantedCaps.has('app-preview')) return null;
            const rec = artifactRegistry.get(source.slice(ARTIFACT_SCHEME.length));
            if (!rec) return null;
            bytes = rec.bytes;
            isDynamicArtifact = true;
          } else {
            // Read by the file's own name, which reads as itself (host-policy.ts nestedAppSource).
            fileRel = source.replace(/^\/+/, '');
            if (!isNestedAppFile(archive, fileRel)) return null;
            bytes = archive.readBytes(fileRel);
          }
          if (!bytes) return null;
          if (bytes.byteLength > MAX_NESTED_ARCHIVE_BYTES) {
            options.onConsole?.('warn', `The nested app ${source} is larger than an app nests (${MAX_NESTED_ARCHIVE_BYTES / (1024 * 1024)} MB) and was not started.`);
            return null;
          }
          const isDirectBinary = !isDynamicArtifact && DIRECT_EXTENSION_BINARY_RE.test(fileRel);
          const mountInstanceId = ++nestedAppSeq;
          const childGranted = isDirectBinary
            ? []
            : [...grantedCaps].filter((cap) => cap !== 'app-deploy' && cap !== 'app-preview');
          const baseExtOpts = options.extensionRuntime ?? {};
          const rawBytesCopy = bytes.slice();
          // Stopped by this app (the box is gone, or names another archive), or with it.
          let stopped = false;
          let transientBudgetFailure = false;
          const childAbort = new AbortController();
          const isStopped = (): boolean => stopped || disposed || !owns() || currentPatcher !== patcher;
          let controls: NestedControls | null = null;
          let startedChild: SoftNContainerHandle | null = null;
          /** What says the nested app has ended, once it has started and is stopped. */
          let whenStopped: (() => void) | null = null;
          const finishEnded = (): void => {
            const cb = whenStopped;
            whenStopped = null;
            cb?.();
          };
          const ended = new Promise<void>((resolveEnded) => {
            whenStopped = resolveEnded;
            void (async () => {
              let childSource: Uint8Array | Record<string, string | Uint8Array> = rawBytesCopy;
              let effectiveDirectBinary = isDirectBinary;
              if (isDirectBinary || (!isDynamicArtifact && /\.zip$/i.test(fileRel))) {
                const { inspectGuestBinaryFormat } = await import('./runtimes/sniff');
                if (isStopped()) {
                  finishEnded();
                  return;
                }
                const info = inspectGuestBinaryFormat(rawBytesCopy, fileRel);
                if (isDirectBinary) {
                  if (!info.detected || !info.runtimeId || info.encrypted) {
                    options.onConsole?.(
                      'warn',
                      `Embedded binary ${source} cannot run: ${info.summary}`
                    );
                    finishEnded();
                    return;
                  }
                }
                // For `.zip` archives without SoftN `manifest.json`/`index.html` (e.g. `.pbip.zip`,
                // `access-bundle.zip`, `vba-project.zip`), route directly to the matched extension runtime.
                if (
                  isDirectBinary ||
                  (info.detected &&
                    !info.encrypted &&
                    (info.runtimeId === 'zipp-bi' || info.runtimeId === 'zipp-office'))
                ) {
                  effectiveDirectBinary = true;
                  const syntheticManifest = {
                    engine: 2,
                    name: fileRel.split('/').pop() || fileRel,
                    version: '1.0.0',
                    main: fileRel,
                    applicationRuntime: {
                      id: info.runtimeId!,
                      adapterApiVersion: 1,
                      entry: fileRel,
                      ...(info.format ? { format: info.format } : {}),
                      ...(info.optionalModules?.length ? { optionalModules: info.optionalModules } : {}),
                      ...(info.runtimeId === 'zipp-ios' ? { experimentalAcknowledged: true } : {}),
                    },
                  };
                  childSource = {
                    'manifest.json': JSON.stringify(syntheticManifest),
                    'permission.json': JSON.stringify({ permissions: {} }),
                    [fileRel]: rawBytesCopy,
                  };
                }
              }
              const nestedExtOptions: ExtensionHostOptions | undefined = isDynamicArtifact
                ? undefined
                : {
                    hostKind: baseExtOpts.hostKind ?? 'softn',
                    usageMode: baseExtOpts.usageMode ?? 'personal-noncommercial',
                    entitlementToken: baseExtOpts.entitlementToken,
                    trustedEntitlementKeys: baseExtOpts.trustedEntitlementKeys,
                    revokedKeyIds: baseExtOpts.revokedKeyIds,
                    expectedIssuer: baseExtOpts.expectedIssuer,
                    hostname: baseExtOpts.hostname,
                    allowedOrigin: baseExtOpts.allowedOrigin,
                    offline: baseExtOpts.offline,
                    // Experimental opt-in is ONLY inherited from the trusted embedding host, never from the guest page.
                    allowExperimental: baseExtOpts.allowExperimental,
                    onRequestExperimental: baseExtOpts.onRequestExperimental,
                    tenantId: baseExtOpts.tenantId,
                    userId: baseExtOpts.userId,
                    hostAllowedCapabilities: baseExtOpts.hostAllowedCapabilities,
                    catalogueUrl: baseExtOpts.catalogueUrl,
                    showLicenseNotice: baseExtOpts.showLicenseNotice,
                    compactLicenseNotice: baseExtOpts.compactLicenseNotice ?? true,
                    requireLicenseAcceptance: baseExtOpts.requireLicenseAcceptance,
                    preAcceptedLicense: baseExtOpts.preAcceptedLicense,
                    licenseAcceptanceStore: baseExtOpts.licenseAcceptanceStore,
                    onRequestLicenseAcceptance: askLicenseForNested,
                    onLicenseAccepted: baseExtOpts.onLicenseAccepted ? notifyNestedLicenseAccepted : undefined,
                    onEntitlementResult: baseExtOpts.onEntitlementResult,
                    onExtensionAudit: baseExtOpts.onExtensionAudit,
                    rejectBlocked: true,
                    maxConcurrentSessions: baseExtOpts.maxConcurrentSessions,
                    resourceLimits: baseExtOpts.resourceLimits,
                    registry: lazySharedExtensionRegistry,
                  };
              const childOptions: SoftNContainerOptions = {
                source: childSource,
                signal: childAbort.signal,
                runtimeUrl,
                workerUrl: options.workerUrl,
                backendWorkerUrl: options.backendWorkerUrl,
                netFetchHandler: options.netFetchHandler,
                engineWasm: options.engineWasm,
                xdbWasm: options.xdbWasm,
                xdbGlueUrl: options.xdbGlueUrl,
                hostThree: options.hostThree,
                hostGltfLoader: options.hostGltfLoader,
                deviceBridge: options.deviceBridge,
                downloads: options.downloads,
                printing: options.printing,
                // A file it asks to save is asked about where this app's own are (askForNested).
                onSaveRequest: askForNested,
                theme: options.theme,
                isolation: options.isolation,
                // It keeps nothing between visits, and less while it runs (nestedLimits).
                persistStorage: false,
                limits: nestedLimits(limits),
                frames: options.frames,
                nestedApps: isDynamicArtifact || effectiveDirectBinary ? 'deny' : options.nestedApps,
                dynamicPreviews: 'deny',
                initialPath,
                // Unique per-box identity so duplicate embeds of the same file do not collide.
                appId: `${appId}/nested/${mountInstanceId}${source}`,
                storagePrefix: `${storageBase}nested:${mountInstanceId}:${safeStorageAppId(source)}:`,
                // It asks the person nothing itself: it has what this app was allowed.
                permissionMode: 'deny',
                initialGrantedCapabilities: effectiveDirectBinary ? [] : childGranted,
                ...(nestedExtOptions ? { extensionRuntime: nestedExtOptions } : {}),
                onConsole: options.onConsole,
                onExternalLink: options.onExternalLink,
                onError: (error) => options.onError?.(error),
              };
              nestedMounts.set(childOptions, {
                depth: nestingDepth + 1,
                outer: permissions,
                budget: embedBudget,
                isDynamicArtifact,
                ancestorDigests,
                stopped: isStopped,
                attach: (told) => {
                  controls = told;
                  nestedControls.add(told);
                  told.setGrantedCapabilities(
                    effectiveDirectBinary
                      ? []
                      : [...grantedCaps].filter((cap) => cap !== 'app-deploy' && cap !== 'app-preview')
                  );
                  if (paused) told.setActive(false);
                },
              });
              try {
                const child = await mountSoftNContainer(box, childOptions);
                if (isStopped()) {
                  if (controls) {
                    nestedControls.delete(controls);
                    await Promise.resolve(controls.dispose()).catch(() => undefined);
                  } else {
                    child.dispose();
                  }
                  finishEnded();
                  return;
                }
                startedChild = child;
              } catch (error) {
                if (controls) nestedControls.delete(controls);
                const errCode = (error as { code?: unknown } | null)?.code;
                const errMsg = error instanceof Error ? error.message : String(error);
                if (!isStopped() && errCode === 'budget' && /concurrent extension session budget/i.test(errMsg)) {
                  transientBudgetFailure = true;
                } else if (!isStopped()) {
                  options.onConsole?.('warn', `The nested app ${source} could not be started: ${errMsg}`);
                }
                finishEnded();
              }
            })();
          });
          return {
            // At any time: one still starting is told to stop, and its start ends there.
            dispose: () => {
              if (stopped) return;
              stopped = true;
              childAbort.abort();
              const c = controls;
              if (c) {
                nestedControls.delete(c);
                void Promise.resolve(c.dispose())
                  .catch(() => undefined)
                  .finally(finishEnded);
              } else if (startedChild) {
                startedChild.dispose();
                finishEnded();
              }
            },
            ended,
            shouldRetry: () => transientBudgetFailure,
          };
        },
        onStyleFonts: (sheet, fontFacesCss) => {
          const MAX_DYNAMIC_FONT_BYTES = 512 * 1024;
          if (fontFacesCss && fontFacesCss.length <= MAX_DYNAMIC_FONT_BYTES) {
            // Its rules now, in place of the ones it had, and the newest: room is made by letting
            // go of the oldest of the others. (A sheet rewritten while it was the oldest stopped
            // the letting go at itself, and kept its old rules in place of its new ones.)
            dynamicFontSheets.delete(sheet);
            let totalFontBytes = 0;
            for (const css of dynamicFontSheets.values()) totalFontBytes += css.length;
            while (
              dynamicFontSheets.size > 0 &&
              (dynamicFontSheets.size >= 64 || totalFontBytes + fontFacesCss.length > MAX_DYNAMIC_FONT_BYTES)
            ) {
              const oldest = dynamicFontSheets.keys().next().value;
              if (oldest === undefined) break;
              totalFontBytes -= dynamicFontSheets.get(oldest)?.length ?? 0;
              dynamicFontSheets.delete(oldest);
            }
            dynamicFontSheets.set(sheet, fontFacesCss);
          } else {
            dynamicFontSheets.delete(sheet);
          }
          syncHostFonts();
        },
        onPrintRequest: () => {
          if (disposed || printing || options.printing === 'deny' || agent?.mode === 'headless') return;
          // Once this turn's changes are on the page: what it prints is what it has just drawn.
          requestAnimationFrame(() => {
            if (disposed || printing || !owns()) return;
            void printAlone(docRootEl, (now) => { printing = now; }).then((began) => {
              if (!began && owns()) options.onConsole?.('warn', 'The app asked to print, and the page it is shown in may not: its frame needs "allow-modals" in its sandbox.');
            });
          });
        },
        onSaveRequest: (file) => {
          // One question at a time: a file asked for while another is unanswered is not
          // saved and takes no one's place. (The later one took the place of the earlier, so
          // the bar a person was about to answer could change its file under their pointer.)
          if (disposed || options.downloads === 'deny' || saveAsked) return;
          const request: SaveRequest = { name: hostFileName(file.name), type: file.type, size: file.bytes.byteLength, bytes: file.bytes };
          saveAsked = true;
          // A host that asks the person itself is asked; the file is saved at its yes.
          if (options.onSaveRequest) {
            const ask = options.onSaveRequest;
            void askHost(Promise.resolve().then(() => ask(request)))
              .then(
                (yes) => {
                  saveAsked = false;
                  if (yes === true && !disposed) saveToDisk(request);
                },
                () => {
                  saveAsked = false;
                }
              );
            return;
          }
          // One question at a time, a nested app's among them.
          if (saveEl) {
            saveAsked = false;
            return;
          }
          // The container's own bar, above the app's box and out of its stylesheet's reach: it
          // names the app and the file.
          const holder = document.createElement('div');
          holder.setAttribute('data-softn-container-save', '');
          holder.style.cssText = CONSENT_STYLE;
          let settled = false;
          const finish = (save: boolean) => {
            if (settled) return;
            settled = true;
            holder.remove();
            if (saveEl === holder) saveEl = null;
            if (cancelActiveSave === cancel) cancelActiveSave = null;
            saveAsked = false;
            if (save && !disposed) saveToDisk(request);
          };
          const cancel = () => finish(false);
          holder.attachShadow({ mode: 'closed' }).appendChild(
            renderSaveBar(hostLabel(archive.manifest.name) || 'This app', request.name, request.size, (save) => {
              finish(save === true);
            })
          );
          frameEl.insertBefore(holder, boxEl);
          asking(holder);
          saveEl = holder;
          cancelActiveSave = cancel;
        },
        onEvent: (nodeId, eventType, props, syncChanges, answered) => {
          const dispatchEventNow = (
            nid: number,
            etype: string,
            eprops: Record<string, unknown>,
            esync: unknown[],
            eans?: (eventBits: number) => void
          ): number => {
            const tid = turnSeq++;
            if (eans) pendingAnswers.set(tid, eans);
            if (useWorkerIsolation) {
              const wd = setTimeout(() => {
                pendingWatchdogs.delete(tid);
                currentTransport?.terminate();
                options.onError?.(
                  new Error(`Container terminated: event "${etype}" exceeded ${limits.turnTimeoutMs}ms time limit`)
                );
                showStopped(`its script took more than ${Math.round(limits.turnTimeoutMs / 1000)} seconds to answer a ${etype} and did not finish.`);
              }, limits.turnTimeoutMs);
              pendingWatchdogs.set(tid, wd);
            }
            currentTransport?.post({
              type: 'event',
              turnId: tid,
              nodeId: nid,
              eventType: etype,
              props: eprops,
              syncChanges: esync,
            });
            return tid;
          };

          if (useWorkerIsolation && !answered) {
            if (eventType === 'wheel') {
              if (wheelInFlightTurnId !== null) {
                if (pendingWheel) {
                  pendingWheel.nodeId = nodeId;
                  pendingWheel.syncChanges = mergeSyncChanges(pendingWheel.syncChanges, syncChanges);
                  const nextProps = { ...props };
                  nextProps.deltaX = (Number(pendingWheel.props.deltaX) || 0) + (Number(props.deltaX) || 0);
                  nextProps.deltaY = (Number(pendingWheel.props.deltaY) || 0) + (Number(props.deltaY) || 0);
                  nextProps.deltaZ = (Number(pendingWheel.props.deltaZ) || 0) + (Number(props.deltaZ) || 0);
                  pendingWheel.props = nextProps;
                } else {
                  pendingWheel = { nodeId, eventType, props: { ...props }, syncChanges };
                }
                return;
              }
              wheelInFlightTurnId = dispatchEventNow(nodeId, eventType, props, syncChanges);
              return;
            }
          }
          const moveKey =
            useWorkerIsolation && !answered && COALESCE_MOVE_EVENTS.has(eventType)
              ? typeof props.pointerId === 'number'
                ? `${eventType}:${props.pointerId}`
                : eventType
              : null;
          if (moveKey !== null && inFlightCoalesced.has(moveKey)) {
            // The latest waits, with what the moves it stands for told of the page.
            const waiting = pendingCoalesced.get(moveKey);
            pendingCoalesced.delete(moveKey);
            pendingCoalesced.set(moveKey, {
              nodeId,
              eventType,
              props: waiting ? withMovementOf(waiting.props, props) : props,
              syncChanges: waiting ? mergeSyncChanges(waiting.syncChanges, syncChanges) : syncChanges,
            });
            return;
          }
          if (useWorkerIsolation && pendingCoalesced.size > 0) {
            // What the person does now came after the moves still waiting: they are told first.
            // (Only a pointermove was, and only before a press: a mouseup was told before the
            // mousemove that came before it, and a touchend before its last touchmove.)
            for (const [key, waiting] of [...pendingCoalesced]) {
              pendingCoalesced.delete(key);
              inFlightCoalesced.set(key, dispatchEventNow(waiting.nodeId, waiting.eventType, waiting.props, waiting.syncChanges));
            }
          }
          const tid = dispatchEventNow(nodeId, eventType, props, syncChanges, answered);
          if (moveKey !== null) inFlightCoalesced.set(moveKey, tid);
        },
        onSync: (changes) => {
          currentTransport?.post({ type: 'sync', changes });
        },
        onTitleChange: (title) => {
          options.onTitleChange?.(title);
        },
        onExternalLink: options.onExternalLink,
        onNavigate: (href) => {
          void navigateTo(href, true).catch((err) => options.onError?.(err instanceof Error ? err : new Error(String(err))));
        },
        onFormSubmit: backendTransport && !agent
          ? (req) => {
              void submitForm(req).catch((err) => options.onError?.(err instanceof Error ? err : new Error(String(err))));
            }
          : undefined,
        onCustomTag: (tag) => {
          void ensureUiExtension(tag, runtimeUrl);
        },
        onThreeOps: (canvas, canvasId, ops) => {
          void handleThreeOps(canvas, canvasId, ops);
        },
        onSound: (ops, nodeById) => whenAudio((audio) => audio.graph.take(ops, nodeById)),
        // What the page could not do for the app, in its console with what it prints.
        onWarning: (text) => {
          if (owns()) options.onConsole?.('warn', text);
        },
      },
    });
    currentPatcher = patcher;
    if (paused) {
      patcher.input.setActive(false);
      patcher.media.setPaused(true);
    }

    // The page's own stylesheets are sanitized according to whether `net` is currently granted;
    // re-sanitize in either direction whenever `net` is granted or revoked.
    let styledWithNet = grantedCaps.has('net');
    restylePageForNet = () => {
      const nowWithNet = grantedCaps.has('net');
      if (styledWithNet === nowWithNet || disposed || !owns() || currentPatcher !== patcher) return;
      styledWithNet = nowWithNet;
      const again = prepareHtmlDocument(html, pagePath, archive, permissions, nowWithNet, fontScope, embeds, savedLogins);
      styleEl.textContent = [PAGE_BASE_CSS, ...again.styles].join('\n');
      staticFontFaces = again.styles.map((s) => extractSanitizedFontFaces(s, fontScope.prefix)).filter(Boolean).join('\n');
      syncHostFonts();
    };

    const initialTags = prepared.mountInitialDom(viewportEl, patcher.nodes, docRootEl);
    // As loud as the page before it left the app.
    if (audioHost) patcher.media.setVolume(audioHost.volume);
    patcher.media.adoptAll(patcher.nodes);
    patcher.adoptReadableImages(viewportEl);
    patcher.adoptEmbeds();
    patcher.adoptUiExtensions(viewportEl);
    for (const tag of initialTags) {
      void ensureUiExtension(tag, runtimeUrl);
    }

    // Zero-script static HTML fast path: when the page has no runnable `<script>`,
    // no inline `on*` event handlers, and no embedded backend, mount the sanitized DOM
    // immediately with zero Worker spawn and zero WASM compilation (all `<a href>`
    // internal navigation and CSS interactions already run natively via HostDomPatcher).
    const hasInlineEventHandler = (nodes: readonly { h?: Record<string, string>; c?: unknown[] }[]): boolean => {
      for (const n of nodes) {
        if (n.h && Object.keys(n.h).length > 0) return true;
        if (Array.isArray(n.c) && hasInlineEventHandler(n.c as readonly { h?: Record<string, string>; c?: unknown[] }[])) {
          return true;
        }
      }
      return false;
    };
    if (
      prepared.scripts.length === 0 &&
      // (A popover's button opens it with no script, and the app's side is what opens one.)
      !/\bpopovertarget\b/i.test(html) &&
      !Object.keys(prepared.seed.bodyAttrs ?? {}).some((name) => name.startsWith('on')) &&
      !backendTransport &&
      !hasInlineEventHandler(prepared.seed.body as unknown as readonly { h?: Record<string, string>; c?: unknown[] }[])
    ) {
      emitStatus({ phase: 'ready', message: 'Ready', percent: 100 });
      if (!disposed && owns() && currentPatcher === patcher) {
        options.onPageChange?.(pagePath, archive.manifest);
      }
      return;
    }

    if (levelArchive || !cachedWorkerVfs) {
      // The page is on the screen: a link followed meanwhile is waited for, as it is below.
      let followed: Promise<void> | undefined;
      const reading = (replacement?: Promise<void>) => { followed = replacement; };
      pendingPage = reading;
      await archive.readAhead('worker');
      if (pendingPage === reading) pendingPage = undefined;
      if (followed) return followed;
      if (disposed || !owns() || currentPatcher !== patcher) return;
    }
    // The home file map is reusable. A child owns its files until page
    // teardown; its arrival is already present in that archive.
    const files=levelArchive ? archive.exportWorkerVfs() : (cachedWorkerVfs ??= archive.exportWorkerVfs());
    const binaryFiles=files.binaryFiles;
    const textFiles=level && !levelArchive ? {...files.textFiles,'studio-levels.json':level.arrival} : files.textFiles;
    activeTier = selectEngineTier(prepared.scripts, textFiles, archive.manifest.pythonPackages);

    // Boot Worker (or inline session when `isolation: 'inline'` or `Worker` is absent in JSDOM)
    await new Promise<void>((resolveReady, rejectReady) => {
      let settledReady = false;
      pendingPage = resolveReady;

      const replyToRequest = async (msg: Extract<WorkerToHostMsg, { type: 'host-request' }>) => {
        const transport = currentTransport;
        if (!transport || currentPatcher !== patcher || !owns()) return;
        const { action, input } = msg.payload;
        let result: unknown;
        try {
          if (msg.kind !== 'backend.call' || !options.backendCall) throw new Error('This app has no connected backend.');
          // FormLogic's native JSON route accepts up to 6 MiB; sandboxed file uploads accept up to 25 MiB binary (~34 MiB base64).
          const limit =
            action === 'formlogicOfferBundle'
              ? 88 * 1024 * 1024
              : action === 'formlogicUpload'
                ? 35 * 1024 * 1024
                : action === 'nativeRequest'
                  ? 6 * 1024 * 1024
                  : 32768;
          if (typeof action !== 'string' || !/^[a-z][a-zA-Z0-9_-]{0,63}$/.test(action) || typeof input !== 'string' || input.length > limit) {
            throw new Error('Invalid backend request.');
          }
          const args: unknown = JSON.parse(input);
          if (!args || typeof args !== 'object' || Array.isArray(args)) throw new Error('Backend input must be an object.');
          result = await options.backendCall(action, args as Record<string, unknown>);
        } catch (error) {
          result = { error: error instanceof Error ? error.message : 'Backend request failed.' };
        }
        if (!disposed && owns() && currentTransport === transport) {
          transport.post({ type: 'host-reply', requestId: msg.requestId, ok: true, result });
        }
      };

      const onWorkerMessage = (msg: WorkerToHostMsg) => {
        if (disposed || !owns() || currentPatcher !== patcher) {
          if (msg.type === 'webgl-frame') {
            try { msg.bitmap.close(); } catch { /* ignore */ }
          }
          resolveReady();
          return;
        }
        switch (msg.type) {
          case 'agent-report':
            if (agent && currentTransport) agent.report(msg.json, (command) => {
              if (!currentTransport || disposed || !owns() || currentPatcher !== patcher) throw new Error('REVOKED');
              currentTransport.post(command);
            });
            break;
          case 'page-style-wanted': {
            stopFacts?.();
            const facts = followFacts(boxEl, docRootEl, (changed) => { if (currentPatcher === patcher) currentTransport?.post({ type: 'page-style', facts: changed }); });
            stopFacts = facts.stop;
            currentTransport?.post({ type: 'page-style', entry: archive.toFrontendVfsPath(pagePath), sheets: prepared.sheets, gaps: prepared.gaps, facts: facts.now });
            break;
          }
          case 'ready':
            clearInitWatchdog();
            if (!settledReady) {
              settledReady = true;
              pendingPage = undefined;
              if (!agent) setTimeout(() => { if (!disposed) loadAudio().catch(() => undefined); }, 0);
              emitStatus({
                phase: 'ready',
                message: 'Ready',
                percent: 100,
              });
              resolveReady();
            }
            break;

          case 'ops':
            if (msg.rafReply) {
              rafInFlight = false;
              clearRafWatchdog();
            }
            if (msg.turnId !== undefined) {
              const wd = pendingWatchdogs.get(msg.turnId);
              if (wd) {
                clearTimeout(wd);
                pendingWatchdogs.delete(msg.turnId);
              }
              if (msg.turnId === wheelInFlightTurnId) {
                wheelInFlightTurnId = null;
                if (pendingWheel && !disposed) {
                  const nextW = pendingWheel;
                  pendingWheel = null;
                  const nextTid = turnSeq++;
                  if (useWorkerIsolation) {
                    const nwd = setTimeout(() => {
                      pendingWatchdogs.delete(nextTid);
                      currentTransport?.terminate();
                      options.onError?.(new Error(`Container terminated: event "wheel" exceeded ${limits.turnTimeoutMs}ms time limit`));
                      showStopped(`its script took more than ${Math.round(limits.turnTimeoutMs / 1000)} seconds to answer a wheel and did not finish.`);
                    }, limits.turnTimeoutMs);
                    pendingWatchdogs.set(nextTid, nwd);
                  }
                  wheelInFlightTurnId = nextTid;
                  currentTransport?.post({
                    type: 'event',
                    turnId: nextTid,
                    nodeId: nextW.nodeId,
                    eventType: nextW.eventType,
                    props: nextW.props,
                    syncChanges: nextW.syncChanges,
                  });
                }
              } else {
                for (const [evKey, inflightTid] of inFlightCoalesced) {
                  if (inflightTid === msg.turnId) {
                    inFlightCoalesced.delete(evKey);
                    const nextEv = pendingCoalesced.get(evKey);
                    if (nextEv && !disposed) {
                      pendingCoalesced.delete(evKey);
                      const nextTid = turnSeq++;
                      if (useWorkerIsolation) {
                        const nwd = setTimeout(() => {
                          pendingWatchdogs.delete(nextTid);
                          currentTransport?.terminate();
                          options.onError?.(new Error(`Container terminated: event "${nextEv.eventType}" exceeded ${limits.turnTimeoutMs}ms time limit`));
                          showStopped(`its script took more than ${Math.round(limits.turnTimeoutMs / 1000)} seconds to answer a ${nextEv.eventType} and did not finish.`);
                        }, limits.turnTimeoutMs);
                        pendingWatchdogs.set(nextTid, nwd);
                      }
                      inFlightCoalesced.set(evKey, nextTid);
                      currentTransport?.post({
                        type: 'event',
                        turnId: nextTid,
                        nodeId: nextEv.nodeId,
                        eventType: nextEv.eventType,
                        props: nextEv.props,
                        syncChanges: nextEv.syncChanges,
                      });
                    }
                    break;
                  }
                }
              }
            }
            if (msg.ops.length > 0) {
              patcher.applyOps(msg.ops, msg.turnId === undefined ? undefined : pendingAnswers.get(msg.turnId));
              for (const go of afterOps.splice(0)) go();
            }
            if (msg.wantsRaf || (!rafInFlight && rafWantedWhileInFlight)) {
              rafWantedWhileInFlight = false;
              scheduleNextRaf();
            }
            // Whoever waited for the script's answer to this event has it now, after what
            // the script drew in answering.
            if (msg.turnId !== undefined) {
              const answered = pendingAnswers.get(msg.turnId);
              if (answered) {
                pendingAnswers.delete(msg.turnId);
                answered(typeof msg.eventBits === 'number' ? msg.eventBits : 0);
              }
            }
            break;

          case 'webgl-frame':
            patcher.presentWebGLFrame(msg.canvasId, msg.bitmap, msg.width, msg.height);
            break;

          case 'audio-stream':
            if (agent || !currentTransport) break;
            whenAudio((audio) => {
              if (msg.cmd === 'push') {
                audio.pushStream(msg.streamId, msg.payload as AudioStreamBlock);
              } else if (msg.cmd === 'update') {
                audio.updateStream(msg.streamId, msg.payload as AudioStreamUpdateOptions);
              } else if (msg.cmd === 'close') {
                audio.closeStream(msg.streamId);
              }
            });
            break;

          case 'sound-bytes':
            whenAudio((audio) => audio.graph.bytes(msg.data));
            break;

          case 'session-route':
            if (isSafeVirtualRoute(msg.urlPath)) {
              currentUrlPath = msg.urlPath;
              const routePath = msg.urlPath.split(/[?#]/)[0].replace(/^\/+/, '');
              const feRoot = archive.manifest.frontendRoot ? `${archive.manifest.frontendRoot.replace(/\/+$/, '')}/` : '';
              const nextEntryPath = routePath ? `${feRoot}${routePath}` : archive.manifest.main;
              currentPageEntryPath = nextEntryPath;
              patcher.setEntryPath(nextEntryPath);
              updateNavUi();
              liveSession.urlPath = msg.urlPath;
              persistSessionSoon();
              options.onRouteChange?.(msg.urlPath, true);
            }
            break;

          case 'session-storage-write':
            // Kept for the app's next page however the mount keeps it: saved only with
            // persistStorage (persistSessionSoon), and for as long as the mount without it.
            if (msg.op === 'set' && typeof msg.key === 'string' && typeof msg.value === 'string' && !BLOCKED_SESSION_KEYS.has(msg.key)) {
              const oldVal = Object.prototype.hasOwnProperty.call(liveSession.sessionStorage, msg.key)
                ? liveSession.sessionStorage[msg.key]
                : null;
              const replaced = oldVal !== null ? (msg.key.length + oldVal.length) * 2 : 0;
              const nextTotal = liveSessionStorageBytes - replaced + (msg.key.length + msg.value.length) * 2;
              if (nextTotal <= limits.storageQuotaBytes) {
                liveSession.sessionStorage[msg.key] = msg.value;
                liveSessionStorageBytes = nextTotal;
                persistSessionSoon();
              }
            } else if (msg.op === 'remove' && typeof msg.key === 'string' && !BLOCKED_SESSION_KEYS.has(msg.key)) {
              const oldVal = Object.prototype.hasOwnProperty.call(liveSession.sessionStorage, msg.key)
                ? liveSession.sessionStorage[msg.key]
                : null;
              if (oldVal !== null) {
                liveSessionStorageBytes = Math.max(0, liveSessionStorageBytes - (msg.key.length + oldVal.length) * 2);
              }
              delete liveSession.sessionStorage[msg.key];
              persistSessionSoon();
            } else if (msg.op === 'clear') {
              liveSession.sessionStorage = Object.create(null) as Record<string, string>;
              liveSessionStorageBytes = 0;
              persistSessionSoon();
            }
            break;

          case 'console':
            if (options.onConsole) {
              options.onConsole(msg.level, msg.text);
            } else if (msg.level === 'error') {
              console.error(`[${archive.manifest.name}]`, msg.text);
            } else {
              console.warn(`[${archive.manifest.name}]`, msg.text);
            }
            break;

          case 'storage-write':
            // Without persistStorage there is no page storage (`storage`): what the app keeps
            // lasts as long as the mount, in liveSession, for its next page.
            if (!owns() || currentPatcher !== patcher) break;
            // A value that would take what the app keeps past its quota is not kept: the
            // Worker refuses it first, and this holds whatever the Worker sends.
            {
              let oldStorageBytes = 0;
              if (msg.op === 'set') {
                if (typeof msg.key !== 'string' || typeof msg.value !== 'string') break;
                if (storage) {
                  try {
                    const prev = storage.getItem(`${storageBase}ls:${msg.key}`);
                    if (prev !== null) oldStorageBytes = (msg.key.length + prev.length) * 2;
                  } catch {
                    oldStorageBytes = 0;
                  }
                  if (cachedPersistedBytes === null) {
                    cachedPersistedBytes = persistedTotalBytes(storageBase, storage);
                  }
                  const nextTotal = cachedPersistedBytes - oldStorageBytes + (msg.key.length + msg.value.length) * 2;
                  if (nextTotal > limits.storageQuotaBytes) break;
                }
              } else if (msg.op === 'remove' && typeof msg.key === 'string' && storage && cachedPersistedBytes !== null) {
                try {
                  const prev = storage.getItem(`${storageBase}ls:${msg.key}`);
                  if (prev !== null) oldStorageBytes = (msg.key.length + prev.length) * 2;
                } catch {
                  cachedPersistedBytes = null;
                }
              }
              const changed = msg.op === 'clear' ? persistedStorageKeys(storageBase, storage) : typeof msg.key === 'string' ? [`${storageBase}ls:${msg.key}`] : [];
              const kept = persistStorage && applyPersistedStorageOp(storageBase, msg.op, msg.key, msg.value, storage);
              if (persistStorage) storageKept(kept);
              if (kept && storage) {
                if (msg.op === 'set' && typeof msg.key === 'string' && typeof msg.value === 'string' && cachedPersistedBytes !== null) {
                  cachedPersistedBytes = Math.max(0, cachedPersistedBytes - oldStorageBytes + (msg.key.length + msg.value.length) * 2);
                } else if (msg.op === 'remove' && cachedPersistedBytes !== null) {
                  cachedPersistedBytes = Math.max(0, cachedPersistedBytes - oldStorageBytes);
                } else if (msg.op === 'clear') {
                  cachedPersistedBytes = null;
                }
              } else if (!kept) {
                cachedPersistedBytes = null;
              }
              if (kept || !storage) {
                // The session keeps a copy of the app's localStorage only where the page has no
                // storage to keep it in (flushSessionNow): a key kept there is not a session to save.
                if (msg.op === 'set' && typeof msg.key === 'string' && typeof msg.value === 'string') {
                  const oldVal = Object.prototype.hasOwnProperty.call(liveSession.localStorage, msg.key)
                    ? liveSession.localStorage[msg.key]
                    : null;
                  const replaced = oldVal !== null ? (msg.key.length + oldVal.length) * 2 : 0;
                  const nextLiveBytes = liveLocalStorageBytes - replaced + (msg.key.length + msg.value.length) * 2;
                  if (!storage && nextLiveBytes > limits.storageQuotaBytes) break;
                  // liveSession.localStorage uses Object.create(null), so keys like '__proto__' are safe data properties.
                  liveSession.localStorage[msg.key] = msg.value;
                  liveLocalStorageBytes = nextLiveBytes;
                  if (!storage) persistSessionSoon();
                } else if (msg.op === 'remove' && typeof msg.key === 'string') {
                  const oldVal = Object.prototype.hasOwnProperty.call(liveSession.localStorage, msg.key)
                    ? liveSession.localStorage[msg.key]
                    : null;
                  if (oldVal !== null) {
                    liveLocalStorageBytes = Math.max(0, liveLocalStorageBytes - (msg.key.length + oldVal.length) * 2);
                  }
                  delete liveSession.localStorage[msg.key];
                  if (!storage) persistSessionSoon();
                } else if (msg.op === 'clear') {
                  liveSession.localStorage = Object.create(null) as Record<string, string>;
                  liveLocalStorageBytes = 0;
                  if (!storage) persistSessionSoon();
                }
              }
              if (kept) tellNeighbours(storageBase, heard, changed);
            }
            break;

          case 'db-write':
            // Its records take what its localStorage has left of the one quota.
            if (persistStorage && owns() && currentPatcher === patcher) {
              cachedPersistedBytes = null;
              storageKept(keepRecords(msg.collection, msg.records, msg.id));
            } else if (!persistStorage && owns() && currentPatcher === patcher) {
              keepRecordsForMount(msg.collection, msg.records);
            }
            break;

          case 'idb-writes': {
            // Answered to the session that sent them: a transaction is complete once they are kept.
            const sender = currentTransport;
            const batch = msg.id;
            void keepIdbParts(msg.parts).then((ok) => {
              if (!disposed && sender && currentTransport === sender) sender.post({ type: 'idb-kept', id: batch, ok });
            });
            break;
          }

          case 'idb-hold':
            holdIdb(msg.id, msg.name);
            break;

          case 'idb-release':
            releaseIdb(msg.name);
            break;

          case 'host-request': {
            // The only extra channel for an app is fetch to its own disposable
            // backend. Never proxy host RPC, SQLite, sockets or network requests.
            if (agent &&
                !(msg.kind === 'apps.op' && msg.payload?.op === 'studio_level' && agent.mode === 'headless') &&
                !(msg.kind === 'backend.fetch' && localBackendTransport?.kind === 'local-worker' &&
                  backendTransport === localBackendTransport && agentBackendRoute(backendRouting, msg.payload?.path))) {
              currentTransport?.post({ type: 'host-reply', requestId: msg.requestId, ok: false, error: 'DENIED' });
              break;
            }
            if (msg.kind === 'backend.call') {
              void replyToRequest(msg);
              break;
            }
            const sender = currentTransport;
            const requestId = msg.requestId;
            const reply = (ok: boolean, result?: unknown, error?: string) => {
              if (!disposed && sender && currentTransport === sender) {
                sender.post({ type: 'host-reply', requestId, ok, ...(ok ? { result } : { error }) });
              }
            };
            if (msg.kind === 'net.fetch') {
              if (!options.netFetchHandler) {
                reply(false, undefined, 'No host network handler is configured for this container');
                break;
              }
              const payload = msg.payload ?? {};
              const url = String(payload.url ?? '');
              if (!isExternalUrlAllowed(url, permissions.permissions?.net, grantedCaps.has('net'))) {
                reply(false, undefined, `Network access to ${url} is not permitted by this container`);
                break;
              }
              const methodUpper = String(payload.method ?? 'GET').toUpperCase();
              if (!/^(?:GET|HEAD|POST|PUT|PATCH|DELETE|OPTIONS)$/.test(methodUpper)) {
                reply(false, undefined, `Disallowed HTTP method: ${methodUpper}`);
                break;
              }
              if (typeof payload.bodyBase64 === 'string' && payload.bodyBase64.length > MAX_BACKEND_FETCH_BODY_B64) {
                reply(false, undefined, 'Network request body exceeds maximum size limit');
                break;
              }
              const FORBIDDEN_HOST_NET_HEADERS = new Set([
                'cookie', 'host', 'origin', 'referer', 'content-length',
                'transfer-encoding', 'connection', 'upgrade', 'te', 'trailer', 'keep-alive', 'x-real-ip',
              ]);
              const rawHeaders: Record<string, string> = {};
              if (payload.headers && typeof payload.headers === 'object') {
                for (const [k, v] of Object.entries(payload.headers as Record<string, unknown>)) {
                  const lower = k.toLowerCase();
                  const val = String(v);
                  if (
                    !/^[a-z0-9-]+$/.test(lower) ||
                    FORBIDDEN_HOST_NET_HEADERS.has(lower) ||
                    lower.startsWith('sec-') ||
                    lower.startsWith('proxy-') ||
                    lower.startsWith('x-forwarded-') ||
                    lower.startsWith('x-formlogic') ||
                    /[\r\n\0]/.test(k) ||
                    /[\r\n\0]/.test(val)
                  ) {
                    continue;
                  }
                  rawHeaders[k] = val;
                }
              }
              void options
                .netFetchHandler({
                  url,
                  method: methodUpper,
                  headers: rawHeaders,
                  ...(typeof payload.bodyBase64 === 'string' && payload.bodyBase64.length > 0
                    ? { bodyBase64: payload.bodyBase64 }
                    : {}),
                })
                .then(
                  (resp) => {
                    if (!grantedCaps.has('net')) {
                      reply(false, undefined, 'Network permission was revoked');
                      return;
                    }
                    const hdrObj: Record<string, string> = Object.create(null) as Record<string, string>;
                    for (const [k, v] of Object.entries(resp.headers ?? {})) {
                      const lower = k.toLowerCase();
                      if (lower === 'set-cookie') continue;
                      hdrObj[lower] = String(v);
                    }
                    const maxRespB64 = MAX_BACKEND_FETCH_BODY_B64;
                    let base64 = '';
                    if (typeof resp.base64 === 'string') {
                      if (resp.base64.length > maxRespB64) {
                        reply(false, undefined, 'Network response exceeds maximum size limit');
                        return;
                      }
                      base64 = resp.base64;
                    } else if (typeof resp.body === 'string' && resp.body.length > 0) {
                      const encoded = new TextEncoder().encode(resp.body);
                      if (Math.ceil(encoded.byteLength / 3) * 4 > maxRespB64) {
                        reply(false, undefined, 'Network response exceeds maximum size limit');
                        return;
                      }
                      base64 = bytesToBase64(encoded);
                    }
                    reply(true, {
                      ok: Boolean(resp.ok),
                      status: Number(resp.status) || 0,
                      statusText: String(resp.statusText ?? ''),
                      headers: hdrObj,
                      base64,
                    });
                  },
                  (err) => reply(false, undefined, err instanceof Error ? err.message : String(err))
                );
              break;
            }
            if (msg.kind === 'backend.fetch') {
              if (!backendTransport) {
                reply(false, undefined, 'No backend transport is configured for this container');
                break;
              }
              const payload = msg.payload ?? {};
              if (typeof payload.bodyBase64 === 'string' && payload.bodyBase64.length > MAX_BACKEND_FETCH_BODY_B64) {
                reply(false, undefined, 'Backend request body exceeds maximum size limit');
                break;
              }
              let bodyBytes: Uint8Array | undefined;
              try {
                bodyBytes =
                  typeof payload.bodyBase64 === 'string' && payload.bodyBase64.length > 0
                    ? base64ToBytes(payload.bodyBase64)
                    : undefined;
              } catch {
                reply(false, undefined, 'Invalid base64 request body');
                break;
              }
              const rawHeaders: Record<string, string> = {};
              if (payload.headers && typeof payload.headers === 'object') {
                for (const [k, v] of Object.entries(payload.headers as Record<string, unknown>)) {
                  rawHeaders[k] = String(v);
                }
              }
              void backendTransport
                .fetch({
                  method: String(payload.method ?? 'GET'),
                  path: String(payload.path ?? '/'),
                  query: String(payload.query ?? ''),
                  headers: rawHeaders,
                  body: bodyBytes,
                })
                .then(
                  (resp) => {
                    // No prototype: a header named `constructor` or `toString` is a header, not the
                    // object's own (it read as "function Object() { [native code] }, …").
                    const hdrObj: Record<string, string> = Object.create(null) as Record<string, string>;
                    for (const [k, v] of resp.headers) {
                      const lower = k.toLowerCase();
                      // Fetch spec hides Set-Cookie from JS-visible Response.headers;
                      // VirtualCookieJar already captured it on BackendTransport.
                      if (lower === 'set-cookie') continue;
                      hdrObj[lower] = lower in hdrObj ? `${hdrObj[lower]}, ${v}` : v;
                    }
                    reply(true, {
                      ok: resp.status >= 200 && resp.status < 300,
                      status: resp.status,
                      statusText: resp.statusText,
                      headers: hdrObj,
                      base64: resp.body.byteLength > 0 ? bytesToBase64(resp.body) : '',
                    });
                  },
                  (err) => reply(false, undefined, err instanceof Error ? err.message : String(err))
                );
              break;
            }
            if (msg.kind === 'backend.ws.open') {
              const id = String(msg.payload?.id ?? '');
              const wsPath = String(msg.payload?.path ?? '/ws');
              const protocols = Array.isArray(msg.payload?.protocols)
                ? (msg.payload.protocols as unknown[]).map((p) => String(p))
                : [];
              if (!id || backendSockets.has(id) || backendSockets.size >= MAX_BACKEND_SOCKETS) {
                const errMsg = !id
                  ? 'Missing WebSocket id'
                  : backendSockets.has(id)
                    ? 'Duplicate backend WebSocket id'
                    : 'Too many open backend WebSockets';
                if (!disposed && sender && currentTransport === sender) {
                  sender.post({ type: 'ws-event', id, event: { type: 'error', message: errMsg } });
                  sender.post({ type: 'ws-event', id, event: { type: 'close', code: 1008, reason: errMsg, wasClean: false } });
                }
                reply(false, undefined, errMsg);
                break;
              }
              if (backendTransport?.openWebSocket) {
                let closedSync = false;
                try {
                  const handle = backendTransport.openWebSocket(wsPath, protocols, (event) => {
                    if (event.type === 'close') {
                      closedSync = true;
                      backendSockets.delete(id);
                    }
                    if (!disposed && sender && currentTransport === sender) {
                      sender.post({ type: 'ws-event', id, event });
                    }
                  });
                  if (!closedSync) {
                    backendSockets.set(id, handle);
                  }
                } catch (err) {
                  const errMsg = err instanceof Error ? err.message : String(err);
                  if (!disposed && sender && currentTransport === sender) {
                    sender.post({ type: 'ws-event', id, event: { type: 'error', message: errMsg } });
                    sender.post({ type: 'ws-event', id, event: { type: 'close', code: 1006, reason: errMsg, wasClean: false } });
                  }
                  reply(false, undefined, errMsg);
                  break;
                }
              } else if (!disposed && sender && currentTransport === sender) {
                sender.post({ type: 'ws-event', id, event: { type: 'error', message: 'Backend transport does not support WebSockets' } });
                sender.post({ type: 'ws-event', id, event: { type: 'close', code: 1006, reason: 'WebSockets unsupported by backend transport', wasClean: false } });
              }
              reply(true, { ok: true });
              break;
            }
            if (msg.kind === 'backend.ws.send') {
              const id = String(msg.payload?.id ?? '');
              const handle = backendSockets.get(id);
              if (handle) {
                const isBin = Boolean(msg.payload?.binary);
                const data = String(msg.payload?.data ?? '');
                const maxLen = isBin ? MAX_BACKEND_WS_B64_CHARS : MAX_BACKEND_WS_TEXT_CHARS;
                if (data.length > maxLen) {
                  reply(false, undefined, 'WebSocket message exceeds maximum size limit');
                  break;
                }
                try {
                  handle.send(isBin ? base64ToBytes(data) : data);
                } catch (err) {
                  reply(false, undefined, err instanceof Error ? err.message : String(err));
                  break;
                }
              }
              reply(true, { ok: true });
              break;
            }
            if (msg.kind === 'backend.ws.close') {
              const id = String(msg.payload?.id ?? '');
              const handle = backendSockets.get(id);
              if (handle) {
                backendSockets.delete(id);
                try {
                  handle.close(
                    typeof msg.payload?.code === 'number' ? msg.payload.code : 1000,
                    typeof msg.payload?.reason === 'string' ? msg.payload.reason : ''
                  );
                } catch {
                  // Ignore close error on already-closed transport
                }
              }
              reply(true, { ok: true });
              break;
            }
            if (msg.kind === 'sqlite.op') {
              // Security boundary: direct frontend access to named/persistent databases stays
              // strictly disabled whenever a backend owns the database. Isolated temporary
              // workspaces (`sqlite-workspace` capability) run in a separate ephemeral XDB instance
              // with zero access to backend databases or backend VFS files.
              const allowFrontendSqlite = !archive.manifest.backend && !options.backendTransport && !options.backendUrl;
              const op = String(msg.payload?.op ?? '') as SqliteOpName;
              const opArgs = Array.isArray(msg.payload?.args) ? msg.payload.args : [];
              const firstHandle = typeof opArgs[0] === 'number' ? opArgs[0] : Number.NaN;
              const isCreateTemp =
                op === 'create' &&
                !(opArgs[0] && typeof opArgs[0] === 'object' && (opArgs[0] as { temporary?: unknown }).temporary === false);
              const targetsWorkspaceHandle = Number.isInteger(firstHandle) && workspaceSqliteHandles.has(firstHandle);
              const isWorkspaceRequest =
                WORKSPACE_SQLITE_OP_SET.has(op) ||
                isCreateTemp ||
                (targetsWorkspaceHandle && !allowFrontendSqlite) ||
                (Boolean(msg.payload?.isWorkspace) && targetsWorkspaceHandle);

              if (op === 'open' || op === 'seed_json' || (op === 'create' && !isCreateTemp)) {
                if (!allowFrontendSqlite) {
                  reply(false, undefined, 'Direct frontend SQLite access is disabled when a backend is configured');
                  break;
                }
              } else if (WORKSPACE_SQLITE_OP_SET.has(op) || isCreateTemp || targetsWorkspaceHandle) {
                if (!grantedCaps.has('sqlite-workspace')) {
                  reply(false, undefined, 'Permission "sqlite-workspace" is required to use temporary SQLite workspaces or import SQLite binaries');
                  break;
                }
              } else if (!allowFrontendSqlite) {
                reply(false, undefined, 'Direct frontend SQLite access is disabled when a backend is configured');
                break;
              }

              const useIsolatedWorkspace = !allowFrontendSqlite && (isWorkspaceRequest || targetsWorkspaceHandle);
              const asker = currentTransport;
              const transportPromise = useIsolatedWorkspace
                ? ensureWorkspaceSqliteTransport()
                : ensureLocalSqliteTransport();

              void transportPromise
                .then(async (transport) => {
                  if (op === 'flush') {
                    if (targetsWorkspaceHandle || useIsolatedWorkspace) {
                      return {
                        dbKey: 'temporary',
                        state: 'saved',
                        revision: 0,
                        checksum: '',
                        bytes: 0,
                        updatedAt: Date.now(),
                        temporary: true,
                      };
                    }
                    const [target] = opArgs;
                    return transport.flushAndAck(
                      target === undefined || target === null ? undefined : typeof target === 'number' ? { handleId: target } : { dbKey: String(target) }
                    );
                  }
                  if (op === 'persistence_status') {
                    if (targetsWorkspaceHandle || useIsolatedWorkspace) {
                      return {
                        dbKey: 'temporary',
                        state: 'saved',
                        revision: 0,
                        checksum: '',
                        bytes: 0,
                        updatedAt: Date.now(),
                      };
                    }
                    return transport.getPersistenceStatus();
                  }
                  const res = await transport.sqliteOp(op, opArgs);
                  const made = (res as { id?: unknown } | null)?.id;
                  if (op === 'workspace_create' ? typeof made === 'string' : typeof made === 'number' && (isCreateTemp || op === 'import_bytes' || op === 'clone')) {
                    // Made for a page that is gone since: nothing will ask for it.
                    if (currentTransport !== asker) endSqlite(made as string | number, transport);
                    else pageSqlite.set(made as string | number, transport);
                  } else if (op === 'workspace_dispose' || op === 'dispose' || op === 'close') {
                    pageSqlite.delete(opArgs[0] as string | number);
                  }
                  if (
                    (op === 'workspace_create_db' ||
                      op === 'workspace_import_bytes' ||
                      op === 'import_bytes' ||
                      isCreateTemp ||
                      (op === 'clone' && (useIsolatedWorkspace || targetsWorkspaceHandle))) &&
                    res &&
                    typeof res === 'object' &&
                    typeof (res as { id?: unknown }).id === 'number'
                  ) {
                    workspaceSqliteHandles.add((res as { id: number }).id);
                  } else if ((op === 'dispose' || op === 'close') && Number.isInteger(firstHandle)) {
                    workspaceSqliteHandles.delete(firstHandle);
                  }
                  return res;
                })
                .then(
                  (res) => reply(true, res),
                  (err) => reply(false, undefined, err instanceof Error ? err.message : String(err))
                );
              break;
            }
            if (msg.kind === 'files.save_bytes' || msg.kind === 'files.op') {
              const confirmAndSaveBytes = async (
                rawName: string,
                rawType: string,
                bytes: Uint8Array,
                providedSha256?: string
              ): Promise<{ saved: boolean; cancelled?: boolean; name: string; size: number; sha256: string }> => {
                if (disposed || options.downloads === 'deny') {
                  throw new Error('File saving is disabled by this host');
                }
                if (bytes.byteLength > limits.maxBundleBytes) {
                  throw new Error(`File (${bytes.byteLength} bytes) exceeds maximum export size (${limits.maxBundleBytes} bytes)`);
                }
                const cleanName = hostFileName(rawName);
                const sha256 = providedSha256 || (await sha256Hex(bytes));
                const request: SaveRequest = {
                  name: cleanName,
                  type: rawType || 'application/octet-stream',
                  size: bytes.byteLength,
                  bytes,
                };
                let approved = false;
                if (saveEl || saveAsked) {
                  throw new Error('Another save confirmation is already pending');
                }
                if (nested && !currentPatcher?.consumeActivation()) {
                  throw new Error('Saving files requires a direct user click or key press inside the app');
                }
                if (options.onSaveRequest) {
                  saveAsked = true;
                  try {
                    approved = (await askHost(Promise.resolve().then(() => options.onSaveRequest!(request)))) === true;
                  } finally {
                    saveAsked = false;
                  }
                } else {
                  if (!currentPatcher?.consumeActivation()) {
                    throw new Error('Saving files requires a direct user click or key press inside the app');
                  }
                  saveAsked = true;
                  approved = await new Promise<boolean>((resolveSave) => {
                    const holder = document.createElement('div');
                    holder.setAttribute('data-softn-container-save', '');
                    holder.style.cssText = CONSENT_STYLE;
                    let settled = false;
                    const finish = (yes: boolean) => {
                      if (settled) return;
                      settled = true;
                      holder.remove();
                      if (saveEl === holder) saveEl = null;
                      if (cancelActiveSave === cancel) cancelActiveSave = null;
                      saveAsked = false;
                      resolveSave(yes && !disposed);
                    };
                    const cancel = () => finish(false);
                    holder.attachShadow({ mode: 'closed' }).appendChild(
                      renderSaveBar(hostLabel(archive.manifest.name) || 'This app', request.name, request.size, (yes) => {
                        finish(yes === true);
                      })
                    );
                    frameEl.insertBefore(holder, boxEl);
                    asking(holder);
                    saveEl = holder;
                    cancelActiveSave = cancel;
                  });
                }
                if (approved && !disposed) {
                  saveToDisk(request);
                  return { saved: true, name: request.name, size: request.size, sha256 };
                }
                return { saved: false, cancelled: true, name: request.name, size: request.size, sha256 };
              };

              if (msg.kind === 'files.save_bytes') {
                const rawBytes = msg.payload?.bytes;
                const bytes =
                  rawBytes instanceof Uint8Array
                    ? rawBytes
                    : rawBytes instanceof ArrayBuffer
                      ? new Uint8Array(rawBytes)
                      : null;
                if (!bytes) {
                  reply(false, undefined, 'Expected binary payload for save');
                  break;
                }
                void confirmAndSaveBytes(
                  String(msg.payload?.name ?? 'download.bin'),
                  String(msg.payload?.type ?? 'application/octet-stream'),
                  bytes,
                  typeof msg.payload?.sha256 === 'string' ? msg.payload.sha256 : undefined
                ).then(
                  (res) => reply(true, res),
                  (err) => reply(false, undefined, err instanceof Error ? err.message : String(err))
                );
                break;
              }

              const fop = String(msg.payload?.op ?? '');
              const fargs = Array.isArray(msg.payload?.args) ? msg.payload.args : [];
              void (async () => {
                switch (fop) {
                  case 'pick': {
                    if (!grantedCaps.has('files')) {
                      throw new Error('Permission "files" is required to pick files from the host');
                    }
                    const rawPickOpts =
                      fargs[0] && typeof fargs[0] === 'object' && !Array.isArray(fargs[0])
                        ? (fargs[0] as { accept?: string[] | string; multiple?: boolean; maxBytes?: number })
                        : {};
                    const normalizedAccept = Array.isArray(rawPickOpts.accept)
                      ? rawPickOpts.accept.map((s) => String(s)).filter(Boolean)
                      : typeof rawPickOpts.accept === 'string' && rawPickOpts.accept.trim()
                        ? rawPickOpts.accept.split(',').map((s) => s.trim()).filter(Boolean)
                        : undefined;
                    const pickOpts: { accept?: string[]; multiple?: boolean; maxBytes?: number } = {
                      ...(normalizedAccept && normalizedAccept.length > 0 ? { accept: normalizedAccept } : {}),
                      ...(rawPickOpts.multiple !== undefined ? { multiple: Boolean(rawPickOpts.multiple) } : {}),
                      ...(rawPickOpts.maxBytes !== undefined ? { maxBytes: rawPickOpts.maxBytes } : {}),
                    };
                    let chosen: HostPickedFile[];
                    if (options.onPickFiles) {
                      chosen = (await askHost(Promise.resolve(options.onPickFiles(pickOpts)))) ?? [];
                    } else if (typeof document !== 'undefined') {
                      if (!currentPatcher?.consumeActivation()) {
                        throw new Error('Picking files requires a direct user click or key press inside the app');
                      }
                      chosen = await new Promise<HostPickedFile[]>((resolvePick) => {
                        const input = document.createElement('input');
                        input.type = 'file';
                        if (pickOpts.multiple) input.multiple = true;
                        if (pickOpts.accept && pickOpts.accept.length > 0) {
                          input.accept = pickOpts.accept.join(',');
                        }
                        input.addEventListener('change', () => {
                          const list = Array.from(input.files ?? []).map((f) => ({
                            name: f.name,
                            size: f.size,
                            type: f.type || 'application/octet-stream',
                            lastModified: f.lastModified || 0,
                            slice: async (start: number, end: number) => new Uint8Array(await f.slice(start, end).arrayBuffer()),
                          }));
                          resolvePick(list);
                        });
                        input.addEventListener('cancel', () => resolvePick([]));
                        currentPatcher?.input.picks(input);
                        input.click();
                      });
                    } else {
                      chosen = [];
                    }
                    const metaList: Array<{ id: string; name: string; size: number; type: string; lastModified: number }> = [];
                    if (chosen.length > MAX_PICKED_FILES) {
                      throw new Error(`At most ${MAX_PICKED_FILES} files can be picked at once (${chosen.length} were chosen)`);
                    }
                    // Files of earlier picks make room, the oldest first: never one of these, which
                    // the app was then handed closed.
                    const earlier = [...pickedFiles.keys()].filter((id) => id.startsWith('file_'));
                    for (const id of earlier.slice(0, Math.max(0, earlier.length + chosen.length - MAX_PICKED_FILES))) pickedFiles.delete(id);
                    for (const file of chosen) {
                      const id = `file_${pickedFileSeq++}`;
                      pickedFiles.set(id, file);
                      metaList.push({
                        id,
                        name: file.name,
                        size: file.size,
                        type: file.type || 'application/octet-stream',
                        lastModified: file.lastModified ?? 0,
                      });
                    }
                    return { files: metaList };
                  }
                  case 'read_chunk': {
                    if (!grantedCaps.has('files')) {
                      throw new Error('Permission "files" is required to read files from the host');
                    }
                    const id = String(fargs[0] ?? '');
                    const file = pickedFiles.get(id);
                    if (!file) throw new Error('Unknown or closed file handle');
                    const offset = Math.max(0, Math.floor(Number(fargs[1] ?? 0)));
                    const length = Math.max(0, Math.min(4 * 1024 * 1024, Math.floor(Number(fargs[2] ?? 512 * 1024))));
                    const fileType = file.type || 'application/octet-stream';
                    if (offset >= file.size || length === 0) {
                      return { base64: '', byteLength: 0, size: file.size, type: fileType };
                    }
                    const chunk = await file.slice(offset, Math.min(file.size, offset + length));
                    return { base64: bytesToBase64(chunk), byteLength: chunk.byteLength, size: file.size, type: fileType };
                  }
                  case 'read_zip_text': {
                    if (!grantedCaps.has('files')) {
                      throw new Error('Permission "files" is required to read files from the host');
                    }
                    const id = String(fargs[0] ?? '');
                    const file = pickedFiles.get(id);
                    if (!file) throw new Error('Unknown or closed file handle');
                    const MAX_ZIP_PICK_BYTES = 16 * 1024 * 1024;
                    if (file.size > MAX_ZIP_PICK_BYTES) {
                      throw new Error(`Archive exceeds ${MAX_ZIP_PICK_BYTES} byte limit`);
                    }
                    const raw = await file.slice(0, file.size);
                    const hash = await sha256Hex(raw);
                    const entries = openBundleArchive(raw).readAll();
                    const files: Record<string, string> = Object.create(null);
                    const dec = new TextDecoder('utf-8', { fatal: false });
                    let totalChars = 0;
                    let count = 0;
                    for (const [entryPath, bytes] of entries) {
                      if (count >= 512) break;
                      if (entryPath.startsWith('__MACOSX/') || BLOCKED_SESSION_KEYS.has(entryPath)) continue;
                      const text = dec.decode(bytes);
                      totalChars += text.length;
                      if (totalChars > MAX_ZIP_PICK_BYTES) {
                        throw new Error('Decoded archive text exceeds limit');
                      }
                      files[entryPath] = text;
                      count++;
                    }
                    return { files, hash };
                  }
                  case 'close': {
                    pickedFiles.delete(String(fargs[0] ?? ''));
                    return { closed: true };
                  }
                  case 'writer_open': {
                    if (options.downloads === 'deny') {
                      throw new Error('File export is disabled by this host');
                    }
                    if (fileWriters.size >= 8) {
                      throw new Error('Too many open file writers (max 8)');
                    }
                    const wopts =
                      fargs[0] && typeof fargs[0] === 'object' && !Array.isArray(fargs[0])
                        ? (fargs[0] as { name?: string; type?: string; maxBytes?: number })
                        : {};
                    const writerId = `wr_${fileWriterSeq++}`;
                    const name = hostFileName(wopts.name || 'export.bin');
                    const maxBytes = Math.min(
                      limits.maxBundleBytes,
                      typeof wopts.maxBytes === 'number' && wopts.maxBytes > 0 ? Math.floor(wopts.maxBytes) : limits.maxBundleBytes
                    );
                    fileWriters.set(writerId, {
                      name,
                      type: typeof wopts.type === 'string' && wopts.type ? wopts.type : 'application/octet-stream',
                      chunks: [],
                      totalBytes: 0,
                      maxBytes,
                    });
                    return { writerId, name, maxBytes };
                  }
                  case 'writer_write': {
                    const writerId = String(fargs[0] ?? '');
                    const writer = fileWriters.get(writerId);
                    if (!writer) throw new Error('Unknown or closed file writer');
                    const raw = fargs[1];
                    const chunk =
                      raw instanceof Uint8Array
                        ? raw
                        : raw instanceof ArrayBuffer
                          ? new Uint8Array(raw)
                          : typeof raw === 'string'
                            ? base64ToBytes(raw)
                            : new Uint8Array(0);
                    if (writer.totalBytes + chunk.byteLength > writer.maxBytes) {
                      fileWriters.delete(writerId);
                      throw new Error(`Export exceeds maximum size limit (${writer.maxBytes} bytes)`);
                    }
                    if (chunk.byteLength > 0) {
                      writer.chunks.push(chunk.slice());
                      writer.totalBytes += chunk.byteLength;
                    }
                    return { bytesWritten: writer.totalBytes };
                  }
                  case 'writer_close': {
                    const writerId = String(fargs[0] ?? '');
                    const writer = fileWriters.get(writerId);
                    if (!writer) throw new Error('Unknown or closed file writer');
                    fileWriters.delete(writerId);
                    const merged = new Uint8Array(writer.totalBytes);
                    let off = 0;
                    for (const c of writer.chunks) {
                      merged.set(c, off);
                      off += c.byteLength;
                    }
                    return confirmAndSaveBytes(writer.name, writer.type, merged);
                  }
                  case 'writer_abort': {
                    fileWriters.delete(String(fargs[0] ?? ''));
                    return { aborted: true };
                  }
                  default:
                    throw new Error(`Unsupported files op: ${fop}`);
                }
              })().then(
                (res) => reply(true, res),
                (err) => reply(false, undefined, err instanceof Error ? err.message : String(err))
              );
              break;
            }
            if (msg.kind === 'apps.op') {
              const aop = String(msg.payload?.op ?? '');
              const aargs = Array.isArray(msg.payload?.args) ? msg.payload.args : [];
              void (async () => {
                switch (aop) {
                  case 'studio_level': {
                    if(nested || disposed || !owns() || currentPatcher!==patcher || pendingLevel)
                      throw new Error('Level change is unavailable.');
                    const controller=new AbortController();
                    const request={controller,remote:false};
                    pendingLevel=request;
                    const timer=setTimeout(()=>controller.abort(),20000);
                    try {
                      const level=await openStudioLevel(studioRoot,aargs[0],aargs[1],{
                        permissions,granted:()=>grantedCaps.has('net'),signal:controller.signal,netFetchHandler:options.netFetchHandler,
                        onRemote:()=>{request.remote=true;},
                      });
                      if(disposed || !owns() || currentPatcher!==patcher || controller.signal.aborted) {
                        if(level.archive!==studioRoot)level.archive.dispose();
                        throw new Error('Level change cancelled.');
                      }
                      const transition=++navSeq;
                      if(aargs[0]==='home' && aargs[2]===true)level.arrival=JSON.stringify({...JSON.parse(level.arrival),failed:true});
                      try {
                        await mountPage('index.html',undefined,undefined,level);
                      } catch(error) {
                        // The old worker cannot receive a reply after page teardown. If the
                        // child failed to boot, restore the home page with the same player.
                        if(disposed || !owns() || transition!==navSeq || level.archive===studioRoot)throw error;
                        options.onConsole?.('warn','Returning home after level startup failed: '+String(error));
                        const arrival=JSON.stringify({...JSON.parse(level.arrival),id:'home',failed:true});
                        await mountPage('index.html',undefined,undefined,{archive:studioRoot,arrival});
                      }
                      return true;
                    } finally {
                      clearTimeout(timer);
                      if(pendingLevel===request)pendingLevel=undefined;
                    }
                  }
                  case 'preview_mount': {
                    if (disposed || !owns() || currentPatcher !== patcher) {
                      throw new Error('Container disposed');
                    }
                    if (nested || options.dynamicPreviews === 'deny' || !embeds.apps || nestingDepth >= MAX_NESTING_DEPTH) {
                      throw new Error('Dynamic app previews are disabled in this container');
                    }
                    if (!grantedCaps.has('app-preview')) {
                      throw new Error('Permission "app-preview" is required to preview dynamically generated apps');
                    }
                    if (activePreviews.size + pendingPreviews >= MAX_NESTED_APPS || embedBudget.apps >= MAX_TREE_NESTED_APPS) {
                      throw new Error(`Maximum concurrent app previews reached (${MAX_NESTED_APPS})`);
                    }
                    const spec = (aargs[0] && typeof aargs[0] === 'object' ? aargs[0] : {}) as {
                      bytes?: Uint8Array | ArrayBuffer;
                      targetId?: string;
                      targetNodeId?: number;
                      initialPath?: string;
                    };
                    const rawBytes =
                      spec.bytes instanceof Uint8Array
                        ? spec.bytes
                        : spec.bytes instanceof ArrayBuffer
                          ? new Uint8Array(spec.bytes)
                          : null;
                    if (!rawBytes) throw new Error('apps.preview requires a valid .softn bundle');
                    const targetEl = patcher.getElementByNodeOrId(spec.targetNodeId, spec.targetId);
                    if (!targetEl) {
                      throw new Error('Preview target element not found inside this container');
                    }
                    // Cancel any in-flight preview mount targeting the same element before starting a new one.
                    const priorPending = pendingPreviewByTarget.get(targetEl);
                    if (priorPending) {
                      priorPending.cancel();
                      pendingPreviewByTarget.delete(targetEl);
                    }
                    // Dispose any existing preview mounted inside the same target element
                    for (const [existingId, existing] of [...activePreviews]) {
                      if (existing.target === targetEl) {
                        existing.dispose();
                        activePreviews.delete(existingId);
                      }
                    }
                    // Reserve slot and tree budget synchronously before awaiting async registration/mount.
                    let mountCancelled = false;
                    let budgetReserved = true;
                    let pendingReserved = true;
                    const releasePending = () => {
                      if (!pendingReserved) return;
                      pendingReserved = false;
                      pendingPreviews = Math.max(0, pendingPreviews - 1);
                      if (pendingPreviewByTarget.get(targetEl) === pendingToken) {
                        pendingPreviewByTarget.delete(targetEl);
                      }
                    };
                    const releaseBudget = () => {
                      if (!budgetReserved) return;
                      budgetReserved = false;
                      embedBudget.apps = Math.max(0, embedBudget.apps - 1);
                    };
                    const pendingToken = {
                      cancel: () => {
                        mountCancelled = true;
                      },
                    };
                    pendingPreviews++;
                    embedBudget.apps++;
                    pendingPreviewByTarget.set(targetEl, pendingToken);

                    let record: Awaited<ReturnType<typeof artifactRegistry.register>>;
                    try {
                      record = await artifactRegistry.register(rawBytes);
                    } catch (err) {
                      releasePending();
                      releaseBudget();
                      throw err;
                    }
                    if (mountCancelled || disposed || !owns() || currentPatcher !== patcher || !grantedCaps.has('app-preview')) {
                      releasePending();
                      releaseBudget();
                      artifactRegistry.remove(record.id);
                      throw new Error('Preview mount cancelled or permission revoked');
                    }
                    const previewHostEl = document.createElement('div');
                    previewHostEl.setAttribute('data-softn-dynamic-preview', record.id);
                    previewHostEl.style.cssText = 'display:block;width:100%;height:100%;min-height:160px;';
                    targetEl.replaceChildren(previewHostEl);

                    const strippedOuter: ContainerPermissions = {
                      permissions: Object.fromEntries(
                        Object.entries(permissions.permissions ?? {}).filter(
                          ([k]) => k !== 'app-deploy' && k !== 'app-preview'
                        )
                      ),
                    };
                    const childGranted = [...grantedCaps].filter((c) => c !== 'app-deploy' && c !== 'app-preview');
                    const childOptions: SoftNContainerOptions = {
                      source: record.bytes.slice(),
                      runtimeUrl,
                      workerUrl: options.workerUrl,
                      backendWorkerUrl: options.backendWorkerUrl,
                      netFetchHandler: options.netFetchHandler,
                      engineWasm: options.engineWasm,
                      xdbWasm: options.xdbWasm,
                      xdbGlueUrl: options.xdbGlueUrl,
                      hostThree: options.hostThree,
                      hostGltfLoader: options.hostGltfLoader,
                      deviceBridge: options.deviceBridge,
                      downloads: options.downloads,
                      printing: options.printing,
                      onSaveRequest: askForNested,
                      theme: options.theme,
                      isolation: options.isolation,
                      persistStorage: false,
                      limits: nestedLimits(limits),
                      frames: options.frames,
                      nestedApps: 'deny',
                      dynamicPreviews: 'deny',
                      initialPath: typeof spec.initialPath === 'string' ? spec.initialPath : undefined,
                      appId: `${appId}/preview/${record.id}`,
                      storagePrefix: `${storageBase}preview:${record.id}:`,
                      permissionMode: 'deny',
                      initialGrantedCapabilities: childGranted,
                      onConsole: options.onConsole,
                      onExternalLink: options.onExternalLink,
                      onError: (err) => options.onError?.(err),
                    };
                    let stopped = false;
                    let controls: NestedControls | null = null;
                    nestedMounts.set(childOptions, {
                      depth: nestingDepth + 1,
                      outer: strippedOuter,
                      budget: embedBudget,
                      isDynamicArtifact: true,
                      ancestorDigests,
                      stopped: () => stopped || mountCancelled || disposed || !owns() || currentPatcher !== patcher || !grantedCaps.has('app-preview'),
                      attach: (told) => {
                        controls = told;
                        nestedControls.add(told);
                        told.setGrantedCapabilities([...grantedCaps].filter((c) => c !== 'app-deploy' && c !== 'app-preview'));
                        if (paused) told.setActive(false);
                      },
                    });
                    let childHandle: SoftNContainerHandle;
                    try {
                      childHandle = await mountSoftNContainer(previewHostEl, childOptions);
                    } catch (err) {
                      releasePending();
                      releaseBudget();
                      if (controls) nestedControls.delete(controls);
                      artifactRegistry.remove(record.id);
                      previewHostEl.remove();
                      throw err;
                    }
                    releasePending();
                    const previewId = `prv_${previewSeq++}`;
                    let previewDisposed = false;
                    const disposePreview = () => {
                      if (previewDisposed) return;
                      previewDisposed = true;
                      stopped = true;
                      releaseBudget();
                      if (controls) nestedControls.delete(controls);
                      try {
                        childHandle.dispose();
                      } catch {
                        // Ignore
                      }
                      artifactRegistry.remove(record.id);
                      previewHostEl.remove();
                    };
                    if (mountCancelled || disposed || !owns() || currentPatcher !== patcher || !grantedCaps.has('app-preview')) {
                      disposePreview();
                      throw new Error('Preview mount cancelled or permission revoked');
                    }
                    activePreviews.set(previewId, {
                      handle: childHandle,
                      artifactId: record.id,
                      box: previewHostEl,
                      target: targetEl,
                      dispose: disposePreview,
                    });
                    return {
                      previewId,
                      artifactId: record.handle,
                      manifest: record.manifest,
                    };
                  }
                  case 'preview_navigate': {
                    if (!grantedCaps.has('app-preview')) {
                      throw new Error('Permission "app-preview" is required to navigate an app preview');
                    }
                    const previewId = String(aargs[0] ?? '');
                    const path = String(aargs[1] ?? '/');
                    const preview = activePreviews.get(previewId);
                    if (!preview) throw new Error('Unknown or disposed app preview');
                    await preview.handle.navigate(path);
                    return { ok: true, currentPath: preview.handle.currentPath };
                  }
                  case 'preview_dispose': {
                    const previewId = String(aargs[0] ?? '');
                    const preview = activePreviews.get(previewId);
                    if (preview) {
                      activePreviews.delete(previewId);
                      preview.dispose();
                    }
                    return { disposed: true };
                  }
                  case 'offer_to_host': {
                    if (nested) {
                      throw new Error('Nested or previewed applications cannot offer or deploy apps to the host');
                    }
                    if (!grantedCaps.has('app-deploy')) {
                      throw new Error('Permission "app-deploy" is required to offer an application bundle to the host');
                    }
                    if (offerAsked) {
                      throw new Error('Another app deployment offer is already pending');
                    }
                    const spec = (aargs[0] && typeof aargs[0] === 'object' ? aargs[0] : {}) as {
                      bytes?: Uint8Array | ArrayBuffer;
                      name?: string;
                      operation?: 'create' | 'update';
                      targetAppId?: string;
                      metadata?: Record<string, unknown>;
                    };
                    const rawBytes =
                      spec.bytes instanceof Uint8Array
                        ? spec.bytes
                        : spec.bytes instanceof ArrayBuffer
                          ? new Uint8Array(spec.bytes)
                          : null;
                    if (!rawBytes || rawBytes.byteLength === 0) {
                      throw new Error('offerToHost requires a non-empty .softn bundle');
                    }
                    if (rawBytes.byteLength > limits.maxBundleBytes) {
                      throw new Error(`Application bundle (${rawBytes.byteLength} bytes) exceeds maximum allowed size (${limits.maxBundleBytes} bytes)`);
                    }
                    offerAsked = true;
                    try {
                      const copy = rawBytes.slice();
                      const checked = openBundleArchive(copy);
                      checked.release();
                      const validation = validateBundleBytes(copy);
                      if (!validation.valid) {
                        throw new Error(`Cannot offer invalid .softn bundle: ${validation.errors.join('; ')}`);
                      }
                      const sha256 = await sha256Hex(copy);
                      if (disposed || !owns() || currentPatcher !== patcher || !grantedCaps.has('app-deploy')) {
                        throw new Error('App deployment offer cancelled or permission revoked');
                      }
                      const summary = summarizeBundleArtifact(copy, validation.inspection);
                      if (!options.onOfferApp) {
                        return {
                          ok: false,
                          status: 'unsupported',
                          message: 'This host does not support application publishing.',
                        };
                      }
                      const offer: AppDeploymentOffer = {
                        name: hostLabel(spec.name || summary.manifest.name || 'Generated App') || 'Generated App',
                        operation: spec.operation === 'update' ? 'update' : 'create',
                        ...(typeof spec.targetAppId === 'string' && spec.targetAppId.trim()
                          ? { targetAppId: spec.targetAppId.trim() }
                          : {}),
                        bytes: copy,
                        size: copy.byteLength,
                        sha256,
                        manifest: summary.manifest,
                        summary: {
                          frontend: summary.frontend,
                          backend: summary.backend,
                          database: summary.database,
                          fileCount: summary.fileCount,
                          size: summary.size,
                        },
                        ...(spec.metadata && typeof spec.metadata === 'object' ? { metadata: spec.metadata } : {}),
                      };
                      return await Promise.resolve().then(() => options.onOfferApp!(offer));
                    } finally {
                      offerAsked = false;
                    }
                  }
                  default:
                    throw new Error(`Unsupported apps op: ${aop}`);
                }
              })().then(
                (res) => reply(true, res),
                (err) => reply(false, undefined, err instanceof Error ? err.message : String(err))
              );
              break;
            }
            if (msg.kind === 'runtime.capabilities') {
              const allowFrontendSqlite = !archive.manifest.backend && !options.backendTransport && !options.backendUrl;
              const info: RuntimeCapabilitiesInfo = {
                runtimeVersion: RUNTIME_VERSION,
                host: options.hostName || 'softn-container',
                capabilities: {
                  sqliteImport: grantedCaps.has('sqlite-workspace'),
                  sqliteExport: allowFrontendSqlite || grantedCaps.has('sqlite-workspace'),
                  sqliteLosslessValues: true,
                  sqliteTemporaryWorkspaces: grantedCaps.has('sqlite-workspace'),
                  sqliteMigrations: true,
                  bundleGeneration: true,
                  dynamicAppPreview:
                    !nested &&
                    embeds.apps === true &&
                    options.dynamicPreviews !== 'deny' &&
                    grantedCaps.has('app-preview'),
                  applicationDeployment:
                    !nested && Boolean(options.onOfferApp) && grantedCaps.has('app-deploy'),
                  chunkedFiles: grantedCaps.has('files'),
                },
                grantedPermissions: [...grantedCaps].sort(),
                limits: {
                  maxDatabaseBytes: limits.sqliteMaxDatabaseBytes,
                  maxTotalDatabaseBytes: limits.sqliteMaxTotalBytes,
                  maxPersistedDatabases: limits.sqliteMaxDatabases,
                  maxBundleBytes: limits.maxBundleBytes,
                  maxNestedArchiveBytes: MAX_NESTED_ARCHIVE_BYTES,
                  maxWorkspaceDatabases: limits.maxWorkspaceDatabases,
                  maxNestedApps: MAX_NESTED_APPS,
                  maxNestingDepth: MAX_NESTING_DEPTH,
                  storageQuotaBytes: limits.storageQuotaBytes,
                  idbQuotaBytes: limits.idbQuotaBytes,
                  instructionsPerTurn: limits.instructionsPerTurn,
                },
              };
              reply(true, info);
              break;
            }
            if (msg.kind === 'subtle' || msg.kind === 'subtle.drop') {
              if (pageSubtle?.patcher !== patcher) {
                endPageSubtle();
                pageSubtle = { patcher, calls: import('./subtle-calls').then((mod) => new mod.SubtleCalls()) };
              }
              const payload = msg.payload;
              void pageSubtle.calls
                .then((calls) => {
                  if (msg.kind === 'subtle') return calls.run(String(payload?.text ?? ''));
                  if (Array.isArray(payload?.ids)) for (const id of payload.ids) if (typeof id === 'string') calls.drop(id);
                  return { ok: true };
                })
                .then((result) => reply(true, result), (err) => reply(false, undefined, err instanceof Error ? err.message : String(err)));
              break;
            }
            if (msg.kind === 'device.call') {
              const namespace = String(msg.payload?.namespace ?? '');
              const method = String(msg.payload?.method ?? '');
              const params =
                msg.payload?.params && typeof msg.payload.params === 'object' && !Array.isArray(msg.payload.params)
                  ? (msg.payload.params as Record<string, unknown>)
                  : {};
              if (namespace === 'device' && (method === 'clipboardWrite' || method === 'share')) {
                const pendingConsent =
                  permissionMode === 'prompt' &&
                  !consentDenied &&
                  requestedCaps.some((cap) => !grantedCaps.has(cap));
                if (pendingConsent || !(method === 'share' ? currentPatcher?.consumeActivation() : currentPatcher?.recentActivation())) {
                  reply(
                    false,
                    undefined,
                    'Clipboard write and share require a direct user click or key press inside the app'
                  );
                  break;
                }
              }
              const deviceRequiredCap: Capability | null =
                method === 'isAvailable'
                  ? null
                  : namespace === 'camera' ||
                      namespace === 'bluetooth' ||
                      namespace === 'location' ||
                      namespace === 'haptics' ||
                      namespace === 'notifications'
                    ? (namespace as Capability)
                    : null;
              void loadDeviceBridge()
                .then((mod) => {
                  if (disposed || !owns() || currentPatcher !== patcher) {
                    throw new Error('Container disposed');
                  }
                  if (!deviceBridge) deviceBridge = mod.createWebDeviceBridge();
                  return mod.dispatchDeviceBridgeCall(deviceBridge, namespace, method, params, grantedCaps, permissions);
                })
                .then(
                  (res) => {
                    if (!disposed && owns() && currentPatcher === patcher) {
                      if (deviceRequiredCap && !grantedCaps.has(deviceRequiredCap)) {
                        reply(false, undefined, `${deviceRequiredCap} permission was revoked`);
                        return;
                      }
                      reply(true, res);
                    }
                  },
                  (err) => { if (!disposed && owns() && currentPatcher === patcher) reply(false, undefined, err instanceof Error ? err.message : String(err)); }
                );
              break;
            }
            if (msg.kind === 'audio.op') {
              const op = String(msg.payload?.op ?? '');
              void (async () => {
                const audio = audioHost ?? (await loadAudio());
                // Asked for by a page that is gone since: nobody hears the answer, or the sound.
                if (disposed || !owns() || currentPatcher !== patcher) return undefined;
                if (op === 'play') {
                  const opts =
                    msg.payload?.options && typeof msg.payload.options === 'object' && !Array.isArray(msg.payload.options)
                      ? (msg.payload.options as AudioPlayOptions)
                      : {};
                  // A sound made and played in one turn: what it is made of comes with the turn, after what was asked beside it.
                  const made = /^blob:https:\/\/app\.softn\.local\/([\w-]+)$/i.exec(String(msg.payload?.src ?? ''));
                  if (made && !archive.getRuntimeBlobUrl(made[1])) await new Promise<void>((go) => { afterOps.push(go); setTimeout(go, 1000); });
                  return audio.play(msg.payload?.src, opts);
                }
                if (op === 'stop') return audio.stop(typeof msg.payload?.handle === 'string' ? msg.payload.handle : undefined);
                if (op === 'pause') return audio.pause(String(msg.payload?.handle ?? ''));
                if (op === 'resume') return audio.resume(String(msg.payload?.handle ?? ''));
                if (op === 'stopAll') return audio.stopAll();
                if (op === 'setVolume') {
                  const now = audio.setVolume(msg.payload?.volume);
                  patcher.media.setVolume(now.volume);
                  return now;
                }
                if (op === 'setGain') return audio.setGain(String(msg.payload?.handle ?? ''), msg.payload?.volume);
                if (op === 'setRate') return audio.setRate(String(msg.payload?.handle ?? ''), msg.payload?.rate);
                if (op === 'whenEnded') return audio.whenEnded(String(msg.payload?.handle ?? ''));
                return { played: false, reason: `Unknown audio op: ${op}` };
              })().then(
                (res) => { if (!disposed && owns() && currentPatcher === patcher) reply(true, res); },
                (err) => { if (!disposed && owns() && currentPatcher === patcher) reply(false, undefined, err instanceof Error ? err.message : String(err)); }
              );
              break;
            }
            if (msg.kind === 'wasm.op') {
              const args = Array.isArray(msg.payload?.args) ? msg.payload.args : [];
              const own = () => !disposed && owns() && currentPatcher === patcher;
              void loadWasm().then(
                (wasm) => (own() ? wasm.call(String(msg.payload?.op ?? ''), args) : undefined)
              ).then(
                (res) => { if (own()) reply(true, res); },
                (err) => { if (own()) reply(false, undefined, err instanceof Error ? err.message : String(err)); }
              );
              break;
            }
            if (msg.kind === 'audio.stream.open') {
              const streamId = String(msg.payload?.streamId ?? '');
              const opts =
                msg.payload?.options && typeof msg.payload.options === 'object' && !Array.isArray(msg.payload.options)
                  ? (msg.payload.options as AudioStreamOpenOptions)
                  : {};
              if (!streamId) {
                reply(true, { ok: false, error: 'Missing streamId' });
                break;
              }
              whenAudio((audio) => reply(true, audio.openStream(streamId, opts)), (err) => reply(false, undefined, err.message));
              break;
            }
            reply(false, undefined, `Unknown host-request kind: ${msg.kind}`);
            break;
          }

          case 'error': {
            if (agent && msg.fatal) agent.stop();
            const loc = msg.file
              ? `${msg.file}${msg.line !== undefined ? `:${msg.line}` : ''}${msg.column !== undefined ? `:${msg.column}` : ''}`
              : '';
            const baseMsg = loc && !msg.message.includes(loc)
              ? `[SoftN ${msg.phase}] ${loc} — ${msg.message}`
              : `[SoftN ${msg.phase}] ${msg.message}`;
            const formattedMessage =
              msg.fatal && !/This app has stopped/i.test(baseMsg)
                ? `This app has stopped — ${baseMsg}`
                : baseMsg;
            const err = new SoftNContainerError(formattedMessage, {
              phase: msg.phase,
              file: msg.file,
              line: msg.line,
              column: msg.column,
              snippet: msg.snippet,
              stack: msg.stack,
            });
            // Always emit structured debug diagnostics to browser console with file/line/snippet.
            try {
              const title = `[SoftN Container · ${archive.manifest.name}] ${msg.phase} error${loc ? ` at ${loc}` : ''}`;
              /* eslint-disable no-console */
              if (typeof console.groupCollapsed === 'function' && (msg.snippet || msg.stack)) {
                console.groupCollapsed(`%c${title}`, 'color:#dc2626;font-weight:bold', msg.message);
                if (loc) console.log('Location:', loc);
                if (msg.snippet) console.log(`Source:\n${msg.snippet}`);
                if (msg.stack) console.log(`Stack:\n${msg.stack}`);
                console.groupEnd();
              } else {
                console.error(formattedMessage);
              }
              /* eslint-enable no-console */
            } catch {
              // Console unavailable
            }
            if(!(level && level.archive!==studioRoot && !settledReady && msg.fatal))options.onError?.(err);
            if (!settledReady && msg.fatal) {
              clearInitWatchdog();
              settledReady = true;
              pendingPage = undefined;
              rejectReady(err);
            } else if (msg.fatal) {
              clearInitWatchdog();
              // Stopped after it started: the host's own error page is for an app that never did.
              showStopped(msg.message);
            }
            break;
          }
        }
      };

      const startSession = async () => {
        emitStatus({
          phase: 'starting-frontend',
          message: 'Starting web interface…',
          percent: 88,
          detail: activeTier === 'typescript' ? 'Compiling TypeScript / JSX' : undefined,
        });

        // Spawn container-worker.js immediately so its script downloads and parses in parallel
        // with WASM engine resolution and IndexedDB hydration. Attach the `error` listener
        // immediately so early module load/syntax crashes reject boot instead of hanging 30s.
        const workerUrl = options.workerUrl ?? `${runtimeUrl}container-worker.js`;
        const worker = useWorkerIsolation
          ? options.headStart?.takeWorker(workerUrl) ?? startModuleWorker(workerUrl, { name: `softn:${appId}` })
          : null;
        let earlyWorkerError: Error | null = null;
        if (worker) {
          worker.addEventListener('error', (ev) => {
            const err = new Error(ev.message || 'Container Worker crashed');
            earlyWorkerError = err;
            if (disposed || !owns() || currentPatcher !== patcher) return;
            options.onError?.(err);
            if (settledReady) showStopped(`what runs it stopped (${err.message}).`);
            if (!settledReady) {
              clearInitWatchdog();
              settledReady = true;
              pendingPage = undefined;
              rejectReady(err);
            }
          });
        }

        const resolveFrontendEngine = async (): Promise<{
          source: WebAssembly.Module | Uint8Array | string | undefined;
          tier: ZippEngineTier;
        }> => {
          // Reuse an already-loaded local backend engine (e.g. zipp-php.wasm / zipp-rust.wasm)
          // whenever it natively includes full JS (Intl/Temporal) for the active frontend tier —
          // takes precedence over `options.engineWasm` defaults (like `hostedContainerOptions`'s
          // `javascript: coreEngine`) so full-stack PHP/Rust apps never download a second 7.25 MB WASM.
          if (sharedLocalBackendEngine) {
            const bTier = sharedLocalBackendEngine.tier;
            if (engineCovers(bTier, activeTier)) {
              return { source: sharedLocalBackendEngine.source, tier: bTier };
            }
          }
          const supplied = options.engineWasm?.[activeTier];
          const explicitWasm = typeof supplied === 'function' ? await supplied() : supplied;
          if (explicitWasm instanceof WebAssembly.Module) return { source: explicitWasm, tier: activeTier };
          if (typeof explicitWasm === 'string') {
            return {
              source: useWorkerIsolation ? await getSharedCompiledEngine(explicitWasm) : explicitWasm,
              tier: activeTier,
            };
          }
          if (explicitWasm) {
            return {
              source:
                explicitWasm instanceof ArrayBuffer
                  ? new Uint8Array(explicitWasm)
                  : new Uint8Array(explicitWasm.buffer, explicitWasm.byteOffset, explicitWasm.byteLength),
              tier: activeTier,
            };
          }
          if (useWorkerIsolation) {
            return {
              source: await getSharedCompiledEngine(`${runtimeUrl}engines/${ENGINE_FILENAMES[activeTier]}`),
              tier: activeTier,
            };
          }
          return { source: undefined, tier: activeTier };
        };

        const usesIdbRe = /\b(?:indexedDB|IDBDatabase|IDBFactory|IDBKeyRange|IDBRequest|IDBTransaction|localforage|dexie)\b|['"]indexedDB['"]/i;
        const bundleMayUseIdb = (): boolean => {
          if (idbBacking !== null) return true;
          for (const s of prepared.scripts) {
            if (usesIdbRe.test(s.code)) return true;
          }
          for (const [k, content] of Object.entries(textFiles)) {
            if (/\.(?:m?js|jsx|ts|tsx|html?)$/i.test(k) && usesIdbRe.test(content)) return true;
          }
          return false;
        };

        /** Whether the session is to have what is in `idbParts`, once that has been read. */
        const loadInitialIdb = async (): Promise<boolean> => {
          // Without persistStorage: what its pages kept in this mount (keepIdbParts).
          if (!persistStorage) return true;
          if (!bundleMayUseIdb()) return false;
          return (await ensureIdbBacking()) !== null && !disposed;
        };

        let resolvedEngine: { source: WebAssembly.Module | Uint8Array | string | undefined; tier: ZippEngineTier };
        let idbRead: boolean;
        try {
          [resolvedEngine, idbRead] = await Promise.all([resolveFrontendEngine(), loadInitialIdb()]);
        } catch (err) {
          worker?.terminate();
          throw err;
        }
        if (earlyWorkerError) {
          worker?.terminate();
          throw earlyWorkerError;
        }
        if (disposed || !owns() || currentPatcher !== patcher) {
          worker?.terminate();
          resolveReady();
          return;
        }
        // Read as the session is handed them, when the engine is here: what another tab keeps
        // from then on is told to it. (Read before the engine was fetched, what another tab
        // kept meanwhile was in neither, and this one's first write wrote over it.)
        const keptNow = () => {
          const kept = persistStorage ? loadPersistedDb(storageBase, storage) : { ...mountRecords };
          seenRecords.clear();
          if (persistStorage) for (const [name, rows] of Object.entries(kept)) noteSeenRecords(name, rows);
          return {
            // Without the page's storage (none, or persistStorage off): what the app kept in this mount.
            initialStorage:
              persistStorage && storage
                ? loadPersistedStorage(storageBase, storage)
                : Object.assign(Object.create(null) as Record<string, string>, liveSession.localStorage),
            initialDbRecords: kept,
            initialIdb: idbRead ? Object.fromEntries(idbParts) : {},
          };
        };
        const readsSizes = [...prepared.scripts.map((script) => script.code), ...Object.values(textFiles)].some((text) => READS_SIZES.test(text));
        if (readsSizes) patcher.measureNew();
        const initMsg: Extract<HostToWorkerMsg, { type: 'init' }> = {
          type: 'init',
          ...(agent ? { agent: { mode: agent.mode, digest: agent.digest, seed: agent.seed, run: agent.nextRun() } } : {}),
          appId,
          modelCacheScope: nested || options.modelCacheScope === false ? undefined
            : options.modelCacheScope ? 'preview:' + options.modelCacheScope
            : persistStorage ? 'app:' + storageBase : undefined,
          manifest: archive.manifest,
          seed: prepared.seed,
          scripts: prepared.scripts,
          placed: prepared.placed,
          ...(readsSizes ? { boxes: patcher.measureDrawn() } : {}),
          subtle: !agent && typeof crypto !== 'undefined' && Boolean(crypto.subtle),
          languages: personsLanguages(),
          textFiles,
          binaryFiles,
          // Always the runtime folder: the tier's bindings and the hosted vendor modules are
          // read from it whichever engine runs. (An engine named by address used to be sent
          // here in its place, and the Worker then looked for `engines/` beneath a .wasm.)
          runtimeUrl,
          engineTier: resolvedEngine.tier,
          ...(resolvedEngine.source ? { engineModule: resolvedEngine.source } : {}),
          ...(options.vendorModules ? { vendorModules: options.vendorModules } : {}),
          grantedCapabilities: [...grantedCaps],
          permissions,
          ...keptNow(),
          initialSessionStorage: { ...liveSession.sessionStorage },
          idbApart: idbBacking?.kind === 'indexeddb',
          ...(backendRouting ? { backendRouting } : {}),
          hasSqlite: !agent && !archive.manifest.backend && !options.backendTransport && !options.backendUrl,
          hasSqliteWorkspace: grantedCaps.has('sqlite-workspace'),
          hasDirectoryStorage: Boolean(options.hasDirectoryStorage),
          hasHostNetFetch: Boolean(options.netFetchHandler),
          ...(typeof location !== 'undefined' && location.origin && location.origin !== 'null'
            ? { embeddingOrigin: location.origin }
            : {}),
          limits,
        };

        if (useWorkerIsolation && worker) {
          worker.addEventListener('message', (ev: MessageEvent<WorkerToHostMsg>) => {
            onWorkerMessage(ev.data);
          });
          currentTransport = {
            post: (m, transfer) => worker.postMessage(m, transfer ?? []),
            terminate: () => {
              try {
                worker.postMessage({ type: 'dispose' });
              } catch {
                // Ignore
              }
              worker.terminate();
            },
          };
          clearInitWatchdog();
          const initTimeoutMs = agent ? 30000 : Math.max(limits.turnTimeoutMs * 2, 15_000);
          initWatchdog = setTimeout(() => {
            initWatchdog = null;
            if (settledReady || disposed || !owns() || currentPatcher !== patcher) return;
            const err = new Error(`Container terminated: initialization exceeded ${initTimeoutMs}ms time limit`);
            currentTransport?.terminate();
            currentTransport = null;
            options.onError?.(err);
            settledReady = true;
            pendingPage = undefined;
            rejectReady(err);
          }, initTimeoutMs);
          worker.postMessage(initMsg);
          // A page the app moved to while it was not on screen starts as the last one was left.
          if (paused) worker.postMessage({ type: 'pause' } satisfies HostToWorkerMsg);
        } else if (typeof __SOFTN_INLINE_WORKER__ === 'undefined' || __SOFTN_INLINE_WORKER__) {
          const { ContainerWorkerSession } = await import('./worker-runtime');
          if (disposed || !owns() || currentPatcher !== patcher) { resolveReady(); return; }
          const inlineSession = new ContainerWorkerSession(
            (m) => onWorkerMessage(m),
            async () =>
              (await import('../../core/wasm-zipp/zipp_wasm.js')) as unknown as Record<string, unknown>
          );
          currentTransport = {
            post: (m) => {
              void inlineSession.handleMessage(m);
            },
            terminate: () => inlineSession.dispose(),
          };
          Object.assign(initMsg, keptNow());
          await inlineSession.handleMessage(initMsg);
          if (paused) void inlineSession.handleMessage({ type: 'pause' });
        } else {
          throw new Error('Container Worker failed to start');
        }
      };

      void startSession().catch((err) => {
        if (!settledReady) {
          settledReady = true;
          rejectReady(err);
        }
      });
    });
    if (!disposed && owns() && currentPatcher === patcher) options.onPageChange?.(pagePath, archive.manifest);
  };

  const initialPage = options.initialPage;
  const resolvedInitialPage =
    initialPage && /\.html?$/i.test(initialPage) && archive.names().includes(initialPage)
      ? initialPage
      : undefined;
  const restoredUrlPath =
    !options.initialPath && !resolvedInitialPage && persistStorage && isSafeVirtualRoute(savedSession?.urlPath)
      ? savedSession.urlPath
      : undefined;

  const disposeContainer = () => {
    if (disposed) return;
    endMount();
    pendingPage?.();
    pendingPage = undefined;
    navController = null;
    navEl = null;
    cleanupBootFailure();
  };
  abortHook = disposeContainer;

  const setGranted = (caps: Capability[]): void => {
    if(grantedCaps.has('net') && !caps.includes('net') && pendingLevel?.remote)pendingLevel.controller.abort();
    grantedCaps = new Set(caps.filter((cap) => allowedCaps.has(cap)));
    for (const bar of Array.from(frameEl.children)) {
      if (bar.hasAttribute('data-softn-container-consent')) bar.remove();
    }
    if (!grantedCaps.has('net')) {
      audioHost?.stopRemoteSounds();
    }
    if (!grantedCaps.has('mic')) {
      currentPatcher?.stopActiveMicrophones();
    }
    if (!grantedCaps.has('files')) {
      pickedFiles.clear();
    }
    if (!grantedCaps.has('app-preview')) {
      for (const preview of [...activePreviews.values()]) {
        try {
          preview.dispose();
        } catch {
          // Ignore preview teardown error
        }
      }
      activePreviews.clear();
    }
    if (!grantedCaps.has('sqlite-workspace')) {
      endPageSqlite();
      if (workspaceSqliteTransport) {
        try {
          workspaceSqliteTransport.dispose();
        } catch {
          // Ignore workspace transport teardown error
        }
        workspaceSqliteTransport = null;
        lazyWorkspaceSqliteBoot = null;
      }
    }
    if (!grantedCaps.has('bluetooth')) {
      try {
        deviceBridge?.revokeCapability?.('bluetooth');
      } catch {
        // Ignore BLE teardown error
      }
    }
    currentPatcher?.updatePermissions(permissions, grantedCaps.has('net'), grantedCaps.has('files'));
    currentTransport?.post({
      type: 'permissions-updated',
      grantedCapabilities: [...grantedCaps],
    });
    for (const child of nestedControls) {
      child.setGrantedCapabilities([...grantedCaps].filter((cap) => cap !== 'app-deploy' && cap !== 'app-preview'));
    }
    restylePageForNet?.();
  };
  const setActiveNow = (active: boolean): void => {
    if (disposed || paused === !active) return;
    paused = !active;
    // An app nested in this one is on screen when this one is.
    for (const child of nestedControls) child.setActive(active);
    currentPatcher?.input.setActive(active);
    currentPatcher?.media.setPaused(paused);
    audioHost?.setPaused(paused);
    if (paused) {
      // A frame already asked of the browser is taken back, and owed.
      if (rafHandle !== null) frameOwed = true;
      clearRaf();
      // Backgrounded tabs throttle worker timers/scheduling; cancel active turn watchdogs
      // so a hidden tab cannot falsely terminate a paused container.
      for (const wd of pendingWatchdogs.values()) clearTimeout(wd);
      pendingWatchdogs.clear();
      currentTransport?.post({ type: 'pause' });
    } else {
      currentTransport?.post({ type: 'resume' });
      if (frameOwed) {
        frameOwed = false;
        scheduleNextRaf();
      }
    }
  };

  try {
    // Nested: from here the app around it says what it is allowed, whether it is on screen
    // and when it ends, before any of its script has run.
    if (nested) {
      if (nested.stopped()) throw new Error(NESTED_STOPPED);
      nested.attach({ setGrantedCapabilities: setGranted, setActive: setActiveNow, dispose: disposeContainer });
    }
    if (mountAborted()) {
      disposeContainer();
      throw new Error('Container mount was aborted.');
    }
    if (disposed || !owns()) {
      // Superseded during async setup — tear down listeners, blob URLs, and backend workers.
      disposeContainer();
    } else if (options.initialPath) {
      await navigateTo(options.initialPath, true);
    } else if (resolvedInitialPage) {
      const initialFrontendPath = archive.toFrontendVfsPath(resolvedInitialPage);
      const initialUrl = /(^|\/)index\.html?$/i.test(initialFrontendPath)
        ? '/' + initialFrontendPath.replace(/(^|\/)index\.html?$/i, '$1')
        : `/${initialFrontendPath}`;
      recordHistory(initialUrl, true);
      await mountPage(resolvedInitialPage);
    } else if (restoredUrlPath) {
      let restoredPathname: string | null = null;
      try {
        const parsedRestored = new URL(restoredUrlPath, `${VIRTUAL_ORIGIN}/`);
        if (parsedRestored.origin === VIRTUAL_ORIGIN) {
          restoredPathname = parsedRestored.pathname;
        }
      } catch {
        restoredPathname = null;
      }
      if (!restoredPathname) {
        const initialFrontendPath = archive.toFrontendVfsPath(archive.manifest.main);
        const initialUrl = /(^|\/)index\.html?$/i.test(initialFrontendPath)
          ? '/' + initialFrontendPath.replace(/(^|\/)index\.html?$/i, '$1')
          : `/${initialFrontendPath}`;
        recordHistory(initialUrl, true);
        await mountPage(archive.manifest.main);
      } else {
        const resolvedHtml = archive.resolveFrontendPath(restoredPathname, archive.manifest.main);
        const hasExactStaticHtml = Boolean(
          resolvedHtml &&
            /\.html?$/i.test(resolvedHtml) &&
            archive.has(resolvedHtml) &&
            resolvedHtml !== archive.manifest.main
        );
        const wantsBackendRestore =
          Boolean(backendTransport) &&
          (Boolean(archive.manifest.ssrEntry) ||
            /\.(?:php|phtml)$/i.test(restoredPathname) ||
            (!hasExactStaticHtml &&
              Boolean(
                matchBackendTarget(`${VIRTUAL_ORIGIN}${restoredUrlPath}`, backendRouting, {
                  baseUrl: `${VIRTUAL_ORIGIN}/`,
                  method: 'GET',
                  isStaticVfsFile: (p) => archive.has(p),
                })
              )));
        if (wantsBackendRestore || hasExactStaticHtml) {
          await navigateTo(restoredUrlPath, true).catch(async () => {
            recordHistory(restoredUrlPath, true);
            await mountPage(archive.manifest.main, undefined, restoredUrlPath);
          });
        } else {
          recordHistory(restoredUrlPath, true);
          await mountPage(archive.manifest.main, undefined, restoredUrlPath);
        }
      }
    } else if ((archive.manifest.ssrEntry || archive.manifest.backend?.mode === 'ssr' || archive.manifest.backendRouting?.mode === 'ssr') && backendTransport) {
      await navigateTo('/', true);
    } else {
      const initialFrontendPath = archive.toFrontendVfsPath(archive.manifest.main);
      const initialUrl = /(^|\/)index\.html?$/i.test(initialFrontendPath)
        ? '/' + initialFrontendPath.replace(/(^|\/)index\.html?$/i, '$1')
        : `/${initialFrontendPath}`;
      recordHistory(initialUrl, true);
      await mountPage(archive.manifest.main);
    }
    // Backend booted in parallel with the frontend; ensure it has settled before resolving mountSoftNContainer().
    if (localBackendTransport && !disposed && owns()) {
      await localBackendTransport.ready;
    }
    if (mountAborted()) {
      disposeContainer();
      throw new Error('Container mount was aborted.');
    }
  } catch (err) {
    if (owns() && legacyUiDiagnostics.length > 0) {
      options.onError?.(new Error(`This page has a mistake — ${legacyUiDiagnostics.join('; ')}`));
    }
    disposeContainer();
    throw err;
  }

  mountCompleted = true;
  detachExternalMountAbort();
  const reportedManifest = compiledLegacyManifest ?? archive.manifest;

  if (owns()) {
    options.onReady?.({
      manifest: reportedManifest,
      engineTier: activeTier,
      capabilitiesRequested: requestedCaps,
    });
    if (legacyUiDiagnostics.length > 0) {
      options.onError?.(new Error(`This page has a mistake — ${legacyUiDiagnostics.join('; ')}`));
    }
  }

  return {
    manifest: reportedManifest,
    get engineTier() {
      return activeTier;
    },
    get currentPath() {
      return currentUrlPath;
    },
    appId,
    shadowRoot: pageRoot,
    frameRoot: shadowRoot,
    backendTransport: agent ? undefined : backendTransport,
    async navigate(path: string, navOptions?: { pushHistory?: boolean }) {
      await navigateTo(path, navOptions?.pushHistory ?? true, true);
    },
    listVirtualDirectory(dirPath = ''): VirtualDirEntry[] {
      return archive.listVirtualDirectory(dirPath);
    },
    async seedDatabase(dbName: string, seedJson: string | Record<string, unknown>): Promise<Record<string, unknown>> {
      if (agent || !localBackendTransport) {
        throw new Error('Cannot seed database: no local SQLite engine is running in this container');
      }
      return localBackendTransport.seedDatabase(dbName, seedJson);
    },
    async exportDatabase(dbName: string): Promise<Uint8Array | null> {
      if (agent || !localBackendTransport) return null;
      return localBackendTransport.exportDatabase(dbName);
    },
    async saveNow(): Promise<void> {
      if (agent || disposed || !persistStorage) return;
      flushSessionNow();
      const [session] = await Promise.all([sessionWriting, localBackendTransport?.saveAll(), idbWriting]);
      if (!session) throw new Error('This browser could not keep what the app has in its tab.');
    },
    async flushDatabase(dbName?: string): Promise<SqlitePersistenceStatus | null> {
      if (agent || !localBackendTransport) return null;
      return localBackendTransport.flushAndAck(dbName === undefined || dbName === null ? undefined : { dbKey: dbName });
    },
    getDatabaseStatus(dbName?: string): SqlitePersistenceStatus | Record<string, SqlitePersistenceStatus> | null {
      if (agent || !localBackendTransport) return {};
      return localBackendTransport.getPersistenceStatus(dbName);
    },
    get databaseVersions() {
      return agent || !localBackendTransport ? undefined : localBackendTransport.databaseVersions;
    },
    get diagnostics() {
      if (agent) return undefined;
      return containerDiagnostics(
        { pageEngine: activeTier, backend: archive.manifest.backend?.runtime ?? null },
        localBackendTransport,
        {
          permissions: () => ({ asked: requestedCaps, allowed: [...grantedCaps] }),
          files: (folder) => archive.listVirtualDirectory(folder),
        }
      );
    },
    setGrantedCapabilities: setGranted,
    setTheme(nextTheme: 'light' | 'dark' | 'auto') {
      if (disposed) return;
      themeOverride = nextTheme;
      const resolved: 'light' | 'dark' =
        nextTheme !== 'auto'
          ? nextTheme
          : archive.manifest.theme && archive.manifest.theme !== 'auto'
            ? archive.manifest.theme
            : typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches
              ? 'dark'
              : 'light';
      if (currentViewportEl && currentUsesSoftnUiCss) {
        currentViewportEl.setAttribute('data-theme', resolved);
      }
    },
    setActive: setActiveNow,
    dispose: disposeContainer,
  };
}

/**
 * Define the `<softn-app>` Custom Element (`<softn-app src="./my-app.softn" runtime-url="/runtime/"></softn-app>`).
 */
export function defineSoftNAppElement(): void {
  if (typeof customElements === 'undefined' || customElements.get('softn-app')) return;

  class SoftNAppElement extends HTMLElement {
    static get observedAttributes(): string[] {
      return [
        'src',
        'runtime-url',
        'backend-url',
        'theme',
        'permission-mode',
        'virtual-nav',
        'initial-path',
        'saved-logins',
        'require-license-acceptance',
        'allow-experimental',
        'usage-mode',
        'host-kind',
      ];
    }

    private handle: SoftNContainerHandle | null = null;
    private mountAbort: AbortController | null = null;
    private mountGeneration = 0;
    private remountQueued = false;
    private _extensionRuntime: ExtensionHostOptions | undefined;

    get extensionRuntime(): ExtensionHostOptions | undefined {
      return this._extensionRuntime;
    }

    set extensionRuntime(value: ExtensionHostOptions | undefined) {
      this._extensionRuntime = value;
      if (this.isConnected) this.scheduleRemount();
    }

    connectedCallback(): void {
      this.scheduleRemount();
    }

    disconnectedCallback(): void {
      this.mountGeneration++;
      this.remountQueued = false;
      this.mountAbort?.abort();
      this.mountAbort = null;
      this.handle?.dispose();
      this.handle = null;
    }

    attributeChangedCallback(name: string, oldValue: string | null, newValue: string | null): void {
      if (oldValue === newValue || !this.isConnected) return;
      if (
        name === 'src' ||
        name === 'runtime-url' ||
        name === 'backend-url' ||
        name === 'theme' ||
        name === 'permission-mode' ||
        name === 'virtual-nav' ||
        name === 'initial-path' ||
        name === 'saved-logins' ||
        name === 'require-license-acceptance' ||
        name === 'allow-experimental' ||
        name === 'usage-mode' ||
        name === 'host-kind'
      ) {
        this.scheduleRemount();
      }
    }

    private scheduleRemount(): void {
      if (this.remountQueued) return;
      this.remountQueued = true;
      queueMicrotask(() => {
        this.remountQueued = false;
        if (this.isConnected) void this.remount();
      });
    }

    private async remount(): Promise<void> {
      const gen = ++this.mountGeneration;
      this.mountAbort?.abort();
      const abortCtrl = new AbortController();
      this.mountAbort = abortCtrl;
      this.handle?.dispose();
      this.handle = null;

      // Never allow untrusted guest content inside a container's shadow root to mount a nested
      // `<softn-app>` container inside the embedding host page's realm.
      if (this.getRootNode() instanceof ShadowRoot) return;

      const src = this.getAttribute('src');
      if (!src) return;

      const runtimeUrl = this.getAttribute('runtime-url') ?? '/runtime/';
      const backendUrl = this.getAttribute('backend-url') ?? undefined;
      const themeAttr = this.getAttribute('theme');
      const theme = themeAttr === 'dark' || themeAttr === 'light' ? themeAttr : 'auto';
      const permAttr = this.getAttribute('permission-mode');
      const permissionMode =
        permAttr === 'preapproved' || permAttr === 'deny' ? permAttr : 'prompt';
      const virtualNav = this.hasAttribute('virtual-nav') && this.getAttribute('virtual-nav') !== 'false';
      const initialPath = this.getAttribute('initial-path') ?? undefined;
      const attrRequireLicense = this.hasAttribute('require-license-acceptance')
        ? this.getAttribute('require-license-acceptance') !== 'false'
        : undefined;
      const attrAllowExperimental = this.hasAttribute('allow-experimental')
        ? this.getAttribute('allow-experimental') !== 'false'
        : undefined;
      const rawUsage = this.getAttribute('usage-mode');
      const attrUsageMode: ExtensionUsageMode | undefined =
        rawUsage === 'personal-noncommercial' ||
        rawUsage === 'educational' ||
        rawUsage === 'commercial-evaluation' ||
        rawUsage === 'commercial-dev' ||
        rawUsage === 'commercial-production'
          ? rawUsage
          : undefined;
      const rawHost = this.getAttribute('host-kind');
      const attrHostKind: ExtensionHostKind | undefined =
        rawHost === 'softn' ||
        rawHost === 'oaiy' ||
        rawHost === 'formlogic' ||
        rawHost === 'self-hosted' ||
        rawHost === 'oem'
          ? rawHost
          : undefined;
      const hasExtAttrs =
        attrRequireLicense !== undefined ||
        attrAllowExperimental !== undefined ||
        attrUsageMode !== undefined ||
        attrHostKind !== undefined;
      const extensionRuntime: ExtensionHostOptions | undefined =
        this._extensionRuntime || hasExtAttrs
          ? {
              ...(attrHostKind ? { hostKind: attrHostKind } : {}),
              ...(attrUsageMode ? { usageMode: attrUsageMode } : {}),
              ...(attrRequireLicense !== undefined ? { requireLicenseAcceptance: attrRequireLicense } : {}),
              ...(attrAllowExperimental !== undefined ? { allowExperimental: attrAllowExperimental } : {}),
              ...(this._extensionRuntime ?? {}),
            }
          : undefined;

      try {
        const mountOpts: SoftNContainerOptions = {
          source: src,
          runtimeUrl,
          backendUrl,
          theme,
          permissionMode,
          virtualNav,
          initialPath,
          savedLogins: this.getAttribute('saved-logins') === 'allow' ? 'allow' : 'deny',
          ...(extensionRuntime ? { extensionRuntime } : {}),
          onTitleChange: (title) => {
            if (gen !== this.mountGeneration) return;
            this.dispatchEvent(new CustomEvent('softn-title', { detail: { title }, bubbles: true }));
          },
          onReady: (info) => {
            if (gen !== this.mountGeneration) return;
            this.dispatchEvent(new CustomEvent('softn-ready', { detail: info, bubbles: true }));
          },
          onError: (error) => {
            if (gen !== this.mountGeneration) return;
            this.dispatchEvent(new CustomEvent('softn-error', { detail: { error }, bubbles: true }));
          },
        };
        mountAbortSignals.set(mountOpts, abortCtrl.signal);
        const mounted = await mountSoftNContainer(this, mountOpts);
        if (gen !== this.mountGeneration) {
          mounted.dispose();
          return;
        }
        this.handle = mounted;
      } catch (error) {
        if (gen !== this.mountGeneration) return;
        this.dispatchEvent(new CustomEvent('softn-error', { detail: { error }, bubbles: true }));
      }
    }
  }

  customElements.define('softn-app', SoftNAppElement);
}
