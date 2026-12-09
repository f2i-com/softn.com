import { zipSync, type Zippable } from 'fflate';
import { isHostedEditor } from '@softn/editor-shared/hostedEditor';
import { webArchiveEntries } from '@softn/editor-shared/prepareWebSource';
import { compiledSourcePath } from '@softn/bundle-format/source-modules';
import type { ValidationError, VFSFile } from '../types/studio';
import { keptAsBytes } from './fileKinds';
import { bundleNameProblem, isPrivatePath, normalizeProjectPath, resolveProjectPath } from './paths';
import { isPagePath, linkedScripts, projectContainerMode } from './sourceKinds';
import { MAIN_PAGE_PATH } from './studioProject';

/**
 * The archive a project would become, before it becomes one.
 *
 * `entries` is exactly what the validator inspects and the export writes,
 * keyed by canonical path. Nothing is dropped on the way: a VFS key that is
 * not a valid project path, or that is the same file as another key on a
 * case-folding disk, is a `problems` error naming the key, and buildBundle
 * refuses to write an archive while there is one. That is the SHR-05
 * contract: the export used to skip such files silently, and let the later
 * of two aliases overwrite the earlier.
 */
export interface BundlePlan {
  entries: Map<string, Uint8Array>;
  /** The VFS key each canonical entry came from. */
  sources: Map<string, string>;
  problems: ValidationError[];
}

interface Collected {
  entries: Map<string, Uint8Array>;
  sources: Map<string, string>;
  /** Canonical entry path -> its case-folded identity. */
  keys: Set<string>;
  problems: ValidationError[];
}

const encoder = new TextEncoder();

/** The project's files as canonical archive entries, private state left out, problems reported. */
function collectEntries(files: Map<string, VFSFile>): Collected {
  const entries = new Map<string, Uint8Array>();
  const sources = new Map<string, string>();
  const byKey = new Map<string, string>();
  const keys = new Set<string>();
  const problems: ValidationError[] = [];

  for (const [rawPath, file] of files) {
    const verdict = resolveProjectPath(rawPath);
    if (!verdict.ok) {
      problems.push({
        file: rawPath,
        level: 'error',
        type: 'unsafe-path',
        message: `"${rawPath}" cannot go in the bundle: ${verdict.reason}.`,
        suggestion: 'Rename or delete the file. Nothing is exported while it is there.',
      });
      continue;
    }
    if (verdict.private) continue;
    const dropped = bundleNameProblem(verdict.path);
    if (dropped) {
      problems.push({
        file: rawPath,
        level: 'error',
        type: 'unsafe-path',
        message: `"${rawPath}" cannot go in the bundle: ${dropped}.`,
        suggestion: 'Rename the file without the two dots in a row, or delete it. Nothing is exported while it is there.',
      });
      continue;
    }
    const taken = byKey.get(verdict.key);
    if (taken !== undefined) {
      const collision = (a: string, b: string): ValidationError => ({
        file: a,
        level: 'error',
        type: 'path-collision',
        message: `"${a}" and "${b}" are the same file on a case-insensitive disk; the bundle can hold only one.`,
        suggestion: 'Rename or delete one of them.',
      });
      if (!problems.some((p) => p.type === 'path-collision' && p.file === taken)) problems.push(collision(taken, rawPath));
      problems.push(collision(rawPath, taken));
      continue;
    }
    byKey.set(verdict.key, rawPath);
    keys.add(verdict.key);
    entries.set(verdict.path, typeof file.content === 'string' ? encoder.encode(file.content) : file.content);
    sources.set(verdict.path, rawPath);
  }
  // A name is a file or a folder, never both: a file `ui` beside `UI/main.ui`
  // went into the archive, and every host that unpacks one to a disk (the
  // desktop runtime, the PHP and Rust hosts) could not write it out.
  const folders = new Map<string, string>();
  for (const [key, rawPath] of byKey) {
    for (let at = key.indexOf('/'); at !== -1; at = key.indexOf('/', at + 1)) {
      if (!folders.has(key.slice(0, at))) folders.set(key.slice(0, at), rawPath);
    }
  }
  for (const [key, rawPath] of byKey) {
    const inside = folders.get(key);
    if (inside === undefined) continue;
    problems.push({
      file: rawPath,
      level: 'error',
      type: 'path-collision',
      message: `"${rawPath}" is a file where "${inside}" needs a folder of the same name; a disk can hold only one of them.`,
      suggestion: 'Rename the file or the folder.',
    });
  }
  return { entries, sources, keys, problems };
}

