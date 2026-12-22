import {
  UI_IMPORT_PATTERN,
  composeBundleSource,
  parseXDBFile,
  resolveBundlePath,
  rewriteBundleLogicImports,
  seedXDBBundleData,
  type ComposedBundleSource,
  type XDBBundleData,
  type XDBRecord,
  type XDBService,
} from '@softn/core/authoring';
import type { VFSFile } from '../types/studio';
import { normalizeManifestForBundle } from './exportBundle';
import { isPrivatePath, normalizeProjectPath } from './paths';
import { getBundleEntryPath } from './studioProject';
import { isPagePath } from './sourceKinds';

export interface PreviewXDBState {
  bundles: XDBBundleData[];
  collections: Set<string>;
  initialData: Record<string, XDBRecord[]>;
}

type PreviewXDB = Pick<
  XDBService,
  'clear' | 'getAllRaw' | 'resumeNotifications' | 'suppressNotifications' | 'writeRecord'
>;

/** What the preview renderer is given: the composed bundle, and how its logic imports resolve. */
export interface PreviewComposition extends ComposedBundleSource {
  importResolver: (path: string) => Promise<string | null>;
}

export type PreviewCompositionResult =
  | { ok: true; composition: PreviewComposition }
  | { ok: false; error: string };

/**
 * Compose the previewed `.ui` file the way the runtime composes the bundle's
 * `main`: with core's composer, over the project's text files, with the
 * manifest's logic group as the export will write it.
 *
 * Studio used to assemble the preview itself, and it was a second runtime
 * that disagreed with the first. It collected only `.logic` files, so a
 * Python app previewed as if it had no logic; it resolved a bare
 * `src="logic/app.logic"` from the bundle root where the runtime resolves it
 * from the importing file; it skipped a `<logic src>` whose file was missing,
 * so a project that stopped at Run looked fine here; and it passed imported
 * logic through unrewritten. The composer is the one the runtime runs, so
 * what it refuses is refused here, in its own words, before Run.
 *
 * The logic group comes from the normalised manifest rather than from every
 * logic file in the project: that is what Run and Export hand the runtime, so
 * a server file or a stray helper is not executed here when it would not be
 * there.
 */
