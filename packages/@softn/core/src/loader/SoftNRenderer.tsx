/**
 * SoftN Runtime Renderer Component
 *
 * A React component that dynamically loads and renders .softn files at runtime.
 */

import React, {
  useState,
  useEffect,
  useLayoutEffect,
  useCallback,
  useMemo,
  useRef,
  useSyncExternalStore,
  Component,
} from 'react';
import { parseCached } from '../parser';
import { renderDocument } from '../renderer';
import { BLOCKED_MEMBER_KEYS } from '../renderer/evaluate';
import { rootProps, shellOwnsTag } from '../renderer/render';
import { sameSiteAddress } from '../renderer/html-elements';
import { withholdSavedLogins } from '../renderer/saved-logins';
import { hasPageHandlers, SHELL_HTML_ID, usesDocument } from '../document-shell/names';
import type { DocumentShell } from '../document-shell/host';
import type { DocumentShellRequest } from '../runtime/script-runtime';
import { createRenderCache, type SoftNRenderCache } from '../renderer/reuse';
import { getDefaultRegistry } from '../renderer/registry';
import { collectFirstScreenTags } from '../renderer/document-tags';
import { rememberFirstDraw } from '../renderer/first-draw-memory';
import {
  isRemoteUrl,
  removeCssFunction,
  removeCssImports,
  rewriteCssResources,
  stripCssComments,
} from '../renderer/sanitize-html';
import { showBundleFilesInStyles } from '../renderer/html-elements';
import {
  collectDrawnNames,
  collectObservedStateNames,
  createScriptRuntime,
  detectWorkerIncompatibilities,
  createPersistentXDBModule,
  createMockNavModule,
  createConsoleModule,
  type CarriedOut,
  type CodeBlock,
  type ScriptContext,
  type ScriptLoadResult,
  type ScriptRuntimeHandle,
  type ScriptRuntimeMode,
  type BundleFileProvider,
  type NetFetchHandler,
  type PermissionConfig,
  type PersistenceFailure,
  type ScriptFailure,
} from '../runtime/script-runtime';
import {
  createLiveApp,
  liveAppDriver,
  sameRevision,
  type AppRevision,
  type AppUpdatePart,
  type AppUpdateResult,
  type LiveApp,
} from '../runtime/live-app';
import type { CarriedState } from '../runtime/state-carry';
import { inlineLogicImports } from '../runtime/logic-imports';
import { moduleSyntaxAsScript } from '../runtime/module-syntax';
// The off-main-thread runtime, loaded behind a handle for an app that asks for
// a worker; every other path routes calls through the main-thread VM. See the
// note where `forceWorker` is decided.
import { createWorkerScriptRuntimeLazily } from '../runtime/script-worker-runtime-lazy';
import { declaredFunctionNames, standInFunctions } from '../runtime/declared-functions';
import { logicEngineIsSandboxed, logicEngineThreads, type PythonProject } from '../runtime/vm-adapter';
import { CapabilityProvider, type CapabilityState } from './consent-gate';
import { AppScopeProvider, type AppAssetResolver, type AppScope } from './app-scope';
import { getXDB, type XDBService } from '../runtime/xdb';
import { readSavedSyncRoom } from '../runtime/xdb-sync-key';
import { openAppView, type AppView } from '../runtime/sync-activity';
import { releaseFilesOf } from '../runtime/file-registry';
import { builtinHelpers } from '../runtime/helpers';
import type { SoftNDocument } from '../parser/ast';
import type { BindingTarget, Expression, TemplateNode } from '../parser/ast';
import type { EditMarks, SoftNRenderContext, SoftNProps } from '../types';
import { parseStatePath } from '../runtime/state-path';
import { debug } from '../runtime/debug';

/**
 * Permission manifests and pre-included path lists are JSON data, but callers
 * commonly construct them inline. Preserve the previous reference while their
 * contents are unchanged so a harmless parent re-render cannot restart the VM.
 */
export function useStructurallyStableValue<T>(value: T): T {
  const serialized = JSON.stringify(value);
  const ref = useRef<{ serialized: string | undefined; value: T }>({ serialized, value });
  if (ref.current.serialized !== serialized) {
    ref.current = { serialized, value };
  }
  return ref.current.value;
}

/**
 * loader/scope-css.ts, once an app with a style block has asked for it: what
 * keeps that app's CSS to the app. Most apps have none, and the web
 * runtime's first load does without it. A load that fails leaves the style
 * block out, not unscoped, and the next app asks again.
 */
let scopeCss: typeof import('./scope-css') | null = null;
let scopeCssLoading: Promise<void> | null = null;
function loadScopeCss(): Promise<void> {
  scopeCssLoading ??= import('./scope-css').then(
    (module) => {
      scopeCss = module;
    },
    () => {
      scopeCssLoading = null;
    }
  );
  return scopeCssLoading;
}

/** Names the apps drawn in this document by, for their CSS (see scope-css.ts). */
let appsNamed = 0;

/**
 * The longest a page's first draw waits for the light on-demand components
 * its first screen names (registry.firstDrawLoads). From a cache they take a
 * few milliseconds; this bounds a slow network's round trip, after which the
 * page is drawn with a placeholder where each still loading goes.
 */
const FIRST_DRAW_WAIT_MS = 300;

/**
 * The longest an update waits for a start it asked for to finish, before it
 * goes on to the next: a start that never answers (a worker that hangs)
 * must not hold every later change.
 */
const START_WAIT_MS = 20_000;

/**
 * A phase boundary on the performance timeline, where a profile can read it
 * back. Every phase is `softn:<phase>:start` / `softn:<phase>:end`. Guarded
 * because the renderer also runs under Node and older WebViews.
 */
function perfMark(name: string): void {
  if (typeof performance !== 'undefined' && typeof performance.mark === 'function') {
    performance.mark(name);
  }
}

/**
 * Sanitize CSS from bundle style blocks before injection.
 * Strips patterns that could load external resources or exfiltrate data:
 * - @import rules (external stylesheet loads)
 * - url() values pointing to http/https/data/javascript/blob URIs
 * - Protocol-relative URLs (//attacker.test/...)
 * - Encoded protocol schemes (\68ttp, \6a avascript, etc.)
 * - expression() / -moz-binding (legacy IE/Firefox code execution)
 * - behavior: (IE HTC component loading)
 * Leaves relative url() intact (e.g. fonts/images bundled with the app).
 */
export function sanitizeBundleCSS(css: string): string {
  // Collapse CSS string line continuations (`\` + CRLF/LF/CR/FF) first so a
  // scheme or quote cannot be split across lines (`"ht\\\ntps://..."`).
  let sanitized = css.replace(/\\(?:\r\n|[\r\n\f])/g, '');
  // Strip CSS escape sequences that could bypass protocol detection
  // (e.g. \6a avascript:, \68 ttp:, \75rl)
  sanitized = sanitized.replace(/\\[0-9a-fA-F]{1,6}\s?/g, '_');
  // A backslash before anything that is not a hex digit is an escape too: the
  // browser reads `u\rl(` as `url(`, `h\ttps:` as `https:` and `@im\port` as
  // `@import`, and the passes below match on the text as written, so each of
  // those reached the network. An escaped backslash is folded to a slash
  // rather than kept, because the URL parser treats `\` as `/` under an
  // http(s) base — `/\host/x` is `//host/x` — and the target test below asks
  // about slashes. Preserve `\"`/`\'` ONLY inside matching string literals so
  // quote parity stays intact, and fold escaped quotes outside strings to `_`
  // so `\"` cannot desync string scanning in downstream passes.
  let unescaped = '';
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < sanitized.length; i++) {
    const ch = sanitized[i];
    if (ch === '\\' && i + 1 < sanitized.length) {
      const next = sanitized[i + 1];
      if (!/[0-9a-fA-F\r\n\f]/.test(next)) {
        if (next === '\\') {
          unescaped += '/';
        } else if (next === '"' || next === "'") {
          unescaped += quote === next ? `\\${next}` : quote !== null ? next : '_';
        } else {
          unescaped += next;
        }
        i++;
        continue;
      }
    }
    if (quote !== null) {
      if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    }
    unescaped += ch;
  }
  sanitized = unescaped;
  // Comments out, each a space as it separates tokens, in one pass that reads
  // strings as strings. The passes below matched "whitespace or a comment"
  // between tokens with a pattern that backtracked: twenty-eight empty
  // comments in a row took a third of a second, forty would have held the
  // page for minutes, and the style block is the bundle author's to write.
  sanitized = stripCssComments(sanitized);
  // Remove @import rules, whatever follows the keyword, to the rule's `;`.
  // CSS needs no whitespace between an at-keyword and the token after it, so
  // `@import"…";` and `@import'…';` are imports too; `@importurl(` is not
  // (that is one at-keyword), and its url() is judged below like any other.
  sanitized = removeCssImports(sanitized, '/* @import removed */');
  // Remove url() values that reference external or dangerous protocols, and
  // the image functions that take their targets as plain strings —
  // `image-set("https://…" 1x)` loads exactly what `url(https://…)` does and
  // used to pass because it contains no `url(`.
  //
  // The matching lives in `rewriteCssResources` because the inline `style={{…}}`
  // path judges the same forms with a different verdict: a style block never
  // gets a remote resource, while an inline one is held to the bundle's
  // network permission.
  //
  // `isRemoteUrl` is the judge the other sinks use: it drops the characters a
  // browser ignores before reading a scheme and folds backslashes, so a
  // target the escape pass above did not fully flatten is still seen for what
  // it is. The pattern beside it keeps the schemes a style block has never
  // been allowed — `data:`, `blob:` and `javascript:` carry no host, so the
  // remote test does not speak to them.
  sanitized = rewriteCssResources(
    sanitized,
    (target) =>
      isRemoteUrl(target) ||
      /^\s*(?:https?:|data:|javascript:|blob:|ftp:|\/\/|\\)/i.test(target)
  );
  // Remove expression() (IE) — a code execution vector. Replace with whitespace
  // (never a CSS comment) so downstream declaration sanitizers cannot be evaded.
  sanitized = removeCssFunction(sanitized, 'expression', ' ');
  // Match legacy properties at declaration boundaries, not the suffix of
  // scroll-behavior / overscroll-behavior. Preserve rule braces and separators:
  // a final declaration need not have a semicolon, even inside a media query,
  // and tolerate an intervening `/* @import removed */` marker.
  sanitized = sanitized.replace(
    /((?:^|[;{])(?:\s|\/\*[^*]*\*\/)*)(-moz-binding|behavior)\s*:[^;{}]*/gi,
    '$1 '
  );
  return sanitized;
}

/**
 * Error Boundary for catching runtime errors in SoftN rendering
 */
interface ErrorBoundaryProps {
  children: React.ReactNode;
  fallback: (error: Error, reset: () => void) => React.ReactNode;
  onError?: (error: Error, errorInfo: React.ErrorInfo) => void;
}

interface ErrorBoundaryState {
  error: Error | null;
}

class SoftNErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, errorInfo: React.ErrorInfo) {
    console.error('[SoftN] Runtime error:', error);
    console.error('[SoftN] Component stack:', errorInfo.componentStack);
    this.props.onError?.(error, errorInfo);
  }

  reset = () => {
    this.setState({ error: null });
  };

  render() {
    if (this.state.error) {
      return this.props.fallback(this.state.error, this.reset);
    }
    return this.props.children;
  }
}

export interface SoftNRendererProps {
  /**
   * The .softn source code to render
   */
  source?: string;

  /**
   * URL to fetch the .softn file from
   */
  url?: string;

  /**
   * Props to pass to the SoftN component
   */
  componentProps?: SoftNProps;

  /**
   * Permissions from the bundle manifest (controls API access in sandboxed scripts)
   */
  permissions?: import('../bundle/types').AppPermissions;

  /**
   * App identifier for localStorage namespace isolation.
   * Each app gets its own localStorage prefix (`softn:{appId}:`) to prevent
   * cross-app data leakage.
   */
  appId?: string;

  /**
   * Initial state values
   */
  initialState?: Record<string, unknown>;

  /**
   * Computed value definitions (name -> function)
   */
  computedDefs?: Record<string, (state: Record<string, unknown>) => unknown>;

  /**
   * Initial data (XDB collections)
   */
  initialData?: Record<string, unknown[]>;

  /**
   * Functions available to the component
   */
  functions?: Record<string, (...args: unknown[]) => unknown>;

  /**
   * Loading component to show while fetching
   */
  loading?: React.ReactNode;

  /**
   * Error component to show on parse errors
   */
  error?: React.ReactNode | ((error: Error) => React.ReactNode);

  /**
   * Callback when document is loaded
   */
  onLoad?: (document: SoftNDocument) => void;

  /**
   * Callback on error
   */
  onError?: (error: Error) => void;

  /**
   * Where the page does not parse, in its own file and line, from
   * composeBundleSource. Without it the bar names the line of `source`.
   */
  parseProblem?: string;

  /**
   * Say on the page what fails in it: a mistake the parser found, and the
   * app's code failing after it started. On by default, because the console
   * is no one's to read but an author's. An editor that lists these itself,
   * beside a restart of its own, turns it off.
   */
  failureNotices?: boolean;

  /**
   * Whether the app's sign-in fields may be filled with a login the browser has
   * saved for the site it is drawn in. Not, by default: a password manager
   * cannot tell the app's field from the site's own, and any app would be given
   * the login. `'allow'` is for a host that serves one app on a domain of its
   * own, where the logins saved for the site are that app's.
   */
  savedLogins?: 'allow' | 'deny';

  /**
   * Callback when the app's currentPage state changes (for URL routing)
   */
  onPageChange?: (page: string) => void;

  /**
   * A link to another page of the app was clicked, `<a href="about.html">`:
   * true when the host shows that page itself, and the browser is not sent
   * there. See SoftNRenderContext.followLink.
   */
  onLink?: (href: string) => boolean;
  /**
   * With `onLink`: the host shows the app's own pages and nothing else, so
   * `location.href = …` in a page's code goes to one of those or nowhere.
   * Where apps from anyone run on a site of the host's own (softn.com), the
   * code does not get to send the window around that site.
   */
  pagesOnly?: boolean;

  /**
   * The page's code set `document.title`. A host that owns the window (the
   * standalone runtime) shows it; an editor's preview does not.
   */
  onTitleChange?: (title: string) => void;

  /**
   * Import resolver for .logic file imports.
   * Called with resolved/absolute paths, returns source code or null.
   */
  importResolver?: (path: string) => Promise<string | null>;

  /**
   * Base path of the logic file, used for resolving relative imports.
   */
  logicBasePath?: string;

  /**
   * Logic files the host already concatenated into `source` itself. An
   * `import` naming one of these is skipped instead of inlining the file a
   * second time, which would redeclare everything it defines.
   */
  preIncludedLogicPaths?: string[];

  /**
   * The bundle's `config.execution` from its manifest. `'worker'` runs the
   * script in a dedicated thread when nothing in it needs the main thread
   * synchronously; see the decision where the runtime is created.
   */
  executionPreference?: 'worker' | 'main';

  /**
   * Where the script's `softn.storage.*` calls go: the storage endpoint of
   * this app in the directory that published it. Absent for an app opened
   * from a file, which then has no server storage.
   */
  storageEndpoint?: string;
  /** Calls only the backend selected by the trusted host. */
  backendCall?: (action: string, input: Record<string, unknown>) => Promise<unknown>;
  /**
   * Where `softn.net.fetch` goes instead of the browser's `fetch`. Forwarded
   * to the script runtime; see `ScriptRuntimeOptions.netFetchHandler` for what
   * supplying one means, including that it takes the capability's checks with
   * it. Absent, the network behaves exactly as it always has.
   */
  netFetchHandler?: NetFetchHandler;
  /**
   * The app's logic when it is written in Python, as `composeBundleSource`
   * found it. Spread in with the rest of the composed bundle; absent for every
   * bundle whose logic is JavaScript, which is every bundle that has shipped.
   *
   * Its presence also decides the thread: see the note beside `effectiveMode`.
   */
  python?: PythonProject;