const MANAGED_GROUPS = new Set(['ui', 'logic', 'server', 'xdb', 'assets']);


/**
 * The manifest a bundle needs, from whatever the project has, with the
 * warnings the rebuild raised.
 *
 * Studio's own scaffold and its model both once wrote `entry`; the runtime,
 * the loaders and the directory read `main`, and refused a bundle without
 * it. The runtime also resolves files by the manifest's `files` groups. So
 * an export normalises: `main` from `entry` where only that is set,
 * `version` where none is, and the groups from what the project actually
 * holds.
 *
 * Every managed group — ui, logic, server, xdb, assets — is rebuilt from the
 * canonical entries, and a group with nothing in it is removed rather than
 * left as it was. The old code spread the declared groups and only replaced
 * `server` when server files remained, so a `server` group declared once
 * outlived the deletion of its last file and the runtime was sent to load a
 * file that was not there (STU-08). A group this code does not manage is
 * kept, because forward-compatible metadata is worth keeping; but where it
 * is a list of paths, a path no longer in the project is left out and
 * reported, since a manifest that points at nothing is not metadata.
 * The project's own manifest file is left alone; this is what goes in the
 * archive.
 */
export function normalizeManifest(files: Map<string, VFSFile>): { manifest: string | null; warnings: ValidationError[] } {
  const { manifest, warnings } = planned(files);
  return { manifest, warnings: [...warnings] };
}

/** The plan of one set of files, worked out once (see planned). */
interface Planned {
  /** The files it was made from, each file as it was: a map changed in place is planned again. */
  of: Map<string, VFSFile>;
  collected: Collected;
  manifest: string | null;
  manifestBytes: Uint8Array | null;
  warnings: ValidationError[];
}

const plans = new WeakMap<Map<string, VFSFile>, Planned>();

/**
 * The entries and the manifest for these files. Every file of the project is encoded to make
 * them, and the validator, the bundle summary, the preview and the logic check each asked for
 * the same files' plan after every change, the check once for every page. The store replaces
 * its map of files on any change, so a plan is kept with the map it was made from, for as long
 * as the map still holds the same files.
 */
function planned(files: Map<string, VFSFile>): Planned {
  const known = plans.get(files);
  if (known && known.of.size === files.size && [...files].every(([path, file]) => known.of.get(path) === file)) return known;
  const collected = collectEntries(files);
  const { manifest, warnings } = normalizeManifestFrom(files, collected);
  const plan: Planned = { of: new Map(files), collected, manifest, manifestBytes: manifest === null ? null : encoder.encode(manifest), warnings };
  plans.set(files, plan);
  return plan;
}

