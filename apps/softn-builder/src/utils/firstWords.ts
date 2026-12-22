/**
 * Which file of a web app holds the first words a person sees on its screen.
 *
 * It is the one to open: somebody who has come to change an app looks for
 * what they read in it. The page itself, where its body has words. Many a
 * page has none, only the script that makes everything, and a copy of such
 * an app opened on seventeen lines round an empty <div>.
 *
 * Read from the text of the files, and nothing of them is run: the page's
 * scripts and what they import, in the order they are reached. A guess that
 * finds nothing says so, and the caller has another.
 */

/** Two letters together: a word, in any script. */
const WORD = /\p{L}{2,}/u;
/** What a page says while its script is on the way is not what the app says. */
const WAITING = /^\W*(?:loading|please wait|starting)\b[^.]{0,40}\W*$/iu;

const saysSomething = (text: string): boolean => WORD.test(text) && !WAITING.test(text.trim());

/** The page's own words, without what it runs, styles or keeps for later. */
function wordsOfPage(html: string): string {
  return html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(head|script|style|template|noscript|svg)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&\w+;/g, ' ');
}

/** Words between two tags, in JSX, a Vue template or markup in a string; words given to an element. */
const MARKUP = [
  /<[a-z][\w-]*(?:\s[^<>]*)?>\s*([^<>{}]*)(?=<)/giu,
  /\b(?:createElement|h)\(\s*['"][a-z][\w-]*['"][^()]*?['"`]([^'"`]+)['"`]\s*[,)]/gu,
  /\b(?:textContent|innerText)\s*=\s*['"`]([^'"`]+)['"`]/gu,
];
/** Words by themselves: a phrase that starts as a sentence does, and is no message to the author. */
const PHRASE = /(?<!(?:Error|log|warn|error|debug)\(\s*)['"`](\p{Lu}[^'"`\n<>{}]*\s[^'"`\n<>{}]*)['"`]/gu;

const holds = (source: string, patterns: readonly RegExp[]): boolean =>
  patterns.some((pattern) => [...source.matchAll(pattern)].some((found) => saysSomething(found[1])));

/** `import … from './x'`, `import './x'`, `export … from './x'` and `import('./x')`. */
const IMPORT = /\b(?:import|export)\s*(?:[\w*${},\s]+\sfrom\s*)?\(?\s*['"](\.{1,2}\/[^'"]+)['"]/g;
/** Other people's code, code nobody reads, and what a script imports that is none: a style's words are the names of fonts. */
const NOT_THE_AUTHORS = /(?:^|\/)(?:node_modules|vendor|lib|libs|dist)\/|\.min\.\w+$|\.(?:css|s[ac]ss|less|json|svg)$/i;
const LONGEST = 200_000;
const ENDINGS = ['', '.js', '.jsx', '.ts', '.tsx', '.mjs', '.vue', '/index.js', '/index.jsx', '/index.ts', '/index.tsx'];

function resolve(from: string, to: string): string {
  const parts = to.startsWith('/') ? [] : from.split('/').slice(0, -1);
  for (const part of to.replace(/[?#].*$/, '').split('/')) {
    if (part === '..') parts.pop();
    else if (part && part !== '.') parts.push(part);
  }
  return parts.join('/');
}

/** The page's scripts and all they import, each once, in the order they are reached. */
function reached(page: { path: string; source: string }, files: ReadonlyMap<string, string>): string[] {
  const found: string[] = [];
  const reach = (from: string, to: string) => {
    if (/^[a-z][\w+.-]*:|^\/\//i.test(to)) return;
    const path = resolve(from, to);
    const file = ENDINGS.map((ending) => path + ending).find((each) => files.has(each));
    if (!file || found.includes(file) || NOT_THE_AUTHORS.test(file) || files.get(file)!.length > LONGEST) return;
    found.push(file);
  };
  for (const script of page.source.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)) {
    const src = /\ssrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/i.exec(script[1]);
    if (src) reach(page.path, src[1] ?? src[2] ?? src[3]);
    else for (const link of script[2].matchAll(IMPORT)) reach(page.path, link[1]);
  }
  for (let next = 0; next < found.length && found.length < 200; next += 1) {
    for (const link of files.get(found[next])!.matchAll(IMPORT)) reach(found[next], link[1]);
  }
  return found;
}

/**
 * The path of the file with the first words: `page.path` where the page has
 * them itself, one of `files` (by path) where a script of its has, and null
 * where none was found.
 */
export function fileOfFirstWords(page: { path: string; source: string }, files: ReadonlyMap<string, string>): string | null {
  if (saysSomething(wordsOfPage(page.source))) return page.path;
  const scripts = reached(page, files);
  return scripts.find((path) => holds(files.get(path)!, MARKUP)) ?? scripts.find((path) => holds(files.get(path)!, [PHRASE])) ?? null;
}
