/**
 * What the agent learns about the app by running it: check_app,
 * inspect_preview and run_app_function.
 *
 * Every one of them goes through what the preview goes through: Studio's
 * validator (the bundle inspector and the composer), composePreviewProject
 * (which composes exactly as the runtime does), core's parser, and — where
 * there is a document — the real SoftNRenderer, rendered off-screen into a
 * detached root and unmounted again. run_app_function builds a fresh script
 * runtime of its own, the engine the preview uses, so a test the agent runs
 * never touches the person's preview state.
 */

import { webPreviewEntries } from '@softn/editor-shared/prepareWebSource';
import { containerSource } from '../containerSource';
import { createElement } from 'react';
import {
  builtinHelpers,
  createEphemeralXDBScope,
  createScriptRuntime,
  parse,
  parseXDBFile,
  resolveBundlePath,
  type PermissionConfig,
} from '@softn/core/authoring';
import { resolveProjectRelativePath } from '../projectImport';
import type { Blueprint, VFSFile } from '../../types/studio';
import { validateProject } from '../validator';
import { blankTemplateComments, ownParseErrors, PAGE_PARSE, parseDiagnostics, UI_IMPORT } from '../pageDiagnostics';
import { checkStorageScope, formatConsoleArgs, loadPageLogic, LOGIC_SYNTAX, quietContext, withTimeout } from '../logicCheck';
import { buildPreviewXDBState, composePreviewProject, stripTemplateComments } from '../previewProject';
import { getBundleEntryPath } from '../studioProject';
import { isPrivatePath, normalizeProjectPath } from '../paths';
import { hasGameFiles, projectContainerMode } from '../sourceKinds';
import { useWorkspaceStore } from '../../stores/workspaceStore';
import { checkTemplateNames, type LogicNames, type TemplateFile } from './templateNames';
import type { CheckReport } from './types';
import { backendSqlProblems, migrationSqlProblems } from './sqlLint';
import { appliedMigrationPaths, projectRelative } from './appliedMigrations';
import { duringCheck, explainEngineStops, heardByPreview } from '../previewFaults';
import { bareAssetPaths } from '../previewAssets';
import { isLogicPath, isPagePath } from '../sourceKinds';
import { explainUngrantedCalls } from '../declaredCapabilities';
import { hostedContainerOptions } from '@softn/runtime-shell/containerHost';
import { createRoot } from 'react-dom/client';

export interface RunFunctionRequest {
  name: string;
  args?: unknown[];
  /** Each a call ({ name, args }) or an assignment ({ set, value }); see setupAssignments for the other spellings taken. */
  setup_calls?: Array<{ name?: string; args?: unknown[]; set?: string | Record<string, unknown>; value?: unknown; [key: string]: unknown }>;
  page?: string;
}

interface GameInputTest { key: string; ms: number }

/** The parts of checking that need a document or an engine, swappable in tests. */
export interface AgentEnvironment {
  checkApp(files: Map<string, VFSFile>, options: { page?: string; blueprint: Blueprint | null }): Promise<CheckReport>;
  inspectPreview(files: Map<string, VFSFile>, page?: string, input?: GameInputTest): Promise<{ ok: boolean; text: string }>;
  runFunction(files: Map<string, VFSFile>, request: RunFunctionRequest): Promise<{ ok: boolean; text: string }>;
}