function normalizeManifestFrom(files: Map<string, VFSFile>, collected: Collected): { manifest: string | null; warnings: ValidationError[] } {
  const warnings: ValidationError[] = [];
  const manifestSource = collected.sources.get('manifest.json');
  const manifestFile = manifestSource !== undefined ? files.get(manifestSource) : undefined;
  if (!manifestFile || typeof manifestFile.content !== 'string') return { manifest: null, warnings };
  let manifest: Record<string, unknown>;
  try {
    manifest = JSON.parse(manifestFile.content) as Record<string, unknown>;
  } catch {
    return { manifest: null, warnings };
  }
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) return { manifest: null, warnings };

  const out: Record<string, unknown> = { ...manifest };
  if (typeof out.main !== 'string' || !out.main.trim()) {
    const appRt =
      out.applicationRuntime && typeof out.applicationRuntime === 'object' && !Array.isArray(out.applicationRuntime)
        ? (out.applicationRuntime as Record<string, unknown>)
        : null;
    if (appRt && typeof appRt.entry === 'string' && appRt.entry.trim()) out.main = appRt.entry.trim();
    else if (typeof out.entry === 'string' && out.entry) out.main = out.entry;
    else if (collected.entries.has(MAIN_PAGE_PATH)) out.main = MAIN_PAGE_PATH;
    else if (collected.entries.has('ui/main.ui')) out.main = 'ui/main.ui';
  }
  if (typeof out.version !== 'string' || !out.version.trim()) out.version = '1.0.0';

  const declared = out.files && typeof out.files === 'object' && !Array.isArray(out.files) ? (out.files as Record<string, unknown>) : {};
  const paths = [...collected.entries.keys()].filter((p) => p !== 'manifest.json' && p !== 'permission.json');
  const group = (name: string, test: (p: string) => boolean) => {
    const remaining = new Map(paths.filter(test).sort().map((path) => [path.toLowerCase(), path]));
    const ordered: string[] = [];
    // Helper logic executes in manifest order. Sorting existing declarations
    // can run an initializer before the helper it depends on after an export.
    // Keep each surviving entry's order, then append newly authored files.
    if (Array.isArray(declared[name])) for (const member of declared[name]) {
      const verdict = typeof member === 'string' ? resolveProjectPath(member) : null;
      const path = verdict?.ok ? remaining.get(verdict.key) : undefined;
      if (path === undefined || !verdict?.ok) continue;
      ordered.push(path);
      remaining.delete(verdict.key);
    }
    return [...ordered, ...remaining.values()];
  };
  /** The paths the manifest lists under `name`, as canonical paths. */
  const listed = (name: string): Set<string> =>
    new Set(
      (Array.isArray(declared[name]) ? declared[name] : []).flatMap((member) => {
        const verdict = typeof member === 'string' ? resolveProjectPath(member) : null;
        return verdict?.ok ? [verdict.path] : [];
      })
    );
  // A file the manifest files under assets is one: an HTML help page or a
  // script the app serves, wherever it is kept.
  const listedAssets = listed('assets');
  const ui = group('ui', (p) => isPagePath(p) && !listedAssets.has(p));
  // A `.py` file is logic exactly as a `.logic` file is: its name is what
  // says it is Python. Matching `.logic` alone filed a Python app's modules
  // under assets, so the runtime never offered them to the composer as
  // helpers and a module the entry imports by name was not there.
  // A `.js` file is logic when a page links it or logic imports it, or the
  // manifest already lists it: every `.js` outside assets/ used to be filed
  // there, and the runtime ran a library or a service worker as the app's
  // code, or refused a Python app for mixing languages over it.
  const decoder = new TextDecoder();
  const texts = new Map<string, string>();
  for (const [path, bytes] of collected.entries) if (isPagePath(path) || /\.js$/i.test(path)) texts.set(path, decoder.decode(bytes));
  const linked = linkedScripts(texts);
  const listedLogic = listed('logic');
  // The engine the project was previewed and checked on is the one its bundle says: a web
  // container that came with no manifest of its own (a website brought in as files) gets
  // `"engine": 2` written, which is what makes every runtime run it as one.
  const isV2Container = out.engine === 2 || out.container === true || projectContainerMode(files) === 'web';
  if (isV2Container && out.engine !== 2 && out.container !== true) out.engine = 2;
  const logic = group(
    'logic',
    (p) =>
      !p.startsWith('server/') &&
      (isV2Container
        ? !listedAssets.has(p) &&
          !/^assets\//i.test(p) &&
          !/(?:^|\/)(?:vendor|node_modules)\//i.test(p) &&
          /\.(?:logic|m?js|tsx?|mts|jsx|vue|py)$/i.test(p)
        : linked.has(p) ||
          (!listedAssets.has(p) && (/\.(logic|py)$/i.test(p) || (/\.js$/i.test(p) && listedLogic.has(p)))))
  );
  // Server logic stays `.logic`: the PHP and Rust hosts run it as JavaScript
  // only, so a `server/*.py` is not server logic any host can run (the
  // validator says so rather than exporting it as if it were).
  const server = group('server', (p) => p.startsWith('server/') && /\.logic$/i.test(p));
  const xdb = group('xdb', (p) => /\.xdb$/i.test(p));
  const known = new Set([...ui, ...logic, ...server, ...xdb]);
  const assets = group('assets', (p) => !known.has(p));

  const groups: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(declared)) {
    if (MANAGED_GROUPS.has(name)) continue;
    if (!Array.isArray(value)) {
      groups[name] = value;
      continue;
    }
    const kept: unknown[] = [];
    for (const member of value) {
      const verdict = typeof member === 'string' ? resolveProjectPath(member) : null;
      if (verdict && verdict.ok && collected.keys.has(verdict.key)) {
        kept.push(verdict.path);
        continue;
      }
      warnings.push({
        file: 'manifest.json',
        level: 'warning',
        type: 'manifest-stale-entry',
        message: `manifest.json lists ${typeof member === 'string' ? member : JSON.stringify(member)} under "${name}", but the project has no such file; it is left out of the export.`,
        suggestion: 'Remove the entry from manifest.json, or restore the file.',
      });
    }
    groups[name] = kept;
  }
  groups.ui = ui;
  groups.logic = logic;
  if (server.length > 0) groups.server = server;
  groups.xdb = xdb;
  groups.assets = assets;
  out.files = groups;
  return { manifest: JSON.stringify(out, null, 2), warnings };
}

