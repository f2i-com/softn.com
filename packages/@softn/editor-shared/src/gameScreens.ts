/**
 * A game can have screens written as SoftN `.ui` and `.logic` files. It runs a script and styles
 * made from them. Every editor makes those again when the files change.
 */

type Files = Record<string, string | Uint8Array>;

export const screensPage = 'ui/main.ui', screensScript = 'screens.js', screensStyles = 'screens.css';
const source = /^(?:ui|logic|xdb)\/.*\.(?:ui|logic|css|js|xdb)$|^permission\.json$/i;
const mark = /^\/\/ Made from ui\/ and logic\/, which are the files to change \((\w+)\)\.\r?\n/;

const textOf = (content: string | Uint8Array) => typeof content === 'string' ? content : new TextDecoder().decode(content);
const sourcesOf = (files: Files) => Object.fromEntries(Object.entries(files)
  .filter(([name]) => source.test(name)).sort(([a], [b]) => a < b ? -1 : 1).map(([name, content]) => [name, textOf(content)]));
const printIn = (script: string | Uint8Array | undefined) =>
  script === undefined ? undefined : mark.exec(textOf(typeof script === 'string' ? script : script.subarray(0, 200)))?.[1];

/** Tells whether the sources have changed since. Nothing depends on it being hard to forge. */
function printOf(sources: Record<string, string>) {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (const text of Object.entries(sources).flat()) for (let i = 0; i <= text.length; i++) {
    const code = i < text.length ? text.charCodeAt(i) : 65536;
    a = Math.imul(a ^ code, 2654435761);
    b = Math.imul(b ^ code, 1597334677);
  }
  return (a >>> 0).toString(36) + (b >>> 0).toString(36);
}

/** Written from the screens, unless somebody put a script of their own there. */
export const isScreensFile = (name: string, files: Files) => (name === screensScript || name === screensStyles) &&
  screensPage in files && printIn(files[screensScript]) !== undefined;

/** Whether screens.js was made from other screens than the ones there are now. */
function wait(files: Files) {
  if (!(screensPage in files)) return false;
  const print = printIn(files[screensScript]);
  return print !== undefined && print !== printOf(sourcesOf(files));
}

/** A mistake in a screen, with the place to look at. */
export class ScreenError extends Error {
  constructor(message: string, readonly file: string, readonly line: number) { super(message); }
}

/** The files ready to run: the same ones, or with screens.js and screens.css made again from ui/ and logic/. */
export async function withScreens<T extends Files>(files: T): Promise<T> {
  return wait(files) ? makeScreens(files) : files;
}

export async function makeScreens<T extends Files>(files: T): Promise<T> {
  const sources = sourcesOf(files);
  const [{ compileScreens }, { containerRuntimeUrl }, { parse }] = await Promise.all([
    import('@softn/container/screens'), import('@softn/runtime-shell/containerHost'), import('@softn/core/parser')]);
  // The compiler leaves out what it cannot read. Say where that is instead.
  for (const [file, text] of Object.entries(sources)) if (/\.ui$/i.test(file)) {
    const wrong = parse(text).diagnostics?.find(({ severity }) => severity === 'error');
    if (wrong) throw new ScreenError(wrong.message, file, wrong.loc.line);
  }
  const made = await compileScreens({ ...sources, 'manifest.json': JSON.stringify({ name: 'game', main: screensPage }) }, 'game', containerRuntimeUrl(), screensPage);
  if (made.diagnostics?.length) throw new Error('The screens could not be made: ' + made.diagnostics.join(' '));
  return { ...files, [screensStyles]: made.css.trim() + '\n', [screensScript]:
    '// Made from ui/ and logic/, which are the files to change (' + printOf(sources) + ').\n' +
    // The game script, and whatever listens outside the screens, ask for a new picture by this name.
    'globalThis.__renderUi = () => __renderUi();\n' + made.entryJs };
}

/** Where a line of screens.js comes from. Logic is taken over as it is written. */
export function screensLine(files: Files, line: number | undefined): { file: string; line: number } | undefined {
  const script = files[screensScript];
  const wanted = line && script ? textOf(script).split('\n')[line - 1]?.trim() : undefined;
  if (!wanted || wanted.length < 4) return;
  const found = Object.entries(files).filter(([name]) => /^logic\/.*\.logic$/i.test(name)).flatMap(([file, text]) =>
    textOf(text).split('\n').flatMap((row, index) => row.trim() === wanted ? [{ file, line: index + 1 }] : []));
  return found.length === 1 ? found[0] : undefined;
}