export function composePreviewProject(files: Map<string, VFSFile>, mainPath: string): PreviewCompositionResult {
  const project = projectTexts(files);
  const { text } = project;

  try {
    const logicPaths = manifestLogicPaths(files);
    const app = appAround(project, mainPath, getBundleEntryPath(files));
    const page = composedOnce(project, mainPath, logicPaths);
    const composed = app ? withAppLogic(page, composedOnce(project, app, logicPaths)) : page;
    const outer = app ? outerDataBlocks(text, mainPath, app) : '';
    return {
      ok: true,
      composition: {
        ...composed,
        // After the page, so that its own lines keep their numbers.
        ...(outer ? { source: `${composed.source}\n\n${outer}\n` } : {}),
        // An imported .logic file's own imports are relative to it, not to
        // the entry; the runtime rewrites them to bundle-root paths before
        // the fragment joins the one logic block, and so does the preview.
        importResolver: async (path: string): Promise<string | null> => {
          const canonical = normalizeProjectPath(path.replace(/^\.\//, ''));
          if (!canonical || isPrivatePath(canonical)) return null;
          const source = text.get(canonical);
          return source === undefined ? null : rewriteBundleLogicImports(source, canonical);
        },
      },
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

/**
 * What composing a page reads of one set of files, and what the composer made of each page
 * asked for. A page the app imports is composed with the whole app around it (withAppLogic),
 * and the logic check composes every page after each change (lib/logicCheck.ts): the app was
 * composed again for every one of its pages, and a change to an app of a hundred pages held the
 * page for seconds. Kept with the map of files it was made from, while the map holds the same
 * files (the store replaces the map on any change).
 */
interface ProjectTexts {
  of: Map<string, VFSFile>;
  text: Map<string, string>;
  composed: Map<string, { ok: true; value: ComposedBundleSource } | { ok: false; error: unknown }>;
  closures: Map<string, string[]>;
}

const projects = new WeakMap<Map<string, VFSFile>, ProjectTexts>();

function projectTexts(files: Map<string, VFSFile>): ProjectTexts {
  const known = projects.get(files);
  if (known && known.of.size === files.size && [...files].every(([path, file]) => known.of.get(path) === file)) return known;
  const text = new Map<string, string>();
  for (const [rawPath, file] of files) {
    if (typeof file.content !== 'string') continue;
    const path = normalizeProjectPath(rawPath);
    if (!path || isPrivatePath(path)) continue;
    text.set(path, file.content);
  }
  const project: ProjectTexts = { of: new Map(files), text, composed: new Map(), closures: new Map() };
  projects.set(files, project);
  return project;
}

/** The composer's page, made once for these files; what it refuses is refused each time it is asked. */
function composedOnce(project: ProjectTexts, path: string, logicPaths: string[]): ComposedBundleSource {
  let made = project.composed.get(path);
  if (!made) {
    try {
      made = { ok: true, value: composeBundleSource(project.text, path, logicPaths) };
    } catch (error) {
      made = { ok: false, error };
    }
    project.composed.set(path, made);
  }
  if (!made.ok) throw made.error;
  return made.value;
}

/** A page and every page it imports, itself first, each once. */
function importClosure(text: ReadonlyMap<string, string>, from: string): string[] {
  const seen: string[] = [];
  const queue = [from];
  while (queue.length > 0) {
    const path = queue.shift()!;
    if (seen.includes(path)) continue;
    const source = text.get(path);
    if (source === undefined) continue;
    seen.push(path);
    for (const match of source.matchAll(new RegExp(UI_IMPORT_PATTERN.source, 'g'))) {
      try {
        queue.push(resolveBundlePath(path, match[2]));
      } catch {
        // An unsafe path is the composer's to report.
      }
    }
  }
  return seen;
}

/** The `<data>` blocks a page's markup carries, as written; other languages' blocks are not looked in. */
function dataBlocksOf(source: string): string[] {
  const markup = source.replace(/<(logic|script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '');
  return [...markup.matchAll(/<data\b[^>]*>[\s\S]*?<\/data\s*>/gi)].map((match) => match[0]);
}

/**
 * The app's main page, when `page` is one of the pages it imports and not
 * the main page itself; null otherwise. Such a page is placed inside the app
 * when it runs (every page of a scaffolded app is, by the shell), and shown
 * on its own it is given what it has there: below, the declarations and the
 * logic of the app around it. A page nothing imports is not part of the app,
 * and is given nothing: what it reads without declaring is empty.
 */
function appAround(project: ProjectTexts, page: string, entry: string | null): string | null {
  if (!entry || entry === page || !isPagePath(entry)) return null;
  let closure = project.closures.get(entry);
  if (!closure) {
    closure = importClosure(project.text, entry);
    project.closures.set(entry, closure);
  }
  return closure.includes(page) ? entry : null;
}

/**
 * The `<data>` declarations a page is given by the app around it, when it is
 * shown on its own.
 *
 * A page gets its collections from `<data>` blocks: its own, and those of
 * the pages it imports, which the composer joins to it. So a page the app
 * imports reads what the shell declares whenever the app runs, and declares
 * nothing of its own. Shown on its own, with only what it declares, it would
 * be a row of empty lists that the running app never shows. It is given the
 * declarations of the app's main page and of the other pages that page
 * imports, which is what it has there.
 */
function outerDataBlocks(text: ReadonlyMap<string, string>, page: string, app: string): string {
  const own = new Set(importClosure(text, page));
  return importClosure(text, app).filter((path) => !own.has(path)).flatMap((path) => dataBlocksOf(text.get(path) ?? '')).join('\n');
}

/**
 * Where the composer's one logic block begins in what it composed, or -1 when
 * it added none. It adds the block last, after taking every `<logic>` out of
 * the markup, and only when it found logic, which is when it names a logic
 * base path.
 */
function logicBlockStart(composed: ComposedBundleSource): number {
  return composed.logicBasePath === undefined ? -1 : composed.source.indexOf('\n<logic>\n');
}

/**
 * A page the app imports, with the logic of the app around it.
 *
 * An imported page is an include: when the app runs it reads the shell's
 * state and calls the shell's functions, and its own `<logic>` joins the
 * shell's one block. Composed on its own it had its own logic alone, so a
 * page that shows the shell's state or calls its functions (the Python
 * example's Home page does) was drawn with errors and empty values here, and
 * the agent's check of it said the shell's functions were not defined. It is
 * given the app's whole logic block in place of its own: that block already
 * holds the page's logic, once, in the order the runtime runs it. The page's
 * markup stays first, so its lines keep their numbers. An app that does not
 * compose is refused here as Run refuses it.
 */
function withAppLogic(page: ComposedBundleSource, app: ComposedBundleSource): ComposedBundleSource {
  const pageLogic = logicBlockStart(page);
  const appLogic = logicBlockStart(app);
  const markup = pageLogic === -1 ? page.source : page.source.slice(0, pageLogic);
  return { ...app, source: appLogic === -1 ? markup : markup + app.source.slice(appLogic) };
}

/**
 * The theme the project declares: manifest.json's `config.theme.mode`, as it
 * is written, for the theme provider to judge.
 *
 * Which side an app is drawn on is one rule, the runtimes' (@softn/components,
 * theme/app-theme.ts), and the preview applies it by handing the provider
 * what a runtime hands it: this value, and Studio as the host to follow where
 * the project declares no side. Studio writes the mode into every app it
 * scaffolds and then drew the preview by its own theme alone, so a page with
 * no theme of its own, in a project declared dark, was light here and dark
 * wherever it was run. Nothing is made of a missing mode here: "undefined" is
 * a project that declares none, and follows its host.
 */
export function declaredThemeMode(manifest: Record<string, unknown> | null): unknown {
  const config = manifest?.config;
  const theme = config && typeof config === 'object' && !Array.isArray(config) ? (config as Record<string, unknown>).theme : null;
  return theme && typeof theme === 'object' && !Array.isArray(theme) ? (theme as Record<string, unknown>).mode : undefined;
}

/**
 * The page of the project a link in the preview goes to, `<a href="about.html">`
 * on the page at `from`: its path, or null when the link names no page the
 * project has. The preview is drawn in Studio's own page, so a link the
 * browser followed took Studio away to an address of its own; the canvas
 * shows the page instead, as the Files panel does, and keeps Studio where it
 * is for any other link on this site (core passes only those).
 */
export function previewLinkTarget(files: Map<string, VFSFile>, from: string, href: string): string | null {
  const written = href.trim().split(/[?#]/)[0];
  if (written === '') return null;
  try {
    const path = written.startsWith('/') ? resolveBundlePath('index', written.slice(1)) : resolveBundlePath(from, written);
    return isPagePath(path) && files.has(path) ? path : null;
  } catch {
    return null;
  }
}

/** The manifest's logic group as the export writes it: the helpers the runtime loads, in its order. */
function manifestLogicPaths(files: Map<string, VFSFile>): string[] {
  const manifest = normalizeManifestForBundle(files);
  if (manifest === null) return [];
  const groups = (JSON.parse(manifest) as { files?: { logic?: unknown } }).files;
  return Array.isArray(groups?.logic)
    ? groups.logic.filter((path): path is string => typeof path === 'string')
    : [];
}

/**
 * Strip the author's `//` line comments from a `.ui` file's TEMPLATE, and only
 * its template.
 *
 * Comments in a .ui header would otherwise render as visible text in the
 * preview, which is the whole reason this exists. What it must not do is reach
 * inside `<logic>`, `<script>` or `<style>`: those are other languages, they
 * handle their own comments, and this once ran over them with two regexes that
 * know nothing about string literals.
 *
 * That was not theoretical. It used to run over the assembled document — the
 * `.ui` with its external `.logic` already inlined — and the AIChat demo
 * contains `softn.files.pickFile({ accept: "image/*" }, ...)`. The `/*` inside
 * that ordinary MIME wildcard opened a comment, and the non-greedy scan ran
 * forward to the first `*\/` it could find, deleting everything between,
 * including the `</logic>` that closed the inlined block.
 *
 * Protecting those blocks was not enough, because the template has the same
 * wildcard: `<FileChooser accept="image/*" />` followed anywhere later by a
 * `*\/` deleted the markup between them. And `/* … *\/` is not a template
 * comment at all — the runtime's lexer knows `//` and `<!-- -->`, nothing
 * else — so a block comment in a template is text in the runtime and is left
 * as text here. Only a line that begins with `//` is removed.
 */
export function stripTemplateComments(source: string): string {
  // Spans that belong to another language, left exactly as their author wrote them.
  const protectedSpans: Array<[number, number]> = [];
  const blockTag = /<(logic|script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi;
  for (const match of source.matchAll(blockTag)) {
    protectedSpans.push([match.index, match.index + match[0].length]);
  }

  const stripTemplate = (text: string): string => text.replace(/^\/\/.*$/gm, '');

  let out = '';
  let cursor = 0;
  for (const [start, end] of protectedSpans) {
    out += stripTemplate(source.slice(cursor, start));
    out += source.slice(start, end);
    cursor = end;
  }
  out += stripTemplate(source.slice(cursor));

  return out.replace(/\n\s*\n\s*\n/g, '\n\n').trim();
}

/** Parse Studio's VFS data exactly as the bundle runtime parses `.xdb` files. */
export function buildPreviewXDBState(files: Map<string, VFSFile>): PreviewXDBState {
  const bundles: XDBBundleData[] = [];
  const recordsByCollection = new Map<string, Map<string, XDBRecord>>();

  for (const [path, file] of files) {
    if (!/\.xdb$/i.test(path) || typeof file.content !== 'string') continue;
    const data = parseXDBFile(path, file.content);
    bundles.push(data);

    let records = recordsByCollection.get(data.collection);
    if (!records) {
      records = new Map();
      recordsByCollection.set(data.collection, records);
    }
    for (const record of data.records) {
      if (records.has(record.id)) continue;
      records.set(record.id, {
        ...record,
        collection: data.collection,
        deleted: false,
      });
    }
  }

  return {
    bundles,
    collections: new Set(bundles.map((bundle) => bundle.collection)),
    initialData: Object.fromEntries(
      Array.from(recordsByCollection, ([collection, records]) => [
        collection,
        Array.from(records.values()),
      ])
    ),
  };
}

/** Replace disposable preview collections and emit one refresh per collection. */
export function replacePreviewXDBCollections(
  xdb: PreviewXDB,
  state: PreviewXDBState,
  previousCollections: Iterable<string> = []
): void {
  xdb.suppressNotifications();
  try {
    for (const collection of new Set([...previousCollections, ...state.collections])) {
      xdb.clear(collection);
    }
    for (const bundle of state.bundles) seedXDBBundleData(xdb, bundle);
  } finally {
    xdb.resumeNotifications();
  }
}

/**
 * The preview-data reset policy.
 *
 * The preview's XDB collections are disposable and seeded from the
 * project's .xdb files. When they are reseeded is decided by this key, and
 * only by this key: it changes when an .xdb file's content, path or
 * presence changes, and for nothing else. The seeding effect used to hang
 * off the whole file map, so editing a label in a .ui file threw away every
 * record the person had typed into the preview and put the sample data
 * back — a "reset" nobody had asked for. The rule now:
 *
 *   - Editing, adding, renaming or removing an .xdb file reseeds the
 *     preview data from source (the source is the truth for the schema and
 *     the sample records, and there is no meaningful way to merge it with
 *     records entered against the old shape).
 *   - Editing any other file — .ui, .logic, the manifest, an asset — keeps
 *     the preview's data as it is.
 *   - "Start over with the sample data" in the canvas toolbar reseeds on demand.
 *   - Closing the canvas or switching project clears the collections.
 *
 * The key is the concatenation of every .xdb file's path and content in
 * path order, so equality is exact, not a hash that could collide.
 */
export function previewDataKey(files: Map<string, VFSFile>): string {
  const parts: string[] = [];
  for (const [path, file] of files) {
    if (!/\.xdb$/i.test(path) || typeof file.content !== 'string') continue;
    parts.push(`${path}\0${file.content.length}\0${file.content}`);
  }
  parts.sort();
  return `${parts.length}\u0001${parts.join('\u0001')}`;
}

/** Whether a change from one key to the next calls for reseeding the preview data. */
export function shouldReseedPreviewData(previousKey: string, nextKey: string): boolean {
  return previousKey !== nextKey;
}

/**
 * The prefixes of the keys a preview kept in localStorage when it ran under
 * the project's own id (`studio-preview-<project>`): its store's records, and
 * what its script kept with the runtime's localStorage.
 */
const PERSISTED_PREVIEW_KEYS = ['xdb:studio-preview-', 'softn:studio-preview-'];
let sweptPersistedPreviewStores = false;

/** Remove each localStorage key that `matches`, from the last, so removing does not skip one. Best effort. */
function removeKeys(storage: Storage | undefined, matches: (key: string) => boolean): void {
  try {
    if (!storage) return;
    for (let i = storage.length - 1; i >= 0; i--) {
      const key = storage.key(i);
      if (key !== null && matches(key)) storage.removeItem(key);
    }
  } catch {
    // Storage refused: what is there stays, as it did.
  }
}

/**
 * Remove what previews kept in localStorage while they ran under each
 * project's id, once a session: the preview keeps its records in memory now,
 * and those keys were left to count against the storage every app's records
 * share.
 */
export function sweepPersistedPreviewStores(storage: Storage | undefined = globalThis.localStorage): void {
  if (sweptPersistedPreviewStores) return;
  sweptPersistedPreviewStores = true;
  removeKeys(storage, (key) => PERSISTED_PREVIEW_KEYS.some((prefix) => key.startsWith(prefix)));
}

/**
 * Remove what a preview's script kept in localStorage under its store's id
 * (`softn:<id>:…`), as the store itself goes: a preview leaves nothing behind.
 */
export function forgetPreviewScriptStorage(appId: string, storage: Storage | undefined = globalThis.localStorage): void {
  removeKeys(storage, (key) => key.startsWith(`softn:${appId}:`));
}

/** For tests: let the next call sweep again. */
export function resetPreviewStoreSweepForTests(): void {
  sweptPersistedPreviewStores = false;
}

/** Remove every collection owned by a disposable Studio preview. */
export function clearPreviewXDBCollections(xdb: PreviewXDB, collections: Iterable<string>): void {
  xdb.suppressNotifications();
  try {
    for (const collection of new Set(collections)) xdb.clear(collection);
  } finally {
    xdb.resumeNotifications();
  }
}