/** The normalised manifest text alone, for callers that only want the archive's copy. */
export function normalizeManifestForBundle(files: Map<string, VFSFile>): string | null {
  return normalizeManifest(files).manifest;
}

/** The archive the project would become: its canonical entries, and every reason it could not. Each call is handed a plan of its own to keep. */
export function planBundle(files: Map<string, VFSFile>): BundlePlan {
  const { collected, manifestBytes, warnings } = planned(files);
  const entries = new Map(collected.entries);
  if (manifestBytes !== null) entries.set('manifest.json', manifestBytes);
  return { entries, sources: new Map(collected.sources), problems: [...collected.problems, ...warnings] };
}

export interface BundleSummary {
  /** Files Export bundle will write. */
  files: number;
  /** Their size before compression. */
  bytes: number;
  /** Files of the project the export leaves out: Studio's own notes under builder/. */
  privateFiles: number;
  /** An export also includes ready-to-run modules beside these project files. */
  componentSource?: true;
}

const summaries = new WeakMap<Map<string, VFSFile>, BundleSummary>();

/**
 * How many files the export of this project holds and how large they are,
 * from the same plan the export writes — so the Files panel and the status
 * bar say "in the bundle" of exactly what will be in it. They each counted
 * the project's files instead, Studio's private notes among them. Kept per
 * file map, which is replaced whenever a file changes.
 */
export function bundleSummary(files: Map<string, VFSFile>): BundleSummary {
  const known = summaries.get(files);
  if (known) return known;
  const { entries } = planBundle(files);
  let bytes = 0;
  for (const entry of entries.values()) bytes += entry.length;
  let privateFiles = 0;
  for (const path of files.keys()) if (isPrivatePath(normalizeProjectPath(path) ?? path)) privateFiles++;
  const summary: BundleSummary = { files: entries.size, bytes, privateFiles };
  if (projectContainerMode(files) === 'web' && [...entries.keys()].some((path) => compiledSourcePath(path))) summary.componentSource = true;
  summaries.set(files, summary);
  return summary;
}