  /**
   * The bundle's parsed `permission.json`, forwarded to the script runtime so
   * capability checks reflect what the bundle actually declared.
   */
  permissionConfig?: PermissionConfig;

  /**
   * Script execution mode.
   * `worker` is currently a migration mode and falls back to main-thread execution.
   */
  scriptExecutionMode?: ScriptRuntimeMode;

  /**
   * Whether to auto-resume XDB sync room from localStorage.
   * Disable this for isolated runtimes (e.g. loader app) to avoid cross-app room leakage.
   */
  resumeSavedSyncRoom?: boolean;

  /**
   * Provider for reading files from a .softn bundle (used by AI model loading).
   */
  bundleFileProvider?: BundleFileProvider;

  /**
   * Mutable ref that receives a function to snapshot the current reactive state.
   * Call `ref.current()` to get a plain object of all state variables.
   * Useful for persisting state across page refreshes.
   */
  stateRef?: React.MutableRefObject<(() => Record<string, unknown>) | null>;

  /**
   * Hand React, for every part of the page that comes out the same as it did
   * last time, the element it already has, so the components there are not
   * run again (see renderer/reuse.ts). On unless set to false, which draws
   * every element afresh on every change, as the renderer did before.
   */
  reuseElements?: boolean;

  /**
   * Whether the host is showing this app. softn-web keeps every open tab
   * mounted and toggles them with `display`, so a renderer cannot tell from
   * its own tree whether it is on screen. Published to the components below;
   * defaults to true for a host that shows one app at a time.
   *
   * The app's logic is told when this changes, and when the browser's tab is
   * hidden or shown: `_onHide()` and `_onShow()`, where it defines them.
   */
  active?: boolean;

  /**
   * How this app's markup reaches the files in its bundle, published to the
   * components below so a loader can resolve paths against the bundle rather
   * than against whichever app rendered last.
   */
  assetResolver?: AppAssetResolver;

  /**
   * The store this app's data block already subscribed to. SoftNWithXDB
   * passes the instance useDataBlock gave it, so the data the markup reads
   * and the store its forms write are one object by construction rather than
   * two lookups that happen to agree. Defaults to the store for `appId`.
   */
  xdb?: XDBService;

  /**
   * The app as something a host can hand a newer version of while it is
   * open, and ask what became of it (runtime/live-app.ts): `app.update(…)`
   * answers updated in place, restarted and why, or kept the last version
   * that worked and what is wrong with the newest. Without one, a change to
   * `source` and the props beside it is treated the same way and answered
   * through `onUpdate`.
   */
  app?: LiveApp;

  /**
   * What became of a change to the app while it was open: a newer version
   * (from `app.update` or from these props), or a change to
   * `permissionConfig`. Not called for the app's first start.
   */
  onUpdate?: (result: AppUpdateResult) => void;

  /**
   * The version of the app now on screen, each time it changes: the last one
   * that worked, which is not the newest while the newest has a problem.
   */
  onShown?: (revision: AppRevision) => void;

  /**
   * How the app's `softn.*` calls stand with a permission bar that is not
   * answered yet (`permissionConfig.consentPending`), for the host's bar to
   * say: `waiting` names what calls are being kept for until the person
   * answers, and `restartOnAllow` says allowing will start the app again
   * (it has been refused something and gone on without it, or what it asked
   * for can only be given to logic that is loaded afresh).
   */
  onConsentStatus?: (status: { waiting: string[]; restartOnAllow: boolean }) => void;

  /**
   * Set by a host that is editing the app while it runs (made with
   * `createEditMarks()` from `@softn/core/edit`): the renderer notes in it
   * which node of the page drew each element, for `drawnFrom` to answer.
   * Nothing is written on the page itself. Absent, nothing is noted.
   */
  editMarks?: EditMarks;
}

/** A running app, as the renderer knows it between a start and the next. */
interface RunningApp {
  /** Whose app it is: another id in the same renderer is another app, and nothing is carried to it. */
  appId: string | undefined;
  revision: AppRevision;
  /** The logic as compiled, its imports placed; undefined for Python and for a page with no code. */
  logicText: string | undefined;
  hasCode: boolean;
  forceWorker: boolean;
  /** The page is drawn from its own document, which the code holds. */
  shell: boolean;
  python: boolean;
  /** The script's variables, as the page was given them at the start. */
  scriptStateNames: string[];
  /** The start has finished: the script is loaded, or there is none. */
  landed: boolean;
  failed: boolean;
}

/** How the next start treats what the page and the engine held. */
type StartMode =
  /** As a first start: script state under what the page holds. */
  | 'first'
  /** The variables were carried into the new engine: the page takes the engine's. */
  | 'carry'
  /** Nothing is kept. */
  | 'clean';

/** What a start reports when it has finished, to whoever is waiting on it. */
interface Landing {
  ok: boolean;
  error?: Error;
  carried?: ScriptLoadResult['carried'];
}

/**
 * Whether going from `from` to `to` can only give the app more. True of one
 * case, on purpose: `from` withheld everything (the consent bar was up). Any
 * other change may take something away, and is treated as taking it away.
 */
function onlyWidens(from: PermissionConfig | undefined, to: PermissionConfig | undefined): boolean {
  if (from?.consentPending !== true) return false;
  return Object.keys(from.permissions ?? {}).length === 0 && to !== undefined;
}

/** The logic of a page as it would be compiled, its imports placed, for comparing with the logic that is running. */
async function resolveLogicText(code: string, revision: AppRevision): Promise<string> {
  let resolved = moduleSyntaxAsScript(code);
  if (typeof revision.importResolver !== 'function') return resolved;
  const included = new Set<string>(revision.preIncludedLogicPaths ?? []);
  if (revision.logicBasePath) included.add(revision.logicBasePath);
  resolved = await inlineLogicImports(
    resolved,
    { resolver: revision.importResolver, included },
    new Set(revision.logicBasePath ? [revision.logicBasePath] : []),
    revision.logicBasePath
  );
  return resolved;
}

/** What is wrong with logic that does not parse, or null when it does (or when that cannot be told here). */
async function logicSyntaxProblem(code: string): Promise<string | null> {
  try {
    const acorn = await import('acorn');
    try {
      acorn.parse(code, {
        ecmaVersion: 'latest',
        sourceType: 'script',
        allowReturnOutsideFunction: true,
        allowAwaitOutsideFunction: true,
        allowHashBang: true,
      });
      return null;
    } catch (fault) {
      const at = fault as { message?: string; loc?: { line?: number } };
      const line = at.loc?.line;
      const written = line ? (code.split(/\r\n|\r|\n/)[line - 1] ?? '').trim() : '';
      const said = String(at.message ?? 'it does not parse').replace(/ \(\d+:\d+\)$/, '');
      return written ? `${said}, at: ${written.slice(0, 120)}` : said;
    }
  } catch {
    return null;
  }
}

/**
 * Component state for SoftN renderer
 */
interface RendererState {
  document: SoftNDocument | null;
  loading: boolean;
  error: Error | null;
  componentState: Record<string, unknown>;
  scriptFunctions: Record<string, (...args: unknown[]) => unknown>;
  scriptSyncFunctions: Record<string, (...args: unknown[]) => unknown>;
  scriptComputed: Record<string, () => unknown>;
}

function expressionHasCall(expr: Expression | undefined): boolean {
  if (!expr) return false;
  if (expr.type === 'CallExpression') return true;
  if (expr.type === 'BinaryExpression') {
    return expressionHasCall(expr.left) || expressionHasCall(expr.right);
  }
  if (expr.type === 'UnaryExpression') {
    return expressionHasCall(expr.argument);
  }
  if (expr.type === 'MemberExpression') {
    return expressionHasCall(expr.object) || expressionHasCall(expr.property);
  }
  if (expr.type === 'ConditionalExpression') {
    return (
      expressionHasCall(expr.test) ||
      expressionHasCall(expr.consequent) ||
      expressionHasCall(expr.alternate)
    );
  }
  if (expr.type === 'ArrowFunctionExpression') {
    // A default is an expression too: `(row, label = title(row)) => …`.
    if (expr.patterns?.some((param) => targetHasCall(param))) return true;
    return typeof expr.body === 'string' ? false : expressionHasCall(expr.body);
  }
  if (expr.type === 'ObjectExpression') {
    return expr.properties.some((p) =>
      p.type === 'SpreadElement'
        ? expressionHasCall(p.argument)
        : expressionHasCall(p.computedKey) || expressionHasCall(p.value)
    );
  }
  if (expr.type === 'UpdateExpression') {
    return expressionHasCall(expr.argument);
  }
  if (expr.type === 'NewExpression') {
    // Constructing a Date calls nothing of the script's; its arguments might.
    return expr.arguments.some((a) => expressionHasCall(a));
  }
  if (expr.type === 'ArrayExpression') {
    return expr.elements.some((e) => expressionHasCall(e));
  }
  if (expr.type === 'SpreadElement') {
    return expressionHasCall(expr.argument);
  }
  if (expr.type === 'TemplateLiteral') {
    return expr.expressions.some((e) => expressionHasCall(e));
  }
  return false;
}

/** Whether a default anywhere in a parameter's pattern makes a call. */
function targetHasCall(target: BindingTarget): boolean {
  if (expressionHasCall(target.default)) return true;
  const pattern = target.pattern;
  if (pattern.type === 'ArrayPattern') return pattern.elements.some(targetHasCall);
  if (pattern.type === 'ObjectPattern') return pattern.properties.some((property) => targetHasCall(property.value));
  return false;
}

function templateRequiresSyncCalls(nodes: TemplateNode[]): boolean {
  let i = 0;
  while (i < nodes.length) {
    const node = nodes[i];
    if (node.type === 'Expression' && expressionHasCall(node.expression)) return true;
    if (node.type === 'IfBlock') {
      if (expressionHasCall(node.condition)) return true;
      if (templateRequiresSyncCalls(node.consequent)) return true;
      if (node.alternate) {
        if (Array.isArray(node.alternate)) {
          if (templateRequiresSyncCalls(node.alternate)) return true;
        } else {
          if (templateRequiresSyncCalls([node.alternate])) return true;
        }
      }
    } else if (node.type === 'EachBlock') {
      if (expressionHasCall(node.iterable)) return true;
      if (node.keyExpression && expressionHasCall(node.keyExpression)) return true;
      if (templateRequiresSyncCalls(node.body)) return true;
      if (node.emptyFallback && templateRequiresSyncCalls(node.emptyFallback)) return true;
    } else if (node.type === 'Element') {
      if (node.conditionalIf && expressionHasCall(node.conditionalIf)) return true;
      if (node.inlineEach && expressionHasCall(node.inlineEach.iterable)) return true;
      for (const prop of node.props) {
        if (prop.value.type === 'expression' && expressionHasCall(prop.value.value)) return true;
      }
      for (const binding of node.bindings) {
        if (expressionHasCall(binding.expression)) return true;
      }
      if (templateRequiresSyncCalls(node.children)) return true;
    } else if (node.type === 'Slot') {
      if (node.fallback && templateRequiresSyncCalls(node.fallback)) return true;
    } else if (node.type === 'TemplateSlot') {
      if (templateRequiresSyncCalls(node.children)) return true;
    }
    i++;
  }
  return false;
}

/** How a page is to be run: worked out from its document and what the host asked for. */
interface RunPlan {
  /** The page's script or logic block; one with no code for a page of browser handlers alone. */
  codeBlock: CodeBlock | undefined;
  /** The page has handlers written for a browser, run in its document. */
  browserHandlers: boolean;
  observedStateNames: ReadonlySet<string> | undefined;
  drawnNames: ReadonlySet<string> | undefined;
  effectiveMode: 'main' | 'worker' | 'hybrid-worker';
  /** The script runs in a worker of its own. */
  forceWorker: boolean;
  spikeHook: boolean;
  /** The page is drawn from its document from its first draw. */
  earlyShell: boolean;
}

/**
 * Decide how a page is run. Its own function so that a newer version of an
 * open app can be planned beside the one that is running: a change that
 * moves the script to another thread, or onto its document, is one the app
 * has to be started again for.
 */
function planRun(
  doc: SoftNDocument,
  host: {
    scriptExecutionMode: ScriptRuntimeMode;
    executionPreference?: 'worker' | 'main';
    python?: PythonProject;
  }
): RunPlan {
  const { scriptExecutionMode, executionPreference, python: runtimePython } = host;
  // Process script or logic block if present (only on first parse or source change)
  // Support both <script> and <logic> tags - <logic> is the preferred new syntax
  // A page with handlers written for a browser runs them in its document,
  // with code of its own or none.
  const browserHandlers = logicEngineIsSandboxed() && hasPageHandlers(doc.template);
  const codeBlock = doc.script || doc.logic || (browserHandlers ? { type: 'LogicBlock' as const, code: '', loc: doc.loc } : undefined);

  // Which state variables the markup can actually read. Derived here
  // because this is where the parsed document lives; the runtime only
  // ever sees the code block.
  const observedStateNames = collectObservedStateNames(doc) ?? undefined;
  // And which names it could call while it is drawn: a function among
  // them reads state for the page, whether the markup names it or not.
  const drawnNames = collectDrawnNames(doc) ?? undefined;
  if (!codeBlock) {
    return { codeBlock, browserHandlers, observedStateNames, drawnNames, effectiveMode: 'main', forceWorker: false, spikeHook: false, earlyShell: false };
  }
  const { effectiveMode, forceWorker, spikeHook } = (() => {
    // Create script runtime (VM-based, no new Function())
    let effectiveMode: 'main' | 'worker' | 'hybrid-worker' =
      scriptExecutionMode === 'worker' ? 'worker' : 'main';
    let requiresSyncMain = false;
    let hasHostBridgeIncompat = false;
    let hasHardIncompat = false;
    if (scriptExecutionMode === 'worker') {
      const templateNeedsSyncCalls = templateRequiresSyncCalls(doc.template || []);
      const incompat = detectWorkerIncompatibilities(codeBlock.code || '');
      hasHostBridgeIncompat = incompat.some(
        (r) =>
          r === 'uses db bridge (synchronous host access)' ||
          r === 'uses window bridge/event APIs' ||
          r === 'uses navigator bridge APIs' ||
          r === 'uses localStorage bridge'
      );
      if (/\$:\s*/.test(codeBlock.code || '')) {
        requiresSyncMain = true;
        incompat.push('uses computed declarations ($:) requiring sync evaluation');
      }
      if (templateNeedsSyncCalls) {
        requiresSyncMain = true;
        incompat.push(
          'template uses call expressions requiring synchronous script functions'
        );
      }
      const hardIncompat = incompat.filter(
        (r) =>
          r !== 'uses db bridge (synchronous host access)' &&
          r !== 'uses window bridge/event APIs' &&
          r !== 'uses navigator bridge APIs' &&
          r !== 'uses localStorage bridge' &&
          r !== 'uses computed declarations ($:) requiring sync evaluation' &&
          r !== 'template uses call expressions requiring synchronous script functions'
      );
      if (hardIncompat.length > 0) {
        hasHardIncompat = true;
        effectiveMode = 'main';
        debug(
          '[SoftN] Worker mode fallback to main-thread runtime:',
          hardIncompat.join('; ')
        );
      } else if (requiresSyncMain || hasHostBridgeIncompat) {
        effectiveMode = 'hybrid-worker';
        debug('[SoftN] Worker hybrid mode enabled:', incompat.join('; '));
      }
    }

    // Off-main-thread execution. The script runs in a dedicated worker and
    // every script function the template binds returns a promise; what
    // that buys is the main thread — an emulator that costs more than a
    // display frame to advance no longer blocks the frame it is drawn in.
    // The worker has the storage, `softn.*` and window-event bridges, so
    // the only things that keep a script on this thread are the ones the
    // hybrid mode exists for: computed `$:` declarations and call
    // expressions in the template, both of which need an answer before
    // the next line. A bundle asks with `config.execution: "worker"` in
    // its manifest; a harness can ask with `?exec=worker` — read from the
    // URL if the shell has not rewritten it yet, else from a global set
    // before the app loaded. Functions the host injects into the script
    // are handed over as the same snapshot of getter values the
    // main-thread runtime compiles them into.
    const execParam =
      (typeof location !== 'undefined'
        ? new URLSearchParams(location.search).get('exec')
        : null) ??
      ((globalThis as unknown as Record<string, unknown>).__softnExec as string | undefined) ??
      null;
    const wantsWorker =
      scriptExecutionMode === 'worker' &&
      (execParam === 'worker' || executionPreference === 'worker');
    // `?exec=main` keeps the ordinary path but still installs the hook, so
    // both sides of a measurement drive the script the same way.
    const spikeHook = execParam !== null;
    let forceWorker = false;
    if (wantsWorker) {
      if (hasHardIncompat || requiresSyncMain) {
        debug(
          '[SoftN] Worker execution requested but the script needs the main thread: synchronous evaluation'
        );
      } else {
        forceWorker = true;
        effectiveMode = 'worker';
        debug(
          `[SoftN] Worker execution ${execParam === 'worker' ? 'forced by ?exec=worker' : 'requested by the manifest'}`
        );
      }
    }

    // An engine that exists only on this thread overrides all of the
    // above. The Worker runtime names the ZIPP adapter itself — a second
    // engine is not reachable from it, and an engine built on the host
    // document's own JavaScript could not run there anyway — so a bundle
    // asking for a worker gets the main thread rather than the wrong
    // engine. ZIPP says nothing, so this is inert for every host today.
    if (logicEngineThreads() === 'main-only' && effectiveMode !== 'main') {
      // Same family as the forceWorker advisory below: the script asked
      // for a worker and is not getting one, and the host should know why.
      console.warn(
        '[SoftN] The configured logic engine runs on the main thread only, so worker execution was not used: no wall-clock interruption and no instance recycling.'
      );
      effectiveMode = 'main';
      forceWorker = false;
    }

    // A Python app runs on this thread, whatever the bundle or a harness
    // asked for. The Worker runtime names the ZIPP JavaScript adapter
    // itself; there is no Python path in it at all, so a worker would
    // refuse the app's own source. Silent because this is not a
    // downgrade a host chose — it is the only thread the app can run on.
    if (runtimePython && effectiveMode !== 'main') {
      effectiveMode = 'main';
      forceWorker = false;
    }
    return { effectiveMode, forceWorker, spikeHook };
  })();
  const earlyShell =
    !forceWorker && !runtimePython && logicEngineIsSandboxed() && (usesDocument(codeBlock.code || '') || browserHandlers);
  return { codeBlock, browserHandlers, observedStateNames, drawnNames, effectiveMode, forceWorker, spikeHook, earlyShell };
}