/** The page a check renders: the one asked for, else the manifest's main, else the first page. */
export function pageToCheck(files: Map<string, VFSFile>, page?: string): string | null {
  if (page) {
    const path = normalizeProjectPath(page.replace(/^\.\//, ''));
    return path && files.has(path) ? path : null;
  }
  const main = getBundleEntryPath(files);
  if (main && (isPagePath(main) || (projectContainerMode(files) === 'web' && files.has(main)))) return main;
  return [...files.keys()].filter(isPagePath).sort()[0] ?? null;
}

const HEADLESS_APP_ID = 'studio-agent-check';

/** What a check grants: nothing, enforced (lib/declaredCapabilities.ts says what a refused call is told). */
const CHECK_GRANTS_NOTHING: PermissionConfig = Object.freeze({ permissions: Object.freeze({}) }) as PermissionConfig;

/** What the headless render saw. */
interface RenderOutcome {
  errors: string[];
  warnings: string[];
  text: string;
  snapshot: string;
}

/** The text a person would see: no style sheets or scripts, whitespace collapsed. */
export function visibleText(root: Element): string {
  const parts: string[] = [];
  const walk = (node: Node) => {
    if (node.nodeType === 3) {
      parts.push(node.textContent ?? '');
      return;
    }
    if (node.nodeType !== 1) return;
    const tag = (node as Element).tagName.toLowerCase();
    if (tag === 'style' || tag === 'script' || tag === 'template') return;
    for (const child of Array.from(node.childNodes)) walk(child);
    parts.push(' ');
  };
  walk(root);
  return parts.join('').replace(/\s+/g, ' ').trim();
}

/**
 * Wait until the rendered text stops changing, within a bound.
 *
 * The count starts when the renderer says the page is loaded (`loaded`), not
 * when it was mounted: it draws nothing until the page is parsed and its data
 * bound, and on a busy machine that outlasted a wait counted from the mount,
 * so a working page was reported as rendering no text. A renderer that has
 * said nothing by `unloadedMs` is believed as it stands.
 */
async function settle(read: () => string, loaded: () => boolean, minMs: number, maxMs: number, unloadedMs: number): Promise<void> {
  const start = Date.now();
  let last = read();
  let stableSince = Date.now();
  let loadedAt: number | null = null;
  while (Date.now() - start < maxMs) {
    await new Promise((r) => setTimeout(r, 50));
    const now = read();
    if (loadedAt === null && loaded()) loadedAt = Date.now();
    if (now !== last) {
      last = now;
      stableSince = Date.now();
      continue;
    }
    if (Date.now() - stableSince < 300) continue;
    if (loadedAt !== null ? Date.now() - loadedAt >= minMs : Date.now() - start >= unloadedMs) return;
  }
}

/**
 * Render `page` off-screen with the real renderer and report what went wrong
 * and what it shows. The document is Studio's own, so the node is placed far
 * off-screen and hidden from assistive technology, and removed afterwards.
 */
async function renderHeadless(files: Map<string, VFSFile>, page: string): Promise<RenderOutcome | { composeError: string }> {
  const composed = composePreviewProject(files, page);
  if (!composed.ok) return { composeError: composed.error };
  const { composition } = composed;
  const [{ registerRuntimeComponents }, { ClassicPreviewRenderer }, { getDefaultRegistry, collectAllComponentTags }] = await Promise.all([
    import('@softn/components/lazy'),
    import('@softn/runtime-shell/ClassicPreviewRenderer'),
    import('@softn/core/renderer'),
  ]);
  registerRuntimeComponents();
  // Every component the page names, on every branch, loaded before it is drawn: the check
  // reads what the page shows, and a component still loading would show nothing.
  try {
    await getDefaultRegistry().preload(collectAllComponentTags(parse(stripTemplateComments(composition.source))));
  } catch {
    // A page that does not parse is reported by the render below.
  }

  // The page's data the way a runtime gives it: a store holding the project's seed records,
  // read through the page's own `<data>` block, so a collection has the name `as` gives it
  // and is filtered, sorted and limited as the block says. The page used to be handed every
  // record under its collection's name instead, which agrees with a runtime only for
  // `<collection name="x" as="x" />` with nothing else on it. A store of this render's own,
  // in memory: it does not find the last check's records, and leaves none behind.
  //
  // Made before the console is listened to below, and its refusal said as the check's answer:
  // a seed it refuses (a collection named `app:tasks`) threw between the console's patching and
  // the `finally` that undoes it, which left console.error the check's collector, heard by
  // nothing, for the rest of the session.
  const seed = buildPreviewXDBState(files).initialData;
  const scope = createEphemeralXDBScope();
  try {
    scope.xdb.import({ version: 1, exportedAt: new Date().toISOString(), collections: seed }, { merge: false });
  } catch (error) {
    scope.dispose();
    return { composeError: `its records could not be loaded: ${error instanceof Error ? error.message : String(error)}` };
  }

  const errors: string[] = [];
  const warnings: string[] = [];
  const original = { error: console.error, warn: console.warn };
  console.error = (...args: unknown[]) => {
    // A line the person's preview printed while this render was going is the preview's to hear.
    if (heardByPreview(args)) return;
    errors.push(formatConsoleArgs(args));
  };
  console.warn = (...args: unknown[]) => {
    const line = formatConsoleArgs(args);
    if (/\[SoftN\]/.test(line)) warnings.push(line);
  };
  const onWindowError = (event: ErrorEvent) => errors.push(`Uncaught: ${event.message}`);
  const onRejection = (event: PromiseRejectionEvent) => errors.push(`Unhandled rejection: ${formatConsoleArgs([event.reason])}`);
  window.addEventListener('error', onWindowError);
  window.addEventListener('unhandledrejection', onRejection);

  // A render must not find the last check's records or storage.
  try {
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const key = localStorage.key(i);
      if (key?.startsWith(`softn:${HEADLESS_APP_ID}:`)) localStorage.removeItem(key);
    }
  } catch {
    // Storage may be unavailable; the render does not need it.
  }

  const host = document.createElement('div');
  host.setAttribute('aria-hidden', 'true');
  host.setAttribute('data-softn-agent-check', 'true');
  host.style.cssText = 'position:fixed;left:-20000px;top:0;width:1024px;height:768px;overflow:hidden;pointer-events:none;';
  document.body.appendChild(host);
  const root = createRoot(host);
  let loaded = false;
  try {
    root.render(
      createElement(ClassicPreviewRenderer, {
        source: stripTemplateComments(composition.source),
        importResolver: composition.importResolver,
        logicBasePath: composition.logicBasePath,
        preIncludedLogicPaths: composition.preIncludedLogicPaths,
        python: composition.python,
        // Nothing is handed to the page beside the store: a collection it does not declare is
        // empty here, as it is when the app runs (the name check says which line declares it).
        appId: scope.appId,
        xdb: scope.xdb,
        // A check grants nothing, and is held to it: handed no declaration,
        // core enforces nothing, and this render of code nobody has looked at
        // yet (it runs after every write the AI makes) fetched any address
        // its markup named and opened any camera or microphone it drew.
        permissionConfig: CHECK_GRANTS_NOTHING,
        scriptExecutionMode: 'main',
        resumeSavedSyncRoom: false,
        onLoad: () => {
          loaded = true;
        },
        onError: (error: Error) => {
          loaded = true;
          errors.push(`Render error: ${error.message}`);
        },
      }),
    );
    // Python's engine takes longer the first time it loads.
    await settle(() => visibleText(host), () => loaded, composition.python ? 1500 : 500, composition.python ? 12_000 : 5_000, composition.python ? 6_000 : 2_500);
    // A call cut off at its budget is said as what it is (an endless loop), once: the engine's
    // own two lines for it name a budget and a disposed engine, and nothing a model can act on.
    // And a call the check did not grant is said as what it is for this project: the runtime's
    // line for it says the bundle ships no permission.json, which the project may well have.
    const permissionJson = files.get('permission.json')?.content;
    return {
      errors: dedupe(explainUngrantedCalls(explainEngineStops(errors), permissionJson)),
      warnings: dedupe(explainUngrantedCalls(warnings, permissionJson)),
      text: visibleText(host),
      snapshot: describeDom(host),
    };
  } finally {
    root.unmount();
    host.remove();
    scope.dispose();
    // What the script kept under this render's id goes with it.
    try {
      for (let i = localStorage.length - 1; i >= 0; i--) {
        const key = localStorage.key(i);
        if (key?.startsWith(`softn:${scope.appId}:`)) localStorage.removeItem(key);
      }
    } catch {
      // Storage may be unavailable.
    }
    console.error = original.error;
    console.warn = original.warn;
    window.removeEventListener('error', onWindowError);
    window.removeEventListener('unhandledrejection', onRejection);
  }
}

function dedupe(lines: string[]): string[] {
  return [...new Set(lines.filter(Boolean))].slice(0, 12);
}

/**
 * A page as an accessibility-tree-like outline: headings, text, and the
 * controls a person can use, each with its label and state.
 */
export function describeDom(root: Element): string {
  const lines: string[] = [];
  let pendingText = '';
  const flush = () => {
    const text = pendingText.replace(/\s+/g, ' ').trim();
    if (text) lines.push(`text: ${text.slice(0, 200)}`);
    pendingText = '';
  };
  const labelOf = (el: Element) =>
    (el.getAttribute('aria-label') || el.getAttribute('placeholder') || el.getAttribute('title') || el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 80);
  const walk = (node: Node) => {
    if (node.nodeType === 3) {
      pendingText += ` ${node.textContent ?? ''}`;
      return;
    }
    if (node.nodeType !== 1) return;
    const el = node as HTMLElement;
    const tag = el.tagName.toLowerCase();
    if (tag === 'style' || tag === 'script' || tag === 'template') return;
    if (el.hidden || el.style?.display === 'none') return;
    const role = el.getAttribute('role');
    const disabled = el.hasAttribute('disabled') || el.getAttribute('aria-disabled') === 'true' ? ' (disabled)' : '';
    if (/^h[1-6]$/.test(tag)) {
      flush();
      lines.push(`heading ${tag[1]}: ${labelOf(el)}`);
      return;
    }
    if (tag === 'button' || role === 'button' || role === 'tab' || role === 'menuitem' || role === 'switch') {
      flush();
      const state = el.getAttribute('aria-selected') === 'true' ? ' (selected)' : el.getAttribute('aria-checked') === 'true' || el.getAttribute('aria-pressed') === 'true' ? ' (on)' : '';
      lines.push(`${role && role !== 'button' ? role : 'button'} "${labelOf(el)}"${state}${disabled}`);
      return;
    }
    if (tag === 'input') {
      flush();
      const input = el as HTMLInputElement;
      const type = (input.type || 'text').toLowerCase();
      if (type === 'checkbox' || type === 'radio') lines.push(`${type} "${labelOf(el) || input.name}" ${input.checked ? 'checked' : 'unchecked'}${disabled}`);
      else lines.push(`textbox (${type}) "${labelOf(el)}" value="${String(input.value).slice(0, 60)}"${disabled}`);
      return;
    }
    if (tag === 'textarea') {
      flush();
      lines.push(`textbox (multiline) "${labelOf(el)}" value="${String((el as HTMLTextAreaElement).value).slice(0, 60)}"${disabled}`);
      return;
    }
    if (tag === 'select') {
      flush();
      const select = el as HTMLSelectElement;
      lines.push(`combobox "${el.getAttribute('aria-label') ?? ''}" selected="${select.options[select.selectedIndex]?.text ?? ''}" options=${select.options.length}${disabled}`);
      return;
    }
    if (tag === 'a' && el.hasAttribute('href')) {
      flush();
      lines.push(`link "${labelOf(el)}"`);
      return;
    }
    if (tag === 'img') {
      flush();
      lines.push(`image "${el.getAttribute('alt') ?? ''}"`);
      return;
    }
    if (tag === 'canvas') {
      flush();
      lines.push('canvas');
      return;
    }
    const block = /^(div|p|li|section|header|footer|main|nav|article|aside|td|th|tr|label|form|ul|ol|table)$/.test(tag);
    if (block) flush();
    for (const child of Array.from(el.childNodes)) walk(child);
    if (block) flush();
  };
  walk(root);
  flush();
  // Collapse runs of identical lines (a long list renders the same row shape).
  const out: string[] = [];
  for (const line of lines) {
    if (out.length > 0 && out[out.length - 1] === line) continue;
    out.push(line);
  }
  return out.slice(0, 150).join('\n') + (out.length > 150 ? `\n… ${out.length - 150} more line(s)` : '');
}

/**
 * Template mistakes that parse and render without a word, found in the
 * source: `:value` on a text field is one-way, so typing never reaches the
 * state. (A handler with a `{ }` body was one of them, read as a record and
 * never run. The renderer runs such a body now, and the parser warns of one
 * that holds a statement markup does not read, which the check passes on.)
 */
export function lintTemplates(files: Map<string, VFSFile>): { errors: string[]; warnings: string[] } {
  const errors: string[] = [];
  const warnings: string[] = [];
  for (const [path, file] of files) {
    if (typeof file.content !== 'string') continue;
    if (isPagePath(path) || isLogicPath(path)) warnings.push(...emitUses(path, file.content));
    if (!isPagePath(path)) continue;
    // Blank out other languages, keeping line numbers.
    const template = file.content.replace(/<(logic|script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, (block) => block.replace(/[^\n]/g, ' '));
    const lineOf = (index: number) => template.slice(0, index).split('\n').length;
    for (const match of template.matchAll(/<(Input|TextArea)\b[^>]*\s:value=\{/g)) {
      warnings.push(`${path} line ${lineOf(match.index)}: <${match[1]} :value={…}> is one-way, so typing never changes the state. Use :bind={name}.`);
    }
    warnings.push(...importedPageMisuse(path, file.content, template, lineOf));
    // A picture named by its bare path draws nothing when the app runs (lib/previewAssets.ts).
    errors.push(...bareAssetPaths(path, file.content, files));
  }
  return { errors, warnings };
}

/** An opening tag read from just after its name: where it ends, whether it closes itself, and the attributes written on it. */
function readOpeningTag(template: string, from: number): { end: number; selfClosing: boolean; attributes: string[] } {
  let depth = 0;
  let quote: string | null = null;
  let plain = '';
  let i = from;
  for (; i < template.length; i++) {
    const ch = template[i];
    if (quote) {
      if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'" || ch === '`') {
      quote = ch;
    } else if (ch === '{') {
      depth++;
    } else if (ch === '}') {
      depth = Math.max(0, depth - 1);
    } else if (ch === '>' && depth === 0) {
      break;
    } else if (depth === 0) {
      // Only what is written on the tag itself: values, in braces or quotes, are left out.
      plain += ch;
    }
  }
  const selfClosing = /\/\s*$/.test(plain);
  const attributes = [...plain.replace(/\/\s*$/, '').matchAll(/(?:^|\s)([@:]?[A-Za-z_][\w:.-]*)/g)].map((match) => match[1]);
  return { end: Math.min(i + 1, template.length), selfClosing, attributes };
}

/**
 * Uses of an imported page that carry what an imported page cannot take. `<Row />` places
 * row.ui's markup where the tag is, in this page's scope; attributes and children on the tag
 * are dropped (core says so in the console, once the page runs). The page composes, renders
 * and passes nothing, so it is said here, at the tag, with what to do instead.
 */
function importedPageMisuse(path: string, source: string, template: string, lineOf: (index: number) => number): string[] {
  const out: string[] = [];
  for (const imported of source.matchAll(UI_IMPORT)) {
    const tag = imported[1];
    const file = resolveProjectRelativePath(path, imported[2]) ?? imported[2];
    for (const use of template.matchAll(new RegExp(`<${tag}(?=[\\s/>])`, 'g'))) {
      const opening = readOpeningTag(template, use.index + use[0].length);
      const close = opening.selfClosing ? -1 : template.indexOf(`</${tag}`, opening.end);
      const children = close >= 0 && /\S/.test(template.slice(opening.end, close));
      if (opening.attributes.length === 0 && !children) continue;
      const ignored = [
        opening.attributes.length > 0 ? `the attributes written on it (${opening.attributes.join(', ')})` : '',
        children ? 'the content written inside it' : '',
      ].filter(Boolean).join(' and ');
      const has = [opening.attributes.length > 0 ? 'no props and no events' : '', children ? 'no slot' : ''].filter(Boolean).join(', and ');
      const instead = [
        opening.attributes.length > 0 ? 'Remove the attributes, and keep state that belongs to one use (which row is being edited) in the page\'s logic.' : '',
        children ? 'Write the content in the imported file, or beside the tag.' : '',
      ].filter(Boolean).join(' ');
      out.push(
        `${path} line ${lineOf(use.index)}: <${tag}> is an imported page (${file}), not a component, so ${ignored} ${opening.attributes.length > 0 ? 'are' : 'is'} ignored: an imported page has ${has}. It is placed here as written, in this page's scope: it reads this page's state, calls its functions and sees a loop's variable by the same names. ${instead}`,
      );
    }
  }
  return out;
}

/** `$emit(` anywhere in a page or a logic file: it is another language's, and nothing here answers it. */
function emitUses(path: string, source: string): string[] {
  return [...source.matchAll(/(^|[^\w$])\$emit\s*\(/g)].map((match) =>
    `${path} line ${source.slice(0, match.index + match[1].length).split('\n').length}: $emit does not exist in SoftN: an imported page has no events to send. It is placed in the page's scope, so call the page's function, or set its state, directly.`,
  );
}

const NONE = { errors: [] as string[], warnings: [] as string[] };

/** A host's rules for a private backend's routes (apps/softn-host-php/runtime/request-worker.mjs). */
const ROUTE_PATH = /^\/api\/[a-zA-Z0-9/_-]+$/;
const ROUTE_METHODS = new Set(['GET', 'POST', 'PUT', 'DELETE']);
const HANDLER_NAME = /^[$A-Z_a-z][$\w]*$/;

interface ServerRoute { path?: unknown; method?: unknown; handler?: unknown; transaction?: unknown; authorization?: unknown }
/** What a host understands in a route; anything else stops it starting (request-worker.mjs). */
const ROUTE_TRANSACTIONS = new Set(['read', 'write', 'none']);
const ROUTE_AUTHORIZATIONS = new Set(['application', 'anonymous', 'host-token', 'hosttoken']);

/**
 * A private backend (manifest.json's `server`), checked the way its host starts it: the routes
 * are ones the host serves, the migrations it lists exist, and the entry loads and defines a
 * function for every route. A host refuses a whole version whose backend does not start, so an
 * app that looked finished in the preview could not be published; this finds it first.
 */
async function backendProblems(files: Map<string, VFSFile>): Promise<{ errors: string[]; warnings: string[] }> {
  const manifestFile = files.get('manifest.json');
  if (!manifestFile || typeof manifestFile.content !== 'string') return NONE;
  let server: { entry?: unknown; routes?: unknown; database?: { migrations?: unknown } } | undefined;
  try {
    server = (JSON.parse(manifestFile.content) as { server?: typeof server }).server;
  } catch {
    return NONE; // The validator reports manifest.json that does not parse.
  }
  if (!server || typeof server !== 'object') return NONE;
  const errors: string[] = [];
  const warnings: string[] = [];
  const entry = typeof server.entry === 'string' ? projectRelative(server.entry) : '';
  const source = entry ? files.get(entry)?.content : undefined;
  if (typeof source !== 'string') {
    errors.push(`manifest.json: server.entry names ${entry || 'no file'}, which is not a text file in the project.`);
    return { errors, warnings };
  }
  const handlers: Array<{ handler: string; label: string }> = [];
  const declared = new Set<string>();
  for (const route of (Array.isArray(server.routes) ? server.routes : []) as ServerRoute[]) {
    const label = `${typeof route?.method === 'string' ? route.method : '?'} ${typeof route?.path === 'string' ? route.path : '?'}`;
    if (typeof route?.path !== 'string' || !ROUTE_PATH.test(route.path)) errors.push(`manifest.json: route ${label} needs a path under /api/ made of letters, digits, /, _ and - (matched exactly: pass an id in the query or the body).`);
    if (typeof route?.method !== 'string' || !ROUTE_METHODS.has(route.method)) errors.push(`manifest.json: route ${label} needs a method of GET, POST, PUT or DELETE.`);
    if (route?.transaction !== undefined && !ROUTE_TRANSACTIONS.has(route.transaction as string)) errors.push(`manifest.json: route ${label} has "transaction": ${JSON.stringify(route.transaction)}; a host takes "read" or "write" (or none: a GET reads, anything else writes).`);
    if (route?.authorization !== undefined && !ROUTE_AUTHORIZATIONS.has(route.authorization as string)) errors.push(`manifest.json: route ${label} has "authorization": ${JSON.stringify(route.authorization)}; a host takes "application" (the default) or "anonymous".`);
    if (declared.has(label)) errors.push(`manifest.json: route ${label} is declared twice.`);
    declared.add(label);
    if (typeof route?.handler !== 'string' || !HANDLER_NAME.test(route.handler)) errors.push(`manifest.json: route ${label} needs a handler: the name of a function in ${entry}.`);
    else handlers.push({ handler: route.handler, label });
  }
  const listed = Array.isArray(server.database?.migrations) ? (server.database!.migrations as unknown[]) : [];
  const migrations = listed.map((path) => (typeof path === 'string' ? projectRelative(path) : path));
  const seen = new Set<unknown>();
  for (const path of migrations) {
    if (seen.has(path)) { errors.push(`manifest.json: server.database.migrations lists ${String(path)} twice; a host refuses a migration listed twice.`); continue; }
    seen.add(path);
    const sql = typeof path === 'string' ? files.get(path)?.content : undefined;
    if (typeof sql !== 'string') errors.push(`manifest.json: server.database.migrations lists ${String(path)}, which is not a text file in the project.`);
    else errors.push(...migrationSqlProblems(path as string, sql));
  }
  // In a hosted editor: a migration the host has run and the manifest no longer lists stops it starting.
  for (const path of appliedMigrationPaths()) {
    if (!migrations.includes(path)) errors.push(`${path} has already run on this app's database, so manifest.json's server.database.migrations must keep listing it; the host refuses to start without it.`);
  }
  errors.push(...backendSqlProblems(entry, source));
  for (const path of files.keys()) {
    if (/^server\/migrations\/[^/]+\.sql$/.test(path) && !migrations.includes(path) && !appliedMigrationPaths().includes(path)) warnings.push(`${path} is not listed in manifest.json's server.database.migrations, so the host never runs it.`);
  }
  // Loaded as its host loads it: a backend's top level only defines functions (a host refuses SQL outside a request).
  const logs: string[] = [];
  // In a store of its own, let go after (checkStorageScope), as the page logic's checks are.
  const storage = checkStorageScope();
  const runtime = createScriptRuntime(quietContext(files, logs) as never, undefined, storage.appId, undefined, undefined, { mode: 'main' } as never);
  try {
    const loaded = await withTimeout(runtime.loadScript({ type: 'logic', code: source } as never), 10_000, 'Loading the backend');
    const defined = new Set(Object.keys(loaded.functions ?? {}));
    for (const { handler, label } of handlers) {
      if (!defined.has(handler)) errors.push(`${entry}: route ${label} names ${handler}, which ${entry} does not define as a top-level function.`);
    }
  } catch (err) {
    errors.push(`${entry} does not load, so its host would refuse the whole version: ${err instanceof Error ? err.message : String(err)}`);
  } finally {
    runtime.cleanup();
    storage.release();
  }
  return { errors, warnings };
}

/**
 * The markup of `page` and every .ui file it imports, checked for names
 * nothing defines (templateNames.ts), against the names the page's logic
 * exposes once the runtime has loaded it. Answers nothing when the logic does
 * not load: the render reports that, and without the logic's names every name
 * would look undefined.
 */
export async function templateNameErrors(files: Map<string, VFSFile>, page: string): Promise<{ errors: string[]; warnings: string[] }> {
  const composed = composePreviewProject(files, page);
  if (!composed.ok) return NONE;
  const { composition } = composed;

  // The page and what it imports, parsed as their own files so lines match.
  const templates: TemplateFile[] = [];
  const queue = [page];
  const visited = new Set<string>();
  while (queue.length > 0) {
    const path = queue.shift()!;
    if (visited.has(path)) continue;
    visited.add(path);
    const file = files.get(path);
    if (!file || typeof file.content !== 'string') continue;
    const importedTags = new Set<string>();
    // Which file each tag pastes: a name the pasted file reads may be bound where its tag stands.
    const imports = new Map<string, string>();
    for (const match of file.content.matchAll(UI_IMPORT)) {
      importedTags.add(match[1]);
      try {
        const imported = resolveBundlePath(path, match[2]);
        imports.set(match[1], imported);
        queue.push(imported);
      } catch {
        // An unsafe path is the composer's to report.
      }
    }
    let doc;
    try {
      doc = parse(blankTemplateComments(file.content));
    } catch {
      continue;
    }
    // A file that does not parse is reported as such; its partial tree would only add noise.
    if ((doc.diagnostics ?? []).some((d) => d.severity === 'error')) continue;
    templates.push({ path, doc, importedTags, imports });
  }
  if (templates.length === 0) return NONE;

  let block: { type: string; code: string } | undefined;
  // What the composed page binds: its own <data> blocks, those of the pages it imports, and,
  // for a page looked at on its own, those of the page that imports it (previewProject.ts).
  let declared: Array<{ name: string; as: string }> = [];
  try {
    const doc = parse(stripTemplateComments(composition.source));
    block = doc.logic ?? doc.script;
    declared = (doc.data?.collections ?? []).map((c) => ({ name: c.name, as: c.as }));
  } catch {
    return NONE;
  }
  // The project's collections by name: what a page can declare. Not what it may read undeclared.
  const collections = new Map<string, string>();
  for (const [path, file] of files) {
    if (!/\.xdb$/i.test(path) || typeof file.content !== 'string' || isPrivatePath(path)) continue;
    const name = parseXDBFile(path, file.content).collection;
    if (!collections.has(name)) collections.set(name, path);
  }
  const logic: LogicNames = { state: new Set(), functions: new Set(), computed: new Set() };
  if (block || composition.python) {
    const logs: string[] = [];
    const original = console.error;
    // A load error is the render's to report; here it only means there are no names to check against.
    console.error = (...args: unknown[]) => {
      if (!heardByPreview(args)) logs.push(`error: ${formatConsoleArgs(args)}`);
    };
    try {
      const { loaded, release } = await loadPageLogic(composition, block, quietContext(files, logs) as never);
      release();
      const visible = (name: string) => !name.startsWith('__');
      for (const name of Object.keys(loaded.state)) if (visible(name)) logic.state.add(name);
      for (const name of Object.keys(loaded.functions)) if (visible(name)) logic.functions.add(name);
      for (const name of Object.keys(loaded.computed)) if (visible(name)) logic.computed.add(name);
    } catch {
      return NONE;
    } finally {
      console.error = original;
    }
  }
  return checkTemplateNames({
    files: templates,
    logic,
    dataNames: declared.map((c) => c.as),
    collections,
    declared,
    helpers: Object.keys(builtinHelpers),
    python: !!composition.python,
  });
}

async function renderV2ContainerHeadless(
  files: Map<string, VFSFile>,
  targetPage: string,
  input?: GameInputTest
): Promise<{ errors: string[]; warnings: string[]; text: string; snapshot: string }> {
  const errors: string[] = [];
  const warnings: string[] = [];
  const host = document.createElement('div');
  host.style.cssText = 'position:fixed;left:-99999px;top:0;width:1024px;height:768px;pointer-events:none;';
  document.body.appendChild(host);
  try {
    const { mountSoftNContainer } = await import('@softn/container/mount');
    const isNode = typeof process !== 'undefined' && typeof (process as { versions?: { node?: string } }).versions?.node === 'string';
    const handle = await mountSoftNContainer(host, {
      source: await webPreviewEntries(containerSource(files)),
      // In a browser, the build's own folder and core's engine for the Python tiers; under Node
      // (the agent's tests) the container finds its package's files itself.
      ...(isNode ? {} : hostedContainerOptions()),
      isolation: isNode ? 'inline' : 'worker',
      persistStorage: false,
      permissionMode: 'deny',
      extensionRuntime: {
        hostKind: 'softn',
        usageMode: 'personal-noncommercial',
        requireLicenseAcceptance: false,
      },
      onConsole: (level, line) => {
        if (level === 'error') errors.push(line);
        else if (level === 'warn') warnings.push(line);
      },
      onError: (err) => {
        errors.push(err.message);
      },
    });
    try {
      if (targetPage !== handle.manifest.main) {
        await handle.navigate(targetPage).catch((e) => errors.push(e instanceof Error ? e.message : String(e)));
      }
      // Read once what the page shows has stopped changing, as a SoftN page is (settle above).
      // It was read 30 ms after the mount, whatever the app was doing: one that draws after a
      // timer, or once its own files have loaded, was reported as rendering no visible text.
      const viewport = handle.shadowRoot.querySelector('[data-softn-viewport]') ?? handle.shadowRoot;
      const shown = () => (viewport.textContent ?? '').replace(/\s+/g, ' ').trim();
      const game = hasGameFiles(files) && targetPage === handle.manifest.main;
      const renderer = () => handle.shadowRoot.getElementById('view')?.getAttribute('data-game-renderer');
      // A control check needs the game itself, so a slow computer gets longer to start it.
      const starting = input ? 30_000 : 8_000;
      if (game) await settle(shown, () => !!renderer() || errors.length > 0, 300, starting, starting);
      else await settle(shown, () => true, 300, 4_000, 300);
      const api = game && renderer();
      if (game && !api && !errors.length) warnings.push('Game Studio did not report a renderer before the check finished. Verify the scene in Play.');
      let prefix = api ? 'Game renderer ' + api + '\n' : '';
      if (input && !api) errors.push('Control check could not start. The game renderer is unavailable.');
      if (input && api) {
        // Deliver only to the offscreen guest. Keep focus and Studio's shortcuts untouched.
        const canvas = handle.shadowRoot.getElementById('view')!;
        // A game with a display writes there, and leaves the line for the score empty.
        const hud = () => ['#score', '#message', '.hud-item', '.hud-screen:not([hidden]) h1'].flatMap(part =>
          [...handle.shadowRoot.querySelectorAll(part)].map(item => (item.textContent ?? '').trim().slice(0, 200))
        ).filter(Boolean).join(' · ') || '(empty HUD)';
        // A title screen holds the game until its button is pressed.
        const play = handle.shadowRoot.querySelector<HTMLElement>('.hud-screen:not([hidden]) button');
        if (play) {
          play.click();
          await new Promise(resolve => setTimeout(resolve, 200));
        }
        const key = input.key === 'space' ? ' ' : input.key;
        const emit = (type: string) => canvas.dispatchEvent(new KeyboardEvent(type, {
          key, code: key === ' ' ? 'Space' : 'Key' + key.toUpperCase(), bubbles: true, cancelable: true, composed: false,
        }));
        const before = hud();
        emit('keydown');
        try { await new Promise(resolve => setTimeout(resolve, input.ms)); }
        finally { emit('keyup'); }
        await new Promise(resolve => setTimeout(resolve, 200));
        prefix += `Held ${input.key.toUpperCase()} for ${input.ms} ms. Before: ${before}\nAfter: ${hud()}\n`;
      }
      const text = prefix + shown();
      const snapshot = prefix + describeDom(viewport as unknown as Element);
      // A request the check did not grant is said as what it is for this project: the
      // container's own line reads as something to fix, and for an app that declares `net`
      // there is nothing to fix.
      const permissionJson = files.get('permission.json')?.content;
      return { errors: explainUngrantedCalls(errors, permissionJson), warnings: explainUngrantedCalls(warnings, permissionJson), text, snapshot };
    } finally {
      handle.dispose();
    }
  } catch (err) {
    errors.push(err instanceof Error ? err.message : String(err));
    return { errors, warnings, text: '', snapshot: '' };
  } finally {
    host.remove();
  }
}

/** The checks themselves: validator and composer everywhere, the render wherever there is a document. */
const checks: AgentEnvironment = {
  async checkApp(files, { page, blueprint }) {
    if (projectContainerMode(files, useWorkspaceStore.getState().brief) === 'web') {
      const errors: string[] = [];
      const warnings: string[] = [];
      for (const problem of validateProject(files, blueprint)) {
        if (problem.level === 'info') continue;
        const line = `${problem.file}: ${problem.message}`;
        (problem.level === 'error' ? errors : warnings).push(line);
      }
      const backend = await backendProblems(files);
      errors.push(...backend.errors);
      warnings.push(...backend.warnings);
      if (hasGameFiles(files)) {
        try {
          const { projectFromFiles } = await import('../../../../shared/gameStudio');
          projectFromFiles(files);
        } catch (err) {
          errors.push('Game Studio: ' + (err instanceof Error ? err.message : String(err)));
        }
      }
      const target = pageToCheck(files, page);
      if (!target) {
        if (page) errors.push(`${page} is not a file in the project.`);
        else errors.push('There is no page to render: manifest.json\'s main should name one, e.g. "main": "index.html".');
        return { ok: false, errors: dedupe(errors), warnings: dedupe(warnings), renderedHeadless: false };
      }
      const isExtensionProject = isExtensionRuntimeProject(files);
      let rendered: string | undefined;
      let renderedHeadless = false;
      if (isExtensionProject) {
        warnings.push(`${target}: headless render check skipped for binary ZIPP runtime extension bundle.`);
      } else if (typeof document !== 'undefined' && typeof window !== 'undefined' && errors.length === 0) {
        const outcome = await renderV2ContainerHeadless(files, target);
        renderedHeadless = true;
        errors.push(...outcome.errors.map((e) => `${target} (render): ${e}`));
        warnings.push(...outcome.warnings.map((w) => `${target} (render): ${w}`));
        rendered = outcome.text.slice(0, 600);
        if (!outcome.text) warnings.push(`${target} (render): the page rendered no visible text.`);
      }
      const errs = dedupe(errors);
      return { ok: errs.length === 0, errors: errs, warnings: dedupe(warnings), page: target, rendered, renderedHeadless };
    }
    const errors: string[] = [];
    const warnings: string[] = [];
    for (const problem of validateProject(files, blueprint)) {
      if (problem.level === 'info') continue;
      // What the parser says of the page is reported below, page by page as the model has
      // always read it (ownParseErrors), and what the engine says of the logic by the render.
      if (problem.type === PAGE_PARSE || problem.type === LOGIC_SYNTAX) continue;
      const line = `${problem.file}: ${problem.message}`;
      (problem.level === 'error' ? errors : warnings).push(line);
    }
    const lint = lintTemplates(files);
    errors.push(...lint.errors);
    warnings.push(...lint.warnings);
    const backend = await backendProblems(files);
    errors.push(...backend.errors);
    warnings.push(...backend.warnings);
    const target = pageToCheck(files, page);
    if (!target) {
      if (page) errors.push(`${page} is not a file in the project.`);
      else errors.push('There is no page to render: manifest.json\'s main should name one, e.g. "main": "index.html".');
      return { ok: false, errors: dedupe(errors), warnings: dedupe(warnings), renderedHeadless: false };
    }
    const composed = composePreviewProject(files, target);
    if (!composed.ok) {
      const line = `${target}: the composer refused the app: ${composed.error}`;
      if (!errors.some((e) => e.includes(composed.error))) errors.push(line);
      return { ok: false, errors: dedupe(errors), warnings: dedupe(warnings), page: target, renderedHeadless: false };
    }
    const diagnostics = parseDiagnostics(stripTemplateComments(composed.composition.source));
    const own = diagnostics.errors.length > 0 ? ownParseErrors(files, target) : [];
    errors.push(...(own.length > 0 ? own : diagnostics.errors.map((e) => `${target}: ${e}`)));
    warnings.push(...diagnostics.warnings.map((w) => `${target}: ${w}`));
    if (diagnostics.errors.length === 0) {
      const names = await templateNameErrors(files, target);
      errors.push(...names.errors);
      warnings.push(...names.warnings);
    }

    let rendered: string | undefined;
    let renderedHeadless = false;
    if (typeof document !== 'undefined' && typeof window !== 'undefined') {
      const outcome = await renderHeadless(files, target);
      if ('composeError' in outcome) {
        errors.push(`${target}: ${outcome.composeError}`);
      } else {
        renderedHeadless = true;
        // The renderer reports the same parse errors at composed lines; with each file's own report above they only mislead.
        const renderErrors = own.length > 0 ? outcome.errors.filter((e) => !/Parse error at line/.test(e)) : outcome.errors;
        errors.push(...renderErrors.map((e) => `${target} (render): ${e}`));
        warnings.push(...outcome.warnings.map((w) => `${target} (render): ${w}`));
        rendered = outcome.text.slice(0, 600);
        if (!outcome.text) warnings.push(`${target} (render): the page rendered no visible text.`);
      }
    }
    const errs = dedupe(errors);
    return { ok: errs.length === 0, errors: errs, warnings: dedupe(warnings), page: target, rendered, renderedHeadless };
  },

  async inspectPreview(files, page, input) {
    const target = pageToCheck(files, page);
    if (!target) return { ok: false, text: page ? `${page} is not a file in the project.` : 'There is no page to render.' };
    if (input && (!hasGameFiles(files) || target !== getBundleEntryPath(files))) {
      return { ok: false, text: 'Control checks require the main Game Studio page.' };
    }
    if (typeof document === 'undefined') return { ok: false, text: 'inspect_preview needs a browser document, and there is none here. Use check_app.' };
    if (projectContainerMode(files, useWorkspaceStore.getState().brief) === 'web') {
      if (isExtensionRuntimeProject(files)) {
        return { ok: true, text: `${target}: headless preview inspection skipped for binary ZIPP runtime extension bundle.` };
      }
      const outcome = await renderV2ContainerHeadless(files, target, input);
      const errors = outcome.errors.length > 0 ? `\n\nErrors while rendering:\n${outcome.errors.map((e) => `- ${e}`).join('\n')}` : '';
      return { ok: !input || !outcome.errors.length, text: `${target} renders:\n${outcome.snapshot || outcome.text || '(nothing visible)'}${errors}` };
    }
    const outcome = await renderHeadless(files, target);
    if ('composeError' in outcome) return { ok: false, text: `${target} cannot be composed: ${outcome.composeError}` };
    const errors = outcome.errors.length > 0 ? `\n\nErrors while rendering:\n${outcome.errors.map((e) => `- ${e}`).join('\n')}` : '';
    return { ok: true, text: `${target} renders:\n${outcome.snapshot || '(nothing visible)'}${errors}` };
  },

  async runFunction(files, request) {
    return runAppFunction(files, request);
  },
};

function isExtensionRuntimeProject(files: Map<string, VFSFile>): boolean {
  try {
    const mFile = files.get('manifest.json');
    const mText = typeof mFile?.content === 'string' ? mFile.content : '';
    if (!mText) return false;
    const parsedM = JSON.parse(mText.replace(/^\uFEFF/, '')) as { applicationRuntime?: unknown } | null;
    return Boolean(parsedM?.applicationRuntime && typeof parsedM.applicationRuntime === 'object' && !Array.isArray(parsedM.applicationRuntime));
  } catch {
    return false;
  }
}

/** The functions a renderer calls in an app's logic by itself: all that a check's own copy of the app runs. */
const RENDERER_CALLS = (fn: string): boolean => fn === '_init' || fn === '_onDataChange';

/**
 * The real environment. Each check runs the app a second time, off the page,
 * and what that copy prints is the check's to report, while what the person's
 * preview prints in the same second is the preview's to hear: the two are
 * told apart by which functions a check can be running (lib/previewFaults.ts).
 */
export const browserEnvironment: AgentEnvironment = {
  checkApp: (files, options) => duringCheck(RENDERER_CALLS, () => checks.checkApp(files, options)),
  inspectPreview: (files, page, input) => duringCheck(RENDERER_CALLS, () => checks.inspectPreview(files, page, input)),
  runFunction: (files, request) => {
    const asked = new Set([request.name, ...(request.setup_calls ?? []).map((step) => step.name ?? '')]);
    return duringCheck((fn) => RENDERER_CALLS(fn) || asked.has(fn), () => checks.runFunction(files, request));
  },
};

function preview(value: unknown): string {
  let text: string;
  try {
    text = JSON.stringify(value);
  } catch {
    text = String(value);
  }
  if (text === undefined) text = 'undefined';
  return text.length > 300 ? `${text.slice(0, 300)}…` : text;
}

/**
 * One state variable's change, short enough to read: a list says how many
 * items it gained and lost and shows them, rather than both lists whole.
 */
function describeChange(key: string, before: unknown, after: unknown): string {
  if (Array.isArray(before) && Array.isArray(after)) {
    const was = new Set(before.map((item) => JSON.stringify(item)));
    const now = new Set(after.map((item) => JSON.stringify(item)));
    const added = after.filter((item) => !was.has(JSON.stringify(item)));
    const removed = before.filter((item) => !now.has(JSON.stringify(item)));
    const parts = [`${before.length} → ${after.length} items`];
    if (added.length > 0) parts.push(`added ${added.slice(0, 3).map(preview).join(', ')}${added.length > 3 ? ` and ${added.length - 3} more` : ''}`);
    if (removed.length > 0) parts.push(`removed ${removed.slice(0, 3).map(preview).join(', ')}${removed.length > 3 ? ` and ${removed.length - 3} more` : ''}`);
    return `${key}: ${parts.join('; ')}`;
  }
  return `${key}: ${preview(before)} → ${preview(after)}`;
}

function snapshotState(state: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(state)) {
    if (typeof value === 'function') continue;
    try {
      out[key] = JSON.parse(JSON.stringify(value ?? null)) as unknown;
    } catch {
      out[key] = String(value);
    }
  }
  return out;
}

type SetupCall = NonNullable<RunFunctionRequest['setup_calls']>[number];

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * The state a setup call assigns, when it is an assignment, or null when it
 * is a call. The documented shape is { "set": "name", "value": … }. Models
 * also write the assignment as a call to a function named "set" — with
 * ["name", value], a { name: value } map, or the name beside the value — and
 * were told only that "set" is not a function, three times, until the run
 * stopped. An app that has its own function called set keeps it.
 */
export function setupAssignments(step: SetupCall, functions: Record<string, unknown>): Array<[string, unknown]> | null {
  if (typeof step.set === 'string') return [[step.set, step.value]];
  if (isPlainObject(step.set)) return Object.entries(step.set);
  const name = step.name;
  if ((name !== 'set' && name !== 'setState') || typeof functions[name] === 'function') return null;
  const args = Array.isArray(step.args) ? step.args : [];
  if (typeof args[0] === 'string' && args.length >= 2) return [[args[0], args[1]]];
  if (isPlainObject(args[0])) return Object.entries(args[0]);
  const key = [step.state, step.key, step.variable, step.stateName].find((k): k is string => typeof k === 'string');
  if (key !== undefined && 'value' in step) return [[key, step.value]];
  return null;
}

/**
 * Load a page's logic in a fresh runtime, run its setup calls, call one
 * function, and report what came back and what changed.
 */
export async function runAppFunction(files: Map<string, VFSFile>, request: RunFunctionRequest): Promise<{ ok: boolean; text: string }> {
  const target = pageToCheck(files, request.page);
  if (!target) return { ok: false, text: request.page ? `${request.page} is not a file in the project.` : 'There is no page whose logic to load.' };
  const composed = composePreviewProject(files, target);
  if (!composed.ok) return { ok: false, text: `${target} cannot be composed: ${composed.error}` };
  const { composition } = composed;
  let doc;
  try {
    doc = parse(stripTemplateComments(composition.source));
  } catch (err) {
    return { ok: false, text: `${target} does not parse: ${err instanceof Error ? err.message : String(err)}` };
  }
  const block = doc.logic ?? doc.script;
  if (!block && !composition.python) return { ok: false, text: `${target} has no logic to run.` };

  const logs: string[] = [];
  const context = quietContext(files, logs);
  const state = context.state;
  const original = console.error;
  console.error = (...args: unknown[]) => {
    if (!heardByPreview(args)) logs.push(`error: ${formatConsoleArgs(args)}`);
  };
  let runtime: ReturnType<typeof createScriptRuntime> | null = null;
  let release: (() => void) | null = null;
  try {
    const started = await loadPageLogic(composition, block, context as never);
    runtime = started.runtime;
    release = started.release;
    const { loaded } = started;
    Object.assign(state, loaded.state);
    if (loaded.functions._init) await withTimeout(loaded.functions._init(), 10_000, '_init()');
    const lines: string[] = [];
    for (const step of request.setup_calls ?? []) {
      const sets = setupAssignments(step, loaded.functions);
      if (sets) {
        for (const [key, value] of sets) {
          runtime.updateContext({ [key]: value } as never);
          state[key] = value;
          lines.push(`set ${key} = ${preview(value)}`);
        }
        continue;
      }
      const fn = step.name ? loaded.functions[step.name] : undefined;
      if (!fn) {
        return {
          ok: false,
          text: `Setup call ${step.name ?? '(unnamed)'} is not a function of the app. Functions: ${Object.keys(loaded.functions).filter((n) => !n.startsWith('__')).sort().join(', ') || '(none)'}. To set a state variable first, pass { "set": "stateName", "value": ... } as the setup call.`,
        };
      }
      const value = await withTimeout(fn(...(step.args ?? [])), 10_000, `${step.name}()`);
      lines.push(`${step.name}(${(step.args ?? []).map(preview).join(', ')}) → ${preview(value)}`);
    }
    const fn = loaded.functions[request.name];
    if (!fn) {
      return { ok: false, text: `${request.name} is not a function of the app. Functions: ${Object.keys(loaded.functions).filter((n) => !n.startsWith('__')).sort().join(', ') || '(none)'}` };
    }
    const before = snapshotState(state);
    const value = await withTimeout(fn(...(request.args ?? [])), 10_000, `${request.name}()`);
    const after = snapshotState(state);
    const changed: string[] = [];
    for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
      const a = JSON.stringify(before[key]);
      const b = JSON.stringify(after[key]);
      if (a !== b) changed.push(`  ${describeChange(key, before[key], after[key])}`);
    }
    const errors = logs.filter((l) => l.startsWith('error:'));
    const call = `${request.name}(${(request.args ?? []).map(preview).join(', ')})`;
    // The engine cut a call off (an endless loop) and answers nothing after it: "returned
    // undefined" would be read as a function that ran. Said as what happened, in one sentence,
    // with the engine's own lines for it left out of the console below.
    const explained = explainEngineStops(errors);
    const stop = explained.find((line) => !errors.includes(line));
    // A call the run did not grant is said as it is for this project, as in the check.
    const said = explainUngrantedCalls(stop ? explainEngineStops(logs).filter((line) => line !== stop) : logs, files.get('permission.json')?.content);
    const text = [
      ...(lines.length > 0 ? ['Setup:', ...lines.map((l) => `  ${l}`)] : []),
      stop
        ? `${call} ${stop.startsWith(`${request.name} ran`) || stop.includes(` in ${request.name} ran`) ? 'did not return' : 'was not run'}: ${stop}`
        : `${call} returned ${preview(value)}`,
      changed.length > 0 ? `State changed:\n${changed.join('\n')}` : 'State did not change.',
      // The state is read when the call returns and the app is stopped after it, so a timer the
      // call set never fires here; without this, an unchanged state read as a timer that does nothing.
      ...(!composition.python && /\bset(?:Timeout|Interval)\s*\(/.test(block?.code ?? '')
        ? ['Timers are not waited for here: what a setTimeout or setInterval callback changes later is not in the state above. To test it, call what the callback does as a function of its own.']
        : []),
      ...(said.length > 0 ? [`Console:\n${said.slice(0, 10).map((l) => `  ${l}`).join('\n')}`] : []),
    ].join('\n');
    return { ok: errors.length === 0, text };
  } catch (err) {
    const printed = explainUngrantedCalls(logs, files.get('permission.json')?.content);
    return { ok: false, text: `Error: ${err instanceof Error ? err.message : String(err)}${printed.length > 0 ? `\nConsole:\n${printed.slice(0, 10).map((l) => `  ${l}`).join('\n')}` : ''}` };
  } finally {
    console.error = original;
    release?.();
  }
}

/** A check report as the text the model reads. */
export function formatCheckReport(report: CheckReport): string {
  const head = report.ok
    ? `Check passed${report.page ? ` for ${report.page}` : ''}${report.renderedHeadless ? ' (composed and rendered)' : ' (composed; no render available here)'}.`
    : `Check found ${report.errors.length} error(s)${report.page ? ` in ${report.page}` : ''}:`;
  const parts = [head];
  if (!report.ok) parts.push(report.errors.map((e) => `- ${e}`).join('\n'));
  if (report.warnings.length > 0) parts.push(`Warnings:\n${report.warnings.map((w) => `- ${w}`).join('\n')}`);
  if (report.rendered !== undefined) parts.push(`Rendered text: ${report.rendered || '(empty)'}`);
  return parts.join('\n');
}