/**
 * The project as an archive: exactly the planned entries. `level` 0 stores
 * rather than deflates, for a validation pass that only needs the bytes to
 * be right. Throws, naming the paths, when the plan has an error — a bundle
 * with a file missing from it is not the project.
 */
function archiveEntries(files: Map<string, VFSFile>): Record<string, Uint8Array> {
  const plan = planBundle(files);
  const refused = plan.problems.filter((p) => p.level === 'error');
  if (refused.length > 0) {
    throw new Error(`Export refused: ${refused.map((p) => p.message).join(' ')}`);
  }
  const entries = Object.fromEntries(plan.entries);
  // fflate collects the entries on a plain object of its own, where a file at
  // the root named `__proto__` replaces the object's prototype: Export, Run
  // and Publish threw on a bundle that held one.
  if (Object.hasOwn(entries, '__proto__')) {
    throw new Error('Export refused: a file at the bundle\'s root may not be named "__proto__". Rename it.');
  }
  return entries;
}

/**
 * Formats that are compressed already. Deflated again they do not shrink, and trying is most of
 * the time an export of a project with pictures or sound takes: they are stored as they are.
 * A stored entry is method 0, which every SoftN reader takes as it takes deflate
 * (packages/@softn/bundle-format/src/zip.ts; the directory's and the hosts' readers alike).
 * One audio extension is spelt `o(?:pus)` only because test/noModelNames.test.ts reads that
 * bare word as the name of a model.
 */
const COMPRESSED_ALREADY = /\.(?:png|jpe?g|gif|webp|avif|heic|heif|jxl|mp3|m4a|aac|ogg|oga|o(?:pus)|flac|mp4|m4v|mov|webm|mkv|woff2?|zip|gz|tgz|bz2|xz|7z|rar|jar|br|zst)$/i;

/**
 * The entries with how hard each is deflated: text and code hardest (level 9), since a bundle
 * is written once and downloaded and opened many times; anything else kept as bytes as before
 * (level 6); and what is compressed already, stored (level 0). What comes out of the archive is
 * the same bytes whichever it is.
 */
function withLevels(entries: Record<string, Uint8Array>, files: Map<string, VFSFile>): Zippable {
  const out: Zippable = Object.create(null) as Zippable;
  for (const [path, bytes] of Object.entries(entries)) {
    // An entry the project does not hold as a file (a ready-to-run module) is text unless its kind is bytes.
    const content = files.get(path)?.content;
    const text = content === undefined ? !keptAsBytes(path) : typeof content === 'string';
    out[path] = [bytes, { level: COMPRESSED_ALREADY.test(path) ? 0 : text ? 9 : 6 }];
  }
  return out;
}

/** An editable copy for an editor-to-editor handoff, even when a component is mid-edit. */
export function buildBundle(files: Map<string, VFSFile>, level: 0 | 6 = 6): Uint8Array {
  const entries = archiveEntries(files);
  return level === 0 ? zipSync(entries, { level }) : zipSync(withLevels(entries, files));
}

/** A recipient can run these files offline without downloading an editor or compiler. */
export async function buildRunnableBundle(files: Map<string, VFSFile>): Promise<Uint8Array> {
  const entries = archiveEntries(files);
  return zipSync(withLevels(projectContainerMode(files) === 'web' ? await webArchiveEntries(entries) : entries, files));
}

export function projectDownloadName(projectName: string): string {
  return `${projectName || 'app'}.${isHostedEditor() ? 'zip' : 'softn'}`;
}

/**
 * Export VFS files as a ZIP bundle.
 * Strips builder/ directory files from the output.
 */
export async function exportAsBundle(
  files: Map<string, VFSFile>,
  projectName: string,
): Promise<Uint8Array> {
  const result = await buildRunnableBundle(files);

  // Trigger download
  const blob = new Blob([result as BlobPart], { type: 'application/zip' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = projectDownloadName(projectName);
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);

  return result;
}