/**
 * A refused save, in words. The browser's own name for the cause is kept —
 * a person who searches for "QuotaExceededError" finds the answer — and the
 * advice is the one thing that helps in every case: get the data out.
 */
function describePersistenceFailure(failure: PersistenceFailure): string {
  const cause = failure.error.name && failure.error.name !== 'Error' ? failure.error.name : 'the browser refused it';
  const what =
    failure.operation === 'clear'
      ? 'could not clear its saved data'
      : failure.operation === 'removeItem'
        ? `could not remove its saved "${failure.key}"`
        : `could not save "${failure.key}"`;
  // Room is not what is missing here, so freeing some up would not help.
  if (failure.error.name === 'SecurityError') {
    return `This app ${what} (${cause}): the browser is refusing this site's storage, so what it saves now is not kept. Allow this site's data in the browser's settings to keep it.`;
  }
  return `This app ${what} (${cause}). What it saved before is unchanged; free up storage in the browser, or export the app's data before going on.`;
}

/** A failure of the app's code, in words. The message is the script's or the engine's. */
function describeScriptFailure(failure: ScriptFailure): string {
  const message = failure.message.replace(/\.$/, '');
  return failure.stopped
    ? `This app has stopped: ${message}. Reload to start it again.`
    : `This app's code failed in ${failure.where}: ${message}`;
}

/**
 * The least time between two failures on the bar. A game loop that throws on
 * every tick says something new thirty times a second, and each would draw the
 * page again for nobody to read.
 */
const SCRIPT_FAILURE_GAP_MS = 1000;

/** The bar that carries a refused save to the person, until they dismiss it. */
function PersistenceNotice({
  message,
  onDismiss,
  action,
  kind = 'persistence',
}: {
  message: string;
  /** Left out where the bar is the only way back: an app that has stopped. */
  onDismiss?: () => void;
  /** The one thing to do about it, beside dismissing it. */
  action?: { label: string; run: () => void };
  /**
   * `alert`: what the page's `alert()` said, which the person answers.
   * `failure`: something in the app failed, which a host can tell from a save.
   * `update`: a newer version of the open app could not be shown.
   */
  kind?: 'persistence' | 'alert' | 'failure' | 'update';
}): React.ReactElement {
  const buttonStyle: React.CSSProperties = {
    border: '1px solid #fcd34d',
    background: 'transparent',
    color: 'inherit',
    borderRadius: '0.25rem',
    padding: '0.2rem 0.5rem',
    cursor: 'pointer',
  };
  return (
    <div
      role={kind === 'alert' ? 'alertdialog' : 'status'}
      aria-live={kind === 'alert' ? 'assertive' : 'polite'}
      data-softn-notice={kind}
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: '0.75rem',
        padding: '0.5rem 0.75rem',
        backgroundColor: '#fffbeb',
        borderBottom: '1px solid #fcd34d',
        color: '#78350f',
        fontSize: '0.875rem',
        lineHeight: 1.4,
      }}
    >
      <span style={{ flex: 1, overflowWrap: 'anywhere' }}>{message}</span>
      {action && (
        <button type="button" onClick={action.run} style={buttonStyle}>
          {action.label}
        </button>
      )}
      {onDismiss && (
        <button type="button" onClick={onDismiss} style={buttonStyle}>
          {kind === 'alert' ? 'OK' : 'Dismiss'}
        </button>
      )}
    </div>
  );
}

/**
 * Default runtime error fallback
 */
function DefaultRuntimeErrorFallback({
  error,
  reset,
}: {
  error: Error;
  reset: () => void;
}): React.ReactElement {
  return (
    <div
      style={{
        padding: '2rem',
        backgroundColor: '#fef2f2',
        border: '1px solid #fecaca',
        borderRadius: '0.5rem',
        margin: '1rem',
      }}
    >
      <h3 style={{ color: '#dc2626', marginTop: 0 }}>Runtime Error</h3>
      <p style={{ color: '#7f1d1d' }}>{error.message}</p>
      <pre
        style={{
          backgroundColor: '#1e1e1e',
          color: '#d4d4d4',
          padding: '1rem',
          borderRadius: '0.25rem',
          overflow: 'auto',
          fontSize: '0.75rem',
        }}
      >
        {error.stack}
      </pre>
      <button
        onClick={reset}
        style={{
          marginTop: '1rem',
          padding: '0.5rem 1rem',
          backgroundColor: '#dc2626',
          color: 'white',
          border: 'none',
          borderRadius: '0.25rem',
          cursor: 'pointer',
        }}
      >
        Try Again
      </button>
    </div>
  );
}

/**
 * What a record-shaped prop left out stands for: one object for every
 * render. A default written as `= {}` is a new object each render, and the
 * memos and effects that depend on these props took it for a change every
 * time: `_onDataChange()` was called after every render of a renderer given
 * no `initialData`, so one that changed state ran for ever. Frozen, as it is
 * shared by every renderer on the page.
 */
const NOTHING_GIVEN = Object.freeze({}) as Record<string, never>;

/** The functions a page is drawn with before its script has loaded (declared-functions.ts), as sets. */
const STAND_INS = new WeakSet<object>();

/** Whether the browser is showing this document: false while its tab is in the background. */
function useDocumentShown(): boolean {
  const [shown, setShown] = useState(() => typeof document === 'undefined' || document.visibilityState !== 'hidden');
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const read = () => setShown(document.visibilityState !== 'hidden');
    read();
    document.addEventListener('visibilitychange', read);
    return () => document.removeEventListener('visibilitychange', read);
  }, []);
  return shown;
}

/**
 * SoftN Renderer Component
 *
 * Renders .softn files dynamically at runtime.
 */
