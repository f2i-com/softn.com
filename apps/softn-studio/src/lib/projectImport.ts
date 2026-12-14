import { isGeneratedSourceModule } from '@softn/bundle-format/source-modules';
import { MAX_ZIP_INPUT_BYTES, classifyAsset, openBundleArchive } from '@softn/core/authoring';
import { zeroConfigEntry } from '@softn/bundle-format/engine';
import { canonicalKey, normalizeProjectPath } from './paths';
import { keptAsBytes, readsAsText } from './fileKinds';

export interface ProjectImportEntry {
  path: string;
  content: string | Uint8Array;
}

/** Unpack an editable Game Studio document into the same v2 project as its
 * exported .softn. Keep the hooks as source and child archives as bytes. */
export async function readGameProject(data: Uint8Array): Promise<ProjectImportEntry[]> {
  const { inspectLevel, parseGameProject, playFiles } = await import('../../../shared/gameStudio');
  const files = playFiles(parseGameProject(data));
  return Object.entries(files).map(([path, content]) => {
    if (content instanceof Uint8Array) inspectLevel(content);
    return { path, content };
  });
}

/**
 * Whether an archive entry is text, decided by core's one registry.
 *
 * Studio kept its own list of text extensions, and it did not have `.py`: a
 * Python app imported with its logic as bytes, which the model was not shown,
 * the preview could not compose and the validator could not read. Every other
 * reader in SoftN asks `classifyAsset`, so a file is text here exactly when it
 * is text to the runtime that will open the bundle.
 *
 * Formats the model edits as source are the exception. Studio decoded them
 * before and the model can read and change them only as text: SVG, which core
 * carries as an image, and source formats core's registry has no entry for,
 * which it would carry as opaque bytes. Text is lossless for both on export.
 */
const SOURCE_TEXT = /\.(svg|ts|tsx|jsx|vue|yaml|yml|toml|php|phtml|sql|rs|ini|htaccess)$/i;
const SOURCE_TEXT_BASENAME = /(?:^|\/)\.htaccess$/i;

/**
 * A type neither list names (a .csv, a README, a .txt) is text when its
 * bytes are: what the write tool wrote as text comes back as text, and a
 * binary file of an unknown kind stays the bytes it is. See fileKinds.ts.
 */
export function isTextEntry(path: string, content: Uint8Array): boolean {
  if (namedAsText(path)) return true;
  return !keptAsBytes(path) && readsAsText(content);
}

/**
 * Whether a file's name alone says it is text: a page, logic, JSON, a
 * stylesheet, an SVG. The Files panel asks it of a file a person adds
 * (lib/fileRules.ts), so what is added is kept the way the same file would be
 * if it came in with a bundle.
 */
export function namedAsText(path: string): boolean {
  return SOURCE_TEXT.test(path) || SOURCE_TEXT_BASENAME.test(path) || !classifyAsset(path).binary;
}

const utf8 = new TextDecoder('utf-8', { fatal: true });
// A leading U+FEFF is kept in these: their compiled modules are made from the source as it is.
const utf8KeepingBom = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

/**
 * An entry from a bundle as the project holds it: the text of a file that is text, and the
 * bytes of any other. A file whose name says text and whose bytes are not UTF-8 (a page or a
 * note saved as Latin-1 or Windows-1252, as an older website's often are) is kept as its bytes.
 * It was decoded all the same: every character that did not decode became U+FFFD, and the
 * export wrote that in place of the file, which was then not what it had been, for good.
 */
export function importedContent(path: string, bytes: Uint8Array): string | Uint8Array {
  const jsx = /\.(jsx|vue)$/i.test(path);
  if (!jsx && !isTextEntry(path, bytes)) return bytes;
  try {
    return (jsx ? utf8KeepingBom : utf8).decode(bytes);
  } catch {
    return bytes;
  }
}

/**
 * A website, zipped: a page and no manifest. It gets what a new project starts with: a manifest naming the page, which
 * export fills in from the files, and an empty permission.json, so the site declares nothing it did not ask for.
 *
 * The manifest says `"engine": 2`, because that is what the archive is everywhere else: a bundle with no manifest is a
 * web container when it has a page (@softn/bundle-format's engine.ts), opened at the page that rule names. The manifest
 * written here used to say nothing of the engine and was written only for a site whose page is `index.html`: so the same
 * zip ran in the container when opened in the runtime, was previewed and exported as a SoftN app after a trip through
 * Studio, and was a container again if its page happened to be called `home.html`.
 *
 * A host with only the classic renderer passes `container: false` to keep its HTML page format.
 */
export function asProject(entries: ProjectImportEntry[], name: string, { container = true }: { container?: boolean } = {}): ProjectImportEntry[] {
  const has = (path: string) => entries.some((entry) => entry.path === path);
  if (has('manifest.json')) return entries;
  const page = container ? zeroConfigEntry(entries.map((entry) => entry.path)) : has('index.html') ? 'index.html' : null;
  if (!page) return entries;
  const manifest = {
    path: 'manifest.json',
    content: JSON.stringify(container ? { name, version: '1.0.0', engine: 2, main: page } : { name, version: '1.0.0', main: page }, null, 2),
  };
  const permissions = { path: 'permission.json', content: JSON.stringify({ permissions: {} }, null, 2) };
  return has('permission.json') ? [manifest, ...entries] : [manifest, permissions, ...entries];
}

/** Reject an oversized local file before allocating its bytes. */
export async function readProjectFile(file: Pick<File, 'name' | 'size' | 'arrayBuffer'>): Promise<Uint8Array> {
  if (file.size > MAX_ZIP_INPUT_BYTES) {
    throw new Error(`Choose a project file smaller than ${MAX_ZIP_INPUT_BYTES / 1024 / 1024} MB.`);
  }
  try {
    return new Uint8Array(await file.arrayBuffer());
  } catch {
    throw new Error(`Could not read ${file.name}. Check that the file is still available, then choose it again.`);
  }
}

/** Whether bytes begin with one of the valid ZIP record signatures. */
export function hasZipSignature(data: Uint8Array): boolean {
  if (data.length < 4 || data[0] !== 0x50 || data[1] !== 0x4b) return false;
  const record = (data[2] << 8) | data[3];
  return record === 0x0304 || record === 0x0506 || record === 0x0708;
}

/**
 * Read an archive through core's bounded, checksum-verifying ZIP reader.
 * Studio used to call fflate's `unzipSync` directly, which let a small archive
 * allocate its declared inflated size before Studio had a chance to inspect it.
 * `notText` is told which files named as text were kept as bytes, not being
 * UTF-8 (see importedContent).
 */
export function readProjectArchive(data: Uint8Array, leftOut?: (names: string[]) => void, notText?: (names: string[]) => void): ProjectImportEntry[] {
  const decoder = new TextDecoder();
  let archive: Map<string, Uint8Array>;
  let dropped: string[];
  try {
    const opened = openBundleArchive(data);
    archive = opened.readAll();
    dropped = opened.unsafeNames();
  } catch (err) {
    throw explainArchiveFailure(err);
  }
  // The reader leaves out every name it takes for a way out of the bundle. An escape (`../x`,
  // `/x`) is no file of the project's and goes unremarked; but a name with two dots inside it
  // is one (`assets/version..png`, which Studio's export wrote): the project opens without it,
  // as it does wherever SoftN opens the bundle, and `leftOut` is told which, where the project
  // opened without it and without a word.
  const lost = dropped.filter((name) => {
    const path = normalizeProjectPath(name);
    return path !== null && !isArchiveLitter(path);
  });
  if (lost.length > 0) leftOut?.(lost);
  // Every path is judged before anything is set aside, so an unsafe one refuses the archive
  // wherever it sits, as it always has.
  const safe: Array<{ path: string; rawPath: string; content: Uint8Array }> = [];
  for (const [rawPath, content] of archive) {
    const path = normalizeProjectPath(rawPath);
    if (!path) throw new Error(`Archive contains an unsafe project path: ${rawPath}`);
    safe.push({ path, rawPath, content });
  }
  const kept = unwrapProjectFolder(safe.filter((entry) => !isArchiveLitter(entry.path)));

  // Names that collide by case are refused on the paths the project will have: the same two
  // files collide inside a folder and out of it.
  const entries: ProjectImportEntry[] = [];
  const canonicalPaths = new Set<string>();
  const undecoded: string[] = [];
  for (const { path, rawPath, content } of kept) {
    // Taken out of its folder a path is judged again: `Tasks/C:/notes.txt` is an odd name
    // inside the folder and a path with a drive letter once the folder's name is off it.
    if (normalizeProjectPath(path) !== path) throw new Error(`Archive contains an unsafe project path: ${rawPath}`);
    const canonicalPath = canonicalKey(path);
    if (canonicalPaths.has(canonicalPath)) {
      throw new Error(`Archive contains colliding project paths: ${rawPath}`);
    }
    canonicalPaths.add(canonicalPath);
    if (path.startsWith('__softn_generated__/') && isGeneratedSourceModule(path, decoder.decode(content))) continue;
    const held = importedContent(path, content);
    if (typeof held !== 'string' && namedAsText(path)) undecoded.push(path);
    entries.push({ path, content: held });
  }
  if (undecoded.length > 0) notText?.(undecoded);
  return entries;
}

/**
 * Why an archive could not be read, in the person's words. The reader's own ("Invalid ZIP:
 * missing end-of-central-directory") was shown as it was, after "Could not import": the
 * parser's terms, which leave the person to work out whether the file, the download or Studio
 * is at fault. The reader's words are kept as the error's `cause`. Matched as the runtime's
 * error card matches them (packages/@softn/runtime-shell/src/failure.ts).
 */