export function SoftNRenderer({
  source,
  url,
  componentProps = NOTHING_GIVEN,
  permissions,
  appId,
  initialState = NOTHING_GIVEN,
  computedDefs = NOTHING_GIVEN,
  initialData = NOTHING_GIVEN,
  functions = NOTHING_GIVEN,
  loading: loadingComponent,
  error: errorComponent,
  onLoad,
  onError,
  parseProblem,
  failureNotices = true,
  savedLogins,
  onPageChange,
  onLink,
  pagesOnly,
  onTitleChange,
  importResolver,
  logicBasePath,
  preIncludedLogicPaths,
  executionPreference,
  storageEndpoint,
  backendCall,
  netFetchHandler,
  python,
  permissionConfig,
  scriptExecutionMode = 'worker',
  resumeSavedSyncRoom = false,
  bundleFileProvider,
  stateRef,
  reuseElements = true,
  active = true,
  assetResolver,
  xdb: xdbProp,
  app,
  onUpdate,
  onShown,
  onConsentStatus,
  editMarks,
}: SoftNRendererProps): React.ReactElement | null {
  // One for the life of the mount: what the last drawing made, kept so the
  // next can hand React the same elements where nothing came out different.
  const renderCacheRef = useRef<SoftNRenderCache | null>(null);
  if (reuseElements && !renderCacheRef.current) renderCacheRef.current = createRenderCache();
  const renderCache = reuseElements ? (renderCacheRef.current ?? undefined) : undefined;
  const runtimePermissions = useStructurallyStableValue(permissions);
  const runtimePermissionConfig = useStructurallyStableValue(permissionConfig);
  const runtimePython = useStructurallyStableValue(python);
  const runtimePreIncludedLogicPaths = useStructurallyStableValue(preIncludedLogicPaths);
  const [resolvedSource, setResolvedSource] = useState<string | undefined>(source);

  // The app as it is asked for and as it runs (runtime/live-app.ts). A newer
  // version reaches this renderer through `app.update`, or through its own
  // props, which are offered to the same object: either way it is compared
  // with what is running and as little as must be is changed (see
  // `reconcile` below). `aimRef` is the version the renderer is running or
  // starting, and the permission config it has taken into account.
  const [ownApp] = useState(() => createLiveApp());
  const live = app ?? ownApp;
  const driver = useMemo(() => liveAppDriver(live), [live]);
  // The source as it is given in this draw, where it is given directly: the
  // state above follows it a draw later, and a version must not be made of
  // this draw's logic files and the last draw's page.
  const givenSource = source !== undefined ? source : resolvedSource;
  const propsRevision = useMemo<AppRevision | null>(
    () =>
      givenSource
        ? {
            source: givenSource,
            importResolver,
            logicBasePath,
            preIncludedLogicPaths: runtimePreIncludedLogicPaths,
            python: runtimePython,
            parseProblem,
          }
        : null,
    [givenSource, importResolver, logicBasePath, runtimePreIncludedLogicPaths, runtimePython, parseProblem]
  );
  const aimRef = useRef<{ revision: AppRevision | null; config: PermissionConfig | undefined } | null>(null);
  if (aimRef.current === null) {
    aimRef.current = { revision: (app ? driver.job().revision : null) ?? propsRevision, config: runtimePermissionConfig };
  }
  /** Counts the starts the renderer itself asks for; the start effect follows it. */
  const [startCount, setStartCount] = useState(0);
  /** How the next start treats what was held, and what it carries in; taken by the start effect. */
  const startModeRef = useRef<{ mode: StartMode; carried: CarriedState | null; quietFailure: boolean }>({
    mode: 'first',
    carried: null,
    quietFailure: false,
  });
  const runningRef = useRef<RunningApp | null>(null);
  /** Whoever is waiting for the start in progress to finish. */
  const landingRef = useRef<((landing: Landing) => void) | null>(null);
  /** The page's element is made anew after a clean start, as after "Reload". */
  const [pageEpoch, setPageEpoch] = useState(0);
  /** What is wrong with the newest version, while the last one that worked is still showing. */
  const [heldProblem, setHeldProblem] = useState<string | null>(null);
  /** Where the page on screen does not parse, as its own version said. */
  const [shownParseProblem, setShownParseProblem] = useState<string | undefined>(parseProblem);
  const configRef = useRef(runtimePermissionConfig);
  configRef.current = runtimePermissionConfig;
  const onUpdateRef = useRef(onUpdate);
  onUpdateRef.current = onUpdate;
  const onShownRef = useRef(onShown);
  onShownRef.current = onShown;
  const onConsentStatusRef = useRef(onConsentStatus);
  onConsentStatusRef.current = onConsentStatus;
  const hostAsksRef = useRef({ scriptExecutionMode, executionPreference });
  hostAsksRef.current = { scriptExecutionMode, executionPreference };
  const appIdRef = useRef(appId);
  appIdRef.current = appId;

  const [state, setState] = useState<RendererState>({
    document: null,
    loading: !!url,
    error: null,
    componentState: initialState,
    scriptFunctions: {},
    scriptSyncFunctions: {},
    scriptComputed: {},
  });
  // A save the browser refused, in words for the person using the app. The
  // script is told by an exception; without this the person is told by
  // nothing, and finds out when they come back for the save.
  const [persistenceNotice, setPersistenceNotice] = useState<{ text: string; save: string } | null>(null);
  // What the page's `alert()` last said, shown in the app as the app's.
  const [appAlert, setAppAlert] = useState<string | null>(null);
  const showAlert = useCallback((message: string) => setAppAlert(message), []);
  // Why a page has no script running, or what failed in the script it has, said
  // on the page. One message at a time, the next in place of the last.
  const [scriptNotice, setScriptNotice] = useState<{ text: string; where?: string; stopped?: boolean } | null>(null);
  // The document whose parse error the person has dismissed.
  const [parseNoticeGone, setParseNoticeGone] = useState<SoftNDocument | null>(null);
  // What keeps a script that fails over and over to one bar: when it last
  // changed, what the person has dismissed, and whether the app has stopped,
  // which nothing after it can add to. `saves` is the saves they have dismissed:
  // a game saves on every move, and each move brought the same bar back.
  const failuresSeen = useRef({ at: 0, dismissed: new Set<string>(), stopped: false, saves: new Set<string>() });
  const failureNoticesRef = useRef(failureNotices);
  failureNoticesRef.current = failureNotices;
  // How many times the person has started a stopped app again (see restartApp).
  const [restarts, setRestarts] = useState(0);
  const initialStateRef = useRef(initialState);
  initialStateRef.current = initialState;
  // The document the page's code is given, once its code is found to use one.
  const [documentShell, setDocumentShell] = useState<DocumentShell | null>(null);
  // Whether the page's code took the document: it is told the page is ready then.
  const [shellActive, setShellActive] = useState(false);

  // Script runtime ref for .logic execution
  const scriptRuntimeRef = useRef<ScriptRuntimeHandle | null>(null);

  // Sync poll interval ref for cleanup on unmount
  const syncPollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  // External computed definitions read ordinary React state. Evaluate them
  // from the current snapshot instead of putting a second, unsynchronised
  // ReactiveState store beside componentState. The old store was initialized
  // once and never updated, so both computed values and stateRef reads stayed
  // pinned to the first render after any state change.
  const computedValues = useMemo(() => {
    const computed: Record<string, unknown> = {};
    for (const [name, fn] of Object.entries(computedDefs)) {
      computed[name] = fn(state.componentState);
    }
    return computed;
  }, [computedDefs, state.componentState]);

  // Keep stateRef up-to-date on every render so snapshot reads latest state
  if (stateRef) {
    stateRef.current = () => ({
      ...state.componentState,
      ...computedValues,
    });
  }

  // Focus/scroll preservation for hot reload
  const scrollRef = useRef<{ x: number; y: number } | null>(null);
  const focusRef = useRef<{
    tagName: string;
    name?: string;
    id?: string;
    selectionStart?: number;
    selectionEnd?: number;
  } | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  // The container as state too, for what has to follow it: it is drawn after
  // the first render where the page is still loading, and drawn anew when
  // `currentPage` changes, since it is keyed by it.
  const [containerElement, setContainerElement] = useState<HTMLDivElement | null>(null);
  // Watched from the drawing that made it, before the browser has seen its fields.
  const releaseLogins = useRef<(() => void) | null>(null);
  const attachContainer = useCallback((element: HTMLDivElement | null) => {
    containerRef.current = element;
    releaseLogins.current?.();
    releaseLogins.current = element && savedLogins !== 'allow' ? withholdSavedLogins(element) : null;
    setContainerElement(element);
  }, [savedLogins]);

  // Capture scroll and focus before re-render
  const captureScrollAndFocus = useCallback(() => {
    // Capture scroll position
    scrollRef.current = {
      x: window.scrollX,
      y: window.scrollY,
    };

    // Capture focused element, when it is one of the app's own. The whole
    // document was read: a person typing in a host's field beside the app (an
    // editor's source, a chat box) had that field noted, and after the page
    // was drawn again the focus was "put back" on the app's only element of
    // the same tag. What they typed next for the host went into the app's
    // field, where the app's own code reads it.
    const container = containerRef.current;
    const activeElement = document.activeElement;
    if (container && activeElement && activeElement !== document.body && container.contains(activeElement)) {
      const inputEl = activeElement as HTMLInputElement;
      focusRef.current = {
        tagName: activeElement.tagName,
        name: inputEl.name || undefined,
        id: activeElement.id || undefined,
        selectionStart: inputEl.selectionStart ?? undefined,
        selectionEnd: inputEl.selectionEnd ?? undefined,
      };
    } else {
      focusRef.current = null;
    }
  }, []);

  // Restore scroll and focus after re-render
  useLayoutEffect(() => {
    // Restore scroll position
    if (scrollRef.current) {
      const { x, y } = scrollRef.current;
      // Rendering normally leaves the viewport untouched. Avoid a redundant
      // scrollTo in that common case (and in non-layout DOMs such as jsdom,
      // where the API exists only as a noisy "not implemented" stub).
      if (window.scrollX !== x || window.scrollY !== y) {
        window.scrollTo(x, y);
      }
    }

    // Restore focus: to an element of the app's, found in the app, and not
    // when the person has since put the focus somewhere outside it.
    const within = containerRef.current;
    const focusedNow = typeof document !== 'undefined' ? document.activeElement : null;
    const movedOut = !!within && !!focusedNow && focusedNow !== document.body && !within.contains(focusedNow);
    if (focusRef.current && within && !movedOut) {
      const { tagName, name, id, selectionStart, selectionEnd } = focusRef.current;
      let element: HTMLElement | null = null;
      const tagged = () => Array.from(within.querySelectorAll<HTMLElement>(tagName.toLowerCase()));

      // Try to find by ID first
      if (id) {
        element = tagged().find((candidate) => candidate.id === id) ?? null;
      }

      // Try to find by name
      if (!element && name) {
        element = tagged().find((candidate) => candidate.getAttribute('name') === name) ?? null;
      }

      // Try to find by tag and index within container
      if (!element) {
        const elements = tagged();
        if (elements.length === 1) {
          element = elements[0];
        }
      }

      if (element && element !== focusedNow) {
        element.focus();

        // Restore cursor position for text inputs
        if (
          (tagName === 'INPUT' || tagName === 'TEXTAREA') &&
          selectionStart !== undefined &&
          selectionEnd !== undefined
        ) {
          const inputEl = element as HTMLInputElement;
          try {
            inputEl.setSelectionRange(selectionStart, selectionEnd);
          } catch {
            // Some input types don't support selection
          }
        }
      }
    }
  }, [state.document]);

  // Clear any outstanding sync poll when the renderer leaves the tree.
  useEffect(() => {
    return () => {
      if (syncPollRef.current) {
        clearInterval(syncPollRef.current);
        syncPollRef.current = null;
      }
    };
  }, []);

  // Hold the load callbacks in refs so they cannot re-run the parse effect.
  //
  // That effect owns parsing, runtime creation, `loadScript` and `_init()`, and
  // its cleanup disposes the WASM engine and clears every script function. With
  // `onLoad`/`onError` in its dependency array, any caller passing inline
  // arrows re-ran the whole thing on every render — and the builder's
  // LivePreview does exactly that from a plain function, while subscribing to
  // whole stores with no selector, so it re-renders on selection and hover.
  // Clicking any element on the canvas therefore disposed the engine,
  // recompiled the script, re-ran its top level and called `_init()` again:
  // every button inert during the async gap, and an `_init()` that seeds
  // records duplicating them on each click.
  const onLoadRef = useRef(onLoad);
  onLoadRef.current = onLoad;
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;
  // Where the app's files are, read as it is now: a page's fetch('data.json')
  // asks it (bundle.read), and a new function each render must not restart the app.
  const assetResolverRef = useRef(assetResolver);
  assetResolverRef.current = assetResolver;
  const readAsset = useCallback((path: string) => assetResolverRef.current?.(path) ?? '', []);

  // Host functions are often supplied inline (the web and native loaders both
  // do this for asset()). Rebuilding the VM on each identity change would run
  // script top-level code and _init() again. A stable proxy lets long-lived
  // runtime bridges call the latest implementation while genuine runtime
  // configuration changes can remain effect dependencies.
  const functionsRef = useRef(functions);
  functionsRef.current = functions;
  const runtimeFunctions = useMemo(
    () =>
      new Proxy({} as Record<string, (...args: unknown[]) => unknown>, {
        ownKeys: () => Reflect.ownKeys(functionsRef.current),
        getOwnPropertyDescriptor: (_target, property) => {
          const descriptor = Object.getOwnPropertyDescriptor(functionsRef.current, property);
          return descriptor ? { ...descriptor, configurable: true } : undefined;
        },
        get: (_target, property) => {
          if (typeof property !== 'string') return undefined;
          return (...args: unknown[]) => functionsRef.current[property]?.(...args);
        },
      }),
    []
  );

  // Track if script has been initialized to avoid re-initialization
  const scriptInitializedRef = useRef(false);

  // Guard against setState after unmount (async loadScript/fetch callbacks)
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const showScriptFailure = useCallback((failure: ScriptFailure) => {
    const seen = failuresSeen.current;
    if (!failureNoticesRef.current || seen.stopped) return;
    if (failure.stopped) {
      seen.stopped = true;
    } else {
      if (seen.dismissed.has(failure.where) || Date.now() - seen.at < SCRIPT_FAILURE_GAP_MS) return;
      seen.at = Date.now();
    }
    // Later, not now: a function the page calls as it is drawn fails during a render.
    queueMicrotask(() => {
      if (mountedRef.current) setScriptNotice({ text: describeScriptFailure(failure), where: failure.where, stopped: failure.stopped });
    });
  }, []);

  /**
   * Start a stopped app again, here. Not `location.reload()`: that is the host's
   * whole page, which in SoftN Web is every other app running beside this one,
   * and in a frame is a document that waits for its parent to start it, once.
   * The effect below makes a new engine, and this is a fresh start: what the
   * page held goes as a reload's would. (A grant needs neither: the running
   * app is handed its new config. See `reconcile`.)
   */
  const restartApp = useCallback(() => {
    setState((prev) => ({ ...prev, componentState: initialStateRef.current, scriptFunctions: {}, scriptSyncFunctions: {}, scriptComputed: {} }));
    setRestarts((count) => count + 1);
  }, []);

  // The store the components below write to. Storage is namespaced per app,
  // and `<SmartForm collection="…">` is an ordinary component well below here
  // with no appId of its own; it must land on the same store this app's own
  // logic uses, or it writes records the app can never read. This used to be
  // done by pointing a module-level fallback at `appId` during render, which
  // named whichever app had rendered last — with every softn-web tab mounted
  // at once, a re-render of tab B between a form handler's await and its
  // resume sent tab A's record into B's store. Published as context instead
  // (see app-scope.tsx); the instance is memoised per appId so a re-render
  // cannot move it, and the provider goes on at the render below.
  const scopedXdb = useMemo(() => xdbProp ?? getXDB(appId), [xdbProp, appId]);
  const scopedXdbRef = useRef(scopedXdb);
  scopedXdbRef.current = scopedXdb;

  const showPersistenceFailure = useCallback((failure: PersistenceFailure) => {
    // Site data refused: the store's notice already says that nothing is kept,
    // for the whole app, and this bar would only say it again under that one.
    if (failure.error.name === 'SecurityError' && scopedXdbRef.current.getStorageStatus().state === 'memory-only') return;
    const save = `${failure.operation}:${failure.key}`;
    if (failuresSeen.current.saves.has(save)) return;
    setPersistenceNotice((shown) => shown ?? { text: describePersistenceFailure(failure), save });
  }, []);

  // Peer-to-peer sync is for the app on screen (sync-activity.ts): its rooms
  // wait while the host shows another of its apps, rejoin when it shows this
  // one again, and close with it.
  const appViewRef = useRef<AppView | null>(null);
  const shownRef = useRef(active);
  shownRef.current = active;
  useEffect(() => {
    const view = openAppView(appId, shownRef.current);
    appViewRef.current = view;
    return () => {
      appViewRef.current = null;
      view.close();
    };
  }, [appId]);
  useEffect(() => {
    appViewRef.current?.setShown(active);
  }, [active]);

  // ── The app going to the background and coming back ────────────────────
  //
  // Logic is told, by two functions it may define, as it is told the app has
  // loaded (`_init`) and that a permission changed (`_onPermissionChange`):
  // `_onHide()` when the app is no longer in front of the person, because the
  // host is showing another of its apps or the browser's tab went to the
  // background, and `_onShow()` when it is again. A game pauses there, a
  // player stops its sound. The window's `blur`, which is what there was to
  // listen for, says nothing when another app is chosen inside the host.
  //
  // Logic takes itself to be on screen when it starts. Started in the
  // background, it is told `_onHide()` once, after `_init()`.
  const documentShown = useDocumentShown();
  const onScreen = active && documentShown;
  const onScreenRef = useRef(onScreen);
  onScreenRef.current = onScreen;
  /** The functions of the logic that is running, and whether it was last told it is on screen. */
  const shownToldRef = useRef<{ functions: Record<string, (...args: unknown[]) => unknown>; shown: boolean } | null>(null);
  /**
   * What the logic that has just gone was last told, for the logic that takes
   * its place to take up if it takes its variables too (a newer version of the
   * app handed over in place). Told it was in the background, an app has
   * paused itself in those variables: started as though on screen, the new
   * logic was never told `_onShow()` when the app came back, and stayed paused.
   */
  const shownBeforeRef = useRef<boolean | null>(null);
  const tellShown = useCallback(() => {
    const told = shownToldRef.current;
    if (!told || told.shown === onScreenRef.current) return;
    told.shown = onScreenRef.current;
    const name = told.shown ? '_onShow' : '_onHide';
    const tell = told.functions[name];
    if (typeof tell === 'function') void Promise.resolve(tell()).catch((error: unknown) => console.error(`[SoftN] ${name} error:`, error));
  }, []);
  useEffect(tellShown, [onScreen, tellShown]);

  // ── A newer version of the open app, or a change to what it is allowed ──

  const documentRef = useRef(state.document);
  documentRef.current = state.document;
  const scriptFunctionsRef = useRef(state.scriptFunctions);
  scriptFunctionsRef.current = state.scriptFunctions;

  /**
   * Tell the host how the app's calls stand with an unanswered permission
   * bar, when that has changed. Later, not now: a runtime says so from
   * inside a call, and a host answers by setting state.
   */
  const lastConsentSaid = useRef('{"waiting":[],"restartOnAllow":false}');
  /** Whether a call was being kept for the person's answer when the config last changed. */
  const keptAtGrantRef = useRef(false);
  /** The running logic has stopped for good (see the start effect's `onScriptFailure`). */
  const engineStoppedRef = useRef(false);
  /** The renderer was given another app's id, and that app's files have not been looked at yet. */
  const otherAppRef = useRef(false);
  const reportConsent = useCallback(() => {
    queueMicrotask(() => {
      const tell = onConsentStatusRef.current;
      if (!tell || !mountedRef.current) return;
      const config = configRef.current;
      const run = runningRef.current;
      const pending = config?.consentPending === true;
      const status = scriptRuntimeRef.current?.consentStatus?.() ?? { waiting: [], refused: 0 };
      const listens = typeof scriptFunctionsRef.current['_onPermissionChange'] === 'function';
      const restartOnAllow =
        pending &&
        run !== null &&
        ((status.refused > 0 && !listens && status.waiting.length === 0) ||
          (run.forceWorker && (config?.consentAsking ?? []).includes('accel')) ||
          // Logic from another site, left out while the network is withheld.
          /\/\* import not found: https?:/.test(run.logicText ?? ''));
      const next = { waiting: pending ? [...status.waiting].sort() : [], restartOnAllow };
      const said = JSON.stringify(next);
      if (said === lastConsentSaid.current) return;
      lastConsentSaid.current = said;
      tell(next);
    });
  }, []);

  /**
   * Start the app (again), as `aimRef` has it. Answers when the start has
   * finished: the script loaded or failed to, or there was none. A start
   * that never finishes (a worker that does not answer) is not waited on
   * for ever.
   */
  const startApp = useCallback((mode: StartMode, carried: CarriedState | null, quietFailure = false): Promise<Landing> => {
    landingRef.current?.({ ok: true });
    const landed = new Promise<Landing>((resolve) => {
      landingRef.current = resolve;
    });
    startModeRef.current = { mode, carried, quietFailure };
    setStartCount((count) => count + 1);
    return Promise.race([landed, new Promise<Landing>((resolve) => setTimeout(() => resolve({ ok: true }), START_WAIT_MS))]);
  }, []);

  /**
   * Bring the running app to `job.revision` and `config`, changing as little
   * as must be. Null when a newer version arrived while this one was being
   * looked at: the caller starts over with the newest.
   *
   * The order is: find out whether the newest version can be shown at all
   * (a page that does not parse, logic that does not, keep the last one that
   * worked); then whether the logic changed, by comparing it as it would be
   * compiled; then either hand the running app the new page, or take its
   * variables out and start the new logic with them.
   */
  const reconcile = useCallback(
    async (
      job: { version: number; revision: AppRevision | null; restarts: number },
      config: PermissionConfig | undefined,
      restartAsked: boolean
    ): Promise<AppUpdateResult | null> => {
      const aim = aimRef.current!;
      const next = job.revision ?? aim.revision;
      const run = runningRef.current;
      const changed: AppUpdatePart[] = [];
      const configChanged = aim.config !== config;
      const revisionChanged = !sameRevision(aim.revision, next);
      if (!restartAsked && !configChanged && !revisionChanged) return { outcome: 'unchanged', changed };
      const superseded = () => driver.job().version !== job.version || !mountedRef.current;
      const kept = (problem: string): AppUpdateResult => {
        setHeldProblem(problem);
        return { outcome: 'kept', changed: [], problem };
      };

      // Another app in this renderer's place (its id changed): the start
      // effect is starting it, as it always has for a new id, and the
      // variables of the app that was here are not carried into its engine.
      if (run && run.appId !== appIdRef.current) {
        aimRef.current = { revision: next, config };
        // And a clean start when it comes with other files: what the page
        // held was the other app's (its title, its list of pages), and
        // under this one it showed as this one's.
        if (revisionChanged) startModeRef.current = { mode: 'clean', carried: null, quietFailure: false };
        otherAppRef.current = false;
        setHeldProblem(null);
        return { outcome: 'restarted', changed, reason: 'Another app was opened in its place.', carried: false };
      }

      // Allowed while the app is still starting: the runtime has the config
      // already (below), and the start goes on.
      if (run && !run.landed && !run.failed && !restartAsked && !revisionChanged && onlyWidens(aim.config, config)) {
        aimRef.current = { revision: aim.revision, config };
        return { outcome: 'updated', changed: ['permissions'] };
      }

      // A clean run, because a person asked for one: of the newest version,
      // problem or not, which is then said as a first start says it.
      if (restartAsked || !next || !run || !run.landed || run.failed) {
        aimRef.current = { revision: next, config };
        setHeldProblem(null);
        // The files of another app, arriving a moment after its id (a
        // renderer is told the id in one draw and the source in the next):
        // clean, as above.
        const otherApp = otherAppRef.current && revisionChanged;
        otherAppRef.current = false;
        const landing = await startApp(restartAsked || otherApp ? 'clean' : 'first', null);
        return {
          outcome: 'restarted',
          changed,
          reason: restartAsked ? 'It was started again, as asked.' : 'It had not started yet.',
          carried: false,
          ...(landing.ok ? {} : { problem: landing.error?.message }),
        };
      }

      // 1. The newest version: can it be shown, and what of it changed?
      const shownDoc = documentRef.current;
      let nextDoc: SoftNDocument | null = null;
      let plan: RunPlan | null = null;
      let logicChanged = false;
      if (revisionChanged) {
        try {
          nextDoc = parseCached(next.source);
        } catch (error) {
          return kept(next.parseProblem ?? (error instanceof Error ? error.message : String(error)));
        }
        const parseError = nextDoc.diagnostics?.find((diagnostic) => diagnostic.severity === 'error');
        if (parseError) {
          return kept(next.parseProblem ?? `line ${parseError.loc.line}, column ${parseError.loc.column}: ${parseError.message}`);
        }
        plan = planRun(nextDoc, { ...hostAsksRef.current, python: next.python });
        const python = next.python !== undefined;
        if (python || run.python) {
          logicChanged =
            python !== run.python ||
            Boolean(plan.codeBlock) !== run.hasCode ||
            JSON.stringify(next.python ?? null) !== JSON.stringify(run.revision.python ?? null);
        } else if (!plan.codeBlock) {
          logicChanged = run.hasCode;
        } else {
          const logicText = await resolveLogicText(plan.codeBlock.code || '', next);
          if (superseded()) return null;
          logicChanged = !run.hasCode || logicText !== run.logicText;
          if (logicChanged) {
            const problem = await logicSyntaxProblem(logicText);
            if (superseded()) return null;
            if (problem) return kept(`Its logic does not parse: ${problem}`);
          }
        }
      }
      const pageChanged = nextDoc !== null && nextDoc !== shownDoc;
      const stylesChanged = pageChanged && nextDoc!.style?.content !== shownDoc?.style?.content;
      // Everything of the page but its code and its styles: the markup, the
      // title, the data it binds.
      // Without where each node was written: an edit to the logic above the
      // markup moves every line of it and changes none.
      const drawnPart = ({ script: _script, logic: _logic, style: _style, ...rest }: SoftNDocument): string =>
        JSON.stringify(rest, (key, value: unknown) => (key === 'loc' ? undefined : value));
      const markupChanged = pageChanged && (!shownDoc || drawnPart(nextDoc!) !== drawnPart(shownDoc));
      if (logicChanged) changed.push('logic');
      if (markupChanged) changed.push('page');
      if (stylesChanged) changed.push('styles');

      // 2. What it is allowed. A grant is honoured where the app stands (the
      // runtime was handed the config as it changed); it needs a new start
      // only when the app was refused something and went on without it, or
      // asked for the one thing a running worker cannot be given.
      let narrowed = false;
      let grantRestart = false;
      if (configChanged) {
        changed.push('permissions');
        if (!onlyWidens(aim.config, config)) narrowed = true;
        else if (config?.consentPending !== true) {
          const status = scriptRuntimeRef.current?.consentStatus?.() ?? { waiting: [], refused: 0 };
          const listens = typeof scriptFunctionsRef.current['_onPermissionChange'] === 'function';
          // Not while a call was being kept for this answer: it is going
          // through now, and a new start would drop it.
          grantRestart =
            (status.refused > 0 && !listens && !keptAtGrantRef.current) ||
            (run.forceWorker && config?.permissions?.accel?.enabled === true);
        }
      }

      const nextShell = plan ? plan.earlyShell || plan.browserHandlers : run.shell;
      const engineMoved = plan !== null && (plan.forceWorker !== run.forceWorker || nextShell !== run.shell);
      // Logic that has stopped (a call ran until the engine cut it off)
      // answers nothing: a new page over it would be a dead one.
      const stopped = engineStoppedRef.current && revisionChanged;
      const restart = logicChanged || engineMoved || narrowed || grantRestart || stopped || (run.shell && pageChanged);

      if (!restart) {
        // 3a. Where it stands: the page is drawn again from the new markup,
        // with the state the app has, by the logic that is running.
        aimRef.current = { revision: next, config };
        if (pageChanged && nextDoc && plan) {
          const registry = getDefaultRegistry();
          const firstScreen = collectFirstScreenTags(nextDoc);
          void registry.preload(firstScreen);
          if (nextDoc.style?.content && !scopeCss) void loadScopeCss();
          const firstDraw = registry.firstDrawLoads(firstScreen);
          if (firstDraw) {
            await Promise.race([firstDraw, new Promise((resolve) => setTimeout(resolve, FIRST_DRAW_WAIT_MS))]);
            if (!mountedRef.current) return null;
          }
          captureScrollAndFocus();
          scriptRuntimeRef.current?.observe?.({ observedStateNames: plan.observedStateNames, drawnNames: plan.drawnNames });
          run.revision = next;
          driver.show(next);
          onShownRef.current?.(next);
          setShownParseProblem(next.parseProblem);
          const drawn = nextDoc;
          setState((prev) => ({ ...prev, document: drawn, error: null }));
          onLoadRef.current?.(drawn);
        } else {
          run.revision = next;
          driver.show(next);
        }
        if (configChanged && config?.consentPending !== true) {
          // An app that listens is told, and does again what it was refused.
          const told = scriptFunctionsRef.current['_onPermissionChange'];
          if (typeof told === 'function') void Promise.resolve(told()).catch((error: unknown) => console.error('[SoftN] _onPermissionChange error:', error));
        }
        setHeldProblem(null);
        reportConsent();
        return { outcome: changed.length > 0 ? 'updated' : 'unchanged', changed };
      }

      // 3b. A new start. The variables are taken out first, where they can
      // be; the old logic answers nothing from then on, and is let go by the
      // start that follows.
      const runtime = scriptRuntimeRef.current;
      const nextHasCode = plan ? Boolean(plan.codeBlock) : run.hasCode;
      let out: CarriedOut;
      if (run.python || next.python !== undefined) out = { ok: false, why: 'its logic is Python, whose variables cannot be carried' };
      else if (run.shell || nextShell) out = { ok: false, why: 'its code keeps the page in its document' };
      else if (!run.hasCode || !nextHasCode) out = { ok: false, why: 'there is no logic to carry them between' };
      else if (!runtime?.carryOut) out = { ok: false, why: 'this runtime cannot carry them' };
      else out = await runtime.carryOut();
      if (!mountedRef.current) return null;
      // Logic that changed and cannot take the old variables starts clean:
      // old state under new logic is an app half old and half new. The same
      // logic, started again for a permission, keeps what the page held.
      const mode: StartMode = out.ok ? 'carry' : logicChanged ? 'clean' : 'first';
      const lastGood = aim.revision;
      aimRef.current = { revision: next, config };
      const landing = await startApp(mode, out.ok ? out.state : null, revisionChanged && lastGood !== null);
      if (!mountedRef.current) return null;
      if (!landing.ok && revisionChanged && lastGood) {
        // The newest version would not start. Back to the last one that
        // worked, with the variables that were taken out of it.
        const problem = landing.error?.message ?? 'It would not start.';
        aimRef.current = { revision: lastGood, config };
        await startApp(out.ok ? 'carry' : 'first', out.ok ? out.state : null);
        return kept(problem);
      }
      setHeldProblem(null);
      const carriedIn = landing.carried;
      const carried = mode === 'carry' && carriedIn !== undefined && 'names' in carriedIn;
      const cleanBecause = !out.ok ? out.why : carriedIn && 'refused' in carriedIn ? carriedIn.refused : '';
      // The one restart left when none of the others is why: a page whose
      // code keeps it in its own document, changed. It is said once: the
      // reason it started again is the reason nothing was carried.
      const forShell = !logicChanged && !narrowed && !grantRestart && !stopped && !engineMoved;
      const why = logicChanged
        ? 'Its logic changed.'
        : narrowed
          ? 'A permission was taken away.'
          : grantRestart
            ? 'What was allowed needs its logic started again.'
            : stopped
              ? 'Its logic had stopped.'
              : forShell
                ? 'Its code keeps the page in its own document, so a change to the page starts it again.'
                : 'The page changed in a way that needs its logic started again.';
      return {
        outcome: 'restarted',
        changed,
        reason: carried
          ? `${why} Its variables were carried over, and its start-up ran again.`
          : forShell
            ? why
            : `${why} It was started ${logicChanged ? 'clean' : 'again'}${cleanBecause ? `: ${cleanBecause}` : ''}.`,
        carried,
      };
    },
    [driver, startApp, captureScrollAndFocus, reportConsent]
  );

  /** One at a time, the newest last: what is asked for while one is dealt with waits, and the newest of it is taken. */
  const busyRef = useRef(false);
  const consideredRestartsRef = useRef<number | null>(null);
  const process = useCallback(async () => {
    if (busyRef.current) return;
    busyRef.current = true;
    try {
      for (;;) {
        if (!mountedRef.current) return;
        const job = driver.job();
        const config = configRef.current;
        if (consideredRestartsRef.current === null) consideredRestartsRef.current = job.restarts;
        const restartAsked = job.restarts !== consideredRestartsRef.current;
        let result: AppUpdateResult | null;
        try {
          result = await reconcile(job, config, restartAsked);
        } catch (error) {
          console.error('[SoftN] Error updating the open app:', error);
          result = { outcome: 'kept', changed: [], problem: error instanceof Error ? error.message : String(error) };
        }
        if (!mountedRef.current) return;
        if (result === null) continue;
        consideredRestartsRef.current = job.restarts;
        driver.settle(job.version, result);
        if (result.outcome !== 'unchanged') onUpdateRef.current?.(result);
        const latest = driver.job();
        if (latest.version === job.version && latest.restarts === job.restarts && configRef.current === config) return;
      }
    } finally {
      busyRef.current = false;
    }
  }, [driver, reconcile]);

  useEffect(() => {
    const kick = () => void process();
    const stop = driver.subscribe(kick);
    kick();
    return stop;
  }, [driver, process]);
  // Nobody is left waiting on an app that has closed.
  useEffect(
    () => () => {
      landingRef.current?.({ ok: true });
      landingRef.current = null;
      queueMicrotask(() => {
        if (!mountedRef.current) driver.settle(Number.MAX_SAFE_INTEGER, { outcome: 'kept', changed: [], problem: 'The app was closed.' });
      });
    },
    [driver]
  );
  // What the app is allowed reaches its runtime as it changes, in the same
  // turn: every check reads it when asked, so a grant is honoured from the
  // next call and a withdrawal refuses from the next call. Whether the app
  // also has to be started again is decided after (reconcile).
  //
  // The props are also one way a newer version of the app arrives
  // (`app.update` is the other), and it is offered here, in the same turn
  // and after the config: a grant that comes with the logic it lets in (a
  // resolver that now answers from the network) is looked at as one change.
  const configGivenRef = useRef(runtimePermissionConfig);
  useLayoutEffect(() => {
    if (configGivenRef.current !== runtimePermissionConfig) {
      configGivenRef.current = runtimePermissionConfig;
      const runtime = scriptRuntimeRef.current;
      keptAtGrantRef.current = (runtime?.consentStatus?.().waiting.length ?? 0) > 0;
      runtime?.setPermissionConfig?.(runtimePermissionConfig ?? null);
      reportConsent();
    }
    if (propsRevision) driver.offer(propsRevision);
    void process();
  }, [driver, propsRevision, runtimePermissionConfig, process, reportConsent]);

  // Parse source when provided directly
  useEffect(() => {
    // Per-invocation stale flag — prevents React Strict Mode double-mount from
    // allowing the first mount's async loadScript callback to run after cleanup.
    let stale = false;
    // A refused save belonged to the runtime being replaced, and so did a failure.
    setPersistenceNotice(null);
    setScriptNotice(null);
    failuresSeen.current = { at: 0, dismissed: new Set(), stopped: false, saves: new Set() };
    engineStoppedRef.current = false;
    const onScriptFailure = (failure: ScriptFailure) => {
      if (stale) return;
      // Known whether or not this host has its failures said on the page: a
      // newer version handed to an app whose logic has stopped starts it again.
      if (failure.stopped) engineStoppedRef.current = true;
      showScriptFailure(failure);
    };
    const onPersistenceFailure = (failure: PersistenceFailure) => {
      if (!stale && mountedRef.current) showPersistenceFailure(failure);
    };

    // What is started is the version the renderer is aiming at (aimRef): the
    // one from its props at first, and after that whatever `reconcile` set
    // before it asked for this start. How the start treats what the page and
    // the old engine held is said once, by whoever asked, and taken here.
    const revision = aimRef.current!.revision;
    const { mode: startMode, carried: startCarried, quietFailure } = startModeRef.current;
    startModeRef.current = { mode: 'first', carried: null, quietFailure: false };
    const previousScriptNames = runningRef.current?.scriptStateNames ?? [];
    // Another app's id: its files may follow in the next draw (reconcile).
    if (runningRef.current && runningRef.current.appId !== appId) otherAppRef.current = true;
    const running: RunningApp | null = revision
      ? { appId, revision, logicText: undefined, hasCode: false, forceWorker: false, shell: false, python: revision.python !== undefined, scriptStateNames: [], landed: false, failed: false }
      : null;
    runningRef.current = running;
    /** Tell whoever asked for this start that it has finished. */
    const land = (landing: Landing) => {
      if (stale) return;
      if (running) {
        running.landed = true;
        running.failed = !landing.ok;
      }
      const waiting = landingRef.current;
      landingRef.current = null;
      waiting?.(landing);
      otherAppRef.current = false;
      reportConsent();
    };
    const resolvedSource = revision?.source;
    const importResolver = revision?.importResolver;
    const logicBasePath = revision?.logicBasePath;
    const runtimePreIncludedLogicPaths = revision?.preIncludedLogicPaths as string[] | undefined;
    const runtimePython = revision?.python;
    // Read as it is now, not as it was when this version was aimed at: a
    // permission taken away while a start was being decided is not given.
    const runtimePermissionConfig = configRef.current;

    if (!resolvedSource) land({ ok: true });
    if (resolvedSource) {
      // Capture scroll/focus before re-parsing for hot reload
      captureScrollAndFocus();

      try {
        // Through the cache: SoftNWithXDB above has just parsed this same
        // string to find its data block, and hot reload hands the same source
        // back for every save that did not change it. A hit is a Map lookup
        // and still carries the marks, so a profile shows a shared parse as a
        // near-zero phase rather than a missing one. Only the document is
        // shared — the VM, its subscriptions and the permissions are made
        // below, per instance, from what the document says.
        perfMark('softn:parse:start');
        let doc: SoftNDocument;
        try {
          doc = parseCached(resolvedSource);
        } finally {
          perfMark('softn:parse:end');
        }

        // What the first screen renders is known now, and the VM below takes
        // a while to come up: fetch those components' feature modules in the
        // meantime rather than on first render. Only unconditional tags —
        // a component behind a condition is a later route, and its download
        // is deferred until it renders (see document-tags.ts). Never awaited:
        // a failed fetch is reported where the component renders.
        perfMark('softn:component-preload:start');
        const firstScreen = collectFirstScreenTags(doc);
        const registry = getDefaultRegistry();
        void registry.preload(firstScreen).finally(() => perfMark('softn:component-preload:end'));
        // The light on-demand components the first screen draws (a Select,
        // Tabs, a Table): drawn before its chunk had arrived, each would stand
        // as a placeholder, and a wrapper among them would hide what it holds.
        // The first draw waits for them below; null when there are none.
        const firstDraw = registry.firstDrawLoads(firstScreen);
        // Written down for the app's next open, which a host can start them
        // for before it has the page (first-draw-memory.ts).
        if (appId) rememberFirstDraw(appId, registry.firstDrawNames(firstScreen));

        // Log parse diagnostics (fault-tolerant parsing may have recovered from errors)
        if (doc.diagnostics && doc.diagnostics.length > 0) {
          for (const diag of doc.diagnostics) {
            const prefix = `[SoftN] Parse ${diag.severity} at line ${diag.loc.line}:${diag.loc.column}:`;
            if (diag.severity === 'error') {
              console.error(prefix, diag.message);
            } else {
              console.warn(prefix, diag.message);
            }
          }
        }

        // The script or logic block, which thread it runs on, and what of its
        // state the page reads: worked out from the document alone (planRun).
        const plan = planRun(doc, { scriptExecutionMode, executionPreference, python: runtimePython });
        const { browserHandlers, codeBlock, observedStateNames, drawnNames } = plan;
        if (running) {
          running.hasCode = Boolean(codeBlock);
          running.forceWorker = plan.forceWorker;
          running.shell = plan.earlyShell || plan.browserHandlers;
        }

        // Set when the page is to be drawn from its document from the start.
        let earlyShell: Promise<void> | null = null;
        // What the page calls before the script has loaded (declared-functions.ts).
        let standIns: Record<string, (...args: unknown[]) => unknown> = {};
        // Whether the script's own functions are in the state: a first draw
        // that waited (for the document, or for the first screen's
        // components) can come after them, and must not put the stand-ins
        // back over them.
        let scriptLanded = false;

        if (codeBlock && !scriptInitializedRef.current) {
          scriptInitializedRef.current = true;

          // The page's HTML as the document its code is given, if the code
          // turns out to use one: the runtime decides as it compiles, and only
          // then is the document made and its code loaded (see
          // DocumentShellRequest). The page is drawn from it from then on.
          let documentShell: DocumentShell | null = null;
          let making: Promise<DocumentShell> | null = null;
          const shellRequest: DocumentShellRequest = {
            create: () => (making ??= (async () => {
              const { DocumentShell: Shell } = await import('../document-shell/host');
              const made = new Shell(
                doc.template,
                shellOwnsTag,
                doc.title,
                typeof window === 'undefined' ? undefined : window.location.href
              );
              made.onTitle = (title) => onTitleChangeRef.current?.(title);
              // `location.href = 'about.html'` is a link the code follows: shown
              // in the app where the host shows the app's pages, and otherwise
              // followed on the same site where the host follows links at all.
              // Never to another site: the code cannot send the person there.
              made.onNavigate = (href) => {
                if (onLinkRef.current?.(href) === true) return;
                if (!onLinkRef.current || pagesOnlyRef.current || typeof window === 'undefined') {
                  console.warn(`[SoftN] The page's code asked to go to ${href}, and this host shows no other page.`);
                  return;
                }
                const target = sameSiteAddress(href, window.document.baseURI, window.location.origin);
                if (target === null) {
                  console.warn(`[SoftN] The page's code asked to go to ${href}, which is not a page of this site; only a link the person clicks goes elsewhere.`);
                  return;
                }
                window.location.assign(target);
              };
              documentShell = made;
              return made;
            })()),
          };

          // Create the script context with a mutable state object
          // The state will be populated by loadScript() after VM initialization
          const scriptState: Record<string, unknown> = {};
          const formLogicContext: ScriptContext = {
            state: scriptState,
            setState: (path: string, value: unknown) => {
              if (!mountedRef.current || stale) return;
              setState((prev) => {
                const parts = parseStatePath(path);
                if (parts.length === 0 || parts.some((p) => BLOCKED_MEMBER_KEYS.has(p))) return prev;
                const newState = { ...prev.componentState };
                let current: unknown = newState;
                for (let i = 0; i < parts.length - 1; i++) {
                  const part = parts[i];
                  const index = Number(part);
                  if (Array.isArray(current)) {
                    const cloned = [...current];
                    (current as unknown[])[index] = cloned[index] =
                      typeof cloned[index] === 'object' && cloned[index] !== null
                        ? Array.isArray(cloned[index])
                          ? [...cloned[index]]
                          : { ...(cloned[index] as Record<string, unknown>) }
                        : {};
                    current = cloned[index];
                  } else {
                    const obj = current as Record<string, unknown>;
                    if (!Object.prototype.hasOwnProperty.call(obj, part) || typeof obj[part] !== 'object' || obj[part] === null) {
                      obj[part] = {};
                    }
                    obj[part] = Array.isArray(obj[part])
                      ? [...(obj[part] as unknown[])]
                      : { ...(obj[part] as Record<string, unknown>) };
                    current = obj[part];
                  }
                }
                const lastPart = parts[parts.length - 1];
                if (Array.isArray(current)) {
                  (current as unknown[])[Number(lastPart)] = value;
                } else {
                  (current as Record<string, unknown>)[lastPart] = value;
                }
                return { ...prev, componentState: newState };
              });
            },
            batchSetState: (changes: Record<string, unknown>) => {
              if (!mountedRef.current || stale) return;
              setState((prev) => {
                const newState = { ...prev.componentState };
                for (const key of Object.keys(changes)) {
                  if (BLOCKED_MEMBER_KEYS.has(key)) continue;
                  newState[key] = changes[key];
                }
                return { ...prev, componentState: newState };
              });
            },
            // State only a drawn function reads moved in the engine: the page
            // holds no copy of it, so it is drawn again with what it holds.
            redraw: () => {
              if (!mountedRef.current || stale) return;
              setState((prev) => ({ ...prev, componentState: { ...prev.componentState } }));
            },
            data: {},
            xdb: createPersistentXDBModule(appId),
            nav: createMockNavModule(),
            console: createConsoleModule(),
          };

          // Which thread the script runs on, and how (planRun, above).
          const { effectiveMode, forceWorker, spikeHook } = plan;

          // A page whose own code asks for the document is drawn from it from
          // its first draw. Drawn plainly first and from the document once the
          // code had loaded, every element on it was drawn twice, and what was
          // typed in between was lost. (Code an import brings in is found as
          // it compiles, and such a page changes over then.)
          if (plan.earlyShell) {
            earlyShell = shellRequest.create().then(
              (made) => {
                if (!stale && mountedRef.current) setDocumentShell(made);
              },
              () => {}
            );
          }

          // From here to the script's top level having run: engine creation,
          // compilation, and the first evaluation, on whichever thread.
          perfMark('softn:vm-init:start');
          let runtime: ScriptRuntimeHandle;
          if (effectiveMode === 'hybrid-worker') {
            // Main-thread-first hybrid: ALL function calls execute on the main-thread
            // WASM VM for instant responsiveness. The WASM engine is fast enough (~20x
            // over TypeScript VM) that pollGameState + user actions complete in <5ms,
            // well within the frame budget. This eliminates:
            // - Worker RPC round-trip latency (20-100ms per button click)
            // - postMessage serialization overhead
            // - Double renders from worker state + XDB mutation callbacks
            // - State sync complexity between two VMs
            const mainRuntime = createScriptRuntime(
              formLogicContext,
              runtimePermissions,
              appId,
              importResolver,
              logicBasePath,
              {
                mode: 'main',
                documentShell: shellRequest,
                browserHandlers,
                assetResolver: readAsset,
                preIncludedLogicPaths: runtimePreIncludedLogicPaths,
                permissionConfig: runtimePermissionConfig,
                storageEndpoint,
                backendCall,
                netFetchHandler,
                onAlert: showAlert,
                onScriptFailure,
                pythonProject: runtimePython,
                observedStateNames,
                drawnNames,
                onPersistenceFailure,
                carried: startCarried ?? undefined,
                onConsentChange: reportConsent,
              },
              bundleFileProvider,
              runtimeFunctions
            );
            // The runtime's own handle, whole. It was a copy of four of its
            // methods, and one left out was a thing the app could not do:
            // without `setAppRoot` the app's element was never named
            // (key-capture.ts), and its window listeners heard every key and
            // click aimed at the page outside an editable field, the host's
            // own included.
            runtime = mainRuntime;
          } else if (effectiveMode === 'worker' && forceWorker) {
            runtime = createWorkerScriptRuntimeLazily(
              formLogicContext,
              runtimePermissions,
              appId,
              importResolver,
              logicBasePath,
              {
                observedStateNames,
                drawnNames,
                preIncludedLogicPaths: runtimePreIncludedLogicPaths,
                permissionConfig: runtimePermissionConfig,
                storageEndpoint,
                backendCall,
                netFetchHandler,
                onAlert: showAlert,
                onScriptFailure,
                bundleFileProvider,
                // The app's own files, for the host calls that read them (a
                // bundled model): a worker-mode app read none before.
                assetResolver: readAsset,
                externalFunctions: runtimeFunctions,
                // A worker that missed its hard deadline, or whose engine
                // stopped, has been terminated. An app that had started is on
                // screen and goes on being: the bar says so with the way back,
                // as for an engine on this thread, where the card took the app
                // away and left only Close. One that never started, or a host
                // that keeps its own list, has the card as before.
                onFatal: (err) => {
                  if (stale || !mountedRef.current) return;
                  engineStoppedRef.current = true;
                  const failure = err instanceof Error ? err : new Error(String(err));
                  if (scriptLanded && failureNoticesRef.current) {
                    const silent = failure.message.startsWith('worker_hard_deadline');
                    showScriptFailure({ where: 'the app', message: silent ? 'a call did not finish in time' : 'a call exceeded its budget', stopped: true });
                  } else {
                    setState((prev) => ({ ...prev, error: err }));
                  }
                  onErrorRef.current?.(failure);
                },
                onPersistenceFailure,
                carried: startCarried ?? undefined,
                onConsentChange: reportConsent,
              }
            );
          } else if (effectiveMode === 'worker') {
            // Same as hybrid: use main-thread VM for all calls. The WASM engine
            // is fast enough to run everything on the main thread without blocking UI.
            //
            // Lifetime boundary (audit ZP-01): the main thread has NO wall-clock
            // supervisor. The instruction budget is the only interruption, so a
            // native call that never returns wedges the tab, and the shared WASM
            // instance lives for the page (dynamic definitions it retains are
            // reclaimed only by a reload). Hosts that must run untrusted or
            // long-running code choose forceWorker, where the Worker is
            // terminated on the hard deadline and recycled on app switch.
            // Reached by every app that did not ask for a worker (the
            // manifest's `config.execution`, or `?exec=worker`), so it is the
            // ordinary case and not a warning: printed for each app a runtime
            // opened, it told visitors' consoles to set a flag no host can.
            debug(
              '[SoftN] Script on the main thread: the bundle did not ask for a worker (config.execution), so there is no wall-clock interruption and no instance recycling.'
            );
            const mainRuntime = createScriptRuntime(
              formLogicContext,
              runtimePermissions,
              appId,
              importResolver,
              logicBasePath,
              {
                mode: 'main',
                documentShell: shellRequest,
                browserHandlers,
                assetResolver: readAsset,
                preIncludedLogicPaths: runtimePreIncludedLogicPaths,
                permissionConfig: runtimePermissionConfig,
                storageEndpoint,
                backendCall,
                netFetchHandler,
                onAlert: showAlert,
                onScriptFailure,
                pythonProject: runtimePython,
                observedStateNames,
                drawnNames,
                onPersistenceFailure,
                carried: startCarried ?? undefined,
                onConsentChange: reportConsent,
              },
              bundleFileProvider,
              runtimeFunctions
            );
            // As in the hybrid mode above: SoftN Web's default mode.
            runtime = mainRuntime;
          } else {
            runtime = createScriptRuntime(
              formLogicContext,
              runtimePermissions,
              appId,
              importResolver,
              logicBasePath,
              {
                mode: 'main',
                documentShell: shellRequest,
                browserHandlers,
                assetResolver: readAsset,
                preIncludedLogicPaths: runtimePreIncludedLogicPaths,
                permissionConfig: runtimePermissionConfig,
                storageEndpoint,
                backendCall,
                netFetchHandler,
                onAlert: showAlert,
                onScriptFailure,
                pythonProject: runtimePython,
                observedStateNames,
                drawnNames,
                onPersistenceFailure,
                carried: startCarried ?? undefined,
                onConsentChange: reportConsent,
              },
              bundleFileProvider,
              runtimeFunctions
            );
          }
          scriptRuntimeRef.current = runtime;
          runtime.setAppRoot?.(containerRef.current);

          // A tap before the script has loaded — right after the app opens, or
          // right after Allow reloads it — waits for it rather than finding no
          // function; one made in a runtime that was replaced is let go.
          let scriptArrived: (functions: Record<string, (...args: unknown[]) => unknown>) => void = () => {};
          const arrived = new Promise<Record<string, (...args: unknown[]) => unknown>>((resolve) => {
            scriptArrived = resolve;
          });
          standIns = standInFunctions(declaredFunctionNames(codeBlock.code || ''), arrived);
          STAND_INS.add(standIns);

          // Load the script in the VM (async — compiles, runs, extracts state + functions)
          runtime
            .loadScript(codeBlock)
            // Before the handlers, so the phase ends when the VM is up — not
            // after the React work its result starts.
            .finally(() => perfMark('softn:vm-init:end'))
            .then((result) => {
              scriptArrived(stale || !mountedRef.current ? {} : result.functions);
              if (stale || !mountedRef.current) return;

              debug('[SoftNRenderer] Script loaded successfully (VM)');
              debug('[SoftNRenderer] Functions loaded:', Object.keys(result.functions));
              debug(
                '[SoftNRenderer] Sync functions loaded:',
                Object.keys(result.syncFunctions)
              );
              debug('[SoftNRenderer] Initial state:', result.state);

              // Populate the mutable context state for subsequent function calls
              Object.assign(scriptState, result.state);

              // The spike's way in for a harness: the file bridge is not in the
              // worker yet, so a cartridge is handed to the script directly.
              if (spikeHook && typeof window !== 'undefined') {
                (window as unknown as Record<string, unknown>).__softnSpike = {
                  call: (name: string, ...args: unknown[]) => {
                    const fn = result.functions[name];
                    if (typeof fn !== 'function') throw new Error(`no script function ${name}`);
                    return fn(...args);
                  },
                };
              }

              // A page whose code uses the document is drawn from it from now on.
              const madeShell = documentShell as DocumentShell | null;
              if (madeShell?.active) {
                setDocumentShell(madeShell);
                setShellActive(true);
                if (running) running.shell = true;
              }
              if (running) {
                running.logicText = result.logicText;
                running.scriptStateNames = Object.keys(result.state);
              }

              // What the page holds from here on, by how this start was asked
              // for. A start with the variables carried in takes the engine's
              // own for every script variable (carried, or the new logic's
              // starting value) and keeps what only the page held. A clean
              // start, and one whose variables the new logic would not take,
              // keeps nothing. Any other is a first start: script state under
              // what the page holds.
              const refused = result.carried !== undefined && 'refused' in result.carried;
              const clean = startMode === 'clean' || (startMode === 'carry' && (refused || result.carried === undefined));
              const carriedIn = startMode === 'carry' && !clean;
              if (clean) setPageEpoch((epoch) => epoch + 1);

              // Merge script state into componentState and set functions
              scriptLanded = true;
              setState((prev) => {
                let mergedState: Record<string, unknown>;
                if (clean) {
                  mergedState = { ...result.state, ...initialStateRef.current };
                } else if (carriedIn) {
                  const held = { ...prev.componentState };
                  for (const name of previousScriptNames) {
                    if (!(name in result.state)) delete held[name];
                  }
                  mergedState = { ...held, ...result.state };
                } else {
                  // Script state provides defaults; prev.componentState (from initialState) wins
                  mergedState =
                    Object.keys(result.state).length > 0
                      ? { ...result.state, ...prev.componentState }
                      : prev.componentState;
                }

                return {
                  ...prev,
                  componentState: mergedState,
                  scriptFunctions: result.functions,
                  scriptSyncFunctions: result.syncFunctions,
                  scriptComputed: result.computed,
                };
              });

              land({ ok: true, carried: result.carried });

              // Call _init() convention — apps can define _init() for one-time setup
              // Must use async version (result.functions) so state changes propagate
              if (result.functions['_init']) {
                result.functions['_init']().catch((e: unknown) => {
                  console.error('[SoftN] _init error:', e);
                  if (!stale && mountedRef.current) {
                    const initError = e instanceof Error ? e : new Error(String(e));
                    setState((prev) => ({ ...prev, error: initError }));
                  }
                });
              }

              // Logic that has just started takes itself to be on screen:
              // one started in the background is told it is not, after
              // `_init`, and every change from here on (see tellShown).
              // Logic that took over the variables of the logic before it took
              // what that one had been told with them.
              const tookVariables = result.carried !== undefined && 'names' in result.carried;
              const before = shownBeforeRef.current;
              shownBeforeRef.current = null;
              shownToldRef.current = { functions: result.functions, shown: tookVariables && before !== null ? before : true };
              tellShown();

              // Auto-poll sync status if there's a saved sync room
              if (resumeSavedSyncRoom && result.functions['refreshSyncStatus']) {
                try {
                  const savedRoom = readSavedSyncRoom(appId);
                  if (savedRoom) {
                    const refreshFn = result.functions['refreshSyncStatus'];
                    let polls = 0;
                    let connected = false;
                    let polling = false;
                    if (syncPollRef.current) clearInterval(syncPollRef.current);
                    let pollErrors = 0;
                    const pollInterval = setInterval(() => {
                      if (stale || !mountedRef.current || connected || polls >= 15) {
                        clearInterval(pollInterval);
                        if (syncPollRef.current === pollInterval) {
                          syncPollRef.current = null;
                        }
                        return;
                      }
                      // Skip if previous poll call is still in-flight
                      if (polling) return;
                      polls++;
                      polling = true;
                      refreshFn()
                        .then(() => {
                          polling = false;
                          if (stale || !mountedRef.current) return;
                          pollErrors = 0;
                          setState((prev) => {
                            if (prev.componentState['syncConnected'] === true) {
                              connected = true;
                            }
                            return prev;
                          });
                        })
                        .catch(() => {
                          polling = false;
                          pollErrors++;
                          if (pollErrors >= 3) {
                            clearInterval(pollInterval);
                            if (syncPollRef.current === pollInterval) {
                              syncPollRef.current = null;
                            }
                          }
                        });
                    }, 2000);
                    syncPollRef.current = pollInterval;
                  }
                } catch {
                  // Ignore sync bootstrap errors; app can still run without sync
                }
              }
            })
            .catch((err) => {
              scriptArrived({});
              if (stale || !mountedRef.current) return;
              console.error('[SoftN] Error loading script:', err);
              const scriptError = err instanceof Error ? err : new Error(String(err));
              land({ ok: false, error: scriptError });
              // A newer version that would not start, with a version that
              // worked to go back to: whoever asked goes back to it and says
              // what was wrong, and the page is not replaced by the error.
              if (quietFailure) return;
              if (browserHandlers || usesDocument(codeBlock.code || '')) {
                // Code written for a browser: as in a browser, the page stays,
                // and only its script stopped. The page is drawn as written,
                // and what stopped it is said on it.
                setScriptNotice({ text: `This page's script stopped: ${scriptError.message}` });
                setState((prev) => ({ ...prev, loading: false }));
              } else {
                setState((prev) => ({
                  ...prev,
                  error: scriptError,
                  loading: false,
                }));
              }
              // Told to the host as a markup error is: a host that reports
              // through onError (FormLogic's frame does) heard of a page that
              // would not parse, and of no logic that would not compile.
              onErrorRef.current?.(scriptError);
            });
        }

        // Set the document immediately (functions/state arrive asynchronously via loadScript).
        // Replace old script functions so no stale closure calls a cleaned-up
        // runtime's vmEngine (which is null) during the gap before loadScript
        // resolves: with stand-ins that wait for the new one.
        // A page drawn from its document waits the moment it takes to make it.
        const showDocument = () => {
          // A first draw that waited may come after the script: its functions
          // stay, and the stand-ins are only for a draw that comes first.
          const waiting = Boolean(codeBlock) && !scriptLanded;
          // This version is on screen: said before the page is drawn from it,
          // in the same turn, so that what a host draws beside it (the data
          // its `<data>` block binds) changes with it.
          if (revision) {
            driver.show(revision);
            onShownRef.current?.(revision);
            setShownParseProblem(revision.parseProblem);
          }
          setState((prev) => ({
            ...prev,
            document: doc,
            loading: false,
            error: null,
            scriptFunctions: waiting ? standIns : prev.scriptFunctions,
            scriptSyncFunctions: waiting ? {} : prev.scriptSyncFunctions,
            scriptComputed: waiting ? {} : prev.scriptComputed,
            // A page with no code has nothing of a script's to keep.
            ...(codeBlock ? {} : startMode === 'clean' ? { componentState: initialStateRef.current } : {}),
          }));
          onLoadRef.current?.(doc);
          // A page with no code has started once it is drawn.
          if (!codeBlock) land({ ok: true });
        };
        // Started now, so the page is hidden for as little as can be.
        if (doc.style?.content && !scopeCss) void loadScopeCss();
        // What the first draw waits for, if anything: the document, for a page
        // drawn from it, and the first screen's light components, a moment
        // from the cache and no more than FIRST_DRAW_WAIT_MS from a slow
        // network, after which the page is drawn as it stands.
        const holds: Promise<unknown>[] = [];
        if (earlyShell) holds.push(earlyShell as Promise<void>);
        if (firstDraw) holds.push(Promise.race([firstDraw, new Promise((resolve) => setTimeout(resolve, FIRST_DRAW_WAIT_MS))]));
        if (holds.length > 0) {
          void Promise.all(holds)
            .then(() => {
              if (!stale && mountedRef.current) showDocument();
            })
            // What the immediate draw's catch below does: a host's onLoad that
            // throws is the page's error, not an unhandled rejection.
            .catch((err: unknown) => {
              if (stale || !mountedRef.current) return;
              const error = err instanceof Error ? err : new Error(String(err));
              setState((prev) => ({ ...prev, document: null, loading: false, error }));
              onErrorRef.current?.(error);
            });
        } else {
          showDocument();
        }
      } catch (err) {
        const error = err instanceof Error ? err : new Error(String(err));
        land({ ok: false, error });
        setState((prev) => ({
          ...prev,
          document: null,
          loading: false,
          error,
        }));
        onErrorRef.current?.(error);
      }
    }

    return () => {
      // Mark this effect invocation as stale so its async callbacks are ignored
      stale = true;

      // The logic that is going is told nothing more of being shown or hidden.
      // What it was last told is kept for the logic that follows it.
      if (shownToldRef.current) shownBeforeRef.current = shownToldRef.current.shown;
      shownToldRef.current = null;

      // Clean up script runtime and sync poll on source change or unmount
      if (scriptRuntimeRef.current) {
        scriptRuntimeRef.current.cleanup();
        // Let go of it too: a source that has no code next (an edit that
        // removed the page's <logic>) runs no runtime of its own, and the
        // effects below would hand the closed one the new page's element,
        // which put it back in key-capture's map for the page's life.
        scriptRuntimeRef.current = null;
      }
      if (syncPollRef.current) {
        clearInterval(syncPollRef.current);
        syncPollRef.current = null;
      }

      // Allow re-initialization on next mount (React Strict Mode double-mount)
      scriptInitializedRef.current = false;
      setDocumentShell(null);
      setShellActive(false);
    };
  }, [
    appId,
    bundleFileProvider,
    captureScrollAndFocus,
    // The version of the app and what it is allowed are not here: a change
    // to either is looked at first (reconcile, above), which hands the
    // running app what it can take where it stands and asks for a start,
    // through this count, only when one is needed.
    startCount,
    driver,
    reportConsent,
    resumeSavedSyncRoom,
    storageEndpoint,
    backendCall,
    netFetchHandler,
    // Stable: made once with useCallback.
    showAlert,
    showScriptFailure,
    showPersistenceFailure,
    tellShown,
    readAsset,
    restarts,
    runtimePermissions,
    runtimeFunctions,
    scriptExecutionMode,
    // Chooses worker or main thread alongside scriptExecutionMode, so a change
    // to it has to rebuild the runtime the same way.
    executionPreference,
  ]);

  // Keep resolved source in sync for direct source mode.
  useEffect(() => {
    if (source !== undefined) {
      setResolvedSource(source);
    }
  }, [source]);

  // Fetch and parse from URL
  useEffect(() => {
    if (!url) return;

    const abortController = new AbortController();
    setState((prev) => ({ ...prev, loading: true, error: null }));

    fetch(url, { signal: abortController.signal })
      .then((response) => {
        if (!response.ok) {
          throw new Error(`Failed to fetch ${url}: ${response.statusText}`);
        }
        return response.text();
      })
      .then((text) => {
        if (!mountedRef.current) return;
        setResolvedSource(text);
      })
      .catch((err) => {
        if (!mountedRef.current || abortController.signal.aborted) return;
        const error = err instanceof Error ? err : new Error(String(err));
        setState((prev) => ({
          ...prev,
          document: null,
          loading: false,
          error,
        }));
        onErrorRef.current?.(error);
      });

    return () => {
      abortController.abort();
    };
  }, [url]);

  // State setter for the context
  const setComponentState = useCallback((path: string, value: unknown) => {
    setState((prev) => {
      const parts = parseStatePath(path);
      if (parts.length === 0 || parts.some((p) => BLOCKED_MEMBER_KEYS.has(p))) return prev;
      const newState = { ...prev.componentState };

      let current: unknown = newState;
      for (let i = 0; i < parts.length - 1; i++) {
        const part = parts[i];
        const index = Number(part);
        if (Array.isArray(current)) {
          const cloned = [...current];
          (current as unknown[])[index] = cloned[index] =
            typeof cloned[index] === 'object' && cloned[index] !== null
              ? Array.isArray(cloned[index])
                ? [...cloned[index]]
                : { ...(cloned[index] as Record<string, unknown>) }
              : {};
          current = cloned[index];
        } else {
          const obj = current as Record<string, unknown>;
          if (!Object.prototype.hasOwnProperty.call(obj, part) || typeof obj[part] !== 'object' || obj[part] === null) {
            obj[part] = {};
          }
          obj[part] = Array.isArray(obj[part])
            ? [...(obj[part] as unknown[])]
            : { ...(obj[part] as Record<string, unknown>) };
          current = obj[part];
        }
      }

      const lastPart = parts[parts.length - 1];
      if (Array.isArray(current)) {
        (current as unknown[])[Number(lastPart)] = value;
      } else {
        (current as Record<string, unknown>)[lastPart] = value;
      }

      // Push the new state into the script context here, before the re-render
      // this update triggers.
      //
      // `$:` computed values and sync helpers are evaluated *during* render,
      // reading the script context; the context was only refreshed by a
      // post-commit effect. So render N saw the state from render N-1, and
      // every derived value was permanently one keystroke behind — typing
      // "abc" into a `:bind` input left `$: greeting = "Hi " + name` showing
      // "Hi ab". Nothing errored; the screen was simply wrong.
      //
      // The write is an idempotent mirror of state React already owns, so a
      // discarded render (StrictMode invokes updaters twice) costs nothing —
      // and the effect below still runs after commit as the authority.
      scriptRuntimeRef.current?.updateContext(newState);

      return { ...prev, componentState: newState };
    });
  }, []);

  // What a handler wrote that React has not drawn yet, handed to the logic now
  // so that a function the same handler calls next reads it (see
  // SoftNRenderContext.shareState). React's own update follows as above.
  const shareComponentState = useCallback((changes: Record<string, unknown>) => {
    scriptRuntimeRef.current?.updateContext(changes);
  }, []);

  // Track previous initialState to detect changes from parent
  const prevInitialStateRef = useRef<Record<string, unknown>>(initialState);

  // Sync initialState changes to componentState
  // This allows parent-controlled state (like menu navigation) to update the internal state
  useEffect(() => {
    const prevState = prevInitialStateRef.current;
    let hasChanges = false;

    // Check each key in initialState for changes
    for (const key of Object.keys(initialState)) {
      const prevValue = prevState[key];
      const newValue = initialState[key];

      // If the value changed from parent, apply it to componentState
      if (newValue !== prevValue && newValue !== undefined) {
        debug(`[SoftNRenderer] initialState change detected: ${key}`, {
          old: prevValue,
          new: newValue,
        });
        hasChanges = true;
      }
    }

    if (hasChanges) {
      setState((prev) => {
        const newComponentState = { ...prev.componentState };
        for (const key of Object.keys(initialState)) {
          const prevValue = prevState[key];
          const newValue = initialState[key];
          if (newValue !== prevValue && newValue !== undefined) {
            newComponentState[key] = newValue;
          }
        }
        return { ...prev, componentState: newComponentState };
      });
    }

    // Update ref for next comparison
    prevInitialStateRef.current = initialState;
  }, [initialState]);

  // Notify parent when currentPage changes (for URL routing)
  const currentPageValue = state.componentState['currentPage'] as string | undefined;
  const onPageChangeRef = useRef(onPageChange);
  onPageChangeRef.current = onPageChange;
  useEffect(() => {
    if (currentPageValue && onPageChangeRef.current) {
      onPageChangeRef.current(currentPageValue);
    }
  }, [currentPageValue]);

  // Sync React state changes to the script context
  // This ensures form bindings (:bind) update the context that save functions read from
  useEffect(() => {
    if (scriptRuntimeRef.current) {
      scriptRuntimeRef.current.updateContext(state.componentState);
    }
  }, [state.componentState]);

  // When initialData changes (e.g., XDB server sync delivers new records), call
  // the script's _onDataChange() convention so it can refresh derived state.
  // Not through the stand-ins a page is drawn with before its script has
  // loaded: one waits for the script and calls the function then, and the
  // script's own functions arriving call it again, so it ran twice at every
  // start.
  useEffect(() => {
    if (STAND_INS.has(state.scriptFunctions)) return;
    const fn = state.scriptFunctions['_onDataChange'] as
      | ((...args: unknown[]) => Promise<unknown>)
      | undefined;
    if (fn) {
      fn().catch((e: unknown) => {
        console.warn('[SoftN] _onDataChange error:', e);
      });
    }
  }, [initialData, state.scriptFunctions]);

  // Stable function objects — only recreated when scripts load, not every render.
  // This avoids spreading 3 large objects on every 200ms poll tick.
  const stableSyncFunctions = useMemo(
    () => ({
      ...(builtinHelpers as Record<string, (...args: unknown[]) => unknown>),
      ...state.scriptSyncFunctions,
      ...functions,
    }),
    [state.scriptSyncFunctions, functions]
  );

  const stableAsyncFunctions = useMemo(
    () => ({
      ...(builtinHelpers as Record<string, (...args: unknown[]) => unknown>),
      ...state.scriptFunctions,
      ...functions,
    }),
    [state.scriptFunctions, functions]
  );

  const scriptLoaded = useMemo(
    () => Object.keys(state.scriptSyncFunctions).length > 0,
    [state.scriptSyncFunctions]
  );

  // Build render context - merge script functions with provided functions
  // State merging logic:
  // 1. Start with componentState (includes state updated by script functions)
  // 2. Only use initialState as DEFAULTS for keys that don't exist in componentState
  // This ensures script-initiated state changes are preserved, while initialState provides defaults
  // The host's answer for a link, read when the link is clicked: a host that
  // passes a fresh function each render does not redraw the page for it.
  const onLinkRef = useRef(onLink);
  onLinkRef.current = onLink;
  const pagesOnlyRef = useRef(pagesOnly);
  pagesOnlyRef.current = pagesOnly;
  const onTitleChangeRef = useRef(onTitleChange);
  onTitleChangeRef.current = onTitleChange;
  const followLink = useCallback((href: string) => onLinkRef.current?.(href) === true, []);

  // What the app's window listeners hear is what is aimed at the element it
  // is drawn in (runtime/key-capture.ts).
  useEffect(() => {
    scriptRuntimeRef.current?.setAppRoot?.(containerElement);
  }, [containerElement, scriptLoaded, state.document, startCount, restarts]);

  // What the page's code put on its html and body, drawn on the app's root.
  const rootVersion = useSyncExternalStore(
    useCallback(
      (onChange: () => void) => {
        if (!documentShell) return () => {};
        const offBody = documentShell.subscribe(documentShell.bodyId, onChange);
        const offHtml = documentShell.subscribe(SHELL_HTML_ID, onChange);
        return () => {
          offBody();
          offHtml();
        };
      },
      [documentShell]
    ),
    () => (documentShell ? documentShell.version(documentShell.bodyId) * 65536 + documentShell.version(SHELL_HTML_ID) : 0),
    () => 0
  );

  // The app's style block, kept to the element the app is drawn in.
  const [appName] = useState(() => `a${(++appsNamed).toString(36)}`);
  const [styleScoper, setStyleScoper] = useState<'loading' | 'ready' | 'failed'>(scopeCss ? 'ready' : 'loading');
  const styleContent = state.document?.style?.content;
  useEffect(() => {
    if (!styleContent) return;
    if (scopeCss) {
      setStyleScoper('ready');
      return;
    }
    let live = true;
    void loadScopeCss().then(() => {
      if (live) setStyleScoper(scopeCss ? 'ready' : 'failed');
    });
    return () => {
      live = false;
    };
  }, [styleContent]);
  const scopedStyle = useMemo(
    () =>
      styleContent && styleScoper === 'ready' && scopeCss
        ? scopeCss.scopeAppCss(
            showBundleFilesInStyles(sanitizeBundleCSS(styleContent), assetResolver, runtimePermissionConfig != null),
            appName
          )
        : null,
    [styleContent, assetResolver, appName, styleScoper, runtimePermissionConfig]
  );

  const context = useMemo<SoftNRenderContext>(() => {
    // Merge state: componentState is the source of truth, initialState only provides defaults
    const mergedState = { ...state.componentState };
    for (const key of Object.keys(initialState)) {
      // Only apply initialState if the key doesn't exist in componentState
      if (
        !(key in state.componentState) &&
        initialState[key as keyof typeof initialState] !== undefined
      ) {
        (mergedState as Record<string, unknown>)[key] =
          initialState[key as keyof typeof initialState];
      }
    }

    return {
      state: mergedState,
      setState: setComponentState,
      shareState: shareComponentState,
      data: initialData as Record<string, never>,
      props: componentProps,
      computed: {
        ...computedValues,
        ...Object.fromEntries(Object.entries(state.scriptComputed).map(([k, fn]) => [k, fn()])),
      },
      functions: stableSyncFunctions,
      asyncFunctions: stableAsyncFunctions,
      // Which of those the host gave: a write is handed to the host's
      // `on<Name>Change` or `onUpdate`, never to a logic function of that name.
      hostFunctions: functions,
      scriptLoaded,
      consentPending: runtimePermissionConfig?.consentPending === true,
      // What the markup may fetch, judged by the bundle's own declaration. A
      // host that supplied no config is not enforcing; see egress-policy.ts.
      egress: runtimePermissionConfig ?? null,
      followLink,
      renderCache,
      ...(documentShell ? { documentShell } : {}),
      ...(scopedStyle?.names ? { appStyleNames: scopedStyle.names } : {}),
      ...(editMarks ? { editMarks } : {}),
    };
  }, [
    editMarks,
    followLink,
    documentShell,
    scopedStyle,
    state.componentState,
    setComponentState,
    shareComponentState,
    initialState,
    initialData,
    componentProps,
    computedValues,
    stableSyncFunctions,
    stableAsyncFunctions,
    functions,
    scriptLoaded,
    state.scriptComputed,
    runtimePermissionConfig,
    renderCache,
  ]);

  // What the device components are allowed: which capabilities the bundle
  // declared and the user granted, and whether the bar is still unanswered.
  // Published once per config, so a re-render does not re-publish an equal
  // state and restart every device below.
  const capabilityState = useMemo<CapabilityState>(
    () => ({
      consentPending: runtimePermissionConfig?.consentPending === true,
      // A config with no `permissions` key declared nothing; only the absence
      // of a config altogether means the host is not enforcing.
      permissions: runtimePermissionConfig
        ? ((runtimePermissionConfig.permissions ?? {}) as CapabilityState['permissions'])
        : null,
    }),
    [runtimePermissionConfig]
  );

  // Which app the components below are in. One object per change of its
  // parts, for the same reason as the capability state above.
  //
  // A component that switches pages (NavItem's `page`) sets the state the
  // app keeps its page in: `currentPage`, which the host's own routing reads
  // (onPageChange), or `page`, as Studio's projects write it.
  const pageKey =
    typeof state.componentState.currentPage === 'string'
      ? 'currentPage'
      : typeof state.componentState.page === 'string'
        ? 'page'
        : null;
  const currentPage = pageKey ? (state.componentState[pageKey] as string) : undefined;
  const showPage = useCallback(
    (name: string): boolean => {
      if (!pageKey) return false;
      setComponentState(pageKey, name);
      return true;
    },
    [pageKey, setComponentState]
  );
  // What the app's components register of the files the person picks (a
  // FileChooser's) is released when the app closes, or when this renderer
  // takes another app; it was kept for the page's life.
  const filesOwner = useMemo(() => ({ appId }), [appId]);
  useEffect(() => () => releaseFilesOf(filesOwner), [filesOwner]);
  const appScope = useMemo<AppScope>(
    () => ({
      appId,
      xdb: scopedXdb,
      active,
      assets: assetResolver,
      clipboard: runtimePermissions?.clipboard !== false,
      followLink,
      filesOwner,
      ...(pageKey ? { currentPage, showPage } : {}),
    }),
    [appId, scopedXdb, active, assetResolver, runtimePermissions, followLink, filesOwner, pageKey, currentPage, showPage]
  );

  // The page has been drawn from the document: the browser's events on it go
  // to the page's code, and the code is told the page is ready
  // (DOMContentLoaded, then load), as a browser tells it after reading it.
  //
  // It follows the container: one that is not drawn yet when the code turns
  // out to use the document, or one drawn anew for another page, is where
  // the events are. Ready is said once; saying it again does nothing.
  useEffect(() => {
    if (!documentShell || !containerElement) return;
    documentShell.connect(containerElement);
    return () => documentShell.disconnect();
  }, [documentShell, containerElement]);
  useEffect(() => {
    if (documentShell && containerElement && shellActive) documentShell.ready();
  }, [documentShell, containerElement, shellActive]);

  // Get the default registry
  const registry = useMemo(() => getDefaultRegistry(), []);

  // Handle loading state
  if (state.loading) {
    return loadingComponent ? <>{loadingComponent}</> : <div>Loading...</div>;
  }

  // Handle parse error state
  if (state.error) {
    if (errorComponent) {
      return (
        <>{typeof errorComponent === 'function' ? errorComponent(state.error) : errorComponent}</>
      );
    }
    // Check if error has format method (SoftNParseError)
    const errorMessage =
      'format' in state.error &&
      typeof (state.error as { format?: () => string }).format === 'function'
        ? (state.error as { format: () => string }).format()
        : state.error.message;
    return (
      <div
        style={{
          padding: '1rem',
          backgroundColor: '#fef2f2',
          border: '1px solid #fecaca',
          borderRadius: '0.5rem',
          margin: '1rem',
        }}
      >
        <h3 style={{ color: '#dc2626', marginTop: 0 }}>Parse Error</h3>
        <pre
          style={{
            backgroundColor: '#1e1e1e',
            color: '#d4d4d4',
            padding: '1rem',
            borderRadius: '0.25rem',
            overflow: 'auto',
            fontSize: '0.8rem',
            whiteSpace: 'pre-wrap',
          }}
        >
          {errorMessage}
        </pre>
      </div>
    );
  }

  // Render the document with error boundary for runtime errors
  if (state.document) {
    // Generate a key based on state values that should trigger full re-render
    // This ensures React remounts content when navigation happens
    const stateKey = (state.componentState['currentPage'] as string) ?? 'default';
    // What the page's code put on its html and body (a theme class, a CSS
    // variable), checked as any element's attributes are.
    const root = documentShell && rootVersion >= 0 ? rootProps(documentShell.rootAttributes(), context, registry) : {};
    const rootStyle = root.style && typeof root.style === 'object' ? (root.style as React.CSSProperties) : null;
    // Beside what could be drawn of the page, never in place of it: the parser
    // recovers, and a page that is partly right goes on being partly right. A
    // warning is the author's alone, and the console's.
    const parseError =
      failureNotices && state.document !== parseNoticeGone
        ? state.document.diagnostics?.find((diagnostic) => diagnostic.severity === 'error')
        : undefined;

    return (
      // Both providers sit outside the keyed container, so a page change does
      // not tear them down with the page. Components below read these instead
      // of props: they are instantiated from the .ui template, so a prop
      // would have to be threaded through every component in the registry.
      //
      // The scope says which app they are in — the store a <SmartForm> saves
      // to, whether the tab is on screen, where its assets are — and it is
      // the only thing that does: no global says it any more.
      //
      // <Camera>, <QRReader> and <Microphone> open the hardware from their own
      // effects and permission.json does not cover them, so what the
      // capability provider publishes — consent state and the granted
      // capability list — is the only thing standing between an entry page
      // and the device.
      <AppScopeProvider value={appScope}>
      <CapabilityProvider value={capabilityState}>
      {/* The host's notices sit above the app, outside what its CSS reaches:
          inside it, `[data-softn-notice] { display: none }` hid the warning
          that the app's data could not be saved. The app's page fills what
          they leave. */}
      <div style={{ display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0 }}>
      {persistenceNotice && (
        <PersistenceNotice
          message={persistenceNotice.text}
          onDismiss={() => {
            failuresSeen.current.saves.add(persistenceNotice.save);
            setPersistenceNotice(null);
          }}
        />
      )}
      {appAlert !== null && (
        <PersistenceNotice kind="alert" message={appAlert} onDismiss={() => setAppAlert(null)} />
      )}
      {parseError && (
        <PersistenceNotice
          kind="failure"
          message={`This page has a mistake, so it may not be drawn as written: ${shownParseProblem ?? `line ${parseError.loc.line}, column ${parseError.loc.column}: ${parseError.message}`}`}
          onDismiss={() => setParseNoticeGone(state.document)}
        />
      )}
      {/* A newer version of the open app that cannot be shown: the last one
          that worked stays, and this says what is wrong with the newest.
          Not while a host is editing the app (`editMarks`): its editor says
          it beside the source, with the line, and this bar said it a second
          time over the app and pushed the app down at every slip of the
          keys. The problem is kept: it is said here once the editor closes. */}
      {failureNotices && heldProblem !== null && !editMarks && (
        <PersistenceNotice
          kind="update"
          message={`The newest change has a problem, so the last version that worked is still showing. ${heldProblem}`}
          onDismiss={() => setHeldProblem(null)}
        />
      )}
      {scriptNotice !== null && (
        <PersistenceNotice
          kind="failure"
          message={scriptNotice.text}
          action={scriptNotice.stopped ? { label: 'Reload', run: restartApp } : undefined}
          // A stopped app ignores every press, so this bar is what says why and
          // the only way back: gone, it left a dead app with nothing to say so.
          onDismiss={
            scriptNotice.stopped
              ? undefined
              : () => {
                  if (scriptNotice.where) failuresSeen.current.dismissed.add(scriptNotice.where);
                  setScriptNotice(null);
                }
          }
        />
      )}
      {/* What the app's CSS is kept inside (scope-css.ts). It draws no box of
          its own, and holds nothing but the page: the page's element is the
          app's `html` and `body`, and has nothing beside it to reach. */}
      <div data-softn-app={appName} style={{ display: 'contents' }}>
      <div
        {...root}
        ref={attachContainer}
        key={`softn-container-${stateKey}-${restarts}-${pageEpoch}`}
        data-softn-page={stateKey}
        // Not seen without its style block, for the moment it takes to load
        // what keeps that block to the app. (A load that failed shows the
        // page without the block, rather than not at all.)
        style={
          styleContent && !scopedStyle && styleScoper === 'loading'
            ? { flex: '1 1 0%', minHeight: 0, ...rootStyle, visibility: 'hidden' }
            : { flex: '1 1 0%', minHeight: 0, ...rootStyle }
        }
      >
        {scopedStyle && <style dangerouslySetInnerHTML={{ __html: scopedStyle.css }} />}
        <SoftNErrorBoundary
          fallback={(error, reset) =>
            errorComponent ? (
              typeof errorComponent === 'function' ? (
                errorComponent(error)
              ) : (
                errorComponent
              )
            ) : (
              <DefaultRuntimeErrorFallback error={error} reset={reset} />
            )
          }
          onError={(error) => onError?.(error)}
        >
          {renderDocument(state.document, context, registry)}
        </SoftNErrorBoundary>
      </div>
      </div>
      </div>
      </CapabilityProvider>
      </AppScopeProvider>
    );
  }

  return null;
}

/**
 * Hook to use SoftN rendering in custom components
 */
export function useSoftN(source: string | undefined): {
  document: SoftNDocument | null;
  error: Error | null;
  loading: boolean;
} {
  const [state, setState] = useState<{
    document: SoftNDocument | null;
    error: Error | null;
    loading: boolean;
  }>({
    document: null,
    error: null,
    loading: false,
  });

  useEffect(() => {
    if (source) {
      setState({ document: null, error: null, loading: true });
      try {
        // The SoftNRenderer that SoftNWithXDB renders from this source asks
        // the cache for the same string and gets this very object back.
        const doc = parseCached(source);
        setState({ document: doc, error: null, loading: false });
      } catch (err) {
        const error = err instanceof Error ? err : new Error(String(err));
        setState({ document: null, error, loading: false });
      }
    } else {
      // Clearing the source must also clear the previously parsed document.
      setState({ document: null, error: null, loading: false });
    }
  }, [source]);

  return state;
}