export function explainArchiveFailure(err: unknown): Error {
  const said = err instanceof Error ? err.message : String(err);
  const plain = (message: string) => new Error(message, { cause: err });
  if (/^(?:Encrypted|ZIP64) bundles are not supported|^Unsupported compression method/.test(said)) {
    return plain('Agent can only open plain ZIP archives. Password protection and ZIP64 are unsupported. Export the app again, or zip its folder without a password.');
  }
  if (/too large|too many files/i.test(said)) {
    return plain('This bundle has too many files or contains files that are too large. Take out what the app does not need, such as large media, and export it again.');
  }
  if (/Invalid ZIP|end-of-central-directory|Corrupt (?:ZIP|bundle)|not a zip/i.test(said)) {
    return plain('This file is not a readable .softn bundle or ZIP archive: it may be damaged, or only partly downloaded. Export or download it again, then import the new copy.');
  }
  return err instanceof Error ? err : new Error(said);
}

/**
 * What a folder compressed from Finder carries beside the project: the
 * `__MACOSX/` tree of resource forks, and a `.DS_Store` in any folder that
 * was looked at. Neither is the app's, and both were imported as its files
 * (`__MACOSX/ui/._main.ui` is bytes with a page's name).
 */
function isArchiveLitter(path: string): boolean {
  const segments = path.split('/');
  return segments[0] === '__MACOSX' || segments[segments.length - 1] === '.DS_Store';
}

/**
 * A bundle zipped as its folder holds the project one level down:
 * `Tasks/manifest.json`, `Tasks/ui/main.ui`. A website zipped as its folder
 * does the same, with `index.html` in place of the manifest. When every entry
 * is inside one folder and that folder holds either, the project is what is
 * inside it, and the folder's name is taken off. Anything else is left as it
 * is: a file beside the folder, a manifest already at the root, a lone folder
 * with neither in it (that is just a bundle with one folder).
 */
function unwrapProjectFolder<T extends { path: string }>(entries: T[]): T[] {
  if (entries.length === 0 || entries.some((entry) => !entry.path.includes('/'))) return entries;
  const folder = entries[0].path.split('/')[0];
  const prefix = `${folder}/`;
  if (!entries.every((entry) => entry.path.startsWith(prefix))) return entries;
  if (!entries.some((entry) => entry.path === `${prefix}manifest.json` || entry.path === `${prefix}index.html`)) return entries;
  return entries.map((entry) => ({ ...entry, path: entry.path.slice(prefix.length) }));
}

// The path contract lives in ./paths so that import, the changeset check,
// validation and export cannot drift apart again; it is re-exported here
// because the rest of Studio learned to import it from this module.
export { normalizeProjectPath };

/**
 * Resolve an import from one project file to another without allowing it to
 * walk above the bundle root. Bare paths are already bundle-relative; only
 * explicit `./` and `../` paths inherit the importing file's directory.
 */
export function resolveProjectRelativePath(fromPath: string, value: string): string | null {
  const normalizedFrom = normalizeProjectPath(fromPath);
  const relative = value.replace(/\\/g, '/');
  if (
    !normalizedFrom ||
    !relative ||
    relative.startsWith('/') ||
    relative.includes('\0') ||
    relative.includes('//') ||
    /^[a-zA-Z]:/.test(relative)
  ) {
    return null;
  }

  if (!relative.startsWith('./') && !relative.startsWith('../')) {
    return normalizeProjectPath(relative);
  }

  const resolved = normalizedFrom.split('/');
  resolved.pop();
  for (const segment of relative.split('/')) {
    if (!segment || segment === '.') continue;
    if (segment === '..') {
      if (resolved.length === 0) return null;
      resolved.pop();
      continue;
    }
    resolved.push(segment);
  }

  return normalizeProjectPath(resolved.join('/'));
}

/**
 * Read the lightweight JSON project format used by Studio imports.
 * Only string file contents are accepted; objects otherwise become the
 * misleading text "[object Object]" when coerced.
 */
export function readJsonProject(text: string): ProjectImportEntry[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return [];
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return [];
  const files = (parsed as { files?: unknown }).files;
  if (!files || typeof files !== 'object' || Array.isArray(files)) return [];

  const entries: ProjectImportEntry[] = [];
  const canonicalPaths = new Set<string>();
  for (const [rawPath, content] of Object.entries(files)) {
    const path = normalizeProjectPath(rawPath);
    if (!path || typeof content !== 'string') continue;

    // Backslash and case aliases are distinct JSON keys but become the same
    // project path on at least one supported platform. Reject the project
    // instead of silently allowing the later entry to overwrite the first.
    const canonicalPath = canonicalKey(path);
    if (canonicalPaths.has(canonicalPath)) return [];
    canonicalPaths.add(canonicalPath);
    entries.push({ path, content });
  }
  return entries;
}
